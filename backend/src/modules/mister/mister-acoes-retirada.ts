import type { RetiradaParaAnotar } from '../caixa-90-dias/caixa-na-conversa';
import { ONDE_FICAM_AS_RETIRADAS } from '../caixa-90-dias/listas-da-conversa';

// "QUE RETIRADA É ESTA?" (CX5; CX-9): a única coisa do caixa dos próximos dias que a conversa grava, a anotação do que foi uma saída que o banco já mostrou.
// Regras puras; quem lê o extrato e grava é o `MisterPrevisaoDoCaixaService`, pelo serviço da tela.
//
//  • Só o presidente, e só depois do botão. O valor e o dia são os do extrato, e quem diz o que foi e de quem é a pessoa.
//  • Nenhum dinheiro se move: anotar não paga, não devolve e não desconta nada.

export const ACAO_DA_RETIRADA = 'anotar_retirada' as const;
export const ACOES_DA_RETIRADA = [ACAO_DA_RETIRADA] as const;
export type AcaoDaRetirada = typeof ACAO_DA_RETIRADA;
export const ehAcaoDaRetirada = (a: unknown): a is AcaoDaRetirada => a === ACAO_DA_RETIRADA;

/** O dinheiro da empresa inteira: a mesma régua do saldo e da folha informados pela conversa. */
export const DEFINICOES_DA_RETIRADA = {
  anotar_retirada: { id: ACAO_DA_RETIRADA, nivel: 'botao', permissao: 'financeiro', prazoMin: 60, nome: 'anotar o que foi uma retirada de sócio', pedeVerValores: true, soPresidente: true },
} as const;
/** Até 20 letras: é o que cabe no botão do WhatsApp. */
export const BOTOES_DA_RETIRADA = { autorizar: 'Anotar', naoAgora: 'Corrigir' } as const;

export interface ParametrosDaRetirada { acao: AcaoDaRetirada }
/** O que a pessoa disse se confere com o extrato, no serviço. Aqui não vai adiante nada do que veio: na proposta só entra o já conferido. */
export const conferirRetirada = (): { parametros: ParametrosDaRetirada; resumo: string } => ({ parametros: { acao: ACAO_DA_RETIRADA }, resumo: '' });

export const TEXTOS_DA_RETIRADA = {
  soPresidente: 'As retiradas dos sócios e o caixa dos próximos dias são só do presidente.',
  pedeOPin: 'Para ver e anotar uma retirada, confirme antes o seu PIN: o link vai logo depois desta resposta.',
  indisponivel: 'O caixa dos próximos dias ainda não está disponível neste servidor.',
  naoLi: `Não consegui ler o caixa agora. Diga isso à pessoa, e que ele está em Financeiro › Contas a pagar.`,
  naoPreparei: `Não consegui preparar agora. Diga isso à pessoa: ela também pode anotar na tela, em ${ONDE_FICAM_AS_RETIRADAS}.`,
  semBotao: `Pela conexão por QR Code, o WhatsApp não tem os botões. A retirada se anota na tela, em ${ONDE_FICAM_AS_RETIRADAS}.`,
  noPlano: 'a anotação de uma retirada vai num pedido à parte, com os botões dela. Proponha os outros passos sem ela.',
  siga: `Avise em uma frase que a anotação chega logo abaixo para conferir, com os botões "${BOTOES_DA_RETIRADA.autorizar}" e "${BOTOES_DA_RETIRADA.naoAgora}", e não repita o que ela traz. Nada fica anotado antes do toque: não diga que anotou.`,
  comecou: 'Anotando agora…',
  recusada: 'Certo, não anotei nada. Me diga de quem é a retirada e o que ela foi.',
  // As de baixo saem depois de "Não deu:".
  desligado: 'o caixa dos próximos dias não está disponível agora. Nada foi anotado.',
  venceu: 'este pedido não tem mais a retirada. Nada foi anotado: peça de novo.',
  falhou: `algo falhou no meio. Confira em ${ONDE_FICAM_AS_RETIRADAS} antes de pedir de novo.`,
} as const;

/** O que a mensagem mostrou é o que a proposta guarda, e só isso é gravado (V125). */
export interface PropostaDaRetirada { parametros: Record<string, unknown>; resumo: string; alvo: string }
export const retiradaPreparada = (r: { retirada: RetiradaParaAnotar; titulo: string; linhas: string[] }): PropostaDaRetirada => ({
  parametros: { acao: ACAO_DA_RETIRADA, titulo: r.titulo, linhas: r.linhas, retirada: r.retirada },
  resumo: [r.titulo, ...r.linhas].join('\n'),
  alvo: r.retirada.id,
});
/** A mensagem com os botões. */
export const perguntaDaRetirada = (resumo: string, prazoMin: number): string => `${resumo}\n\nAnoto assim? A pergunta vale por ${prazoMin === 60 ? '1 hora' : `${prazoMin} minutos`}.`;

/** O cartão de Mister › Para você. */
export function apresentacaoDaRetirada(p: { procedimento: string; parametros?: unknown }): { titulo: string; itens: string[]; detalhe: null; valor: null; botao: string } | null {
  const d = (p.parametros ?? {}) as { titulo?: unknown; linhas?: unknown };
  if (!ehAcaoDaRetirada(p.procedimento) || !d.titulo || !Array.isArray(d.linhas)) return null;
  return { titulo: String(d.titulo).replace(/[.\s]*$/, '?'), itens: d.linhas.map(String), detalhe: null, valor: null, botao: BOTOES_DA_RETIRADA.autorizar };
}

/** Na auditoria da empresa fica só onde ver: o valor e o nome do sócio são da tela do presidente. */
export const NA_AUDITORIA_DA_RETIRADA = `O que foi anotado está em ${ONDE_FICAM_AS_RETIRADAS}.`;
