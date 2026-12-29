// OS ITENS DE UM PEDIDO PARA DIVIDIR A CONTA "POR ITEM" (pedido do dono, 29/12/2026: a janela de receber da retirada com o "Dividir
// conta" do balcão). A soma dos itens nem sempre é o total: em 12 dias da loja, 14 de 103 retiradas do cardápio tinham desconto e 87
// de 168 do Anota AI valiam mais que os itens (o preço do adicional não vem na linha). O que se divide é sempre o total do pedido: o
// desconto sai de cada item na proporção dele, e o que sobra a mais entra na proporção do que cada pessoa consumiu (o `servico` do
// `partesPorItem`). A conta é em centavos, e o centavo do arredondamento fica com os itens de maior resto.

export type ItemParaDividir = { key: string; rotulo: string; valor: number };
type ItemDoPedido = { quantidade?: unknown; total?: unknown; precoUnitario?: unknown };

const cent = (v: unknown): number => Math.max(0, Math.round((Number(v) || 0) * 100));

/** O valor da linha, em centavos: o total que o pedido gravou; sem ele, preço × quantidade. */
const valorDaLinha = (it: ItemDoPedido): number => (it?.total != null ? cent(it.total) : cent((Number(it?.precoUnitario) || 0) * (Number(it?.quantidade ?? 1) || 1)));

/** Sem nenhum item com valor, `itens` vem vazio: não há como dividir por item (por pessoas e por valor continuam). */
export function itensParaDividir<T extends ItemDoPedido>(itens: readonly T[] | null | undefined, total: number, nomeDe: (it: T) => string): { itens: ItemParaDividir[]; servico: number } {
  const lista = Array.isArray(itens) ? itens : [];
  const totalC = cent(total);
  const cheio = lista.map(valorDaLinha);
  const soma = cheio.reduce((a, v) => a + v, 0);
  if (soma <= 0 || totalC <= 0) return { itens: [], servico: 0 };
  let valores = cheio;
  if (soma > totalC) {
    const exato = cheio.map((v) => (v * totalC) / soma);
    valores = exato.map(Math.floor);
    let falta = totalC - valores.reduce((a, v) => a + v, 0);
    const ordem = exato.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (let i = 0; falta > 0; i = (i + 1) % ordem.length, falta--) valores[ordem[i][1]]++;
  }
  return {
    itens: lista.map((it, i) => ({ key: String(i), rotulo: `${Number(it?.quantidade ?? 1) || 1}× ${nomeDe(it)}`, valor: valores[i] / 100 })).filter((it) => it.valor > 0),
    servico: Math.max(0, totalC - soma) / 100,
  };
}
