import { sql } from 'drizzle-orm';
import { dataNoFusoDaLoja, hojeISO } from './data';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A data de REGISTRO (YYYY-MM-DD) de agora na loja: o instante no fuso GRAVADO da unidade (`unidade.timezone`). FIN-R4-09 (sangria e
 * suprimento) e FIN-R5-08 (venda do totem e do balcão), auditoria do Financeiro: às 23h30 de 31/12 em Manaus o fuso da operação
 * (São Paulo) já está em 01/01 — a venda da loja de Manaus entrava no dia, no mês e no ANO seguintes, e a DRE de 31/12 ficava sem
 * ela. Sem loja (ou loja de outra empresa, ou fuso inválido): a contingência do projeto, o fuso da operação (`hojeISO`).
 * `exec` = o banco ou a transação em curso.
 */
export async function dataDaLoja(exec: any, tenantId: string, unidadeId: string | null | undefined, agora: Date = new Date()): Promise<string> {
  if (!unidadeId) return hojeISO();
  const r: any = await exec.execute(sql`select timezone from unidade where id = ${unidadeId} and tenant_id = ${tenantId}`);
  const fuso = (r.rows ?? r)[0]?.timezone ?? null;
  return fuso ? dataNoFusoDaLoja(agora, fuso) : hojeISO();
}
