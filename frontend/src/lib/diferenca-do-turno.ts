// A DIFERENÇA DO TURNO na tela de Turnos (FIN-R1-15 da auditoria do Financeiro, 28/11/2026). O fechamento grava o detalhe
// por forma (`esperadoPorForma` e `diferencaPorForma`, jsonb) e, nas colunas antigas, só o DINHEIRO da gaveta. A tela
// classificava pela coluna antiga: faltar R$ 5 no cartão com a gaveta certa entrava em "Bateu". Aqui a diferença, o
// esperado e o contado são os de TODAS as formas, em centavos (o mockup: a falta só no débito é diferença negativa). O
// turno antigo, que não guardou o detalhe, usa as colunas antigas.

export type TurnoFechado = {
  diferenca?: unknown;
  valorEsperado?: unknown;
  valorInformado?: unknown;
  esperadoPorForma?: unknown;
  diferencaPorForma?: unknown;
};

const centavos = (v: unknown) => Math.round(Number(v || 0) * 100);

/** Soma em centavos um mapa por forma; `null` quando o turno não guardou o detalhe. */
function somaPorForma(m: unknown): number | null {
  if (!m || typeof m !== 'object') return null;
  const valores = Object.values(m as Record<string, unknown>);
  return valores.length ? valores.reduce<number>((s, v) => s + centavos(v), 0) : null;
}

/** Contado − esperado do turno, em centavos, somando todas as formas. */
export const diferencaDoTurno = (r: TurnoFechado): number => somaPorForma(r.diferencaPorForma) ?? centavos(r.diferenca);

/** O esperado do turno em centavos (todas as formas, com a abertura no dinheiro). */
export const esperadoDoTurno = (r: TurnoFechado): number => somaPorForma(r.esperadoPorForma) ?? centavos(r.valorEsperado);

/**
 * O contado do turno em centavos: o esperado + a diferença de cada forma CONTADA. A forma não conferida (a diferença `null`,
 * em branco no fechamento — frente do caixa, 22/12/2026) não entra: somar o esperado dela inflava o contado com um dinheiro
 * que ninguém contou.
 */
export function contadoDoTurno(r: TurnoFechado): number {
  const esp = r.esperadoPorForma && typeof r.esperadoPorForma === 'object' ? (r.esperadoPorForma as Record<string, unknown>) : null;
  const dif = r.diferencaPorForma && typeof r.diferencaPorForma === 'object' ? (r.diferencaPorForma as Record<string, unknown>) : null;
  if (!esp || !dif || !Object.keys(dif).length) return centavos(r.valorInformado);
  return Object.entries(dif)
    .filter(([, d]) => d !== null && d !== undefined)
    .reduce<number>((s, [f, d]) => s + centavos(esp[f]) + centavos(d), 0);
}

/**
 * As formas que ficaram SEM CONTAR no fechamento (a diferença `null`), em ordem alfabética. O fechamento de antes de
 * 22/12/2026 gravava o branco como zero: nele a lista sai vazia.
 */
export const formasNaoConferidas = (r: TurnoFechado): string[] =>
  Object.entries((r.diferencaPorForma as Record<string, unknown> | null) ?? {})
    .filter(([, v]) => v === null)
    .map(([f]) => f)
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));

/**
 * O esperado das formas CONTADAS em centavos: é contra ele que o contado se compara — na mesma linha, Contado − Esperado =
 * Diferença (revisão da frente do caixa, 22/12/2026: a lista e o CSV mostravam o esperado de TODAS as formas ao lado do contado
 * só das contadas, e quem somava achava −R$ 199 onde a diferença era +R$ 375 — a mesma leitura errada que abriu a frente). É a
 * régua do papel e da tela de resultado (`esperadoContado`). O turno sem o detalhe por forma (ou o de antes, sem forma em
 * branco) fica com o esperado inteiro.
 */
export function esperadoContadoDoTurno(r: TurnoFechado): number {
  const esp = r.esperadoPorForma && typeof r.esperadoPorForma === 'object' ? (r.esperadoPorForma as Record<string, unknown>) : null;
  const dif = r.diferencaPorForma && typeof r.diferencaPorForma === 'object' ? (r.diferencaPorForma as Record<string, unknown>) : null;
  if (!esp || !dif || !Object.keys(dif).length) return esperadoDoTurno(r);
  return Object.entries(dif)
    .filter(([, d]) => d !== null && d !== undefined)
    .reduce<number>((s, [f]) => s + centavos(esp[f]), 0);
}

/** O esperado das formas NÃO CONFERIDAS em centavos — à parte, porque ninguém o contou (0 quando todas foram contadas). */
export function esperadoNaoConferidoDoTurno(r: TurnoFechado): number {
  const esp = r.esperadoPorForma && typeof r.esperadoPorForma === 'object' ? (r.esperadoPorForma as Record<string, unknown>) : {};
  return formasNaoConferidas(r).reduce<number>((s, f) => s + centavos(esp[f]), 0);
}

/** Alguma forma com diferença — mesmo quando as diferenças se compensam no total (dinheiro +5, cartão −5). A não conferida não conta. */
export const temDiferencaNaForma = (r: TurnoFechado): boolean =>
  Object.values((r.diferencaPorForma as Record<string, unknown> | null) ?? {}).some((v) => v !== null && centavos(v) !== 0);

/**
 * A situação do turno: "bateu" só quando NENHUMA forma tem diferença e todas foram contadas; o total decide entre faltou e
 * sobrou. Sem diferença nas contadas e com alguma forma em branco: "nao-conferido" — nunca "bateu" (o turno fechado sem
 * contar nada dava diferença zero).
 */
export function situacaoDoTurno(r: TurnoFechado): 'bateu' | 'faltou' | 'sobrou' | 'entre-formas' | 'nao-conferido' {
  const d = diferencaDoTurno(r);
  if (d < 0) return 'faltou';
  if (d > 0) return 'sobrou';
  if (temDiferencaNaForma(r)) return 'entre-formas';
  return formasNaoConferidas(r).length ? 'nao-conferido' : 'bateu';
}
