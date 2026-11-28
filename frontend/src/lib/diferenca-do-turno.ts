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

/** O contado do turno em centavos (todas as formas). */
export function contadoDoTurno(r: TurnoFechado): number {
  const e = somaPorForma(r.esperadoPorForma);
  const d = somaPorForma(r.diferencaPorForma);
  return e != null && d != null ? e + d : centavos(r.valorInformado);
}

/** Alguma forma com diferença — mesmo quando as diferenças se compensam no total (dinheiro +5, cartão −5). */
export const temDiferencaNaForma = (r: TurnoFechado): boolean =>
  Object.values((r.diferencaPorForma as Record<string, unknown> | null) ?? {}).some((v) => centavos(v) !== 0);

/** A situação do turno: "bateu" só quando NENHUMA forma tem diferença; o total decide entre faltou e sobrou. */
export function situacaoDoTurno(r: TurnoFechado): 'bateu' | 'faltou' | 'sobrou' | 'entre-formas' {
  const d = diferencaDoTurno(r);
  if (d < 0) return 'faltou';
  if (d > 0) return 'sobrou';
  return temDiferencaNaForma(r) ? 'entre-formas' : 'bateu';
}
