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

/** "AAAA-MM-DD" que é um dia do calendário (31/02 não é); senão null. Sem fuso: é só a leitura da data escrita. */
function diaDoCalendario(v: unknown): string | null {
  const t = String(v ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return null;
  const [a, me, di] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(a, me - 1, di));
  return d.getUTCFullYear() === a && d.getUTCMonth() === me - 1 && d.getUTCDate() === di ? t : null;
}

/**
 * A DATA EFETIVA DE UMA ENTRADA DE MERCADORIA (frente I da auditoria do Estoque R2, 07/12/2026 — o EST-R1-83 no caminho do Mister,
 * reincidência do EST-R4-10/ERR-1001): a data que quem chama informa (a do cupom fiscal de compra) vale só se for um dia do
 * calendário (AAAA-MM-DD) e não passar do DIA DA LOJA de agora; sem ela, inválida ou no futuro, o dia da loja (`diaDaLojaDoEstoque`)
 * — nunca o `hojeISO()` (o dia de São Paulo) nem o dia UTC. O cupom lido "09/12" no dia 07/12 entrava no estoque em 09/12, e a nota
 * do Mister às 23h30 de Manaus entrava no dia seguinte.
 */
export async function dataEfetivaDaEntrada(
  exec: any,
  tenantId: string,
  unidadeId: string | null | undefined,
  informada: string | null | undefined,
  agora: Date = new Date(),
): Promise<string> {
  const hoje = await diaDaLojaDoEstoque(exec, tenantId, unidadeId, agora);
  const dia = diaDoCalendario(informada);
  return dia && dia <= hoje ? dia : hoje;
}
