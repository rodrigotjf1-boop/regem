// A BEBIDA ALCOÓLICA NO CARDÁPIO DIGITAL (AP-12; protótipo `mockups/regem-lojas-nos-aplicativos.html`, "Bebida pela internet"). Quem decide é o
// servidor, no menu e de novo no fechamento: aqui só se diz antes, para o cliente não descobrir no fim. Funções puras, sem React.

export type ItemSoParaRetirar = { key: string; nome: string };

type DaSacola = { key: string; produtoId?: string | null; nome?: string | null };
type DoMenu = { id?: string; bebidaAlcoolica?: { soRetirada?: boolean } | null };

/** O que está na sacola e, nesta loja, só sai para retirar. Vazio na loja que não escolheu isso, e na mesa. */
export function soParaRetirar(sacola: readonly DaSacola[], produtos: readonly DoMenu[]): ItemSoParaRetirar[] {
  const presos = new Set(produtos.filter((p) => p?.bebidaAlcoolica?.soRetirada === true).map((p) => p.id));
  return presos.size ? sacola.filter((i) => !!i.produtoId && presos.has(i.produtoId)).map((i) => ({ key: i.key, nome: String(i.nome ?? '').trim() || 'Bebida' })) : [];
}

const juntar = (l: readonly string[]) => (l.length <= 1 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);

export const TITULO_SO_PARA_RETIRAR = 'Bebida alcoólica é só para retirar na loja';
export const FALTA_SO_PARA_RETIRAR = 'A bebida alcoólica é só para retirar';
export const textoSoParaRetirar = (itens: readonly ItemSoParaRetirar[]): string => `${juntar([...new Set(itens.map((i) => i.nome))])}: na entrega não vai. Na retirada, traga um documento com foto.`;
