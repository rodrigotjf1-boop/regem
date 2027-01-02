import { emLista, quanto } from '../compras-prontas/quanto-pedir.textos';
import { diaCurto, plural } from '../cozinha/cozinha-textos';
import { ROTULO_DA_SOBRA } from '../desperdicio/motivos';
import { arredondar } from '../quanto-preparar/dias-parecidos';
import { JANELA_DE_REPETIR, type LinhaDoLixo, type Repete } from './o-que-se-repete';

// O QUE SE DIZ DO LIXO, num lugar só: a tela e a conversa dizem a mesma coisa. Fala do item, do dia e do motivo, nunca de uma pessoa (QP-10), e
// separa o que os números mostram ("sobra toda terça") do que o Regem acha ("bastavam 9 kg").

const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const masculino = (s: number): boolean => s === 0 || s === 6;
/** "toda terça", "todo sábado". */
export const todoDia = (s: number): string => `${masculino(s) ? 'todo' : 'toda'} ${SEMANA[s]}`;
/** "na terça", "no sábado". */
export const noDia = (s: number): string => `${masculino(s) ? 'no' : 'na'} ${SEMANA[s]}`;
/** "3 terças", "3 sábados". */
export const nDias = (n: number, s: number): string => `${n} ${SEMANA[s]}${n === 1 ? '' : 's'}`;
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);

/** "Toda terça, 3 seguidas. Sobra do dia." · "5 vezes em 30 dias. Validade." */
export function repeteDito(r: Pick<Repete, 'dias' | 'motivo' | 'toda'>): string {
  const n = r.dias.length;
  return r.toda === null ? `${n} vezes em ${JANELA_DE_REPETIR} dias. ${r.motivo}.` : `${maiuscula(todoDia(r.toda))}, ${n} ${masculino(r.toda) ? 'seguidos' : 'seguidas'}. ${r.motivo}.`;
}
/** A frase do alto da gaveta. */
export function topoDito(l: Pick<LinhaDoLixo, 'repete'>): string {
  const r = l.repete;
  if (!r) return 'Não vi repetição. Continuo olhando.';
  if (r.toda === null) return `${r.dias.length} vezes em ${JANELA_DE_REPETIR} dias, sempre por ${minuscula(r.motivo)}.`;
  return `${r.motivo === ROTULO_DA_SOBRA ? 'Sobra' : `${r.motivo}:`} ${todoDia(r.toda)}, há ${r.dias.length} semanas.`;
}

/** Os motivos que uma quantidade menor resolve. Queimar, derrubar e cancelar não se resolvem fazendo menos. */
export const SE_RESOLVE_FAZENDO_MENOS = new Set([ROTULO_DA_SOBRA, 'Validade', 'Outro', 'Sem motivo']);

export type ParaAchar = {
  repete: Repete | null;
  unidade: string;
  /** A loja faz o item, pela ficha técnica. */
  preparado: boolean;
  /** Quanto a loja fez, em média, nos dias que se repetiram; nulo quando não há ordem de produção neles. */
  fazia: number | null;
  /** É um dos dias da semana em que menos sai. */
  diaFraco: boolean;
};
/** "O que eu acho": a causa provável, sempre dita como opinião. Sem repetição, nada. */
export function oQueAcho({ repete: r, unidade, preparado, fazia, diaFraco }: ParaAchar): string[] {
  if (!r) return [];
  if (r.motivo === 'Validade' && !preparado) return ['Chega mais do que a loja usa até vencer. Duas entregas menores na semana resolvem melhor do que correr para usar.'];
  if (r.motivo === 'Preparo') return [`Queimou ou saiu errado ${r.dias.length} vezes. Vale olhar o ponto da chapa e o tempo no procedimento da cozinha.`];
  if (r.toda === null) return ['Aconteceu em dias diferentes. Ainda não vi um dia certo para mudar a quantidade.'];
  if (!SE_RESOLVE_FAZENDO_MENOS.has(r.motivo)) return [];
  const sobrou = media(r);
  if (preparado && fazia !== null && sobrou !== null && fazia > sobrou)
    return [`A loja faz ${quanto(fazia, unidade)} ${todoDia(r.toda)}${diaFraco ? ', e é um dos dias em que menos sai' : ''}. Pela conta, ${noDia(r.toda)}, bastavam ${quanto(arredondar(fazia - sobrou, unidade), unidade)}.`];
  if (preparado) return [`Vai para o lixo ${todoDia(r.toda)}. Ainda não sei quanto a loja faz nesse dia: falta a ordem de produção dele.`];
  return [`Vai para o lixo ${todoDia(r.toda)}. Vale comprar ou separar menos para esse dia.`];
}
/** Quanto foi por vez, em média; nula quando alguma anotação ficou sem a quantidade. */
export function media(r: Pick<Repete, 'dias'>): number | null {
  return r.dias.some((d) => d.quanto === null) ? null : r.dias.reduce((s, d) => s + d.quanto!, 0) / r.dias.length;
}

/** "Fazer 4 kg a menos nas próximas 3 terças: 04/06, 11/06 e 18/06." */
export const mudancaDita = (menos: number, unidade: string, diaSemana: number, datas: readonly string[]): string =>
  `Fazer ${quanto(menos, unidade)} a menos ${masculino(diaSemana) ? 'nos próximos' : 'nas próximas'} ${nDias(datas.length, diaSemana)}: ${emLista(datas.map(diaCurto))}.`;

/** "hoje", "amanhã", "em 2 dias". */
export const venceDito = (faltam: number): string => (faltam === 0 ? 'Vence hoje' : faltam === 1 ? 'Vence amanhã' : `Vence em ${faltam} dias`);
/** "Loja Norte: 4 dias sem nenhuma anotação. Isso não quer dizer que não teve lixo." */
export const semRegistroDito = (dias: number, loja: string | null): string =>
  `${loja ? `${loja}: ` : ''}${plural(dias, 'dia', 'dias')} sem nenhuma anotação. Isso não quer dizer que não teve lixo.`;
