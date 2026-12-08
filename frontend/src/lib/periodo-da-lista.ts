// O PERÍODO DOS ATALHOS "Últimos N dias" das listas (EST-R1-97 da auditoria do Estoque, rodada 1 de 06/12/2026 — V46).
// "Últimos 7 dias" são SETE datas civis contando hoje: o início é hoje − 6, não hoje − 7. A conta antiga (hoje − N) trazia N + 1
// datas — em 01/01 as vistorias de 25/12 a 01/01 (oito datas) entravam todas, e no relatório de Ordens o atalho de 06/12 incluía
// 29/11 (três ordens onde os sete dias tinham duas). Uma função só para as listas (`ui/lista.tsx`, `consultaDoPeriodo`) e para o
// relatório de Ordens (`ordens/relatorio.tsx`); o dia é o da loja (`hoje-na-loja.ts`), nunca o UTC.
import { diasAtrasNaLoja, hojeNaLoja } from './hoje-na-loja';

/** `{ inicio, fim }` (AAAA-MM-DD, os dois inclusos) dos últimos `dias` dias contando hoje; menos de 1 dia vale como só hoje. */
export function periodoDosUltimosDias(dias: number, agora: Date = new Date()): { inicio: string; fim: string } {
  const n = Math.max(1, Math.trunc(Number(dias)) || 1);
  return { inicio: diasAtrasNaLoja(n - 1, agora), fim: hojeNaLoja(agora) };
}
