import { sql } from 'drizzle-orm';
import { dataNoFusoDaLoja, hojeISO } from './data';
import { dataDaLoja } from './data-da-loja';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O DIA DE AGORA NA LOJA DE UM LANÇAMENTO DE ESTOQUE (YYYY-MM-DD) — EST-R4-10, auditoria do Estoque, rodada 4: a nota avulsa, o
 * recebimento do pedido, o desperdício e o saldo inicial da planilha gravavam o `hojeISO()` (o dia de São Paulo); às 23h30 de
 * 31/12 em Manaus (o Rio já em 01/01) tudo entrava em 01/01 — no mês e no ano seguintes.
 *
 * Com a loja: o fuso gravado dela (`dataDaLoja`, a régua do Financeiro). SEM a loja: numa empresa de UMA loja só a sessão chega
 * sem ela (o `UnidadeUnicaInterceptor` zera o filtro — `exigirLojaParaLancar`), e o dia é o da única loja ativa; com várias e
 * nenhuma escolhida, a contingência do projeto (o fuso da operação). `exec` = o banco ou a transação em curso.
 */
export async function diaDaLojaDoEstoque(
  exec: any,
  tenantId: string,
  unidadeId: string | null | undefined,
  agora: Date = new Date(),
): Promise<string> {
  if (unidadeId) return dataDaLoja(exec, tenantId, unidadeId, agora);
  // `limit 2` só para saber se há UMA (V33: nenhuma escolha por `limit 1`).
  const r: any = await exec.execute(sql`select timezone from unidade where tenant_id = ${tenantId} and deleted_at is null limit 2`);
  const lojas = r.rows ?? r;
  return lojas.length === 1 && lojas[0]?.timezone ? dataNoFusoDaLoja(agora, lojas[0].timezone) : hojeISO();
}
