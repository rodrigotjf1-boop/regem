// O CONSUMO REGISTRADO DA VENDA, por item (EST-R3-02 da auditoria do Estoque, rodada 3). Puro: sem banco.
//
// A perda do cancelamento recalculava o consumo pela composição de AGORA: venda de 2 combos com 3 latas cada; o combo passou a
// ter 4 sucos; o cancelamento com 1 combo perdido devolvia as 6 latas (a saída registrada) e lançava 4 SUCOS como desperdício —
// suco que nunca saiu. Agora a perda sai do que a venda REALMENTE baixou (os movimentos `ref_tipo = 'venda'` da comanda: o insumo
// e a quantidade), rateado entre os itens:
//  · o insumo que a composição de agora ainda usa é dividido na proporção do consumo teórico de cada item;
//  · o insumo que nenhuma composição de agora usa (a ficha ou o combo mudou) vai aos itens cuja composição de agora tem insumo que
//    a venda NÃO baixou (são os que mudaram), pela quantidade de cada um; sem nenhum assim, a todos, pela quantidade;
//  · o insumo da composição de agora que a venda não baixou não entra (não saiu, não se perdeu).
// Sem saída registrada (venda que não baixou: pedido cancelado ainda na cozinha), quem chama usa a composição de agora, como antes.

export type ItemDaVenda = { id: string; quantidade: number; teorico: Map<string, number> };

export function ratearConsumoRegistrado(registrado: Map<string, number>, itens: ItemDaVenda[]): Map<string, Map<string, number>> {
  const fora = new Map<string, Map<string, number>>(itens.map((i) => [i.id, new Map<string, number>()]));
  if (!itens.length) return fora;
  const peso = (i: ItemDaVenda) => (Number(i.quantidade) > 0 ? Number(i.quantidade) : 1);
  const mudaram = itens.filter((i) => [...i.teorico.entries()].some(([insumo, q]) => q > 0 && !registrado.has(insumo)) || i.teorico.size === 0);
  const orfaosVaoPara = mudaram.length ? mudaram : itens;
  const somar = (id: string, insumo: string, q: number) => {
    if (!(q > 0)) return;
    const m = fora.get(id)!;
    m.set(insumo, (m.get(insumo) ?? 0) + q);
  };
  for (const [insumo, total] of registrado) {
    if (!(total > 0)) continue;
    const teoricoTotal = itens.reduce((s, i) => s + (i.teorico.get(insumo) ?? 0), 0);
    if (teoricoTotal > 0) {
      for (const i of itens) somar(i.id, insumo, (total * (i.teorico.get(insumo) ?? 0)) / teoricoTotal);
      continue;
    }
    const pesos = orfaosVaoPara.reduce((s, i) => s + peso(i), 0);
    for (const i of orfaosVaoPara) somar(i.id, insumo, (total * peso(i)) / pesos);
  }
  return fora;
}
