import type { TextoInteiro } from '../manutencao-nuvem/mister/na-conversa';
import { ONDE_FICA } from '../manutencao-nuvem/mister/na-conversa';
import { osPedidos } from '../manutencao-nuvem/mister/orcamento-na-conversa';
import type { PreviaDoOrcamento } from '../manutencao-nuvem/orcamentos/orcamentos-envio.service';
import { ehDoOrcamento, type PropostaDoOrcamento } from '../manutencao-nuvem/orcamentos/proposta-do-orcamento';
import { pedeEsteEnviar } from './mister-compras';

// "ENVIAR 9": O PEDIDO DE ORÇAMENTO DA MANUTENÇÃO NA CONVERSA COM O MISTER (fase M4; MT-6). Regras puras; quem faz é o `MisterOrcamentosService`.
//
//  • MANDA QUEM DIGITA. O Mister mostra a mensagem inteira, para quem vai e o que digitar. Botão, "pode mandar", áudio e texto encaminhado não mandam.
//  • O NÚMERO É UM SÓ para todas as mensagens da empresa, e as compras numeram na mesma fila: aqui só se responde pelo que é da manutenção.
//  • A PROPOSTA ANDA EM DUAS FASES: `botao` = mostrada, esperando a frase; `pin` = a frase já foi digitada, falta o PIN de aprovação.

/** Quanto tempo a mensagem mostrada espera a frase, e a página espera o PIN. */
export const PRAZO_DA_FRASE_MIN = 120;
export const PRAZO_DO_PIN_MIN = 30;

// ─── O que a pessoa digita ─────────────────────────────────────────────────────────────────────────────────────

/**
 * O último pedido do Mister para digitar este "enviar" é de um orçamento da manutenção? A frase responde ao último, e a conferência fiscal também a usa
 * ("enviar 6" = seis produtos): o meu sempre diz "pedido de orçamento". Sem cópia de nenhum, não se adivinha.
 */
export function fuiEuQuePedi(doMaisNovo: readonly string[], numeros: readonly number[]): boolean {
  const ultimo = doMaisNovo.find((t) => pedeEsteEnviar(t, numeros));
  return ultimo !== undefined && /\bpedidos? de orçamento\b/i.test(ultimo);
}

// ─── O que a IA recebe ─────────────────────────────────────────────────────────────────────────────────────────

/** `nota`: o que ela precisa dizer junto. */
export const orcamentoMostrado = ({ mensagens }: Pick<PreviaDoOrcamento, 'mensagens'>, nota: string | null): Record<string, unknown> => ({
  mostrada: true,
  numeros: mensagens.map((m) => m.numero),
  para: mensagens.map((m) => m.fornecedor.nome),
  ...(nota ? { nota } : {}),
  siga: 'A mensagem vai logo abaixo da sua resposta, com o texto, para quem vai e o que digitar. Diga em uma frase curta que ela está pronta para conferir. Não copie o texto, não escreva a frase de mandar e não diga que mandou.',
});

// ─── As frases ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Quem repete a frase de mandar diz também "pedido de orçamento": é por aí que o "enviar 9" seguinte volta para cá. */
export const TEXTOS_DO_ORCAMENTO = {
  mudou: 'Mudou desde que eu mostrei. Confira como está agora:',
  confira: 'Confira a mensagem inteira antes:',
  // Estas duas não trazem "enviar" com número: senão viravam o último pedido, no lugar da mensagem que a pessoa viu.
  misturados: 'Estes números são de mensagens diferentes: uma parte é das compras, e a outra é de um pedido de orçamento da manutenção. Cada uma vai sozinha: digite "enviar" e só o número de uma delas. Nada foi mandado.',
  deVarios: 'Estes números são de pedidos de orçamento diferentes, e cada um vai sozinho: digite "enviar" e os números de um só. Nada foi mandado.',
  digite: (frase: string): string => `Botão não manda pedido de orçamento. Para mandar, digite "${frase}" aqui na conversa.`,
  semPin: (frase: string): string => `Falta criar o seu PIN de aprovação, em Mister › Pessoas. Depois, digite "${frase}" de novo para mandar o pedido de orçamento.`,
  mandando: 'Mandando agora. Já digo no que deu.',
  emAndamento: 'Este pedido de orçamento já está saindo. Já digo no que deu.',
  faltaSoOPin: (hora: string): string => `Falta só o seu PIN: abra o botão que mandei logo acima. Ele vale até ${hora}.`,
  falhou: 'Não deu agora no Regem. Nada foi mandado: tente daqui a pouco, ou pela tela.',
  link: (oQue: string, porqueOPin: string | null, hora: string): string =>
    [`Vou fazer:\n${oQue}`, porqueOPin, `Confirme no Regem com o seu PIN de aprovação. O pedido vale até ${hora}.`].filter(Boolean).join('\n\n'),
  // As de baixo saem depois de "Não deu:".
  indisponivel: 'os orçamentos da manutenção não estão disponíveis agora. Nada foi mandado.',
  soDeQuemPediu: 'isto só vale com a confirmação de quem pediu. Nada foi mandado.',
  mudouOAcesso: 'o seu perfil não cuida mais da manutenção. Nada foi mandado.',
  mudouNoMeio: 'a mensagem mudou depois que você confirmou. Nada foi mandado: peça para eu mostrar de novo.',
  naoConfirmado: `não deu para confirmar se a mensagem saiu. Confira em ${ONDE_FICA} antes de mandar de novo.`,
} as const;

/** Por que o PIN, na mensagem que leva o link: o contato novo, ou mais de uma empresa. */
export const porQueOPin = ({ avisosDoPin }: Pick<PreviaDoOrcamento, 'avisosDoPin'>): string | null => avisosDoPin.join('\n') || null;

/** "para mandar o pedido de orçamento 9": o nome do que venceu sem o PIN. */
export const nomeDoOrcamento = (par: Partial<PropostaDoOrcamento> | null | undefined): string => `para mandar ${par?.numeros?.length ? osPedidos(par.numeros) : 'o pedido de orçamento'}`;

/** Falta o PIN: a página dele. Falta a frase: o cartão de "Para você", que diz onde digitar. Nulo: não é de um orçamento. */
export function apresentacaoDoOrcamento(p: { procedimento: string; parametros?: unknown }, falta: 'frase' | 'pin'): { titulo: string; itens: string[]; detalhe: string; valor: null; botao: string } | null {
  if (!ehDoOrcamento(p.procedimento)) return null;
  const { resumo, frase } = (p.parametros ?? {}) as Partial<PropostaDoOrcamento>;
  const [titulo, ...linhas] = (resumo || 'Mandar o pedido de orçamento.').split('\n');
  const itens = linhas.map((l) => l.replace(/^\s*•\s*/, '').trim()).filter(Boolean);
  const dePe = { itens, valor: null, botao: 'Mandar' };
  if (falta === 'frase') return { ...dePe, titulo, detalhe: `Para mandar, digite "${frase ?? 'enviar'}" na conversa.` };
  return { ...dePe, titulo: titulo.replace(/[.\s]*$/, '?'), detalhe: 'Vai a mensagem que você viu, para o contato do cadastro. O Regem não contrata: quem escolhe e fecha com a empresa é você.' };
}

/** A mensagem mostrada, com a chave: pedida duas vezes na mesma resposta, sai uma vez só. */
export const comAChave = (m: TextoInteiro, itens: readonly { id: string }[]): TextoInteiro & { chave: string } => ({ ...m, chave: `orcamento:${itens.map((i) => i.id).sort().join()}` });
