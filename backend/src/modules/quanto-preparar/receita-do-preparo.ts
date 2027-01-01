import type { CanalDaFicha } from '../../common/embalagem-da-ficha';
import { type EstruturaDasFichas, quantoVaiNoPrato } from '../fichas/custo-do-prato';
import type { LinhaDoCadastro } from '../lucro-do-prato/custos-dos-pratos';
import type { ProdutosDosCombos } from '../produto/custo-do-combo';

// QUANTO DE CADA ITEM PREPARADO VAI EM CADA PRATO, pela receita de hoje — só conta, sem banco.
//
// O item preparado entra no prato de dois jeitos. Ligado como INSUMO (a linha da ficha aponta para ele, ou o produto o vende como veio), ele
// sai do estoque a cada venda, e o que saiu já está nos movimentos. Ligado como RECEITA (a linha de outra ficha, ou o próprio produto, aponta
// para a ficha que o produz), quem sai do estoque são os ingredientes dela, e do preparado não fica movimento nenhum: o que saiu dele é a
// venda de cada prato vezes o que a receita manda pôr. A quantidade é a de `quantoVaiNoPrato`, a mesma conta das Fichas técnicas; aqui só se troca, na cópia da
// estrutura, a linha da sub-receita pela do item.

export type ItemPreparado = { itemId: string; fichaId: string };
type Estrutura = Pick<EstruturaDasFichas, 'fichas' | 'ings' | 'fichaDoItem' | 'mesmaEmbalagem'>;

/** Os preparados que uma receita ou um produto usa pela ficha: a conta deles sai da venda, e não do movimento. Num item, uma régua só. */
export function usadosComoReceita(e: Pick<Estrutura, 'ings'>, itens: readonly ItemPreparado[], cadastro: readonly Pick<LinhaDoCadastro, 'fichaId'>[]): Set<string> {
  const usadas = new Set([...e.ings.map((i) => i.subFichaId), ...cadastro.map((l) => l.fichaId)].filter(Boolean));
  return new Set(itens.filter((i) => usadas.has(i.fichaId)).map((i) => i.itemId));
}

/** Quanto do item vai em uma unidade do que se faz com ela, na unidade do item, também quando ele entra pela receita. */
export function quantoVaiDoItem(e: Estrutura, item: ItemPreparado, canal: CanalDaFicha = 'balcao'): (feito: { fichaId: string | null; itemId: string | null; fator: number }) => number {
  const fichaDoItem = new Map(e.fichaDoItem);
  // O próprio item conta como ele mesmo: aberto na receita dele, viraria os ingredientes.
  fichaDoItem.delete(item.itemId);
  const ings = e.ings.map((i) => (i.subFichaId === item.fichaId ? { ...i, subFichaId: null, itemId: item.itemId } : i));
  const daFicha = quantoVaiNoPrato({ ...e, ings, fichaDoItem }, item.itemId, canal);
  // O produto feito pela própria ficha do item é o item: `fator` porções dela.
  return (feito) => (feito.fichaId === item.fichaId ? Math.max(0, feito.fator) : daFicha(feito));
}

export type ComoFoiVendido = 'balcao' | 'delivery';
export type VendaDoPrato = { dia: string; produtoId: string; variacaoId: string | null; como: ComoFoiVendido; quantidade: number };

/** Quanto do item sai a cada unidade vendida de um prato: o produto, a variação dele ou o combo, que é a soma dos produtos dele. */
export function porPratoVendido(e: Estrutura, item: ItemPreparado, cadastro: readonly LinhaDoCadastro[], combos: ProdutosDosCombos): (v: Pick<VendaDoPrato, 'produtoId' | 'variacaoId' | 'como'>) => number {
  const linhas = new Map(cadastro.map((l) => [l.id, l]));
  const daFicha = { balcao: quantoVaiDoItem(e, item, 'balcao'), delivery: quantoVaiDoItem(e, item, 'delivery') };
  const guardados = new Map<string, number>();
  const doProduto = (id: string, como: ComoFoiVendido, dentro: readonly string[]): number => {
    const l = linhas.get(id);
    if (!l || dentro.includes(id)) return 0;
    if (!l.combo) return daFicha[como](l);
    return (combos.get(l.produtoId) ?? []).reduce((s, p) => s + p.quantidade * doProduto(p.produtoId, como, [...dentro, id]), 0);
  };
  return ({ produtoId, variacaoId, como }) => {
    // A variação que saiu do cadastro vale como o produto dela.
    const id = variacaoId && linhas.has(`${produtoId}:${variacaoId}`) ? `${produtoId}:${variacaoId}` : produtoId;
    const chave = `${como}|${id}`;
    let q = guardados.get(chave);
    if (q === undefined) guardados.set(chave, (q = doProduto(id, como, [])));
    return q;
  };
}

/** O que saiu do item em cada dia, pela venda de cada prato. O dia em que nenhum prato dele saiu não aparece. */
export function saidasPelaVenda(vendas: readonly VendaDoPrato[], porVenda: (v: VendaDoPrato) => number): Map<string, number> {
  const dias = new Map<string, number>();
  for (const v of vendas) {
    const q = v.quantidade * porVenda(v);
    if (q > 0) dias.set(v.dia, (dias.get(v.dia) ?? 0) + q);
  }
  // 12 algarismos: a soma de décimos não deixa ruído no número que a pessoa lê.
  for (const [dia, q] of dias) dias.set(dia, Number(q.toPrecision(12)));
  return dias;
}

export type QuemUsa = { nome: string; quanto: number };
type PratoAVenda = { nome: string; fichaId: string | null; itemId: string | null; fator: number };
/** Os pratos à venda que levam o item, do que leva mais ao que leva menos. O nome fecha a ordem (V168). */
export function pratosQueLevam<T extends PratoAVenda>(e: Estrutura, item: ItemPreparado, pratos: readonly T[]): { prato: T; quanto: number }[] {
  const quanto = quantoVaiDoItem(e, item);
  return pratos
    .map((prato) => ({ prato, quanto: Number(quanto(prato).toPrecision(6)) }))
    .filter((p) => p.quanto > 0)
    .sort((a, b) => b.quanto - a.quanto || (a.prato.nome < b.prato.nome ? -1 : a.prato.nome > b.prato.nome ? 1 : 0));
}
export const quemUsa = (e: Estrutura, item: ItemPreparado, pratos: readonly PratoAVenda[]): QuemUsa[] => pratosQueLevam(e, item, pratos).map(({ prato, quanto }) => ({ nome: prato.nome, quanto }));
