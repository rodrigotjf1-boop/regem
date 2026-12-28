import { sql } from 'drizzle-orm';

/**
 * Quando o banco DESTE servidor da loja nasceu (`sync_state.banco_desde`, gravado pelo sync-daemon antes de qualquer dado chegar —
 * `edge/sync-consultas.mjs › SQL_BANCO_DESDE`). ERR-2060 (27/12/2026): na instalação com banco novo as vendas vêm da nuvem, e a
 * memória do que já saiu no papel, não (`impressao_job` e `impressao_edge_feito` são só da máquina).
 *
 * Null = o banco já existia antes desta marca (a memória dele está inteira), ou a tabela ainda não existe. A falha da leitura sobe:
 * "não li" não vira "sem marca" (V37) — quem chama tenta no próximo ciclo, sem imprimir nada no escuro.
 */
export async function bancoDaLojaDesde(exec: { execute: (q: any) => Promise<any> }): Promise<string | null> {
  let r: any;
  try {
    r = await exec.execute(sql`select valor from sync_state where chave = 'banco_desde'`);
  } catch (e: any) {
    if ((e?.code ?? e?.cause?.code) === '42P01') return null; // o daemon ainda não rodou nesta instalação
    throw e;
  }
  const valor = (r?.rows ?? r)?.[0]?.valor;
  const em = typeof valor === 'string' ? Date.parse(valor) : NaN;
  return Number.isFinite(em) ? new Date(em).toISOString() : null;
}

/**
 * A folga antes do nascimento do banco: a venda fechada na nuvem DURANTE a instalação (o servidor parado leva de 3 a 12 minutos)
 * ainda sai no papel; a de antes disso o servidor anterior já imprimiu, ou passou da hora de imprimir.
 */
export const FOLGA_DO_BANCO_NOVO_MIN = 20;
