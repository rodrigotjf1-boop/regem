import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { sql, SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { sqlChaveTelefone, sqlFormasDaChave } from '../../common/telefone-chave';
import { perfilSoComAviso } from '../perfil-cliente/aviso-do-perfil';
import { OPCOES_DO_PERFIL, PERGUNTA, reservarPergunta, sqlCabePerguntar, textoDaPerguntaDoPerfil } from '../perfil-cliente/pergunta-do-perfil';
import { sqlConversaNaJanela } from './janela-da-conversa';
import { linkDaPrivacidade } from './links-do-robo';
import { estadoDaPausa } from './robo-pausa';
import { WhatsappCloudService } from './whatsapp-cloud.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Candidato = { pedidoId: string; tenantId: string; unidadeId: string | null; clienteId: string; para: string };

/**
 * A ROTINA DA PERGUNTA DO PERFIL (mig 665; as regras e o texto em `perfil-cliente/pergunta-do-perfil.ts`). Quem recebe: o cliente de
 * um pedido do CARDÁPIO aceito há 3 a 90 minutos, da loja que LIGOU a pergunta (`robo_config.pergunta_perfil`, nasce desligado), com
 * o módulo "Perfil do cliente" e a API OFICIAL, que ainda não viu o aviso nem pediu para não ser analisado, com a conversa aberta
 * (24 h), parada há 3 minutos, sem pedido sendo montado ou mudado nela e sem ninguém da equipe. Na retirada, só antes do "Pronto": o
 * aviso de pronto tem os botões dele. O telefone do pedido tem de ser o do cadastro: quem pede para outra pessoa não a faz responder.
 *
 * Tudo o que tira um pedido da vez está NA consulta (ERR-360), menos a equipe na conversa, conferida uma a uma: por isso a lista leva
 * até 200 e saem até 50 por volta. O envio é gravado ANTES de mandar; o que não saiu fica "falhou" e não conta como perguntado — a vez
 * volta no próximo pedido do cliente.
 */
@Injectable()
export class PerguntaDoPerfilProcessor {
  private readonly logger = new Logger('PerguntaDoPerfil');
  private rodando = false;
  static readonly POR_VOLTA = 50;
  static readonly LISTA = 200;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly cloud: WhatsappCloudService,
  ) {}

  // ONDE RODA: só na NUVEM — o WhatsApp oficial e as tabelas do robô só existem lá.
  @Interval(120_000)
  async processar(): Promise<number> {
    if (ehServidorLocal() || this.rodando) return 0;
    this.rodando = true;
    try {
      return await this.perguntar();
    } catch (e: any) {
      this.logger.warn(`a pergunta do perfil: a volta falhou — ${e?.message ?? e}`);
      return 0;
    } finally {
      this.rodando = false;
    }
  }

  async candidatos(): Promise<Candidato[]> {
    const r: any = await this.db.execute(PerguntaDoPerfilProcessor.consulta());
    return (r?.rows ?? r ?? []).map((x: any) => ({
      pedidoId: String(x.id),
      tenantId: String(x.tenant_id),
      unidadeId: x.unidade_id ?? null,
      clienteId: String(x.cliente_id),
      para: String(x.para),
    }));
  }

  /** A consulta dos candidatos (à parte para o teste conferir o plano). */
  static consulta(): SQL {
    return sql`
      with base as materialized (
        select p.id, p.tenant_id, p.unidade_id, p.cliente_id, p.confirmado_em, ${sqlChaveTelefone(sql`p.cliente_telefone`)} as chave
          from pedido_externo p
          join robo_config rc on rc.tenant_id = p.tenant_id and rc.pergunta_perfil
          join cardapio_config cc on cc.tenant_id = p.tenant_id and cc.unidade_id is null
                                 and cc.provedor = 'cloud' and coalesce(cc.wa_cloud_phone_id, '') <> ''
          join cliente c on c.id = p.cliente_id and c.tenant_id = p.tenant_id
         where p.canal = 'cardapio' and p.deleted_at is null
           and (p.status = 'confirmado' or (p.tipo = 'entrega' and p.status in ('pronto', 'despachado')))
           and p.confirmado_em < now() - make_interval(mins => ${PERGUNTA.depoisMin})
           and p.confirmado_em > now() - make_interval(mins => ${PERGUNTA.ateMin})
           and ${sqlChaveTelefone(sql`c.telefone`)} = ${sqlChaveTelefone(sql`p.cliente_telefone`)}
           and exists (select 1 from modulo_ativacao ma where ma.tenant_id = p.tenant_id and ma.modulo = 'perfil_cliente' and ma.ativo)
           and ${sqlCabePerguntar(sql`p.tenant_id`, sql`p.cliente_id`)}
      )
      select b.id, b.tenant_id, b.unidade_id, b.cliente_id, conversa.para
        from base b
        join ${sqlConversaNaJanela(sql`b.tenant_id`, sql`b.chave`)} conversa on true
       where not exists (
               select 1 from unnest(${sqlFormasDaChave(sql`b.chave`)}) as f(forma)
                 join whatsapp_mensagem wm on wm.tenant_id = b.tenant_id and wm.telefone = f.forma
                where wm.criado_em > now() - make_interval(mins => ${PERGUNTA.quietaMin}))
         and not exists (
               select 1 from robo_carrinho rca
                where rca.tenant_id = b.tenant_id and rca.telefone_chave = b.chave
                  and (rca.status = 'aberto' or rca.mudanca is not null)
                  and rca.atualizado_em > now() - make_interval(mins => ${PERGUNTA.montandoMin}))
       order by b.confirmado_em, b.id
       limit ${PerguntaDoPerfilProcessor.LISTA}`;
  }

  /** Pergunta aos candidatos: confere a equipe na conversa, grava "perguntei" primeiro e manda. Devolve quantas saíram. */
  async perguntar(): Promise<number> {
    if (!perfilSoComAviso()) return 0; // sem a regra do aviso, o perfil já abre sozinho: não há o que perguntar
    let n = 0;
    for (const c of await this.candidatos()) {
      if (n >= PerguntaDoPerfilProcessor.POR_VOLTA) break; // o resto fica para a volta seguinte
      try {
        if ((await estadoDaPausa(this.db, c.tenantId, c.para)).pausado) continue; // alguém da equipe está na conversa
        const id = await reservarPergunta(this.db, c);
        if (!id) continue; // outra volta (ou réplica) já perguntou, ou o cliente respondeu agora
        try {
          await this.cloud.enviarOpcoes(c.tenantId, c.para, textoDaPerguntaDoPerfil(linkDaPrivacidade()), OPCOES_DO_PERFIL);
          n++;
        } catch (e: any) {
          const motivo = String(e?.message ?? e).slice(0, 300);
          await this.db.execute(sql`update pedido_envio set resultado = 'falhou', motivo = ${motivo} where id = ${id}::uuid`);
          this.logger.warn(`a pergunta do perfil (pedido ${c.pedidoId}) não saiu: ${motivo}`);
        }
      } catch (e: any) {
        this.logger.warn(`a pergunta do perfil (pedido ${c.pedidoId}): ${e?.message ?? e}`);
      }
    }
    if (n) this.logger.log(`pergunta do perfil: ${n} enviada(s)`);
    return n;
  }
}
