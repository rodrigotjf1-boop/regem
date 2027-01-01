import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { pontoDaLoja } from '../../common/ponto-da-loja';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { DE_FABRICA, lerAjuste, lerServicos, type Ajuste, type ServicoNaLoja } from './banco';
import {
  conflito, ehPresidente, exigirGestao, exigirLigado, exigirLojas, exigirPresidente, linhas, naAuditoria, naoAchei, naVezDaLoja, NOME_DO_SERVICO, recusa, veValores, type Loja, type Servico,
} from './comum';
import { AjustesDto, LojaDto } from './dto/entregador-de-fora.dto';
import { PortasDeEntregaService } from './portas.service';

/** DELIVERY › CONFIGURAÇÕES › ENTREGADOR DE FORA. Da empresa inteira, e só o presidente muda; o gerente vê como estão. */
@Injectable()
export class AjustesDoDeForaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly portas: PortasDeEntregaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async ler(u: AuthUser, unidade: string | null) {
    exigirLigado();
    exigirGestao(u);
    const lojas = await exigirLojas(this.db, u, unidade);
    const [a, servicos] = await Promise.all([lerAjuste(this.db, u.tenantId), lerServicos(this.db, u.tenantId, lojas.map((l) => l.id))]);
    return {
      podeMudar: ehPresidente(u), valores: this.paraQuemVe(u, a), deFabrica: this.paraQuemVe(u, DE_FABRICA),
      // O iFood é o primeiro da lista em toda loja. A Lalamove vem depois, só na loja que a DMS ligou no console.
      lojas: lojas.map((l) => ({ id: l.id, nome: l.nome, servico: naTela(servicos.get(l.id)![0]), servicos: servicos.get(l.id)!.map(naTela) })),
    };
  }

  private paraQuemVe(u: AuthUser, a: Ajuste) {
    return veValores(u) ? { ...a } : { ...a, tetoPedido: null, tetoDia: null };
  }

  /** Só o que veio muda (V16). O teto novo vale para o próximo chamado: a corrida já chamada não muda. */
  async salvar(u: AuthUser, corpo: unknown) {
    exigirLigado();
    exigirPresidente(u);
    const p = lerPelaPorta(AjustesDto, corpo);
    const pedidos = Object.entries(p).filter(([, v]) => v !== undefined) as [keyof Ajuste, never][];
    if (!pedidos.length) throw recusa('Diga ao menos um ajuste.', 'CORPO_INVALIDO');
    const { valem, de, para } = await naVezDaLoja(this.db, u.tenantId, async (tx) => {
      const antes = await lerAjuste(tx, u.tenantId);
      const mudou = pedidos.filter(([k, v]) => antes[k] !== v);
      if (!mudou.length) return { valem: antes, de: {}, para: {} };
      const a: Ajuste = { ...antes, ...Object.fromEntries(mudou) };
      await tx.execute(sql`
        insert into entrega_fora_ajuste as x (tenant_id, espera_min, oferecer_pix, teto_pedido, teto_dia, juntar, escolha, versao, quem_id, quem_nome)
        values (${u.tenantId}::uuid, ${a.esperaMin}::smallint, ${a.oferecerPix}, ${a.tetoPedido}::int, ${a.tetoDia}::int, ${a.juntar}, ${a.escolha}, 1, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null})
        on conflict (tenant_id) do update
           set espera_min = excluded.espera_min, oferecer_pix = excluded.oferecer_pix, teto_pedido = excluded.teto_pedido, teto_dia = excluded.teto_dia, juntar = excluded.juntar,
               escolha = excluded.escolha, versao = x.versao + 1, quem_id = excluded.quem_id, quem_nome = excluded.quem_nome, updated_at = clock_timestamp()`);
      return { valem: a, de: Object.fromEntries(mudou.map(([k]) => [k, antes[k]])), para: Object.fromEntries(mudou) };
    });
    if (Object.keys(para).length) await this.auditoria.registrar(naAuditoria(u, 'mudou_ajustes_do_entregador_de_fora', { de, para }));
    return { valores: this.paraQuemVe(u, valem) };
  }

  private async daLoja(u: AuthUser, unidade: string | null, corpo: unknown): Promise<Loja> {
    exigirLigado();
    exigirPresidente(u);
    const { unidadeId } = lerPelaPorta(LojaDto, corpo);
    const loja = (await exigirLojas(this.db, u, unidade)).find((l) => l.id === unidadeId);
    if (!loja) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    return loja;
  }

  private async agora(u: AuthUser, loja: Loja, servico: Servico) {
    const s = (await lerServicos(this.db, u.tenantId, [loja.id])).get(loja.id)!.find((x) => x.servico === servico);
    if (!s) throw conflito(`Esta loja ainda não tem a ${NOME_DO_SERVICO[servico]}. Fale com o suporte do Regem.`, 'SEM_CHAVE');
    return { servico: naTela(s) };
  }

  /**
   * "Já contratei" (o iFood) e "Ligar" (a Lalamove): pergunta ao serviço o preço de uma entrega na porta da própria loja, ou ao lado dela, que não
   * chama ninguém e não custa nada. Liga só com a resposta dele. Na loja que já estava ligada, a falta de resposta não desliga.
   */
  async conferirServico(u: AuthUser, unidade: string | null, corpo: unknown, servico: Servico = 'ifood') {
    const loja = await this.daLoja(u, unidade, corpo);
    await this.agora(u, loja, servico);
    const ponto = await pontoDaLoja(this.db, u.tenantId, loja.id);
    if (!ponto) throw conflito('Falta o ponto da loja no mapa. Marque em Configurações › Loja.', 'SEM_PONTO_DA_LOJA');
    const r = await this.portas.conferir(servico, u.tenantId, loja.id, ponto);
    // A recusa de um endereço (o da própria loja) ou de agora (fechada, sem entregador por perto) também prova que a loja tem o serviço. Menos a da
    // Lalamove que não chega nem ao lado da loja: ali ela não atende.
    const naoAtendeAqui = !r.ok && r.recusa?.codigo === 'ERR_OUT_OF_SERVICE_AREA';
    const resposta: ServicoNaLoja['resposta'] = r.ok ? 'pronto' : !r.recusa ? 'nao_respondeu' : r.semServico || naoAtendeAqui ? 'sem_servico' : 'pronto';
    const motivo = r.ok || (r.recusa?.da === 'pedido' && resposta === 'pronto') ? null : naoAtendeAqui ? 'A Lalamove não atende o endereço desta loja.' : r.frase;
    await this.gravar(u, loja, servico, resposta, motivo);
    await this.auditoria.registrar(naAuditoria(u, 'conferiu_servico_de_entregador_de_fora', { servico, resposta }, loja.id));
    return this.agora(u, loja, servico);
  }

  /** As corridas que já estão na rua continuam até o fim. */
  async desligarServico(u: AuthUser, unidade: string | null, corpo: unknown, servico: Servico = 'ifood') {
    const loja = await this.daLoja(u, unidade, corpo);
    const desligou = linhas(
      await this.db.execute(sql`
        update entrega_fora_servico set ligado = false, resposta = 'nao_conferido', motivo = null, quem_id = ${u.colaboradorId ?? null}::uuid, quem_nome = ${u.nome ?? null}, updated_at = clock_timestamp()
         where tenant_id = ${u.tenantId}::uuid and unidade_id = ${loja.id}::uuid and servico = ${servico} and ligado returning unidade_id`),
    );
    if (desligou.length) await this.auditoria.registrar(naAuditoria(u, 'desligou_servico_de_entregador_de_fora', { servico }, loja.id));
    return this.agora(u, loja, servico);
  }

  private async gravar(u: AuthUser, loja: Loja, servico: Servico, resposta: ServicoNaLoja['resposta'], motivo: string | null): Promise<void> {
    const pronto = resposta === 'pronto';
    if (servico === 'lalamove') {
      // A linha dela é do console, que guarda a credencial: daqui só se liga, e só enquanto a credencial está lá.
      await this.db.execute(sql`
        update entrega_fora_servico set ligado = ligado or ${pronto}, resposta = ${resposta}, motivo = ${motivo}, conferido_em = clock_timestamp(), quem_id = ${u.colaboradorId ?? null}::uuid,
               quem_nome = ${u.nome ?? null}, updated_at = clock_timestamp()
         where tenant_id = ${u.tenantId}::uuid and unidade_id = ${loja.id}::uuid and servico = 'lalamove' and credencial is not null`);
      return;
    }
    await this.db.execute(sql`
      insert into entrega_fora_servico as x (unidade_id, servico, tenant_id, ligado, resposta, motivo, conferido_em, quem_id, quem_nome)
      values (${loja.id}::uuid, 'ifood', ${u.tenantId}::uuid, ${pronto}, ${resposta}, ${motivo}, clock_timestamp(), ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null})
      on conflict (unidade_id, servico) do update
         set ligado = x.ligado or ${pronto}, resposta = excluded.resposta, motivo = excluded.motivo, conferido_em = excluded.conferido_em, quem_id = excluded.quem_id, quem_nome = excluded.quem_nome, updated_at = clock_timestamp()
       where x.tenant_id = excluded.tenant_id`);
  }
}

const naTela = (s: ServicoNaLoja) => ({ id: s.servico, nome: NOME_DO_SERVICO[s.servico], ligado: s.ligado, resposta: s.resposta, motivo: s.motivo, conferidoEm: s.conferidoEm });
