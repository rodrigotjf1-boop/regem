import { BadRequestException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { CANCELADO_PELO_CLIENTE } from '../../common/cancelamento-pelo-cliente';
import { dataNoFusoDaLoja, FUSO_OPERACAO, somarDias } from '../../common/data';
import { misterAutorizacoesLigado } from '../../common/mister-autorizacoes';
import { fusoValido, instanteDoRelogio } from '../../common/relogio-no-fuso';
import { TETO_NAO_LIDO } from './teto-do-atendente';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O LIMITE DE CANCELAMENTOS DO ATENDENTE (SQ-12 do plano dos agentes; protótipo `mockups/regem-mister-autorizacoes.html`): quantos pedidos por dia, em
// cada loja, o atendente cancela sozinho a pedido do cliente. Nasce em "Sem limite, como hoje": nada muda, e nada é gravado.
//
//  • Vem por cima da regra dos 20 minutos em produção e do teto de devoluções no Pix: o que essas barram já é da equipe antes daqui.
//  • O lugar é guardado na mesma instrução que confere o limite: dois clientes cancelando juntos nunca passam dele. O pedido que não cancelou devolve o
//    lugar.
//  • Conta o que já foi cancelado hoje, também antes de o limite existir. O dia é o da loja.
//  • Passou do limite, o caso vai à equipe pelo caminho de sempre, com o motivo. O agendado, que ainda não foi para a cozinha, não conta.

export const LIMITES_DE_CANCELAMENTO = [3, 5, 10] as const;
export type LimiteDeCancelamentos = (typeof LIMITES_DE_CANCELAMENTO)[number] | null;

export function lerLimiteDeCancelamentos(v: unknown): LimiteDeCancelamentos {
  if (v !== null && !(LIMITES_DE_CANCELAMENTO as readonly unknown[]).includes(v))
    throw new BadRequestException('Limite de cancelamentos por dia: escolha sem limite, 3, 5 ou 10.');
  return v as LimiteDeCancelamentos;
}
/** Por que o próximo é com a equipe: o texto que ela lê no caso. */
export const motivoDoLimite = (limite: number): string => `o atendente já cancelou ${limite} pedidos hoje nesta loja, o limite dele: este é com a equipe`;

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const semTabela = (e: any) => e?.code === '42P01' || e?.code === '42703';

/** O limite da empresa. Sem linha, com a parte desligada ou num banco de antes: sem limite. */
export async function limiteDeCancelamentos(db: any, tenantId: string): Promise<LimiteDeCancelamentos> {
  if (!misterAutorizacoesLigado()) return null;
  try {
    const [l] = linhas(await db.execute(sql`select cancela_por_dia as limite from robo_config where tenant_id = ${tenantId}::uuid`));
    return (LIMITES_DE_CANCELAMENTO as readonly unknown[]).includes(l?.limite) ? l.limite : null;
  } catch (e) {
    if (semTabela(e)) return null;
    throw e;
  }
}

/** O dia da loja: a data e os dois instantes dele. */
export function diaDaLoja(agora: Date, fuso: string | null): { dia: string; de: string; ate: string } {
  const f = fusoValido(fuso) ? fuso : FUSO_OPERACAO;
  const dia = dataNoFusoDaLoja(agora, f);
  const meiaNoite = (d: string) => instanteDoRelogio(`${d}T00:00`, f)!.toISOString();
  return { dia, de: meiaNoite(dia), ate: meiaNoite(somarDias(dia, 1)) };
}

export interface LugarNoDia {
  /** Por que o atendente não cancela este. `null` = pode cancelar. */
  porque: string | null;
  /** O cancelamento não saiu: devolve o lugar. */
  devolver: () => Promise<void>;
}
const LIVRE: LugarNoDia = { porque: null, devolver: async () => undefined };

/** Guarda o lugar deste pedido no dia da loja. O que não se consegue conferir também é da equipe. */
export async function guardarLugar(db: any, p: { tenantId: string; unidadeId: string | null; pedidoId: string }, agora = new Date()): Promise<LugarNoDia> {
  if (!misterAutorizacoesLigado()) return LIVRE;
  try {
    const limite = await limiteDeCancelamentos(db, p.tenantId);
    if (limite === null) return LIVRE;
    const [u] = p.unidadeId ? linhas(await db.execute(sql`select timezone from unidade where id = ${p.unidadeId}::uuid and tenant_id = ${p.tenantId}::uuid`)) : [];
    const { dia, de, ate } = diaDaLoja(agora, u?.timezone ?? null);
    const ocupados = sql`(select array_agg(distinct x) from unnest(d.pedidos || excluded.pedidos) x)`;
    const guardou = linhas(
      await db.execute(sql`
        with hoje as (
          select coalesce(array_agg(pe.id), '{}'::uuid[]) as ids from pedido_externo pe
           where pe.tenant_id = ${p.tenantId}::uuid and pe.unidade_id is not distinct from ${p.unidadeId}::uuid and pe.status = 'cancelado'
             and pe.motivo_cancelamento like ${`${CANCELADO_PELO_CLIENTE}%`} and pe.cancelado_em >= ${de}::timestamptz and pe.cancelado_em < ${ate}::timestamptz)
        insert into atendente_cancela_dia as d (tenant_id, unidade_id, dia, pedidos)
        select ${p.tenantId}::uuid, ${p.unidadeId}::uuid, ${dia}::date, ids || ${p.pedidoId}::uuid from hoje where cardinality(ids) < ${limite}::int
        on conflict (tenant_id, unidade_id, dia) do update set pedidos = ${ocupados}, updated_at = clock_timestamp()
         where cardinality(${ocupados}) <= ${limite}::int
        returning d.id`),
    );
    if (!guardou.length) return { ...LIVRE, porque: motivoDoLimite(limite) };
    return {
      porque: null,
      devolver: async () => {
        await db.execute(sql`
          update atendente_cancela_dia set pedidos = array_remove(pedidos, ${p.pedidoId}::uuid), updated_at = clock_timestamp()
           where tenant_id = ${p.tenantId}::uuid and unidade_id is not distinct from ${p.unidadeId}::uuid and dia = ${dia}::date`);
      },
    };
  } catch (e) {
    return semTabela(e) ? LIVRE : { ...LIVRE, porque: TETO_NAO_LIDO };
  }
}
