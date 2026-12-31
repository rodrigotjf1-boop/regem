import { dataNoFuso, horaNoFuso } from '../../../common/data';
import type { NivelDoMister } from '../mister-agente.regras';
import { areasDe, type Area } from '../mister-areas';
import { comparar, type DestinoDaDecisao } from '../mister-decisao';

// ASSUNTO POR ASSUNTO (fase PV2b): quanto o Mister já conhece do jeito de UMA pessoa em cada área. É conta do código, sem IA, sobre o que ela fez com
// o que ele mandou. Não ter respondido não ensina nada, e por isso não entra em nenhuma conta daqui. Funções puras.

/** Os dias que contam. */
export const CONTA_DIAS = 90;
export const RESPOSTAS_PARA_CONHECER = 3;
/** "Conhecido" pede também que a escolha da IA tenha acertado 4 das últimas 5 com aquela pessoa, naquele assunto. */
export const ULTIMAS_ESCOLHAS = 5;
export const ACERTOS_PARA_CONHECER = 4;
const RESPOSTAS_PARA_A_HORA = 5;
const FAIXA_MIN = 120;
const UM_DIA_MIN = 24 * 60;

/** Uma resposta da pessoa, com o assunto já resolvido. `ref`: o que ela respondeu (o aviso, a proposta, o caso). */
export interface SinalLido {
  area: Area;
  sinal: string;
  ref: string | null;
  em: Date;
}
/** Tudo o que ela fez com UM aviso, numa resposta só: dois toques no mesmo cartão não são duas respostas. */
export interface Resposta {
  area: Area;
  sinais: string[];
  em: Date;
  minutos: number;
  /** 0 = domingo. */
  diaDaSemana: number;
}
const minutosDe = (d: Date): number => {
  const [h, m] = horaNoFuso(d).split(':').map(Number);
  return h * 60 + m;
};
const diaDaSemanaDe = (d: Date): number => new Date(`${dataNoFuso(d)}T00:00:00Z`).getUTCDay();

/** "Voltou a querer" desfaz uma ordem: não é resposta a nada que ele mandou. */
export function respostasDe(lidos: readonly SinalLido[]): Resposta[] {
  const por = new Map<string, Resposta>();
  [...lidos].sort((a, b) => a.em.getTime() - b.em.getTime()).forEach((s, i) => {
    if (s.sinal === 'voltou_a_querer') return;
    const chave = s.ref ? `${s.area}|${s.ref}` : `#${i}`;
    const ja = por.get(chave);
    if (ja) return void (ja.sinais.includes(s.sinal) || ja.sinais.push(s.sinal));
    por.set(chave, { area: s.area, sinais: [s.sinal], em: s.em, minutos: minutosDe(s.em), diaDaSemana: diaDaSemanaDe(s.em) });
  });
  return [...por.values()];
}

export const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'] as const;
export const horaCurta = (min: number): string => `${Math.floor(min / 60)}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`;

/**
 * A hora em que ela costuma responder: metade das respostas (de 5 para cima) na mesma faixa de duas horas, que pode passar da meia-noite. O que ela adiou
 * ou calou não mostra a hora boa. O dia da semana entra quando quase todas caem no mesmo.
 */
export function melhorHora(respostas: readonly Resposta[]): string | null {
  const l = respostas.filter((x) => !x.sinais.includes('adiou') && !x.sinais.includes('calou'));
  if (l.length < RESPOSTAS_PARA_A_HORA) return null;
  let [melhor, inicio]: [Resposta[], number] = [[], 0];
  for (const de of l) {
    const dentro = l.filter((x) => (x.minutos - de.minutos + UM_DIA_MIN) % UM_DIA_MIN < FAIXA_MIN);
    if (dentro.length > melhor.length || (dentro.length === melhor.length && de.minutos < inicio)) [melhor, inicio] = [dentro, de.minutos];
  }
  if (melhor.length * 2 < l.length) return null;
  const passos = melhor.map((x) => (x.minutos - inicio + UM_DIA_MIN) % UM_DIA_MIN).sort((a, b) => a - b);
  const hora = horaCurta((Math.round((inicio + passos[Math.floor((passos.length - 1) / 2)]) / 30) * 30) % UM_DIA_MIN);
  const dia = DIAS.findIndex((_, d) => melhor.filter((x) => x.diaDaSemana === d).length * 3 >= melhor.length * 2);
  return dia >= 0 && melhor.filter((x) => x.diaDaSemana === dia).length >= 4 ? `${DIAS[dia]}, ${hora}` : hora;
}

/** Uma escolha da IA e o que a pessoa fez com aquele aviso. */
export interface EscolhaLida {
  area: Area;
  destino: DestinoDaDecisao;
  sinais: string[];
  em: Date;
}
export interface AssuntoConhecido {
  area: Area;
  respostas: number;
  aceitas: number;
  melhorHora: string | null;
  /** Das últimas escolhas da IA que a pessoa respondeu, quantas acertaram. Nulo: a escolha pela IA está desligada, e não há o que comparar. */
  acertos: { certas: number; de: number } | null;
  conhecido: boolean;
  /** 0, 33, 66 ou 100: a barrinha da tela. */
  progresso: number;
  frase: string;
}

/** Uma linha por área da pessoa, as mais respondidas primeiro. `escolhas` nulo: a escolha pela IA desligada. */
export function assuntoPorAssunto(nivel: NivelDoMister, respostas: readonly Resposta[], escolhas: readonly EscolhaLida[] | null): AssuntoConhecido[] {
  const linhas = areasDe(nivel).map((area): AssuntoConhecido => {
    const dela = respostas.filter((x) => x.area === area);
    const n = dela.length;
    const aceitas = dela.filter((x) => x.sinais.includes('aceitou')).length;
    const comparadas = escolhas
      ?.filter((x) => x.area === area)
      .sort((a, b) => b.em.getTime() - a.em.getTime())
      .map((x) => comparar(x.destino, x.sinais))
      .filter((c) => c !== 'sem_sinal')
      .slice(0, ULTIMAS_ESCOLHAS);
    const acertos = comparadas ? { certas: comparadas.filter((c) => c === 'acertou').length, de: comparadas.length } : null;
    const bastam = n >= RESPOSTAS_PARA_CONHECER;
    const conhecido = bastam && !!acertos && acertos.certas >= ACERTOS_PARA_CONHECER;
    const respondeu = `${n} ${n === 1 ? 'resposta' : 'respostas'}`;
    return {
      area, respostas: n, aceitas, melhorHora: melhorHora(dela), acertos, conhecido,
      progresso: conhecido ? 100 : bastam ? 66 : n ? 33 : 0,
      frase: conhecido ? `${respondeu} · ${aceitas} ${aceitas === 1 ? 'aceita' : 'aceitas'}` : bastam ? `${respondeu} · faltam acertos` : n ? `${n} de ${RESPOSTAS_PARA_CONHECER} respostas` : 'nenhuma resposta ainda',
    };
  });
  return linhas.sort((a, b) => b.respostas - a.respostas);
}
