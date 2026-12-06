// O produto de saída de uma ordem de produção ("Insumo de saída (entra no estoque)") e a ficha escolhida — EST-R1-52 da auditoria
// do Estoque: na gaveta Nova ordem, escolher a ficha do pesto punha o "Pesto pronto" como saída; trocar para a ficha do molho de
// tomate mantinha o pesto, e a ordem de 3 kg de molho dava entrada de 3 kg de "Pesto pronto".
//
// A régua é a do servidor (`ProducaoService.exigirSaidaDaFicha`, V74): o produto feito por OUTRA ficha (o cadastro do produto no
// estoque — `fichaId`, que a lista `/estoque/itens` só devolve com a ficha viva) não serve; o produto sem ficha ligada e o feito
// por esta ficha servem. O servidor recusa (400 `SAIDA_DE_OUTRA_FICHA`) o que a tela deixasse passar.

/** O que a gaveta sabe de cada produto do estoque. */
export type ItemDeSaida = { id: string; nome?: string; fichaId?: string | null };

/** Este produto pode receber a entrada da produção desta ficha? */
export function saidaServeParaFicha(item: ItemDeSaida | null | undefined, fichaId: string): boolean {
  if (!item) return false;
  return !item.fichaId || item.fichaId === fichaId;
}

/** Os produtos que a lista do "Insumo de saída" oferece para a ficha (sem ficha escolhida, todos). */
export function saidasDaFicha<T extends ItemDeSaida>(itens: T[], fichaId: string): T[] {
  return fichaId ? itens.filter((x) => saidaServeParaFicha(x, fichaId)) : itens;
}

/**
 * O "Insumo de saída" depois de trocar a ficha:
 *  • a escolha EXPLÍCITA do gestor fica, se ainda serve para a ficha nova (inclusive "nenhum");
 *  • senão, o único produto feito pela ficha nova (o cadastro do produto no estoque);
 *  • senão, vazio — e `saiu` diz qual produto deixou de valer, para a gaveta pedir uma nova escolha.
 * O produto posto pela ficha anterior (não escolhido pelo gestor) nunca passa para a ficha nova.
 */
export function saidaAoTrocarFicha(p: {
  fichaId: string;
  saidaAtual: string;
  escolhidaPeloGestor: boolean;
  itens: ItemDeSaida[];
}): { itemSaidaId: string; escolhidaPeloGestor: boolean; saiu: ItemDeSaida | null } {
  const atual = p.saidaAtual ? p.itens.find((x) => x.id === p.saidaAtual) ?? null : null;
  if (p.escolhidaPeloGestor && (!p.saidaAtual || !p.fichaId || saidaServeParaFicha(atual, p.fichaId)))
    return { itemSaidaId: p.saidaAtual, escolhidaPeloGestor: true, saiu: null };
  const feitos = p.fichaId ? p.itens.filter((x) => x.fichaId === p.fichaId) : [];
  const itemSaidaId = feitos.length === 1 ? feitos[0].id : '';
  const saiu = p.saidaAtual && itemSaidaId !== p.saidaAtual ? atual ?? { id: p.saidaAtual } : null;
  return { itemSaidaId, escolhidaPeloGestor: false, saiu };
}
