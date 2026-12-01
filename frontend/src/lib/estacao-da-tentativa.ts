/* eslint-disable @typescript-eslint/no-explicit-any */

// "NOVO PC COM IMPRESSORA" — a estação criada numa tentativa que falhou depois do cadastro (o código não saiu) é REUSADA na
// tentativa seguinte, em vez de criar outra com o mesmo nome (IMP-R1-27 da auditoria da Impressão, 28/11/2026).
// Rodada 4 (30/11/2026): a reutilização olhava só o NOME — depois de uma falha na loja A, trocar a loja para B reusava a estação
// de A (o cadastro continuava ligado a A, e o PC de B pareava numa estação da outra filial). Agora a tentativa fica guardada POR
// LOJA: B cria a dela; voltar para A reusa a de A.

/** A chave da loja da tentativa ('' = sem loja, a rede). */
export const lojaDaTentativa = (unidadeId: string | null | undefined): string => unidadeId || '';

/**
 * A estação já criada numa tentativa anterior PARA ESTA LOJA e com este nome, que ainda não está na lista de estações que
 * existiam (não é uma das escolhidas para parear de novo) — ou null (criar uma nova).
 */
export function estacaoDaTentativa(
  criadasPorLoja: Record<string, any>,
  unidadeId: string | null | undefined,
  nome: string,
  existentes: { id: string }[],
): any | null {
  const anterior = criadasPorLoja[lojaDaTentativa(unidadeId)];
  if (!anterior || anterior.nome !== nome.trim()) return null;
  return existentes.some((e) => e.id === anterior.id) ? null : anterior;
}
