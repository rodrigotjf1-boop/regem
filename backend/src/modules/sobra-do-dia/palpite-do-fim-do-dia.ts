import { VIRADA_DO_DIA } from '../mister/mister-analises';

// O FIM DO DIA — só conta, sem banco (protótipo `mockups/regem-quanto-preparar.html`, QP-9): a hora de perguntar o que sobrou, e o palpite de
// cada item. O dia é o de trabalho: até as 6h da manhã, ainda é o de ontem.

const MINUTOS_DO_DIA = 24 * 60;

/** Seis casas: tira o ruído do binário, também perto do zero. */
const limpa = (x: number): number => Math.round(x * 1e6) / 1e6;

export type DoDia = {
  /** O que as ordens de hoje deram de pronto. */
  preparado: number;
  /** O que saiu pela venda e o que virou outra receita. */
  saiu: number;
  /** O que já foi anotado no Desperdício hoje: não entra de novo. */
  anotado: number;
  doado: number;
};
/** O que deve ter sobrado do que foi preparado hoje. Nunca negativo: o que saiu a mais veio do que já havia. */
export const palpiteDaSobra = (d: DoDia): number => Math.max(0, limpa(d.preparado - d.saiu - d.anotado - d.doado));

// ─── A hora de perguntar ─────────────────────────────────────────────────────

/** A posição de um minuto no dia de trabalho: as 06:00 são o começo, e a 01:00 vem depois das 23:59. */
const noDia = (hora: string): number => (Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5)) - VIRADA_DO_DIA * 60 + MINUTOS_DO_DIA) % MINUTOS_DO_DIA;
const comoHora = (posicao: number): string => {
  const m = (posicao + VIRADA_DO_DIA * 60) % MINUTOS_DO_DIA;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
/** [confirmar com o dono] Quanto antes da última venda de costume, e a hora de quem ainda não tem noites para medir. */
export const MINUTOS_ANTES = 60;
export const HORA_SEM_HISTORICO = '22:00';
const MINIMO_DE_NOITES = 5;
const MAIS_CEDO = '14:00';
const MAIS_TARDE = '03:00';

/**
 * A partir de que horas a tela pergunta: uma hora antes da última venda de costume, pela noite do meio das últimas semanas. Uma noite que
 * foi até tarde não muda a hora das outras.
 */
export function horaDePerguntar(ultimasVendas: readonly string[]): string {
  if (ultimasVendas.length < MINIMO_DE_NOITES) return HORA_SEM_HISTORICO;
  const l = ultimasVendas.map(noDia).sort((a, b) => a - b);
  const meio = l[Math.floor((l.length - 1) / 2)];
  const cinco = Math.floor((meio - MINUTOS_ANTES) / 5) * 5;
  return comoHora(Math.min(noDia(MAIS_TARDE), Math.max(noDia(MAIS_CEDO), cinco)));
}
/** Já é hora? Daí até as 6h, quando o dia vira. */
export const ehHoraDePerguntar = (agora: string, desde: string): boolean => noDia(agora) >= noDia(desde);
/** Já passaram tantos minutos de uma hora, no mesmo dia de trabalho? */
export const jaPassaram = (agora: string, desde: string, minutos: number): boolean => noDia(agora) >= noDia(desde) + minutos;
