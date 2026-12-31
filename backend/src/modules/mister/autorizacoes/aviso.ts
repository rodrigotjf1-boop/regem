// UMA AUTORIZAÇÃO PAROU SOZINHA (AG12; protótipo `mockups/regem-mister-autorizacoes.html`). O que a volta dos avisos precisa saber do tipo; quem lê é
// `aviso.leitura.ts`.
//
//  • Só ao presidente: é quem assina de novo. Uma vez por autorização; ela voltou, ou alguém deu outra no lugar, e o aviso fecha calado.
//  • Não é obrigatório: liga e desliga em Mister › Avisos e relatórios. A tela "Autorizações" mostra a parada do mesmo jeito, em "O que pede você".

export const TIPOS_DAS_AUTORIZACOES = ['autorizacao_parou'] as const;
export type TipoDasAutorizacoes = (typeof TIPOS_DAS_AUTORIZACOES)[number];
export const ehAvisoDasAutorizacoes = (t: unknown): t is TipoDasAutorizacoes => (TIPOS_DAS_AUTORIZACOES as readonly unknown[]).includes(t);
export const autorizacoesPodeIrA = (a: { tipo: string }, nivel: string | null | undefined): boolean => !ehAvisoDasAutorizacoes(a.tipo) || nivel === 'presidente';
/** O que acontece se ninguém responder, no "Para você". `null` = o aviso não é daqui. */
export const semRespostaDasAutorizacoes = (a: { tipo: string }): string | null => (ehAvisoDasAutorizacoes(a.tipo) ? 'eu continuo perguntando toda vez' : null);
