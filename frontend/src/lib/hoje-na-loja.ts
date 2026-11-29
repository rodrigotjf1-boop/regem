// O "HOJE" DA LOJA no navegador (V46, ERR-551). `new Date().toISOString().slice(0, 10)` dá a data em UTC: em Brasília,
// depois das 21h já é o dia SEGUINTE — e a loja funciona de noite. O dia é o do fuso da operação (São Paulo), como o
// `hojeISO()` do servidor; a conta de dias parte do meio-dia em UTC (nenhum fuso vira o dia).

const FUSO_DA_LOJA = 'America/Sao_Paulo';

/** O dia de hoje na loja (AAAA-MM-DD). */
export function hojeNaLoja(agora: Date = new Date()): string {
  // en-CA formata AAAA-MM-DD
  return agora.toLocaleDateString('en-CA', { timeZone: FUSO_DA_LOJA });
}

/** O dia `n` dias antes de hoje na loja (AAAA-MM-DD); `n` negativo = depois. */
export function diasAtrasNaLoja(n: number, agora: Date = new Date()): string {
  return new Date(Date.parse(`${hojeNaLoja(agora)}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Data e hora de um instante NO FUSO DA LOJA ("28/11, 22:30"), seja qual for o relógio do computador. FIN-R2-35 da
 * auditoria de 29/11/2026: Turnos (tela, detalhe e CSV) e o painel do TEF usavam o fuso do PC — num computador em UTC, o
 * turno fechado às 22h30 de 28/11 aparecia "29/11, 01:30". Sem instante, ou inválido: "—".
 */
export function dataHoraNaLoja(
  instante: unknown,
  opcoes: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' },
): string {
  if (instante == null || instante === '') return '—';
  const d = instante instanceof Date ? instante : new Date(String(instante));
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', { ...opcoes, timeZone: FUSO_DA_LOJA });
}
