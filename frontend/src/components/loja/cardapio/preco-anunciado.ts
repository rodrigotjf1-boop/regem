// O PREÇO QUE A TELA DO PRODUTO ANUNCIA (auditoria de Promoções R1b, PROMO-R1-33) — o mesmo que a sacola e o servidor cobram.
//
// Com variação, o servidor cobra o preço DA VARIAÇÃO (a promoção do produto não vale nela). A tela mostrava "de R$ 30 por
// R$ 20" no topo mesmo depois de escolher a única variação, de R$ 35 — e a sacola levava R$ 35. Agora: a variação escolhida
// mostra o preço dela; sem escolha, o menor preço entre as variações (a escolha é obrigatória); nos dois casos, sem "de".
// Sem variação, o preço e o "de" que o servidor manda (a promoção que vale). A regra do servidor é `precoAnunciado`
// (`backend/src/common/preco-promocional.ts`).

export type PrecoNaTela = { precoVenda: number; precoDe: number | null };

export function precoNaTela(sel: any, variacao?: any): PrecoNaTela {
  if (variacao) return { precoVenda: Number(variacao.precoVenda) || 0, precoDe: null };
  const precos = (Array.isArray(sel?.variacoes) ? sel.variacoes : [])
    .map((v: any) => Number(v?.precoVenda))
    .filter((n: number) => Number.isFinite(n) && n >= 0);
  if (precos.length) return { precoVenda: Math.min(...precos), precoDe: null };
  const de = sel?.precoDe != null && Number.isFinite(Number(sel.precoDe)) ? Number(sel.precoDe) : null;
  return { precoVenda: Number(sel?.precoVenda) || 0, precoDe: de };
}
