// AS PARCELAS DO PEDIDO DO NOSSO CARDÁPIO (`pedido_externo.pagamentos`, mig 241): o que o cliente paga ANTES (online) e o que paga
// na porta. É delas que sai o "a receber" da tela e do caixa (`delivery/valor-na-porta.ts` e a cópia da tela).
//
// FIN-R1-01 (auditoria do Financeiro, 28/11/2026): a encomenda com sinal gravava o total INTEIRO como pré-pago — o checkout marca a
// forma como "online" só por causa do sinal. Na entrega, "total − pré-pago" dava R$ 0: a tela não pedia o resto, e o caixa recebia o
// total na gaveta, sem a entrada online do sinal. Agora o sinal é a parcela pré-paga (o Pix do sinal) e o resto é a parcela da porta,
// na forma que o cliente escolheu. Em centavos.

export type ParcelaDoCheckout = { rotulo: string; valor: number; prepago: boolean; troco: number | null; sinal?: true };

/** O sinal da encomenda em reais, pelo percentual da regra (a mesma conta que grava `sinal_valor`). */
export function valorDoSinal(totalReais: number, pct: number): number {
  return Math.round(totalReais * (pct / 100) * 100) / 100;
}

/**
 * As parcelas do pedido: com sinal menor que o total, duas (o sinal pré-pago + o resto na porta); sem sinal, uma só, pré-paga quando
 * a forma é online (o Pix do pedido inteiro) e na porta quando não é.
 */
export function parcelasDoCheckout(o: {
  forma: string;
  total: number;
  online: boolean;
  troco?: number | null;
  sinal?: number | null;
}): ParcelaDoCheckout[] {
  const totalCent = Math.round(o.total * 100);
  const sinalCent = o.sinal != null ? Math.round(o.sinal * 100) : 0;
  if (sinalCent > 0 && sinalCent < totalCent)
    return [
      { rotulo: 'pix', valor: sinalCent / 100, prepago: true, troco: null, sinal: true },
      { rotulo: o.forma, valor: (totalCent - sinalCent) / 100, prepago: false, troco: o.troco ?? null },
    ];
  return [{ rotulo: o.forma, valor: o.total, prepago: o.online, troco: o.troco ?? null }];
}
