import { NAS_TAXAS, type ASSUNTOS_DO_LUCRO } from '../lucro-do-prato/lucro-na-conversa';
import type { PerguntaPronta } from '../lucro-do-prato/taxas/pergunta-na-conversa';
import { ehDaPergunta, type PropostaDaPergunta } from '../lucro-do-prato/taxas/proposta-da-pergunta';
import { minuscula } from '../cozinha/cozinha-contas';
import type { TextoInteiro } from '../manutencao-nuvem/mister/na-conversa';
import { pedeEsteEnviar } from './mister-compras';
import type { ResultadoDaFerramenta } from './mister-ferramentas.service';
import { comMotivo, motivoDoPerfil } from './mister-motivo';

// O LUCRO, AS TAXAS E O CONSUMO NA CONVERSA COM O MISTER (fase LP5): as frases daqui e o "enviar 71" da pergunta à operadora do vale. Regras puras; quem faz é
// o `MisterLucroService`, e as respostas são de `lucro-do-prato/lucro-na-conversa.ts`.
//
//  • MANDA QUEM DIGITA. O Mister mostra a mensagem inteira, para quem vai e o que digitar. Botão, "pode mandar", áudio e texto encaminhado não mandam.
//  • O NÚMERO É UM SÓ para todas as mensagens da empresa: as compras e a manutenção numeram na mesma fila, e aqui só se responde pela pergunta à operadora.
//  • A PROPOSTA ANDA EM DUAS FASES, como a do pedido de orçamento: `botao` = mostrada, esperando a frase; `pin` = a frase já foi digitada, falta o PIN.

export const TEXTOS_DO_LUCRO = {
  indisponivel: 'O lucro de cada prato, as taxas e as contas de consumo ainda não estão disponíveis neste servidor.',
  pinDaSessao: 'Esta parte tem valores da empresa e espera o PIN: o link para confirmar vai logo depois desta resposta. Diga isso em uma frase.',
  soPresidente: 'A pergunta à operadora do vale é só do presidente.',
  taxasDoPresidente: 'As taxas e o desconto no Pix são com o presidente. Diga isso, sem número nenhum.',
  naoLi: 'Não consegui ler esta parte agora. Diga isso à pessoa, sem número nenhum, e que está tudo na tela.',
  naoPreparei: `Não consegui preparar a mensagem agora. Diga isso à pessoa: ela também pode fazer na tela, em ${NAS_TAXAS}.`,
} as const;

/** O que nem o gerente vê: as taxas, a conta do desconto no Pix e a pergunta à operadora. Nulo: esta pessoa pode perguntar. */
export function doPresidente(oQue: (typeof ASSUNTOS_DO_LUCRO)[number] | 'pergunta', nivel: string): ResultadoDaFerramenta | null {
  if (nivel === 'presidente' || oQue === 'pratos' || oQue === 'consumo') return null;
  return comMotivo(oQue === 'pergunta' ? TEXTOS_DO_LUCRO.soPresidente : TEXTOS_DO_LUCRO.taxasDoPresidente, motivoDoPerfil('o presidente'));
}

/** Quem repete a frase de mandar diz também "pergunta à operadora": é por aí que o "enviar 71" seguinte volta para cá. */
export const TEXTOS_DA_PERGUNTA = {
  mudou: 'Mudou desde que eu mostrei. Confira como está agora:',
  confira: 'Confira a mensagem inteira antes:',
  // Estas duas não trazem "enviar" com número: senão viravam o último pedido, no lugar da mensagem que a pessoa viu.
  misturados: 'Estes números são de mensagens diferentes, e a pergunta à operadora do vale vai sozinha: digite "enviar" e só o número dela. Nada foi mandado.',
  deVarias: 'Estes números são de perguntas diferentes, e cada uma vai sozinha: digite "enviar" e o número de uma só. Nada foi mandado.',
  digite: (frase: string): string => `Botão não manda a pergunta à operadora. Para mandar, digite "${frase}" aqui na conversa.`,
  semPin: (frase: string): string => `Falta criar o seu PIN de aprovação, em Mister › Pessoas. Depois, digite "${frase}" de novo para mandar a pergunta à operadora.`,
  mandando: 'Mandando agora. Já digo no que deu.',
  emAndamento: 'Esta pergunta à operadora já está saindo. Já digo no que deu.',
  faltaSoOPin: (hora: string): string => `Falta só o seu PIN: abra o botão que mandei logo acima. Ele vale até ${hora}.`,
  falhou: 'Não deu agora no Regem. Nada foi mandado: tente daqui a pouco, ou pela tela.',
  link: (oQue: string, porqueOPin: string | null, hora: string): string =>
    [`Vou fazer:\n${oQue}`, porqueOPin, `Confirme no Regem com o seu PIN de aprovação. O pedido vale até ${hora}.`].filter(Boolean).join('\n\n'),
  // As de baixo saem depois de "Não deu:".
  indisponivel: 'a pergunta à operadora do vale não está disponível agora. Nada foi mandado.',
  soDeQuemPediu: 'isto só vale com a confirmação de quem pediu. Nada foi mandado.',
  mudouOAcesso: 'só o presidente faz perguntas à operadora do vale. Nada foi mandado.',
  mudouNoMeio: 'a mensagem mudou depois que você confirmou. Nada foi mandado: peça para eu mostrar de novo.',
  naoConfirmado: `não deu para confirmar se a mensagem saiu. Confira em ${NAS_TAXAS} antes de mandar de novo.`,
} as const;

