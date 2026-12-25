/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O menor valor que as escolhas OBRIGATÓRIAS somam ao produto ("Monte o seu açaí": o produto custa zero e o preço vem das
 * escolhas): em cada etapa obrigatória, as mais baratas até o mínimo dela. A opção informativa (sem código PDV) não tem preço
 * e não conta. Uma conta só para o cardápio em imagem (`precoDoItem`) e para o cardápio de papel (`cardapio-papel/folha.ts`).
 */
export function minimoDasEscolhas(grupos: unknown): number {
  let minimo = 0;
  for (const g of (Array.isArray(grupos) ? grupos : []) as any[]) {
    const precisa = Math.max(Number(g?.min) || 0, g?.obrigatorio ? 1 : 0);
    if (!precisa) continue;
    const precos = ((Array.isArray(g?.opcoes) ? g.opcoes : []) as any[])
      .filter((o) => !o?.informativa)
      .map((o) => {
        const n = Number(o?.precoDelta);
        return Number.isFinite(n) ? n : 0;
      })
      .sort((a, b) => a - b);
    minimo += precos.slice(0, precisa).reduce((s, n) => s + Math.max(0, n), 0);
  }
  return minimo;
}
