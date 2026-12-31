// O RELÓGIO DA ÁGUA COM A LOJA FECHADA (LP-13). Duas fotos: uma ao fechar e outra ao abrir, antes de usar a água. Se o número andou, correu água sem
// ninguém na loja. Guarda-se só o número, a hora e quem mandou. O número é em centésimos de m³ (1.284,60 m³ = 128460): cada centésimo são 10 litros.

export const LITROS_POR_CENTESIMO = 10;
/** Um relógio de loja marca até 99.999,99 m³. */
export const LEITURA_MAXIMA = 9_999_999;
/** Menos que isso entre as duas fotos não é uma noite; mais que isso, a loja abriu no meio. */
export const HORAS_ENTRE_AS_FOTOS = { menos: 2, mais: 20 } as const;
/** O que a caixa e uma torneira pingando gastam numa noite não é notícia: abaixo disto, a tela diz que quase não correu. */
export const LITROS_QUE_PEDEM = 50;

export interface LeituraDoRelogio {
  centesimos: number;
  em: Date;
}

/** "1284,60", "1.284,6", "1284" → centésimos. Nulo: não é número de relógio. */
export function lerNumeroDoRelogio(v: unknown): number | null {
  const s = String(v ?? '').trim();
  const m = /^(\d{1,3}(?:\.\d{3})+|\d{1,5})(?:,(\d{1,3}))?$/.exec(s);
  if (!m) return null;
  // O relógio pode mostrar três casas: a terceira são litros, e os centésimos bastam para a conta.
  const n = Number(m[1].replace(/\./g, '')) * 100 + Number((m[2] ?? '').padEnd(2, '0').slice(0, 2) || 0);
  return n >= 0 && n <= LEITURA_MAXIMA ? n : null;
}
export const numeroDoRelogio = (centesimos: number): string => (centesimos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export type ProblemaDaLeitura = 'para_tras' | 'cedo' | 'tarde';
/** A segunda foto serve? O relógio não anda para trás, e as duas são da mesma noite. */
export function conferirALeitura(fechou: LeituraDoRelogio, abriu: LeituraDoRelogio): ProblemaDaLeitura | null {
  if (abriu.centesimos < fechou.centesimos) return 'para_tras';
  const horas = (abriu.em.getTime() - fechou.em.getTime()) / 3_600_000;
  return horas < HORAS_ENTRE_AS_FOTOS.menos ? 'cedo' : horas > HORAS_ENTRE_AS_FOTOS.mais ? 'tarde' : null;
}

export type OQueCorreu = 'parado' | 'quase_nada' | 'correu';
export interface AguaDaNoite {
  litros: number;
  oQue: OQueCorreu;
}
export function aguaDaNoite(fechouCentesimos: number, abriuCentesimos: number): AguaDaNoite {
  const litros = (abriuCentesimos - fechouCentesimos) * LITROS_POR_CENTESIMO;
  return { litros, oQue: litros <= 0 ? 'parado' : litros < LITROS_QUE_PEDEM ? 'quase_nada' : 'correu' };
}
