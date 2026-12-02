import { sql } from 'drizzle-orm';
import { dataNoFusoDaLoja, hojeISO } from './data';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O FUSO da loja de um lançamento de estoque (`unidade.timezone`), pela mesma régua do dia (abaixo): com a loja, o fuso gravado
 * dela; sem a loja, o da ÚNICA loja ativa da empresa; senão `null` (quem usa cai no fuso da operação). EST-R6-03 (auditoria do
 * Estoque, rodada 6): a contagem abre, retoma e mostra "para hoje" pelo dia da loja — e o dia da criação da lista sai do mesmo fuso.
 */
export async function fusoDaLojaDoEstoque(exec: any, tenantId: string, unidadeId: string | null | undefined): Promise<string | null> {
  if (unidadeId) {
    const r: any = await exec.execute(sql`select timezone from unidade where id = ${unidadeId} and tenant_id = ${tenantId}`);
    return (r.rows ?? r)[0]?.timezone ?? null;
  }
  // `limit 2` só para saber se há UMA (V33: nenhuma escolha por `limit 1`).
  const r: any = await exec.execute(sql`select timezone from unidade where tenant_id = ${tenantId} and deleted_at is null limit 2`);
  const lojas = r.rows ?? r;
  return lojas.length === 1 ? (lojas[0]?.timezone ?? null) : null;
}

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
  // A régua do fuso é uma só (`fusoDaLojaDoEstoque`); com a loja é a mesma do Financeiro (`dataDaLoja`).
  const fuso = await fusoDaLojaDoEstoque(exec, tenantId, unidadeId);
  return fuso ? dataNoFusoDaLoja(agora, fuso) : hojeISO();
}
