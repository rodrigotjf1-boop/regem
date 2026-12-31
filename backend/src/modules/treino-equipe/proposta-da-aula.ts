import { AVISO_DO_TEXTO_DE_FORA, semMarcas } from '../../common/texto-de-fora';
import { jsonDaResposta } from '../vencimentos/leitura-do-papel';
import { lerATexto, lerOProcedimento, LIMITES, oQueSobrouNaAula, type TextoDaAula } from './so-do-procedimento';

// O QUE SE PEDE À IA PARA ESCREVER A AULA (fase ST3). Puro. Ela recebe o procedimento que a casa escreveu, como dado e entre marcas, e mais nada:
// nunca o nome de quem vai fazer, a loja ou o erro de ninguém. O texto dela é uma proposta, conferida palavra por palavra contra o mesmo
// procedimento (`so-do-procedimento.ts`): o que ele não diz faz a proposta cair ANTES de o gestor ver.

export const RECURSO_DA_AULA = 'treino_aula';
/** O raciocínio do modelo conta no teto: do tamanho da resposta, ela sairia cortada (ERR-593). Só se paga o que sai. */
export const SAIDA_DA_AULA = { maxTokens: 2_000, esforco: 'low' } as const;
/** Quantas vezes a rotina tenta a mesma aula; quem pede na tela pode tentar mais algumas. */
export const TENTATIVAS = { rotina: 2, tela: 8 } as const;
/** Quantas aulas a IA escreve por empresa num dia. A rotina para antes, para sobrar a quem pede na tela. */
export const AULAS_POR_DIA = { rotina: 6, tela: 20 } as const;

export const FORMATO_DA_AULA = {
  type: 'object', additionalProperties: false, required: ['nome', 'passos', 'pergunta', 'certa', 'erradas', 'passoCerto'],
  properties: {
    nome: { type: 'string' }, passos: { type: 'array', items: { type: 'string' } }, pergunta: { type: 'string' }, certa: { type: 'string' }, erradas: { type: 'array', items: { type: 'string' } },
    passoCerto: { type: 'integer' },
  },
} as const;

const INSTRUCOES = `Você resume um procedimento de um restaurante numa aula de 2 minutos para a equipe, com uma pergunta no fim.
Escreva em português do Brasil, em frases curtas e no imperativo ("Vire uma vez só"), como quem ensina um colega.

REGRAS:
- Use só o que o procedimento diz, com as palavras dele. Não acrescente número, tempo, temperatura, produto, passo, motivo nem conselho que não esteja escrito ali.
- Não mude uma ordem: o que ele diz para nunca fazer continua sendo para nunca fazer.
- nome: o assunto, em até ${LIMITES.nome} letras.
- passos: de 2 a ${LIMITES.passos}, os que mais importam, na ordem do procedimento, cada um com até ${LIMITES.passo} letras.
- pergunta: uma só, com até ${LIMITES.pergunta} letras, sobre algo que um dos passos responde.
- certa: a resposta, com até ${LIMITES.resposta} letras. erradas: duas respostas do mesmo tipo, que uma pessoa distraída daria e que o procedimento desmente. As três são diferentes.
- passoCerto: a posição do passo que responde a pergunta, contada a partir do zero.`;

/** O procedimento entra com as linhas dele: numa linha só, os passos se misturam. */
const emLinhas = (texto: string): string => texto.split('\n').map((l) => semMarcas(l, 1000)).filter(Boolean).join('\n');

export function pedidoDaAula(p: { nome: string; texto: string }, sobrou: readonly string[] = []): { system: string; mensagem: string } {
  const denovo = sobrou.length ? `\n\nNa primeira tentativa você usou o que o procedimento não diz: ${sobrou.map((s) => `"${semMarcas(s, 80)}"`).join(', ')}. Escreva de novo sem isso.` : '';
  return {
    system: `${INSTRUCOES}\n\n${AVISO_DO_TEXTO_DE_FORA}`,
    mensagem: `O procedimento da casa, "${semMarcas(p.nome, 200)}":\n⟦escrito por casa⟧\n${emLinhas(p.texto)}\n⟦fim⟧${denovo}`,
  };
}

/** O que a IA devolveu, já conferido. `sobrou` cheio: ela disse o que o procedimento não diz, e o texto não serve. Nulo: não veio aula. */
export function aulaDaIa(bruto: string, p: { nome: string; texto: string }): { texto: TextoDaAula; sobrou: string[] } | null {
  const lida = lerATexto(jsonDaResposta(bruto));
  if ('recusa' in lida) return null;
  return { texto: lida.texto, sobrou: oQueSobrouNaAula(lida.texto, lerOProcedimento(p.nome, p.texto)) };
}
