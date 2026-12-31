import { somarDias } from '../../common/data';
import { ultimoDiaDoMes } from '../conciliacao/conciliacao.regras';

// AS QUEDAS DA INTERNET (LP4). O Regem vê uma coisa só: a hora em que o servidor da loja parou de falar com a nuvem e a hora em que voltou. Isso
// acontece quando a internet cai e também quando o computador desliga. Quem separa as duas é o próprio computador: ao voltar, ele diz há quanto
// tempo está ligado. Se já estava ligado antes da queda, a internet é que faltou. Se ligou depois, não dá para saber, e a queda não entra na
// soma: número que vai à operadora só com o que o Regem viu.

export type ConclusaoDaQueda = 'internet' | 'computador' | 'sem_saber';

/** Um computador que ligou alguns segundos depois do último sinal ainda é o mesmo de antes: o relógio dos dois lados não anda junto. */
const MARGEM_S = 60;
export function conclusaoDaQueda(x: { ultimoSinal: Date; voltouEm: Date; ligadoHaS: number | null }): ConclusaoDaQueda {
  if (x.ligadoHaS === null || !Number.isFinite(x.ligadoHaS) || x.ligadoHaS < 0) return 'sem_saber';
  const ligouEm = x.voltouEm.getTime() - x.ligadoHaS * 1000;
  return ligouEm <= x.ultimoSinal.getTime() + MARGEM_S * 1000 ? 'internet' : 'computador';
}

/** Menos que isto o Regem nem anota: o servidor manda sinal de minuto em minuto, e uma troca de rede passa disso. */
export const MINUTOS_PARA_SER_QUEDA = 10;

export interface Queda {
  caiuEm: Date;
  voltouEm: Date;
}
export const minutosDe = (q: Queda): number => Math.max(0, Math.round((q.voltouEm.getTime() - q.caiuEm.getTime()) / 60_000));
export const minutosDasQuedas = (quedas: readonly Queda[]): number => quedas.reduce((s, q) => s + minutosDe(q), 0);

/** 400 → "6h40"; 120 → "2h"; 45 → "45 min". */
export const horasEscritas = (min: number): string => (min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`);

/** O desconto do mês: o valor da mensalidade pelos minutos sem o serviço (Resolução Anatel 765/2023). */
export const descontoDaInternet = (mensalCentavos: number, minutos: number, mes: string): number =>
  Math.round((mensalCentavos * minutos) / (Number(ultimoDiaDoMes(mes).slice(8, 10)) * 1440));

/** A fidelidade: 60 dias antes de ela acabar ainda dá para pedir proposta com calma. */
export const AVISO_DA_FIDELIDADE_DIAS = 60;
export const avisarDaFidelidade = (ate: string): string => somarDias(ate, -AVISO_DA_FIDELIDADE_DIAS);
export const fidelidadeAcabando = (ate: string, hoje: string): boolean => hoje >= avisarDaFidelidade(ate) && hoje <= ate;
