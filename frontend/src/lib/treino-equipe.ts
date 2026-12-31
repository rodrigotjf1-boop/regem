// OS TREINOS NA TELA (fase ST3; protótipo `mockups/regem-salao-e-treino.html`; mig 663, só nuvem, desligado de fábrica). Os tipos do que o
// servidor manda e as frases que a tela junta. O texto da aula, quem recebe, quando ela chega e a situação dela são sempre do servidor. Quem
// errou a pergunta não vem em lugar nenhum: o servidor não grava.
import { algunsNomes } from './curso-e-recados';
import { plural, type FaixaNaTela } from './regras-do-salao';

/** A chave de `/modulos/meus`: só a nuvem a liga, para o presidente e o gerente. */
export const CHAVE_DO_TREINO = 'treino_equipe';

// ─── O que o servidor manda ──────────────────────────────────────────────────

export type SituacaoDaAula = 'pedir' | 'refazer' | 'noar' | 'feita';
export type OrigemDaAula = 'cozinha' | 'documento' | 'guia';
export interface AulaNaLista {
  id: string;
  lojaId: string;
  loja: string;
  nome: string;
  procedimento: string;
  situacao: SituacaoDaAula;
  porQue: string;
  temTexto: boolean;
  escrevendo: boolean;
  feitas: number;
  total: number;
  /** Quem ainda não fez, só depois de mandada. */
  faltam: string[];
}
export interface AbaDosTreinos {
  podeGravar: boolean;
  lojas: { id: string; nome: string; porSemana: number }[];
  aulas: AulaNaLista[];
  /** O erro que se repete e que nenhum procedimento da casa explica: o Regem pede o procedimento, e não inventa a aula. */
  semProcedimento: { lojaId: string; loja: string; erro: string; frase: string }[];
}
export interface TextoDaAula {
  nome: string;
  passos: string[];
  pergunta: string;
  certa: string;
  erradas: string[];
  /** A posição do passo que responde a pergunta. */
  passoCerto: number;
}
export interface AulaNaGaveta extends AulaNaLista {
  podeGravar: boolean;
  versao: number;
  texto: TextoDaAula | null;
  escritaPor: 'ia' | 'pessoa' | null;
  mandada: { em: string; por: string | null } | null;
  /** O que a aula diz e o procedimento de agora não diz. */
  sobrou: string[];
  /** Nulo: o procedimento saiu do ar. */
  deOndeSaiu: { nome: string; origem: OrigemDaAula; versaoDe: string; marca: string; mudou: boolean } | null;
  quem: { id: string; nome: string; funcao: string; situacao: 'fez' | 'refazer' | 'falta'; quando: string; lembrada: boolean }[];
  equipe: { id: string; nome: string; funcao: string; recebe: boolean; jaFez: boolean }[];
  novos: boolean;
}
export interface ProcedimentosDaLoja {
  lojaId: string;
  procedimentos: { origem: OrigemDaAula; id: string; nome: string; aulaId: string | null }[];
}
export interface AjustesDoTreino {
  loja: { id: string; nome: string };
  lojas: { id: string; nome: string }[];
  podeMudar: boolean;
  porSemana: number;
  porErro: number;
  versao: number;
}
/** A aula no celular de quem trabalha: as respostas vêm fora de ordem, sem dizer qual é a certa. */
export interface AulaParaMim {
  id: string;
  loja: string;
  nome: string;
  passos: string[];
  pergunta: string;
  opcoes: string[];
}
export interface AulasParaMim {
  aulas: AulaParaMim[];
}
export interface AulaRespondida extends AulasParaMim {
  certa: boolean;
  frase: string;
}

// ─── As palavras ─────────────────────────────────────────────────────────────

export const DA_AULA: Record<SituacaoDaAula, { tom: 'aviso' | 'info' | 'ok' | 'critico'; rotulo: string }> = {
  pedir: { tom: 'critico', rotulo: 'Esperando você' },
  refazer: { tom: 'aviso', rotulo: 'Mudou, refazer' },
  noar: { tom: 'info', rotulo: 'Falta alguém' },
  feita: { tom: 'ok', rotulo: 'Todos fizeram' },
};
export const SITUACOES_DA_AULA: readonly SituacaoDaAula[] = ['pedir', 'refazer', 'noar', 'feita'];
export const DE_QUEM_RECEBE = { fez: { tom: 'ok', rotulo: 'Fez' }, refazer: { tom: 'aviso', rotulo: 'Refazer' }, falta: { tom: 'neutro', rotulo: 'Falta' } } as const;
/** Onde a casa escreve cada tipo de procedimento. */
export const ONDE_SE_ESCREVE: Record<OrigemDaAula, { nome: string; caminho: string; endereco: string }> = {
  cozinha: { nome: 'Procedimento da cozinha', caminho: 'Checklist & registros › Equipe e procedimentos', endereco: '/docs?aba=equipe' },
  documento: { nome: 'Documento da casa', caminho: 'Checklist & registros › Checklists e documentos', endereco: '/docs' },
  guia: { nome: 'POP ou guia', caminho: 'Checklist & registros › Checklists e documentos › POP & Guias', endereco: '/guias' },
};

