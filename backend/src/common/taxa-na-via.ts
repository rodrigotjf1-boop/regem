// A TAXA DE SERVIÇO NA CONTA DO CLIENTE (balcão, mesa e totem): o valor separado e a palavra "opcional" ao lado.
//
// Quem cobra os 10% tem de mostrar a taxa à parte e dizer que ela é escolha do cliente — é o que os Procons orientam (Procon-PB:
// "inclusive com a discriminação do valor e a orientação sobre a cobrança ser opcional"). A tela da comanda e a do PDV já diziam
// "(opcional)"; o papel, não: a via saía com "Subtotal" e "TOTAL" com o MESMO número, já com a taxa dentro, e a soma dos itens
// não batia com nenhum dos dois.
//
// A venda grava só o total e o percentual (`comanda.taxa_servico_pct`). Aqui as duas partes voltam dele, pela conta da venda
// (`total-da-venda.ts`): subtotal + taxa = o total cobrado, sempre, no centavo.

import { totalDaVenda } from './total-da-venda';

export type TaxaNaVia = {
  /** O percentual da venda (10 = 10%). */
  pct: number;
  /** O que os itens somam, sem a taxa. */
  subtotal: number;
  /** O valor da taxa. */
  valor: number;
  /** O nome dela na conta do cliente: "Taxa de servico 10% (opcional)". */
  rotulo: string;
};

/** "10" → "10%"; "12.5" → "12,5%". */
const percentual = (pct: number) => `${pct.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;

/**
 * A taxa de serviço que está dentro do total da venda, ou `null` quando a venda não tem taxa. Os itens da via fecham com a conta
 * da venda quando são os mesmos dela; quando não fecham (linha que a via não traz, preço mudado por fora), a taxa sai do próprio
 * total, pelo percentual — a soma das duas linhas nunca passa nem falta do que o cliente pagou.
 */
export function taxaNaVia(
  total: number | string | null | undefined,
  taxaServicoPct: number | string | null | undefined,
  itens: { precoUnitario?: number | string | null; quantidade?: number | string | null }[] | null | undefined,
): TaxaNaVia | null {
  const pct = Number(taxaServicoPct);
  const totalCentavos = Math.round(Number(total) * 100);
  if (!(pct > 0) || !(totalCentavos > 0)) return null;
  const conta = totalDaVenda(
    (itens ?? []).map((it) => ({ precoUnitario: it.precoUnitario, quantidade: it.quantidade })),
    pct,
  );
  const servicoCentavos =
    conta.totalCentavos === totalCentavos ? conta.servicoCentavos : totalCentavos - Math.round(totalCentavos / (1 + pct / 100));
  if (servicoCentavos <= 0) return null;
  return {
    pct,
    subtotal: (totalCentavos - servicoCentavos) / 100,
    valor: servicoCentavos / 100,
    // Sem acento, como as outras linhas de valor da via ("Taxa de servico" do pedido de canal, na nota fiscal).
    rotulo: `Taxa de servico ${percentual(pct)} (opcional)`,
  };
}
