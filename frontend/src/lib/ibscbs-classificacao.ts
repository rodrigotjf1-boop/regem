// A CLASSIFICAÇÃO DO IBS/CBS DO PRODUTO na tela — a MESMA regra de `backend/src/modules/fiscal/ibscbs-classificacao.ts` (quem
// emite a nota). O `scripts/check-ibscbs.mjs` transpila os dois e compara caso a caso: mudou um, muda o outro (V74, V40).

export const CCLASSTRIB_ACEITOS = ['200047', '000001'] as const;
export type CClassTribAceito = (typeof CCLASSTRIB_ACEITOS)[number];

/** Como cada classificação aparece na tela. */
export const ROTULO_CCLASSTRIB: Record<CClassTribAceito, string> = {
  '200047': '200047 — preparado na loja (bares e restaurantes)',
  '000001': '000001 — tributação integral (alcoólica, industrializado, revenda)',
};

/**
 * A sugestão pela família do produto, quando a loja não escolheu: NCM 2203 a 2208 (alcoólica) → 000001; com ficha técnica →
 * 200047; ligado a item de revenda, CSOSN 500 ou NCM do capítulo 22 → 000001; o resto → 200047.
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
