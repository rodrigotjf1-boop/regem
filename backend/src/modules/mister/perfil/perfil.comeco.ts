import type { NivelDoMister } from '../mister-agente.regras';
import { areasDe, type Area } from '../mister-areas';
import { JEITO_DE_FALAR, type LinhaConferida } from './perfil.regras';

// AS TRÊS PERGUNTAS DO PRIMEIRO DIA (fase PV2b): uma por vez, na tela ou na conversa, e qualquer uma se pula. Funções puras.

/** `hora`: a que horas ele pode falar (o ajuste mora em "Quando ele pode falar"). `preocupa`: uma área. `mostra`: de tudo, ou só o que pede decisão. */
export const COMECO = ['hora', 'preocupa', 'mostra'] as const;
export type PerguntaDoComeco = (typeof COMECO)[number];
export type Comeco = Partial<Record<PerguntaDoComeco, 'respondeu' | 'pulou'>>;

export function lerComeco(v: unknown): Comeco {
  const o = (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  return Object.fromEntries(COMECO.flatMap((p) => (o[p] === 'respondeu' || o[p] === 'pulou' ? [[p, o[p]]] : []))) as Comeco;
}
export const faltaNoComeco = (c: Comeco): PerguntaDoComeco | null => COMECO.find((p) => !c[p]) ?? null;
/** Em que ponto das três ela está: quem tem horário de ficar quieto já respondeu à primeira, e quem já disse alguma coisa sem passar por elas não volta. */
export function ondeEstaNoComeco(guardado: Comeco, tem: { quieto: boolean; ditas: boolean }): { faltam: PerguntaDoComeco[]; feitas: number } {
  const c: Comeco = { ...guardado, ...(tem.quieto ? { hora: 'respondeu' as const } : {}) };
  return { faltam: Object.keys(guardado).length || !tem.ditas ? COMECO.filter((x) => !c[x]) : [], feitas: COMECO.filter((x) => c[x]).length };
}

export const MOSTRA = { tudo: 'No começo, mostrar um pouco de tudo.', decisao: 'No começo, só o que pede a minha decisão.' } as const;
export const PREOCUPA = 'É o que mais me preocupa hoje.';

/** O que a resposta grava: uma linha da pessoa, só a marca de que respondeu (a hora mora no ajuste dela), ou a de que pulou. Nulo: resposta que não existe. */
export function linhaDoComeco(pergunta: PerguntaDoComeco, resposta: unknown, nivel: NivelDoMister): { como: 'respondeu' | 'pulou'; linha: LinhaConferida | null } | null {
  if (resposta === 'pular') return { como: 'pulou', linha: null };
  if (pergunta === 'hora') return resposta === 'respondi' ? { como: 'respondeu', linha: null } : null;
  if (pergunta === 'preocupa')
    return (areasDe(nivel) as unknown[]).includes(resposta) ? { como: 'respondeu', linha: { assunto: resposta as Area, sobre: 'jeito', ordem: PREOCUPA, limiteCentavos: null } } : null;
  return resposta === 'tudo' || resposta === 'decisao' ? { como: 'respondeu', linha: { assunto: JEITO_DE_FALAR, sobre: 'quantidade', ordem: MOSTRA[resposta], limiteCentavos: null } } : null;
}

const NUMEROS = ['', 'uma', 'duas', 'três'];
/** A linha de "O que mudou" no fim das três. Quem pulou todas não respondeu nada, e nada se escreve. */
export function fimDoComeco(c: Comeco): string | null {
  if (faltaNoComeco(c)) return null;
  const n = COMECO.filter((p) => c[p] === 'respondeu').length;
  return n === COMECO.length ? 'Você respondeu às três perguntas do primeiro dia.' : n ? `Você respondeu a ${NUMEROS[n]} das três perguntas do primeiro dia.` : null;
}