export const esperaVoce = (a: Pick<AulaNaLista, 'situacao'>): boolean => a.situacao === 'pedir' || a.situacao === 'refazer';
export const quantosFizeram = (a: Pick<AulaNaLista, 'feitas' | 'total'>): string => `${a.feitas} de ${a.total}`;
/** O que pede a pessoa agora: as aulas que esperam por ela, antes de tudo. */
export const NO_QUADRO_DAS_AULAS = 5;
export const aulasQuePedem = (aba: Pick<AbaDosTreinos, 'aulas'>): AulaNaLista[] => aba.aulas.filter(esperaVoce).slice(0, NO_QUADRO_DAS_AULAS);

/** O alto da gaveta: por que ela existe, o que mudou, ou quem falta. */
export function topoDaAula(a: Pick<AulaNaGaveta, 'situacao' | 'porQue' | 'faltam' | 'deOndeSaiu'>): FaixaNaTela {
  if (!a.deOndeSaiu) return { tom: 'critico', titulo: 'O procedimento saiu do ar', texto: 'A aula não chega a ninguém. Publique o procedimento de novo, ou tire a aula.' };
  if (a.situacao === 'pedir') return { tom: 'info', titulo: 'Por que agora', texto: a.porQue };
  if (a.situacao === 'refazer') return { tom: 'aviso', titulo: 'O procedimento mudou', texto: a.porQue };
  if (a.situacao === 'noar') return { tom: 'info', titulo: `${a.faltam.length === 1 ? 'Falta' : 'Faltam'} ${algunsNomes(a.faltam)}`, texto: a.porQue };
  return { tom: 'ok', titulo: 'Todos fizeram', texto: a.porQue };
}
export const maximoPorSemana = (lojas: AbaDosTreinos['lojas']): string => {
  const quantas = [...new Set(lojas.map((l) => l.porSemana))];
  return quantas.length === 1
    ? `${quantas[0] === 1 ? 'É no máximo' : 'São no máximo'} ${plural(quantas[0], 'aula', 'aulas')} por pessoa, na semana.`
    : `No máximo, por pessoa, na semana: ${lojas.map((l) => `${l.nome}, ${plural(l.porSemana, 'aula', 'aulas')}`).join('; ')}.`;
};

// ─── O texto da aula ─────────────────────────────────────────────────────────

export const LIMITES_DA_AULA = { nome: 60, passo: 160, passos: 5, pergunta: 120, resposta: 60 } as const;
export interface FormularioDaAula {
  nome: string;
  /** Um passo por linha. */
  passos: string;
  pergunta: string;
  certa: string;
  errada1: string;
  errada2: string;
  passoCerto: number;
}
export const formularioDaAula = (t: TextoDaAula | null): FormularioDaAula => ({
  nome: t?.nome ?? '', passos: (t?.passos ?? []).join('\n'), pergunta: t?.pergunta ?? '', certa: t?.certa ?? '', errada1: t?.erradas[0] ?? '', errada2: t?.erradas[1] ?? '', passoCerto: t?.passoCerto ?? 0,
});
export const passosEscritos = (texto: string): string[] =>
  texto
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
/** O que ainda impede de guardar. Nulo: já dá. O servidor confere tudo de novo. */
export function faltaNaAula(f: FormularioDaAula): string | null {
  const passos = passosEscritos(f.passos);
  const comprido = passos.findIndex((p) => p.length > LIMITES_DA_AULA.passo);
  if (f.nome.trim().length < 3) return 'Dê um nome à aula.';
  if (!passos.length) return 'Escreva pelo menos um passo.';
  if (passos.length > LIMITES_DA_AULA.passos) return `São no máximo ${LIMITES_DA_AULA.passos} passos: a aula tem 2 minutos.`;
  if (comprido >= 0) return `O passo ${comprido + 1} passou de ${LIMITES_DA_AULA.passo} letras.`;
  if (f.pergunta.trim().length < 5) return 'Escreva a pergunta.';
  const respostas = [f.certa, f.errada1, f.errada2].map((x) => x.trim().toLowerCase());
  if (respostas.some((x) => !x)) return 'Escreva a resposta certa e as duas erradas.';
  if (new Set(respostas).size < 3) return 'As três respostas precisam ser diferentes.';
  return null;
}
export const corpoDaAula = (f: FormularioDaAula): TextoDaAula => {
  const passos = passosEscritos(f.passos);
  return { nome: f.nome.trim(), passos, pergunta: f.pergunta.trim(), certa: f.certa.trim(), erradas: [f.errada1.trim(), f.errada2.trim()], passoCerto: Math.min(f.passoCerto, Math.max(0, passos.length - 1)) };
};

// ─── Os ajustes ──────────────────────────────────────────────────────────────

const DOS_AJUSTES = ['porSemana', 'porErro'] as const;
export type ValoresDoTreino = Pick<AjustesDoTreino, (typeof DOS_AJUSTES)[number]>;
export const ajustesDoTreinoNaTela = (a: ValoresDoTreino): Record<string, string | boolean> => ({ porSemana: String(a.porSemana), porErro: String(a.porErro) });
/** Só o que mudou vai à porta (V16). As chaves da outra porta ficam de fora. */
export const corpoDoTreino = (valores: Record<string, unknown>, mudaram: readonly string[]): Partial<ValoresDoTreino> =>
  Object.fromEntries(DOS_AJUSTES.filter((k) => mudaram.includes(k)).map((k) => [k, Number(valores[k])]));
