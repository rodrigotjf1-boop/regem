import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { entregadorDeForaLigado } from '../../common/entregador-de-fora';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { DeliveryService } from '../delivery/delivery.service';
import type { IntegIfood } from '../integracoes/ifood/ifood.service';
import { lerCorrida, type Corrida } from './banco';
import { fala, linhas, naAuditoriaDoSistema, semOsDados, semTabela, type Servico } from './comum';
import { acabou, aplicar, cobrancaDa, MINUTOS_PARA_ACEITAR, situacaoDaCorrida, type Carimbos, type Efeito } from './corrida';
import { lerEvento, type EventoDoIfood } from './eventos-do-ifood';
import { PortaDoIfoodService } from './porta.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A corrida sem o número do iFood (a resposta se perdeu) é procurada nos avisos dele por este tempo. */
const PROCURA_A_CORRIDA_H = 2;
/** O aviso de uma corrida que não é nossa, chegado tão perto de uma dúvida nossa, espera: pode ser ela. */
const PODE_SER_ELA_MIN = 10;
/** A ordem em que o pedido da loja anda. O que não deu para fazer segura os de depois. */
const ORDEM_DOS_EFEITOS: readonly Efeito[] = ['saiu', 'entregue', 'voltou', 'acabou_sem_levar'];

/** Some quando a corrida anda: alguém aceitou, ou o serviço cancelou. */
export const naoCancelou = (s: Servico): string => `Ninguém aceitou em ${MINUTOS_PARA_ACEITAR} minutos, e não consegui cancelar. Cancele ${fala(s).onde}.`;
export const NAO_MARCOU = 'Não consegui mudar a situação do pedido no Painel. Tento de novo sozinho.';
const CANCELADO_NA_RUA = 'O pedido foi cancelado depois de o entregador sair com ele.';
const UM_CANCELADO = 'Um dos dois pedidos desta corrida foi cancelado.';
export const apareceuDepois = (s: Servico): string => `${fala(s).O} ${s === 'ifood' ? 'mandou avisos desta' : 'respondeu sobre esta'} corrida depois de ela ser dada como não recebida. Confira ${fala(s).onde}.`;

export type PassoDaCorrida = Pick<EventoDoIfood, 'passo' | 'em' | 'nome'> & Partial<Pick<EventoDoIfood, 'entregador' | 'codigoDaVolta' | 'motivo' | 'atencao'>> & {
  /** O serviço encerrou porque ninguém quis levar. */
  porFalta?: boolean;
  /** Quem tinha aceitado desistiu, e o serviço procura outro. */
  desistiu?: boolean;
  /** O nome que vale é o deste aviso, mesmo sem nome: o de antes é de outra pessoa. */
  trocou?: boolean;
};

const COLUNA: Readonly<Record<Exclude<keyof Carimbos, 'pediu'>, string>> = {
  registrada: 'registrada_em', semResposta: 'sem_resposta_em', recusou: 'recusou_em', aceitou: 'aceitou_em', naLoja: 'na_loja_em', pegou: 'pegou_em', noCliente: 'no_cliente_em',
  entregou: 'entregou_em', voltando: 'voltando_em', voltou: 'voltou_em', cancelando: 'cancelando_em', cancelou: 'cancelou_em', ninguem: 'ninguem_em',
};

/**
 * CADA PASSO DE UMA CORRIDA, e o que ele faz no pedido da loja. O aviso do iFood é guardado uma vez só, com a corrida travada; o que o pedido
 * precisa fazer (sair, ser entregue) fica na corrida, na mesma transação, e é feito depois do commit pelos serviços de sempre do Delivery. O
 * que não deu para fazer na hora, a rotina faz.
 */
@Injectable()
export class PassosDaCorridaService {
  private readonly log = new Logger('EntregadorDeFora');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly porta: PortaDoIfoodService,
    private readonly delivery: DeliveryService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /**
   * Um aviso da leitura do iFood (`IfoodPoller`). `nao`: é de um pedido da loja, e segue o caminho dele. `feito`: guardado, pode confirmar.
   * `volta`: não deu para saber agora; sem confirmar, o iFood manda de novo. Falha de banco lança: o aviso também volta.
   */
  async aviso(ig: IntegIfood, cru: unknown, agora = new Date()): Promise<'nao' | 'feito' | 'volta'> {
    if (!entregadorDeForaLigado()) return 'nao';
    const ev = lerEvento(cru);
    if (!ev) return 'nao';
    let achou: string | 'nao' | 'volta';
    try {
      achou = await this.deQualCorrida(ig, ev, agora);
    } catch (e) {
      if (semTabela(e)) return 'nao'; // o banco sem a 656 ainda
      throw e;
    }
    if (achou === 'nao' || achou === 'volta') return achou;
    await this.guardar(ig.tenantId, achou, ev, agora, ev.id);
    await this.fazer(ig.tenantId, achou);
    return 'feito';
  }

