// A CLASSIFICAÇÃO DO IBS/CBS DO PRODUTO (cClassTrib) — a lista que o Regem oferece e a sugestão pela família. Sem importação
// nenhuma de propósito: a tela (`frontend/src/lib/ibscbs-classificacao.ts`) mostra a MESMA sugestão, e o
// `frontend/scripts/check-ibscbs.mjs` transpila os dois arquivos e compara caso a caso (V74, V40).

/**
 * A classificação tributária que o Regem oferece ao produto (a lista FECHADA — o resto é 400):
 *   • 200047 (CST 200): a refeição e a bebida não alcoólica preparadas na loja — o regime de bares e restaurantes;
 *   • 000001 (CST 000): a tributação integral — a bebida alcoólica, o industrializado e a revenda pronta.
 * No Simples o percentual é o do Simples nos dois casos (a redução de 40% do restaurante é do regime regular, não entra aqui).
 */
export const CCLASSTRIB_ACEITOS = ['200047', '000001'] as const;
export type CClassTribAceito = (typeof CCLASSTRIB_ACEITOS)[number];

/** O CST é o começo do `cClassTrib` (as três primeiras casas). */
export function cstDoCClassTrib(c: string): string {
  return String(c).slice(0, 3);
}

/**
 * A sugestão pela família do produto, quando a loja não escolheu (coluna vazia):
 *   1. NCM 2203 a 2208 (cerveja, vinho, fermentados, destilados) → 000001;
 *   2. com ficha técnica (preparado na loja) → 200047;
 *   3. ligado a um item de estoque de revenda, com CSOSN 500 (ST) ou do capítulo 22 (bebidas) → 000001;
 *   4. o resto (a comida da casa) → 200047.
 */
export function sugestaoCClassTrib(p: {
  ncm?: string | null;
  csosn?: string | null;
  fichaId?: string | null;
  itemId?: string | null;
}): CClassTribAceito {
  const ncm = String(p.ncm ?? '').replace(/\D/g, '');
  const pos4 = Number(ncm.slice(0, 4));
  if (ncm.length >= 4 && pos4 >= 2203 && pos4 <= 2208) return '000001';
  if (p.fichaId) return '200047';
  if (p.itemId || String(p.csosn ?? '') === '500' || ncm.startsWith('22')) return '000001';
  return '200047';
}

/** A classificação que vale para o item: a escolhida no produto, senão a sugestão pela família. */
export function cClassTribDoProduto(p: {
  ibscbsCClassTrib?: string | null;
  ncm?: string | null;
  csosn?: string | null;
  fichaId?: string | null;
  itemId?: string | null;
}): string {
  const escolhida = String(p.ibscbsCClassTrib ?? '').trim();
  return escolhida || sugestaoCClassTrib(p);
}
