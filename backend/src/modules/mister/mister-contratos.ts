import { ONDE_FICAM_OS_CONTRATOS } from '../contratos-da-loja/avisos-do-contrato';
import { FALA_DE_UM_RECADO, oRecadoDeNumero, type RecadoMostrado } from '../contratos-da-loja/contratos-na-conversa';
import type { PreviaDoRecado } from '../contratos-da-loja/contratos-recados.service';
import { ehDoRecado, type ItemDoRecado, type PropostaDoRecado } from '../contratos-da-loja/proposta-do-recado';
import type { TextoInteiro } from '../manutencao-nuvem/mister/na-conversa';
import { pedeEsteEnviar } from './mister-compras';

// "ENVIAR 9": O RECADO DE UM CONTRATO NA CONVERSA COM O MISTER (CX5; CX-9). Regras puras; quem faz é o `MisterContratosService`.
//
//  • MANDA QUEM DIGITA. O Mister mostra a mensagem inteira, para quem vai e o que digitar. Botão, "pode mandar", áudio e texto encaminhado não mandam.
//  • O NÚMERO É UM SÓ para todas as mensagens da empresa, e as compras e a manutenção numeram na mesma fila: aqui só se responde pelo "recado nº".
//  • A PROPOSTA ANDA EM DUAS FASES: `botao` = mostrada, esperando a frase; `pin` = a frase já foi digitada, falta o PIN de aprovação.

/** Quanto tempo a mensagem mostrada espera a frase, e a página espera o PIN. */
export const PRAZO_DA_FRASE_MIN = 120;
export const PRAZO_DO_PIN_MIN = 30;

/**
 * O último pedido do Mister para digitar este "enviar" é de um recado dos contratos? A frase responde ao último, e outras partes também a usam: o meu
 * sempre diz "recado nº". Sem cópia de nenhum, não se adivinha. Vários números numa frase só: cada um foi pedido sozinho, e todos por mim.
 */
export function fuiEuQuePedi(doMaisNovo: readonly string[], numeros: readonly number[]): boolean {
  const ultimo = doMaisNovo.find((t) => pedeEsteEnviar(t, numeros));
  if (ultimo !== undefined) return FALA_DE_UM_RECADO.test(ultimo);
  return numeros.length > 1 && numeros.every((n) => fuiEuQuePedi(doMaisNovo, [n]));
}

/** O que a IA recebe: que a mensagem está pronta. O texto vai inteiro na mensagem do Regem. */
export const recadoMostrado = ({ recado: r }: Pick<RecadoMostrado, 'recado'>): Record<string, unknown> => {
  const [m] = r.previa.mensagens;
  return {
    mostrada: true,
    recado: oRecadoDeNumero(m.numero),
    para: m.fornecedor.nome,
    siga: 'A mensagem vai logo abaixo da sua resposta, com o texto, para quem vai e o que digitar. Diga em uma frase curta que ela está pronta para conferir. Não copie o texto, não escreva a frase de mandar e não diga que mandou.',
  };
};