  private async deQualCorrida(ig: IntegIfood, ev: EventoDoIfood, agora: Date): Promise<string | 'nao' | 'volta'> {
    const t = ig.tenantId;
    const [l] = linhas(
      await this.db.execute(sql`
        select (select c.id::text from entrega_fora_corrida c where c.tenant_id = ${t}::uuid and c.servico = 'ifood' and c.externo_id = ${ev.pedido}) as corrida,
               exists (select 1 from pedido_externo p where p.tenant_id = ${t}::uuid and p.canal = 'ifood' and p.external_id = ${ev.pedido}) as "daLoja",
               (select json_agg(json_build_object('id', c.id, 'pediu', c.pediu_em) order by c.pediu_em) from entrega_fora_corrida c
                 where c.tenant_id = ${t}::uuid and c.servico = 'ifood' and c.externo_id is null
                   and c.pediu_em > ${agora.toISOString()}::timestamptz - make_interval(hours => ${PROCURA_A_CORRIDA_H}::int)) as duvidas`),
    );
    if (l?.corrida) return l.corrida;
    const duvidas = (l?.duvidas ?? []) as { id: string; pediu: string }[];
    if (l?.daLoja || !duvidas.length) return 'nao';
    // Há uma corrida sem o número do iFood: o detalhe do pedido diz se é ela, pelo código que o Regem pôs no item.
    const d = await this.porta.detalhe(ig, ev.pedido);
    if (d === 'nao_sei') return 'volta';
    if (!d.doSobDemanda) return 'nao';
    const ela = duvidas.find((c) => c.id === d.corridaId);
    if (!ela) {
      const em = (ev.em ?? agora).getTime();
      return !d.corridaId && duvidas.some((c) => Math.abs(new Date(c.pediu).getTime() - em) < PODE_SER_ELA_MIN * 60_000) ? 'volta' : 'nao';
    }
    await this.db.execute(sql`
      update entrega_fora_corrida set externo_id = ${ev.pedido}, atencao = case when recusou_em is not null then ${apareceuDepois('ifood')} else atencao end, updated_at = clock_timestamp()
       where id = ${ela.id}::uuid and tenant_id = ${t}::uuid and externo_id is null`);
    return ela.id;
  }

