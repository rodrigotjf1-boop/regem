// OS MAIS PEDIDOS DA LOJA PARA O ATENDENTE (o dono, 03/12/2026 — a 11ª rodada da avaliação, B4: o atendente chamou um lanche de
// "o mais pedido da casa" sem a busca dizer isso; o dono aprovou dar a ele os mais pedidos de verdade). A conta é a do
// Relatórios › Ranking de produtos (`relatorios.service.ts` › `rankingProdutos`): os itens das comandas das VENDAS QUE CONTAM
// (`common/vendas-que-contam.ts` › `comandasQueContam` — a comanda da loja fechada no período, sem pedido de canal, e a do
// pedido que vale, pela hora em que ele chegou; a do pedido que o canal cancelou fica fora), no relógio da operação, só a loja
// do cardápio, os últimos 30 dias — agrupados pelo PRODUTO, como o ranking, para casar com o cardápio
// (`CardapioService.maisVendidosDoRobo`). Aqui só a parte sem banco: o que entra na lista que o atendente recebe.

/** O período da conta, em dias (o mesmo padrão do Relatórios). */
export const MAIS_PEDIDOS_DIAS = 30;
/** Quantos o atendente recebe. */
export const MAIS_PEDIDOS_QUANTOS = 3;
/** O mínimo vendido no período para entrar: com menos, "o mais pedido" não diz nada (loja nova, produto novo). */
export const MAIS_PEDIDOS_MINIMO = 5;

export type VendidoNoPeriodo = { produtoId: string; qtd: number };

/**
 * Os nomes dos mais pedidos, do primeiro ao terceiro, como o cliente vê no cardápio de agora: só o que está no cardápio e não está
 * esgotado (oferecer o esgotado como "o mais pedido" leva a um pedido que não fecha) e vendeu pelo menos `MAIS_PEDIDOS_MINIMO`
 * no período. Lista vazia = o atendente não tem o dado (e não diz que algo é o mais pedido).
 */
export function maisPedidosDoMenu(menu: any, vendidos: VendidoNoPeriodo[]): string[] {
  const produtos: any[] = Array.isArray(menu?.produtos) ? menu.produtos : [];
  const porId = new Map(produtos.map((p) => [String(p.id), p]));
  const nomes: string[] = [];
  const ordenados = [...(vendidos ?? [])]
    .filter((v) => v && v.produtoId && Number.isFinite(Number(v.qtd)))
    .sort((a, b) => Number(b.qtd) - Number(a.qtd));
  for (const v of ordenados) {
    if (nomes.length >= MAIS_PEDIDOS_QUANTOS) break;
    if (Number(v.qtd) < MAIS_PEDIDOS_MINIMO) break; // em ordem: daqui para baixo, todos abaixo do mínimo
    const p = porId.get(String(v.produtoId));
    if (!p || p.esgotado || !String(p.nome ?? '').trim()) continue;
    if (!nomes.includes(p.nome)) nomes.push(p.nome);
  }
  return nomes;
}

/** O campo que vai na resposta da busca — só quando há o dado. */
export function comMaisPedidos<T extends object>(resposta: T, nomes: string[]): T | (T & { maisPedidos: { periodo: string; produtos: string[] } }) {
  if (!nomes.length) return resposta;
  return { ...resposta, maisPedidos: { periodo: `últimos ${MAIS_PEDIDOS_DIAS} dias`, produtos: nomes } };
}