/** Quem repete a frase de mandar diz também "recado nº": é por aí que o "enviar 9" seguinte volta para cá. */
export const TEXTOS_DO_RECADO_DO_CONTRATO = {
  mudou: 'Mudou desde que eu mostrei. Confira como está agora:',
  confira: 'Confira a mensagem inteira antes:',
  // Sem "enviar" com número: senão virava o último pedido, no lugar da mensagem que a pessoa viu.
  umDeCadaVez: 'Cada recado de contrato vai sozinho: digite "enviar" e só o número dele. Nada foi mandado.',
  digite: (numero: number, frase: string): string => `Botão não manda recado. Para mandar o ${oRecadoDeNumero(numero)}, digite "${frase}" aqui na conversa.`,
  semPin: (numero: number, frase: string): string => `Falta criar o seu PIN de aprovação, em Mister › Pessoas. Depois, digite "${frase}" de novo para mandar o ${oRecadoDeNumero(numero)}.`,
  mandando: 'Mandando agora. Já digo no que deu.',
  emAndamento: 'Este recado já está saindo. Já digo no que deu.',
  faltaSoOPin: (hora: string): string => `Falta só o seu PIN: abra o botão que mandei logo acima. Ele vale até ${hora}.`,
  falhou: 'Não deu agora no Regem. Nada foi mandado: tente daqui a pouco, ou pela tela.',
  link: (oQue: string, porqueOPin: string | null, hora: string): string =>
    [`Vou fazer:\n${oQue}`, porqueOPin, `Confirme no Regem com o seu PIN de aprovação. O pedido vale até ${hora}.`].filter(Boolean).join('\n\n'),
  // À IA.
  indisponivelAqui: 'Os contratos da loja ainda não estão disponíveis neste servidor.',
  semAcesso: 'Este perfil não vê os contratos da loja.',
  naoLi: `Não consegui ler agora. Diga isso à pessoa, e que está tudo em ${ONDE_FICAM_OS_CONTRATOS}.`,
  naoPreparei: `Não consegui preparar agora. Diga isso à pessoa: ela também pode fazer na tela, em ${ONDE_FICAM_OS_CONTRATOS}.`,
  // As de baixo saem depois de "Não deu:".
  indisponivel: 'os contratos da loja não estão disponíveis agora. Nada foi mandado.',
  soDeQuemPediu: 'isto só vale com a confirmação de quem pediu. Nada foi mandado.',
  mudouOAcesso: 'o seu perfil não vê mais este contrato. Nada foi mandado.',
  mudouNoMeio: 'a mensagem mudou depois que você confirmou. Nada foi mandado: peça para eu mostrar de novo.',
  naoConfirmado: `não deu para confirmar se a mensagem saiu. Confira em ${ONDE_FICAM_OS_CONTRATOS} antes de mandar de novo.`,
} as const;

/** A MESMA régua das rotas: o presidente e o gerente, cada um com a sua parte. */
export const veOsContratos = (e: { nivel: string }): boolean => e.nivel === 'presidente' || e.nivel === 'gerente';

/** Por que o PIN, na mensagem que leva o link: o contato novo, ou a carta que acaba com um serviço. */
export const porQueOPin = ({ avisosDoPin }: Pick<PreviaDoRecado, 'avisosDoPin'>): string | null => avisosDoPin.join('\n') || null;

/** "para mandar o recado nº 9": o nome do que venceu sem o PIN. */
export const nomeDoRecadoVencido = (par: Partial<PropostaDoRecado> | null | undefined): string => `para mandar o ${par?.numero ? oRecadoDeNumero(par.numero) : 'recado do contrato'}`;

/** Falta o PIN: a página dele. Falta a frase: o cartão de "Para você", que diz onde digitar. Nulo: não é um recado. */
export function apresentacaoDoRecado(p: { procedimento: string; parametros?: unknown }, falta: 'frase' | 'pin'): { titulo: string; itens: string[]; detalhe: string; valor: null; botao: string } | null {
  if (!ehDoRecado(p.procedimento)) return null;
  const { resumo, frase } = (p.parametros ?? {}) as Partial<PropostaDoRecado>;
  const [titulo, ...linhas] = (resumo || 'Mandar o recado do contrato.').split('\n');
  const itens = linhas.map((l) => l.replace(/^\s*•\s*/, '').trim()).filter(Boolean);
  const dePe = { itens, valor: null, botao: 'Mandar' };
  if (falta === 'frase') return { ...dePe, titulo, detalhe: `Para mandar, digite "${frase ?? 'enviar'}" na conversa.` };
  return { ...dePe, titulo: titulo.replace(/[.\s]*$/, '?'), detalhe: 'Vai a mensagem que você viu, para o contato do cadastro. O Regem não assina, não renova e não paga: ele só pede, e quem decide é você.' };
}

/** Na auditoria da empresa fica só onde ver: para quem foi, e de que contrato, é de quem vê o contrato. */
export const NA_AUDITORIA_DO_RECADO = `O que saiu, e o que não saiu, está em ${ONDE_FICAM_OS_CONTRATOS}.`;

/** A mensagem mostrada, com a chave: pedida duas vezes na mesma resposta, sai uma vez só. */
export const comAChave = (m: TextoInteiro, item: Pick<ItemDoRecado, 'id'>): TextoInteiro & { chave: string } => ({ ...m, chave: `recado:${item.id}` });