  /** O passo gravado na corrida, com ela travada. Falso: este aviso já tinha sido guardado. `avisoId` nulo: quem disse foi uma pessoa. */
  async guardar(tenantId: string, corridaId: string, ev: PassoDaCorrida, agora: Date, avisoId: string | null): Promise<boolean> {
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        await tx.execute(sql`select id from entrega_fora_corrida where id = ${corridaId}::uuid and tenant_id = ${tenantId}::uuid for update`);
        const c = await lerCorrida(tx, tenantId, corridaId);
        if (!c) return false;
        if (avisoId) {
          const novo = linhas(
            await tx.execute(sql`
              insert into entrega_fora_evento (tenant_id, evento_id, corrida_id, nome, em)
              values (${tenantId}::uuid, ${avisoId}, ${corridaId}::uuid, ${ev.nome}, ${ev.em ? ev.em.toISOString() : null}::timestamptz)
              on conflict do nothing returning evento_id`),
          );
          if (!novo.length) return false;
        }
        await this.gravar(tx, c, ev, agora);
        return true;
      }),
    );
  }

  private async gravar(tx: any, c: Corrida, ev: PassoDaCorrida, agora: Date): Promise<void> {
    const m = aplicar(c.carimbos, ev, agora, c.porFalta || ev.porFalta === true);
    const fim = acabou(situacaoDaCorrida(m.carimbos));
    const jaTinhaAcabado = acabou(c.situacao);
    const aFazer = ORDEM_DOS_EFEITOS.filter((e) => c.aFazer.includes(e) || m.efeitos.includes(e));
    const horas = (Object.keys(COLUNA) as (keyof typeof COLUNA)[]).map((k) => sql`${sql.raw(COLUNA[k])} = ${m.carimbos[k]?.toISOString() ?? null}::timestamptz`);
    await tx.execute(sql`
      update entrega_fora_corrida
         set ${sql.join(horas, sql`, `)},
             fim_em = case when ${fim} then coalesce(fim_em, ${agora.toISOString()}::timestamptz) end, cobranca = ${cobrancaDa(m.carimbos)},
             a_fazer = ${aFazer.length ? sql`array[${sql.join(aFazer.map((e) => sql`${e}`), sql`, `)}]::text[]` : sql`'{}'::text[]`},
             entregador_nome = coalesce(${jaTinhaAcabado ? null : ev.entregador?.nome ?? null}, ${ev.trocou && !jaTinhaAcabado ? sql`null` : sql`entregador_nome`}),
             desistiu_em = ${ev.desistiu ? sql`${agora.toISOString()}::timestamptz` : ['nada', 'registrada', 'cancelando', 'nao_cancelou', 'atencao'].includes(ev.passo) ? sql`desistiu_em` : sql`null`},
             entregador_veiculo = coalesce(${jaTinhaAcabado ? null : ev.entregador?.veiculo ?? null}, entregador_veiculo),
             codigo_volta = coalesce(${ev.codigoDaVolta ?? null}, codigo_volta), motivo = coalesce(motivo, ${ev.motivo ?? null}),
             atencao = coalesce(${ev.atencao ?? null}, ${['nada', 'cancelando', 'atencao'].includes(ev.passo) ? sql`atencao` : sql`nullif(atencao, ${naoCancelou(c.servico)})`}),
             updated_at = clock_timestamp()
       where id = ${c.id}::uuid and tenant_id = ${c.tenantId}::uuid`);
    if (fim) await this.soltar(tx, c.tenantId, c.id);
  }

  /** A corrida que acabou solta o pedido para outra. Antes de ele sair (ou ser entregue) no Painel, não: seria chamado de novo. */
  private soltar(ex: Pick<DrizzleDB, 'execute'>, tenantId: string, corridaId: string) {
    return ex.execute(sql`
      update entrega_fora_corrida_pedido cp set viva = false
        from entrega_fora_corrida c
       where c.id = cp.corrida_id and cp.corrida_id = ${corridaId}::uuid and cp.tenant_id = ${tenantId}::uuid and cp.viva
         and c.fim_em is not null and not (c.a_fazer && array['saiu', 'entregue'])`);
  }

  /** O que a corrida ainda deve ao pedido da loja, na ordem. Nunca lança: o que falhou fica gravado, e a rotina tenta de novo. */
  async fazer(tenantId: string, corridaId: string): Promise<void> {
    try {
      const c = await lerCorrida(this.db, tenantId, corridaId);
      if (!c?.aFazer.length) return;
      for (const efeito of ORDEM_DOS_EFEITOS.filter((e) => c.aFazer.includes(e))) {
        if (!(await this.um(c, efeito))) {
          await this.db.execute(sql`update entrega_fora_corrida set atencao = ${NAO_MARCOU}, updated_at = clock_timestamp() where id = ${c.id}::uuid and tenant_id = ${tenantId}::uuid and atencao is null`);
          return;
        }
        await this.db.execute(sql`
          update entrega_fora_corrida set a_fazer = array_remove(a_fazer, ${efeito}), atencao = nullif(atencao, ${NAO_MARCOU}), updated_at = clock_timestamp()
           where id = ${c.id}::uuid and tenant_id = ${tenantId}::uuid`);
      }
      await this.soltar(this.db, tenantId, c.id);
    } catch (e) {
      this.log.warn(`a corrida ${corridaId} ficou com o pedido por atualizar: ${semOsDados(e)}`);
    }
  }

  private async um(c: Corrida, efeito: Efeito): Promise<boolean> {
    for (const p of c.pedidos) {
      // Dos dois, o que alguém da casa levou é dele: a corrida fala só do outro.
      if (c.pedidos.length > 1 && p.entregador) continue;
      if (efeito === 'saiu' && ['confirmado', 'pronto'].includes(p.status)) {
        if (!(await this.tentar(c, p.id, () => this.delivery.despachar(c.tenantId, p.id), ['despachado', 'entregue', 'concluido', 'cancelado']))) return false;
      }
      if (efeito === 'entregue' && !['entregue', 'concluido', 'cancelado'].includes(p.status)) {
        if (!(await this.tentar(c, p.id, () => this.delivery.marcarEntregue(c.tenantId, '', p.id), ['entregue', 'concluido', 'cancelado']))) return false;
      }
      if (p.status === 'cancelado' && (efeito === 'saiu' || efeito === 'entregue'))
        await this.db.execute(sql`update entrega_fora_corrida set atencao = ${c.pedidos.length > 1 ? UM_CANCELADO : CANCELADO_NA_RUA}, updated_at = clock_timestamp() where id = ${c.id}::uuid and tenant_id = ${c.tenantId}::uuid`);
      const acao = { saiu: 'saiu_com_entregador_de_fora', entregue: 'entregue_por_entregador_de_fora', voltou: 'voltou_com_entregador_de_fora', acabou_sem_levar: 'corrida_de_fora_acabou_sem_levar' }[efeito];
      await this.auditoria.registrar(naAuditoriaDoSistema(c.tenantId, acao, { corrida: c.id, pedido: p.numero, situacao: c.situacao, motivo: c.motivo }, c.lojaId, p.id));
    }
    return true;
  }

  /** O pedido pode ter mudado pela mão de alguém no meio: o que já está adiante está feito. */
  private async tentar(c: Corrida, pedidoId: string, fn: () => Promise<unknown>, jaEsta: readonly string[]): Promise<boolean> {
    try {
      await fn();
      return true;
    } catch (e) {
      const [p] = linhas(await this.db.execute(sql`select status from pedido_externo where id = ${pedidoId}::uuid and tenant_id = ${c.tenantId}::uuid`));
      if (!p || jaEsta.includes(String(p.status))) return true;
      this.log.warn(`o pedido da corrida ${c.id} não mudou de situação: ${semOsDados(e)}`);
      return false;
    }
  }
}
