// OS AVISOS DAS AUTORIZAÇÕES (AG12, fases SQ1 e SQ3; protótipo `mockups/regem-mister-autorizacoes.html`, "No celular"). O que a volta dos avisos
// precisa saber de cada tipo; quem lê é `aviso.leitura.ts` e `perguntas.leitura.ts`.
//
//  • Só ao presidente: é quem assina. Os que falam de uma assinatura vão só a quem assinou (`dados.para`).
//  • Nenhum é obrigatório: cada um liga e desliga em Mister › Avisos e relatórios, e espera o horário de ficar quieto da pessoa.
//  • Calar um aviso não muda o que vale: a tela "Autorizações" mostra o mesmo, em "O que pede você".

/** Os botões destas mensagens (`toques.ts`) começam assim. */
export const PREFIXO_DAS_AUTORIZACOES = 'aut:';
/** Estes valem também com o Mister parado: a pessoa está segurando ele, e nenhum o faz agir. */
export const seguraOMister = (botaoId: string): boolean => ['parar:', 'desta:'].some((acao) => botaoId.startsWith(`${PREFIXO_DAS_AUTORIZACOES}${acao}`));

/** Na ordem da lista dos ajustes. */
export const TIPOS_DAS_AUTORIZACOES = ['autorizacao_parou', 'autorizacao_vespera', 'autorizacao_acabando', 'autorizacao_pedido', 'autorizacao_oferta', 'autorizacao_recado'] as const;
export type TipoDasAutorizacoes = (typeof TIPOS_DAS_AUTORIZACOES)[number];
export const ehAvisoDasAutorizacoes = (t: unknown): t is TipoDasAutorizacoes => (TIPOS_DAS_AUTORIZACOES as readonly unknown[]).includes(t);

type AvisoGravado = { tipo: string; dados?: { para?: unknown; fase?: unknown } | null };

/** O presidente; e, no que é de quem assinou (ou de quem aprovou aquelas vezes), só essa pessoa. */
export function autorizacoesPodeIrA(a: AvisoGravado, nivel: string | null | undefined, colaboradorId?: string | null): boolean {
  if (!ehAvisoDasAutorizacoes(a.tipo)) return true;
  const para = a.dados?.para;
  return nivel === 'presidente' && (!para || para === colaboradorId);
}

const SEM_RESPOSTA: Readonly<Record<TipoDasAutorizacoes, string>> = {
  autorizacao_parou: 'eu continuo perguntando toda vez',
  autorizacao_vespera: 'eu faço na hora marcada, como você assinou',
  autorizacao_acabando: 'ela acaba na data, e eu volto a perguntar',
  autorizacao_pedido: 'eu continuo perguntando ao gerente',
  autorizacao_oferta: 'eu continuo perguntando toda vez',
  autorizacao_recado: 'nada muda: só vale o registro do Regem',
};
/** O que acontece se ninguém responder, no "Para você". `null` = o aviso não é daqui. */
export function semRespostaDasAutorizacoes(a: AvisoGravado): string | null {
  if (!ehAvisoDasAutorizacoes(a.tipo)) return null;
  // O aviso da véspera não chegou a tempo: aí ele pergunta, e sem resposta não faz.
  return a.tipo === 'autorizacao_vespera' && a.dados?.fase === 'pergunta' ? 'eu não peço, e o plano acaba na data dele' : SEM_RESPOSTA[a.tipo];
}
