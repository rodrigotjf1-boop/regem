import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { canalDoTrabalhador } from '../admissao/comum/mensagem-ao-trabalhador';
import { ClienteService } from '../cliente/cliente.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { telefoneMascarado } from '../vagas/decisao/decisao';
import { TEXTOS, anotarNoPedido, conflito, ehPresidente, exigirDaLoja, linhas } from './dados.comum';
import { ERROS_DO_CODIGO, NOME_DO_QUE_QUER, Quer } from './dados.regras';
import { PedidoLido } from './pedido-lido';
import { ComOAviso, QuemRecebeService } from './quem-recebe.service';
import { Guardado, VezDoPedidoService, oGuardado } from './vez-do-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Quanto o código vale, quanto se espera entre um e outro, e quantos saem por pedido em 24 horas. */
const MINUTOS_DO_CODIGO = 30;
const SEGUNDOS_ENTRE_CODIGOS = 60;
const CODIGOS_POR_DIA = 5;

/** O resumo do código: com o pedido e a linha dele no meio, o mesmo número noutro pedido não dá o mesmo resumo. */
const resumo = (codigo: string, pedidoId: string, id: string): string => createHash('sha256').update(`dados:${pedidoId}:${id}:${codigo}`).digest('hex');
const iguais = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const PARA_QUE: Record<Exclude<Quer, 'promocao' | 'gravacao'>, string> = { copia: 'receber uma cópia dos', apagar: 'apagar os', corrigir: 'corrigir os' };
/** A mensagem do código: para que serve, e que ninguém pede este número sem a própria pessoa ter pedido antes (o golpe do código). */
export function textoDoCodigo(codigo: string, quer: Quer, loja: string | null): string {
  const paraQue = quer in PARA_QUE ? `para ${PARA_QUE[quer as keyof typeof PARA_QUE]} seus dados` : `sobre: ${NOME_DO_QUE_QUER[quer]}`;
  return [
    `${codigo} é o seu código ${paraQue}${loja ? ` na ${loja}` : ''}.`,
    `Diga este número à loja só se foi você que pediu. Ele vale por ${MINUTOS_DO_CODIGO} minutos.`,
    'Não foi você? Não passe a ninguém. Sem ele, nada muda.',
  ].join('\n\n');
}

export interface CodigoMandado { saiu: boolean; telefone?: string }

/**
 * QUEM É (CD-4): o código vai ao telefone que JÁ estava no cadastro — nunca ao que a pessoa escreveu agora — e quem está na loja digita o que ela
 * disser. É de uma finalidade só: não abre o cardápio, e o do cardápio não serve aqui. Três erros fecham a tentativa.
 *
 * O texto não passa pela caixa de conversas (`enviarTexto` o gravaria, e a equipe leria o código): sai pelo envio interno.
 */
