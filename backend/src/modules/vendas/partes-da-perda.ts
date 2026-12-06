// AS PARTES DE UM ITEM NA PERDA DO CANCELAMENTO (pedido do dono, 06/12/2026: "o trio [burguer + batata + refri]: tem momentos
// que a perda é somente a batata, o hambúrguer e a bebida podem se aproveitar, ou o hambúrguer foi perdido"). Puro: sem banco.
//
// Cada linha da venda se divide nas partes que a baixa soma (`VendasService.acumularProduto`):
//  · `base`  — o próprio produto: a ficha (com o que foi tirado, "sem cebola") ou o item de revenda; no trio, o lanche;
//  · `combo:<produto_combo_item.id>` — cada componente do combo;
//  · `comp:<comanda_item_complemento.id>` — cada escolha gravada na venda que não é "tirar": a batata, a bebida, o bacon.
// A soma das partes é o consumo da linha (o teste confere). A perda de UMA parte lança só o consumo dela; o resto da linha volta
// ao estoque com o estorno da venda.
//
// A REGRA DO REGISTRADO (V143, ERR-948): a perda parte do que a venda REALMENTE baixou. A parte não tem registro próprio — o que
// está gravado é o da LINHA (mig 536). Então a composição de agora só vale para dividir a linha quando ela reproduz o que a linha
// baixou (o mesmo insumo e a mesma quantidade); se mudou depois da venda, não dá para saber quanto de cada parte saiu: 409, e a
// tela pede para marcar o item inteiro (que continua pelo registrado da linha, como antes).

import { BadRequestException } from '@nestjs/common';
import { quase } from './consumo-registrado';
import type { ParteDaPerda } from './itens-da-perda';

/** Uma parte de um item da venda, com o consumo dela para a quantidade INTEIRA do item. */
export type ParteDoItem = {
  chave: string;
  descricao: string;
  /** Quanto da parte vai em UMA unidade do item (o combo com 3 latas: 3; 2× bacon: 2). */
  porUnidade: number;
  consumo: Map<string, number>;
};

/** Uma parte escolhida, com a quantidade perdida (em unidades do item) e o consumo que sai como desperdício. */
export type PerdaDaParte = { parte: ParteDoItem; qtd: number; consumo: Map<string, number> };

export function somarConsumos(partes: { consumo: Map<string, number> }[]): Map<string, number> {
  const soma = new Map<string, number>();
  for (const p of partes) for (const [insumo, q] of p.consumo) if (q > 0) soma.set(insumo, (soma.get(insumo) ?? 0) + q);
  return soma;
}

/** O mesmo consumo: cada insumo de um ou de outro com a mesma quantidade (zero conta como ausente). */
export function mesmoConsumo(a: Map<string, number>, b: Map<string, number>): boolean {
  const insumos = new Set<string>([...a.keys(), ...b.keys()]);
  for (const insumo of insumos) if (!quase(a.get(insumo) ?? 0, b.get(insumo) ?? 0)) return false;
  return true;
}

/**
 * A divisão da linha que vale para a perda. `registradoDaLinha` = o que a venda baixou para a linha (`null` = a venda não baixou
 * nada: vale a composição de agora, a primeira candidata). `candidatas` = as partes calculadas com cada forma possível da baixa
 * (pedido de canal com a embalagem, só os ingredientes, balcão), a mais provável primeiro — fica a primeira cuja soma reproduz o
 * registrado. `null` = nenhuma reproduz: a composição mudou depois da venda.
 */
export function divisaoQueBateComARegistrada(
  registradoDaLinha: Map<string, number> | null,
  candidatas: ParteDoItem[][],
): ParteDoItem[] | null {
  if (!candidatas.length) return null;
  if (!registradoDaLinha) return candidatas[0];
  return candidatas.find((partes) => mesmoConsumo(somarConsumos(partes), registradoDaLinha)) ?? null;
}

/**
 * A perda das partes escolhidas de UM item: confere cada escolha contra as partes do item (a chave é dele? a quantidade cabe?
 * repetida?) e devolve o consumo de cada uma na quantidade perdida. Escolha errada = 400, com o nome do item.
 */
export function perdaDasPartes(args: {
  descricaoDoItem: string;
  quantidadeDoItem: number;
  partes: ParteDoItem[];
  escolhidas: ParteDaPerda[];
}): PerdaDaParte[] {
  const total = Number(args.quantidadeDoItem) > 0 ? Number(args.quantidadeDoItem) : 1;
  const porChave = new Map(args.partes.map((p) => [p.chave.toLowerCase(), p]));
  const vistas = new Set<string>();
  if (!args.escolhidas.length) throw new BadRequestException(`Marque ao menos uma parte de "${args.descricaoDoItem}".`);
  return args.escolhidas.map((e) => {
    const chave = String(e?.chave ?? '').toLowerCase();
    const parte = porChave.get(chave);
    if (!parte) throw new BadRequestException(`Uma parte marcada não é de "${args.descricaoDoItem}". Abra o pedido de novo.`);
    if (vistas.has(chave)) throw new BadRequestException(`"${parte.descricao}" veio duas vezes na lista da perda.`);
    vistas.add(chave);
    const qtd = e.quantidade == null ? total : Number(e.quantidade);
    if (!Number.isFinite(qtd) || qtd <= 0 || qtd > total)
      throw new BadRequestException(`A quantidade perdida de "${parte.descricao}" vai de 1 a ${total}.`);
    const fracao = qtd / total;
    const consumo = new Map<string, number>();
    for (const [insumo, q] of parte.consumo) if (q * fracao > 0) consumo.set(insumo, q * fracao);
    return { parte, qtd, consumo };
  });
}
