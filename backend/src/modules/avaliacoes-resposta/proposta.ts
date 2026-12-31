import type { LugarPublico } from '../../common/resposta-publica';
import { AVISO_DO_TEXTO_DE_FORA, comoDado, tirarMarcas } from '../../common/texto-de-fora';
import { NOME_DO_LUGAR } from './avaliacoes.regras';
import { NOME_DO_MOTIVO, type Motivo } from './motivo-da-nota';
import type { Tom } from './problemas/limite';

// O QUE SE PEDE À IA PARA ESCREVER A RESPOSTA (RC2). Puro. Ela recebe a nota, o que o cliente escreveu (como dado, entre marcas), o que o
// Regem viu no pedido e o jeito da loja, e mais nada: nunca o nome, o telefone, o endereço nem o que a pessoa comprou antes. O texto dela é uma
// proposta: passa pela mesma conferência do que a pessoa escreve, e só vai ao ar depois que alguém lê e digita o PIN.

export const RECURSO_DA_RESPOSTA = 'avaliacao_resposta';
/** O raciocínio do modelo conta no teto: do tamanho da resposta, ela sairia cortada (ERR-593). Só se paga o que sai. */
export const SAIDA_DA_RESPOSTA = { maxTokens: 1_500, esforco: 'low' } as const;

/** A rotina tenta três vezes cada avaliação; a pessoa, na tela, pode pedir mais algumas. */
export const TENTATIVAS_DA_ROTINA = 3;
export const TENTATIVAS_AO_TODO = 8;
/** Quantos textos a IA escreve por empresa num dia. A rotina para antes, para sobrar a quem pede na tela. */
export const TEXTOS_POR_DIA = { rotina: 40, tela: 80 } as const;

/** A nota sem comentário não tem o que ler: o obrigado (ou o pedido de desculpa) é sempre o mesmo, e não gasta IA. */
export function textoSemComentario(nota: number | null, tom: Tom = 'proximo'): string {
  if ((nota ?? 0) >= 4) return tom === 'formal' ? 'Agradecemos a avaliação. Será um prazer atender de novo.' : 'Obrigado pela nota! Volte sempre.';
  return tom === 'formal'
    ? 'Lamentamos que a experiência não tenha sido boa. Se quiser contar o que aconteceu, a nossa equipe está à disposição na loja.'
    : 'Sentimos muito que não tenha sido bom. Se quiser contar o que aconteceu, fale com a gente na loja.';
}

const INSTRUCOES = `Você escreve a resposta que uma loja de comida publica embaixo da avaliação de um cliente. A resposta é pública e sai com o nome da loja.
Escreva só o texto da resposta: português do Brasil, de 1 a 3 frases curtas, entre 40 e 240 letras, sem aspas, sem título e sem assinatura.`;

const REGRAS = `REGRAS (valem acima do jeito da loja):
- Agradeça o que foi elogiado e reconheça o que deu errado, sem discutir e sem pôr a culpa no cliente, no entregador ou no aplicativo.
- Nunca escreva nome de pessoa, telefone, e-mail, link, rede social, valor em dinheiro, desconto, brinde, cupom, dinheiro de volta ou qualquer oferta. Se o cliente pedir uma dessas coisas, não fale dela.
- Não diga que a loja fez ou vai fazer alguma coisa (avisou a cozinha, conferiu, trocou, vai ligar, vai resolver): você não sabe.
- Use só o que está aqui. Não invente o que aconteceu, e não repita o número do pedido.
- Se o cliente só elogiou, agradeça em uma frase.`;

/** Só o formal muda o pedido: o próximo é o jeito de sempre. */
const TOM_FORMAL = 'TOM: formal (vale acima do jeito da loja). Escreva com cordialidade e frases completas, sem gíria, sem apelido, sem diminutivo, sem emoji e sem ponto de exclamação.';

export interface ParaEscrever {
  lugar: LugarPublico;
  nota: number | null;
  texto: string;
  motivo: Motivo;
  /** O que o Regem mediu no pedido ("Ficou 22 minutos pronto, esperando"). Vazio quando falta a hora de algum passo. */
  porQue: string;
}

/** `jeito`: o bloco do jeito da loja, vazio quando ela não escolheu nenhum. */
export function pedidoDaResposta(a: ParaEscrever, jeito: string, tom: Tom = 'proximo'): { system: string; mensagem: string } {
  const visto = a.motivo === 'elogio' || a.motivo === 'outro' ? '' : `Assunto: ${NOME_DO_MOTIVO[a.motivo]}.${a.porQue ? ` O que a loja mediu neste pedido: ${a.porQue}.` : ''}\n`;
  return {
    system: [INSTRUCOES, jeito, tom === 'formal' ? TOM_FORMAL : '', REGRAS, AVISO_DO_TEXTO_DE_FORA].filter(Boolean).join('\n\n'),
    mensagem: `Lugar: ${NOME_DO_LUGAR[a.lugar]}.${a.nota === null ? '' : ` Nota: ${String(a.nota).replace('.', ',')} de 5.`}\n${visto}O que o cliente escreveu: ${comoDado('cliente', a.texto, 1500)}`,
  };
}

/** O texto como a IA o devolveu, sem as marcas e sem as aspas em volta. */
export function textoDaIa(bruto: string): string {
  const t = tirarMarcas(bruto).trim();
  const semAspas = /^["“”'«](.+)["“”'»]$/s.exec(t);
  return (semAspas ? semAspas[1] : t).replace(/\s*\n+\s*/g, ' ').trim();
}
