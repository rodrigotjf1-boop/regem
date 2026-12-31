import { aCampanhaDeNumero, FALA_DE_UMA_CAMPANHA, ONDE_FICAM_AS_CAMPANHAS, type CampanhaMostrada } from '../campanhas-com-teto/campanhas-na-conversa';
import { ehDaCampanha, type PropostaDaCampanha } from '../campanhas-com-teto/proposta-da-campanha';
import { podeAcessar, type Permissoes } from '../../auth/permissoes';
import { pedeEsteEnviar } from './mister-compras';

// "ENVIAR 1": A CAMPANHA NA CONVERSA COM O MISTER (CV5; CV-5). Regras puras; quem faz é o `MisterCampanhasService`.
//
//  • MANDA QUEM DIGITA, E DEPOIS O PIN. A frase digitada abre a página do PIN com a mensagem inteira, para quantas pessoas, quanto custa e quando sai. Só o
//    PIN marca o envio, e só do que estava escrito ali. Botão, "pode mandar", áudio e texto encaminhado não abrem nada.
//  • O NÚMERO É SÓ DAS CAMPANHAS: as compras, a manutenção e os recados numeram à parte. Aqui só se responde pelo "campanha nº".
//  • Só o presidente. O gerente escreve uma campanha, e ela espera por ele.

/** Quanto tempo a página espera o PIN. */
export const PRAZO_DO_PIN_DA_CAMPANHA_MIN = 30;

/** O último pedido do Mister para digitar este "enviar" é de uma campanha? A frase responde ao último, e outras partes também a usam. */
export function fuiEuQuePediAFrase(doMaisNovo: readonly string[], numeros: readonly number[]): boolean {
  const ultimo = doMaisNovo.find((t) => pedeEsteEnviar(t, numeros));
  if (ultimo !== undefined) return FALA_DE_UMA_CAMPANHA.test(ultimo);
  return numeros.length > 1 && numeros.every((n) => fuiEuQuePediAFrase(doMaisNovo, [n]));
}

/** A campanha inteira, numa mensagem do Regem. Com a chave: pedida duas vezes na mesma resposta, sai uma vez só. */
export const aMensagem = (m: Pick<CampanhaMostrada, 'mensagem' | 'propostaId'>) => ({ ...m.mensagem, chave: `campanha:${m.propostaId}` });

/** O que a IA recebe: que a campanha está logo abaixo, inteira, na mensagem do Regem. */
export const campanhaMostradaAIa = (m: Pick<CampanhaMostrada, 'numero' | 'quantos' | 'sai'>): Record<string, unknown> => ({
  mostrada: true,
  campanha: aCampanhaDeNumero(m.numero),
  pessoas: m.quantos,
  sai: m.sai,
  siga: 'A campanha vai logo abaixo da sua resposta, com o texto, para quantas pessoas e o que digitar. Diga em uma frase curta que ela está pronta para conferir. Não copie o texto, não escreva a frase de mandar e não diga que mandou.',
});

export const TEXTOS_DA_CAMPANHA = {
  // Sem "enviar" com número: senão virava o último pedido, no lugar do que a pessoa viu.
  umaDeCadaVez: 'Uma campanha de cada vez: digite "enviar" e só o número dela. Nada foi mandado.',
  naoAchei: (numero: number): string => `Não achei a ${aCampanhaDeNumero(numero)} esperando por você. Nada foi mandado. Elas estão em ${ONDE_FICAM_AS_CAMPANHAS}.`,
  semPin: (numero: number, frase: string): string => `Falta criar o seu PIN de aprovação, em Mister › Pessoas. Depois, digite "${frase}" de novo para mandar a ${aCampanhaDeNumero(numero)}.`,
  emAndamento: 'Esta campanha já está sendo marcada. Já digo no que deu.',
  falhou: 'Não deu agora no Regem. Nada foi mandado: tente daqui a pouco, ou pela tela.',
  link: (oQue: string, sai: string, hora: string): string => `${oQue}\n\nAgora o seu PIN, nesta página. Depois dele, ela sai ${sai}. O pedido vale até ${hora}.`,
  digite: `Botão não manda campanha. Peça para eu mostrar a campanha, e digite a frase que vier nela.`,
  recusada: `Certo, não mandei. Ela continua esperando em ${ONDE_FICAM_AS_CAMPANHAS}.`,
  // À IA.
  indisponivelAqui: 'As campanhas com teto ainda não estão disponíveis neste servidor.',
  semAcesso: 'Este perfil não vê as campanhas da loja.',
  soPresidente: 'Quem manda uma campanha é o presidente. O gerente pode escrever uma, e ela fica esperando por ele.',
  naoLi: `Não consegui ler agora. Diga isso à pessoa, e que está tudo em ${ONDE_FICAM_AS_CAMPANHAS}.`,
  // As de baixo saem depois de "Não deu:".
  indisponivel: 'as campanhas não estão disponíveis agora. Nada foi mandado.',
  soDeQuemPediu: 'isto só vale com a confirmação de quem pediu. Nada foi mandado.',
  mudouOAcesso: 'o seu perfil não manda mais campanha. Nada foi mandado.',
  mudouNoMeio: 'a campanha mudou depois que você confirmou. Nada foi mandado: peça para eu mostrar de novo.',
  naoConfirmado: `não deu para confirmar se a campanha ficou marcada. Confira em ${ONDE_FICAM_AS_CAMPANHAS} antes de mandar de novo.`,
} as const;

/** A MESMA régua das rotas: o presidente e o gerente, cada um com a sua parte. */
export const veAsCampanhas = (e: { nivel: string; permissoes?: Permissoes | null }): boolean => e.nivel === 'presidente' || (e.nivel === 'gerente' && podeAcessar(e.permissoes ?? null, 'delivery'));

export const nomeDaCampanhaVencida = (par: Partial<PropostaDaCampanha> | null | undefined): string => `para mandar a ${par?.numero ? aCampanhaDeNumero(par.numero) : 'campanha'}`;

/** A página do PIN e o cartão de "Para você". Nulo: não é uma campanha. */
export function apresentacaoDeMandarCampanha(p: { procedimento: string; parametros?: unknown }): { titulo: string; itens: string[]; detalhe: string; valor: null; botao: string } | null {
  if (!ehDaCampanha(p.procedimento)) return null;
  const { resumo } = (p.parametros ?? {}) as Partial<PropostaDaCampanha>;
  const [titulo, ...linhas] = (resumo || 'Mandar a campanha.').split('\n');
  return {
    titulo: titulo.replace(/[.\s]*$/, '?'),
    itens: linhas.map((l) => l.replace(/^\s*•\s*/, '').trim()).filter(Boolean),
    valor: null,
    botao: 'Mandar',
    detalhe: `Vai só a mensagem que está aqui, para no máximo esta quantidade de pessoas, e nunca acima do teto do mês. Até a hora de sair, dá para desistir em ${ONDE_FICAM_AS_CAMPANHAS}.`,
  };
}

/** Na auditoria da empresa fica só onde ver: o custo é do presidente. */
export const NA_AUDITORIA_DA_CAMPANHA = `O que foi marcado está em ${ONDE_FICAM_AS_CAMPANHAS}.`;
