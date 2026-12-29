import { diaDito } from '../cozinha/cozinha-textos';
import type { ToqueNoAviso } from '../manutencao-nuvem/mister/vou-fazer';
import { PREFIXO_DA_PERGUNTA } from './mister-avisos.regras';
import { type DadosDaManutencao, ehAvisoDaManutencaoNaNuvem } from './mister-avisos-manutencao-nuvem';

// OS BOTÕES DOS TRÊS AVISOS DA MANUTENÇÃO NA NUVEM (M4). Funções puras.
//
//  • O QUE SE RESPONDE COM UMA PALAVRA grava no toque: nada parou, não foi luz, ninguém veio. "Vieram" ainda não grava: falta saber se deixaram a
//    cópia da vistoria, porque é dela que a resposta deles conta.
//  • O RESTO SÓ PERGUNTA (`PREFIXO_DA_PERGUNTA`): o toque vira uma mensagem da pessoa, e quem responde é a conversa.
//  • Nenhum botão contrata, abre protocolo, manda mensagem ou decide entre consertar e trocar.

export const PREFIXO_DA_MANUTENCAO = 'mnv:';
type Botao = { id: string; titulo: string };

const GRAVA = {
  nada: 'Nada parou',
  naofoi: 'Não foi luz',
  vieram: 'Vieram',
  ninguem: 'Ninguém veio',
  papel: 'Deixaram o papel',
  sempapel: 'Não deixaram',
} as const;
export type AcaoDaManutencao = keyof typeof GRAVA;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** `mnv:<o que>:<o aviso>`. Nulo = o botão não é daqui. */
export function lerToque(botaoId: string): { acao: AcaoDaManutencao; avisoId: string } | null {
  if (!botaoId.startsWith(PREFIXO_DA_MANUTENCAO)) return null;
  const [acao, avisoId, ...resto] = botaoId.slice(PREFIXO_DA_MANUTENCAO.length).split(':');
  return !resto.length && Object.keys(GRAVA).includes(acao) && UUID.test(avisoId ?? '') ? { acao: acao as AcaoDaManutencao, avisoId } : null;
}

const grava = (acao: AcaoDaManutencao, avisoId: string): Botao => ({ id: `${PREFIXO_DA_MANUTENCAO}${acao}:${avisoId}`, titulo: GRAVA[acao] });
const PERGUNTA = {
  naoLigou: { id: `${PREFIXO_DA_PERGUNTA}um-nao-ligou`, titulo: 'Um não ligou' },
  vieram: { id: `${PREFIXO_DA_PERGUNTA}vieram-olhar`, titulo: 'Vieram' },
  conserto: { id: `${PREFIXO_DA_PERGUNTA}abrir-o-conserto`, titulo: 'Abrir o conserto' },
  texto: { id: `${PREFIXO_DA_PERGUNTA}ver-o-texto`, titulo: 'Ver o texto' },
  orcamentos: { id: `${PREFIXO_DA_PERGUNTA}ver-os-orcamentos`, titulo: 'Ver os orçamentos' },
  outra: { id: `${PREFIXO_DA_PERGUNTA}pedir-a-outra`, titulo: 'Pedir a outra' },
  conta: { id: `${PREFIXO_DA_PERGUNTA}ver-a-conta`, titulo: 'Ver a conta' },
  pedir: { id: `${PREFIXO_DA_PERGUNTA}pedir-orcamentos`, titulo: 'Pedir orçamentos' },
} satisfies Record<string, Botao>;

type DoAviso = Partial<DadosDaManutencao>;
const dadosDe = (a: { dados?: unknown }): DoAviso => (a.dados ?? {}) as DoAviso;

function doCaso(momento: DoAviso['momento'], avisoId: string): Botao[] {
  switch (momento) {
    case 'vistoria':
      return [grava('vieram', avisoId), grava('ninguem', avisoId)];
    // Depois do prazo, "Vieram" pede o dia: é a conversa que pergunta.
    case 'passou':
      return [PERGUNTA.vieram, PERGUNTA.conserto, PERGUNTA.texto];
    case 'pedir':
    case 'sem_resposta':
    case 'negou':
    case 'sem_pagamento':
      return [PERGUNTA.texto];
    default:
      return [];
  }
}

export function botoesDaManutencaoNaNuvem(a: { id: string; tipo: string; dados?: unknown }): Botao[] {
  if (!ehAvisoDaManutencaoNaNuvem(a.tipo)) return [];
  const { que, momento } = dadosDe(a);
  switch (que) {
    case 'queda':
      return [PERGUNTA.naoLigou, grava('nada', a.id), grava('naofoi', a.id)];
    case 'caso':
      return doCaso(momento, a.id);
    case 'chegaram':
      return [PERGUNTA.orcamentos];
    case 'sem_resposta':
      return [PERGUNTA.outra];
    case 'conta':
      return [PERGUNTA.conta, PERGUNTA.pedir];
    default:
      return [];
  }
}

const CONTINUE = 'Continue em Tarefas › Manutenção.';
const soPergunta = (b: { id: string }): boolean => b.id.startsWith(PREFIXO_DA_PERGUNTA);
/**
 * Pela conexão por QR Code o botão vira um número, e "1" chegaria sem dizer de que aviso é: sai sem botão, com o lugar de continuar. Na tela
 * "Para você" só falta o que é pergunta: o texto diz onde continuar, e os que gravam ficam.
 */
export function manutencaoSemPergunta<T extends string | null, B extends { id: string }>(
  a: { tipo: string },
  m: { texto: T; botoes: B[] },
  onde: { semJanela?: boolean; naTela?: boolean },
): { texto: T | string; botoes: B[] } {
  if (!ehAvisoDaManutencaoNaNuvem(a.tipo) || (!onde.semJanela && !onde.naTela)) return m;
  const ficam = onde.semJanela ? [] : m.botoes.filter((b) => !soPergunta(b));
  return ficam.length === m.botoes.length ? m : { texto: [m.texto, CONTINUE].filter(Boolean).join('\n\n'), botoes: ficam };
}

/** O que o toque grava. Nulo = este botão não é deste aviso. */
export function oQueOToqueGrava(acao: AcaoDaManutencao, a: { dados?: unknown }): ToqueNoAviso | null {
  const { que, alvo, momento, data } = dadosDe(a);
  if (typeof alvo !== 'string') return null;
  if (que === 'queda') return acao === 'nada' ? { id: alvo, que, resposta: 'nada_parou' } : acao === 'naofoi' ? { id: alvo, que, resposta: 'nao_foi_luz' } : null;
  const veio = ({ ninguem: 'ninguem', papel: 'com_papel', sempapel: 'sem_papel' } as const)[acao as 'ninguem' | 'papel' | 'sempapel'];
  // O dia é o do aviso, que é o último do prazo: quem toca na manhã seguinte fala de ontem.
  return que === 'caso' && momento === 'vistoria' && data && veio ? { id: alvo, que: 'vistoria', veio, dia: data } : null;
}

/** "Vieram": falta saber da cópia, e o dia que vai ser anotado aparece antes. Nulo = o botão não é deste aviso. */
export function perguntaDaCopia(a: { id: string; dados?: unknown }, hoje: string): { texto: string; botoes: Botao[] } | null {
  const { que, momento, data } = dadosDe(a);
  if (que !== 'caso' || momento !== 'vistoria' || !data) return null;
  return {
    texto: `Eles deixaram uma cópia do que viram? Vou anotar a visita em ${diaDito(data, hoje)}. Se foi em outro dia, me diga quando eles vieram.`,
    botoes: [grava('papel', a.id), grava('sempapel', a.id)],
  };
}
