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

/** Folga da comparação de quantidades (frações de quilo, de litro): relativa ao maior número. */
export const quase =(a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * O consumo registrado ATRIBUÍDO a cada item, com a certeza (EST-R3-02, reteste da rodada 4). O rateio proporcional acima erra
 * quando a composição de um item mudou e outro item, que não mudou, usa o mesmo insumo: um combo de 3 latas e UMA lata avulsa
 * (4 latas registradas); o combo passou a ter 4 sucos; a perda só do combo dava as 4 latas à lata avulsa (a única que ainda usa
 * lata) e ZERO ao combo — com "sucesso". Agora:
 *  · um item só: tudo o que a venda baixou é dele (certo);
 *  · os itens ESTÁVEIS (a composição de agora só tem insumo que a venda baixou) ficam com o teórico deles; o que SOBRA de cada
 *    insumo é do item que MUDOU (o que tem insumo que a venda não baixou, ou nada) — certo só quando é UM item que mudou, ou
 *    quando não sobra nada;
 *  · sobra negativa (os estáveis pedem mais do que a venda baixou: alguém mudou a quantidade), ou sobra com nenhum ou com dois
 *    ou mais itens que mudaram: INCERTO — quem chama não atribui a perda de um item sozinho (pede conferência).
 */
export function atribuirConsumoRegistrado(
  registrado: Map<string, number>,
  itens: ItemDaVenda[],
): { porItem: Map<string, Map<string, number>>; certo: boolean } {
  const porItem = new Map<string, Map<string, number>>(itens.map((i) => [i.id, new Map<string, number>()]));
  if (!itens.length) return { porItem, certo: true };
  const positivos = [...registrado].filter(([, q]) => q > 0);
  if (itens.length === 1) {
    for (const [insumo, q] of positivos) porItem.get(itens[0].id)!.set(insumo, q);
    return { porItem, certo: true };
  }
  const usa = (i: ItemDaVenda) => [...i.teorico].filter(([, q]) => q > 0);
  const estavel = (i: ItemDaVenda) => usa(i).length > 0 && usa(i).every(([insumo]) => (registrado.get(insumo) ?? 0) > 0);
  const estaveis = itens.filter(estavel);
  const mudaram = itens.filter((i) => !estavel(i));
  const sobra = new Map<string, number>(positivos);
  for (const i of estaveis)
    for (const [insumo, q] of usa(i)) {
      porItem.get(i.id)!.set(insumo, q);
      sobra.set(insumo, (sobra.get(insumo) ?? 0) - q);
    }
  let certo = true;
  for (const [insumo, q] of sobra) {
    if (quase(q, 0)) continue;
    if (q < 0 || mudaram.length !== 1) {
      certo = false;
      continue;
    }
    porItem.get(mudaram[0].id)!.set(insumo, q);
  }
  return { porItem, certo };
}

/**
 * O consumo GRAVADO POR LINHA no ato da venda (mig 536, EST-R3-02 da auditoria do Estoque, reteste da rodada 5). A atribuição
 * acima ainda adivinha pela composição de AGORA: o kit A (3 latas) e o kit B (1 suco), com as duas composições trocadas depois
 * da venda (A com 1 suco, B com 3 latas), batiam com o total do cupom e a perda só de A lançava 1 suco "certo". Com o registro
 * de cada linha não há o que adivinhar: a perda parte do que a linha levou (V143).
 * `null` = o registro não serve e quem chama usa a regra de antes: alguma linha sem registro (venda de antes da mig 536, ou de
 * uma loja com o pacote antigo), valor que não é número, ou a SOMA das linhas diferente das saídas registradas (o que saiu do
 * estoque manda).
 */
export function consumoGravadoPorLinha(
  registrado: Map<string, number>,
  linhas: { id: string; gravado: unknown }[],
): Map<string, Map<string, number>> | null {
  if (!linhas.length) return null;
  const porItem = new Map<string, Map<string, number>>();
  const soma = new Map<string, number>();
  for (const l of linhas) {
    if (l.gravado == null || typeof l.gravado !== 'object' || Array.isArray(l.gravado)) return null;
    const m = new Map<string, number>();
    for (const [insumo, v] of Object.entries(l.gravado as Record<string, unknown>)) {
      const q = Number(v);
      if (!Number.isFinite(q) || q < 0) return null;
      if (q === 0) continue;
      m.set(insumo, q);
      soma.set(insumo, (soma.get(insumo) ?? 0) + q);
    }
    porItem.set(l.id, m);
  }
  const insumos = new Set<string>([...soma.keys(), ...[...registrado].filter(([, q]) => q > 0).map(([k]) => k)]);
  for (const insumo of insumos) if (!quase(soma.get(insumo) ?? 0, registrado.get(insumo) ?? 0)) return null;
  return porItem;
}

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