/**
 * O último pedido do Mister para digitar este "enviar" é de uma pergunta à operadora? A frase responde ao último, e a conferência fiscal também a usa
 * ("enviar 6" = seis produtos). Sem cópia de nenhum, não se adivinha.
 */
export function fuiEuQuePedi(doMaisNovo: readonly string[], numeros: readonly number[]): boolean {
  const ultimo = doMaisNovo.find((t) => pedeEsteEnviar(t, numeros));
  return ultimo !== undefined && /\bpergunta à operadora\b/i.test(ultimo);
}

/** O que a IA recebe junto da mensagem mostrada: nem o texto, nem a frase. */
export const perguntaMostrada = ({ operadora, previa }: PerguntaPronta): Record<string, unknown> => ({
  mostrada: true,
  numero: previa.mensagens[0].numero,
  operadora,
  siga: 'A mensagem vai logo abaixo da sua resposta, com o texto, para quem vai e o que digitar. Diga em uma frase curta que ela está pronta para conferir. Não copie o texto, não escreva a frase de mandar e não diga que mandou.',
});

/** "para mandar a pergunta à operadora 71": o nome do que venceu sem o PIN. */
export const nomeDaPergunta = (par: Partial<PropostaDaPergunta> | null | undefined): string => `para mandar a pergunta à operadora${par?.numeros?.length === 1 ? ` ${par.numeros[0]}` : ''}`;

/** Falta o PIN: a página dele. Falta a frase: o cartão de "Para você", que diz onde digitar. Nulo: não é uma pergunta à operadora. */
export function apresentacaoDaPergunta(p: { procedimento: string; parametros?: unknown }, falta: 'frase' | 'pin'): { titulo: string; itens: string[]; detalhe: string; valor: null; botao: string } | null {
  if (!ehDaPergunta(p.procedimento)) return null;
  const { resumo, frase } = (p.parametros ?? {}) as Partial<PropostaDaPergunta>;
  const [titulo, ...linhas] = (resumo || 'Mandar a pergunta à operadora.').split('\n');
  const itens = linhas.map((l) => l.replace(/^\s*•\s*/, '').trim()).filter(Boolean);
  const dePe = { itens, valor: null, botao: 'Mandar' };
  if (falta === 'frase') return { ...dePe, titulo, detalhe: `Para mandar, digite "${frase ?? 'enviar'}" na conversa.` };
  return { ...dePe, titulo: titulo.replace(/[.\s]*$/, '?'), detalhe: 'Vai a mensagem que você viu, para o contato do cadastro. Ela traz os números e pergunta: quem responde é a operadora.' };
}

/** A mensagem mostrada, com a chave: pedida duas vezes na mesma resposta, sai uma vez só. */
export const comAChaveDaPergunta = (m: TextoInteiro, perguntaId: string): TextoInteiro & { chave: string } => ({ ...m, chave: `pergunta:${perguntaId}` });

/** Depois de "Não deu:", a frase da tela começa em minúscula, e diz que nada saiu quando ela mesma não diz. */
export const naoSaiu = (frase: string): string => (/nada foi mandado|não saiu/i.test(frase) ? minuscula(frase) : `${minuscula(frase)} Nada foi mandado.`);