@Injectable()
export class QuemEService {
  private readonly log = new Logger('DadosQuemE');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoPedidoService,
    private readonly cloud: WhatsappCloudService,
    private readonly whatsapp: WhatsappService,
    private readonly clientes: ClienteService,
    private readonly recebe: QuemRecebeService,
  ) {}

  /** Manda o código. A reserva fica gravada antes, e a rede vem depois do commit (V167): dois toques não mandam dois códigos. */
  async mandar(u: AuthUser, unidade: string | null, id: string, versao: number, agora = new Date()): Promise<CodigoMandado> {
    exigirDaLoja(u);
    const codigo = String(randomInt(100_000, 1_000_000));
    const linha = randomUUID();
    const { p, celular } = await this.vez.naVez(u, unidade, id, agora, async (tx, v) => {
      const { p, cadastro } = v;
      this.vez.conferirVersao(p, versao);
      this.vez.conferirAcao(v, u, 'codigo');
      const [c] = linhas(
        await tx.execute(sql`
          select count(*) filter (where criado_em > now() - interval '24 hours')::int as no_dia,
                 coalesce(bool_or(usado_em is null and encerrado_em is null and criado_em > now() - make_interval(secs => ${SEGUNDOS_ENTRE_CODIGOS})), false) as ha_pouco
            from dados_codigo where pedido_id = ${p.id}::uuid and tenant_id = ${p.tenantId}::uuid`),
      );
      if (c.ha_pouco) throw conflito(TEXTOS.codigoHaPouco, 'CODIGO_HA_POUCO');
      if (Number(c.no_dia) >= CODIGOS_POR_DIA) throw conflito(TEXTOS.muitosCodigos, 'MUITOS_CODIGOS');
      await this.vez.fecharCodigo(tx, p);
      await tx.execute(sql`
        insert into dados_codigo (id, tenant_id, pedido_id, codigo_hash, vence_em, criado_por)
        values (${linha}::uuid, ${p.tenantId}::uuid, ${p.id}::uuid, ${resumo(codigo, p.id, linha)}, now() + make_interval(mins => ${MINUTOS_DO_CODIGO}), ${u.colaboradorId}::uuid)`);
      return { p: p as PedidoLido, celular: (cadastro as { celular: string }).celular };
    });
    const saiu = await this.enviar(p, celular, codigo);
    await this.db.transaction(async (tx: any) => {
      // O que não saiu não prova nada: fecha na hora, e dá para tentar de novo sem esperar.
      if (!saiu) await tx.execute(sql`update dados_codigo set encerrado_em = now() where id = ${linha}::uuid and usado_em is null and encerrado_em is null`);
      await anotarNoPedido(tx, p.id, u, saiu ? 'codigo_mandado' : 'codigo_nao_saiu');
      await this.vez.trilha(tx, u, 'dados.codigo', p, { saiu });
    });
    // O gerente não recebe o telefone, nem mascarado (CD-13).
    return { saiu, ...(ehPresidente(u) ? { telefone: telefoneMascarado(celular) } : {}) };
  }

  /**
   * Pelo WhatsApp da loja, na conversa aberta; sem ela, pelo n8n — que a loja da API oficial não usa (ERR-2115): nela, o código não sai
   * enquanto a pessoa não escrever para a loja. Nunca lança (V3).
   */
  private async enviar(p: PedidoLido, celular: string, codigo: string): Promise<boolean> {
    try {
      const canal = await canalDoTrabalhador(this.db, p.tenantId, celular);
      const texto = textoDoCodigo(codigo, p.quer, p.loja);
      if (canal?.tipo === 'cloud') return !!(await this.cloud.enviarInterno(p.tenantId, canal.para, { texto })).ok;
      if (canal) return !!(await this.whatsapp.enviar(p.tenantId, canal.para, texto)).ok;
    } catch (e: any) {
      this.log.warn(`o código não saiu pela conversa (${e?.status ?? e?.code ?? 'erro'}); tento pelo caminho do cardápio`);
    }
    try {
      return await this.clientes.enviarEventoWebhook(p.tenantId, {
        evento: 'otp', finalidade: 'dados', telefone: celular, telefoneWhatsapp: `55${celular}`, codigo, loja: p.loja ?? 'Regem', tenantId: p.tenantId,
      });
    } catch (e: any) {
      this.log.warn(`o código não saiu pelo caminho do cardápio (${e?.status ?? e?.code ?? 'erro'})`);
      return false;
    }
  }

  /**
   * Confere o que a pessoa disse. O erro é contado na mesma instrução que olha o teto (V98) e fica gravado mesmo quando a resposta é uma recusa: por
   * isso ela só é lançada depois do commit.
   */
  async conferir(u: AuthUser, unidade: string | null, id: string, codigo: string, agora = new Date()): Promise<Guardado & ComOAviso> {
    exigirDaLoja(u);
    let loja: string | null = null;
    const r = await this.vez.naVez(u, unidade, id, agora, async (tx, v): Promise<Guardado | { recusa: string; code: string; restam?: number }> => {
      const { p } = v;
      loja = p.lojaId;
      const [c] = linhas(
        await tx.execute(sql`
          select id::text as id, codigo_hash, usado_em is not null as usado, vence_em <= now() as venceu, encerrado_em is not null as fechado from dados_codigo
           where pedido_id = ${p.id}::uuid and tenant_id = ${p.tenantId}::uuid order by criado_em desc, id limit 1`),
      );
      const bate = !!c && iguais(c.codigo_hash, resumo(codigo, p.id, c.id));
      // O mesmo código, digitado de novo depois de já ter valido: a primeira resposta se perdeu.
      if (p.prova === 'codigo' && c?.usado && bate) return oGuardado(p);
      this.vez.conferirAcao(v, u, 'codigo');
      if (!c || c.usado || c.fechado) return { recusa: TEXTOS.semCodigo, code: 'SEM_CODIGO' };
      if (c.venceu) {
        await this.vez.fecharCodigo(tx, p);
        return { recusa: TEXTOS.codigoVenceu, code: 'CODIGO_VENCEU' };
      }
      const [tentou] = linhas(await tx.execute(sql`update dados_codigo set erros = erros + 1 where id = ${c.id}::uuid and erros < ${ERROS_DO_CODIGO} returning erros`));
      if (!tentou) return { recusa: TEXTOS.codigoFechou, code: 'CODIGO_FECHOU' };
      if (bate) {
        await tx.execute(sql`update dados_codigo set usado_em = now(), erros = erros - 1 where id = ${c.id}::uuid`);
        const campos = [sql`prova = 'codigo', prova_dia = ${p.hoje}::date, prova_em = now(), prova_recusada_dia = null`, this.vez.quem('prova_por', u)];
        return this.vez.mudar(tx, p, u, campos, { tipo: 'conferiu', detalhe: { como: 'codigo', dia: p.hoje } }, 'dados.conferiu');
      }
      const restam = ERROS_DO_CODIGO - Number(tentou.erros);
      await anotarNoPedido(tx, p.id, u, 'codigo_errado', { restam });
      if (!restam) {
        await this.vez.fecharCodigo(tx, p);
        await anotarNoPedido(tx, p.id, u, 'codigo_fechou');
      }
      await this.vez.trilha(tx, u, 'dados.codigo', p, { errado: true, restam });
      return restam
        ? { recusa: `O código não bate. ${restam === 1 ? 'Resta 1 tentativa' : `Restam ${restam} tentativas`}.`, code: 'CODIGO_ERRADO', restam }
        : { recusa: TEXTOS.codigoFechou, code: 'CODIGO_FECHOU' };
    });
    if ('recusa' in r) throw conflito(r.recusa, r.code, r.restam === undefined ? undefined : { restam: r.restam });
    return this.recebe.daParteFeita(u, loja, r);
  }
}
