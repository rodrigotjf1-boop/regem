// AS PARCELAS DO PEDIDO DO NOSSO CARDÁPIO (`pedido_externo.pagamentos`, mig 241): o que o cliente paga ANTES (online) e o que paga
// na porta. É delas que sai o "a receber" da tela e do caixa (`delivery/valor-na-porta.ts` e a cópia da tela).
//
// FIN-R1-01 (auditoria do Financeiro, 28/11/2026): a encomenda com sinal gravava o total INTEIRO como pré-pago — o checkout marca a
// forma como "online" só por causa do sinal. Na entrega, "total − pré-pago" dava R$ 0: a tela não pedia o resto, e o caixa recebia o
// total na gaveta, sem a entrada online do sinal. Agora o sinal é a parcela pré-paga (o Pix do sinal) e o resto é a parcela da porta,
// na forma que o cliente escolheu. Em centavos.

export type ParcelaDoCheckout = { rotulo: string; valor: number; prepago: boolean; troco: number | null; sinal?: true };

/**
 * O sinal da encomenda em reais, pelo percentual da regra (a mesma conta que grava `sinal_valor`, a cobrança e a resposta ao
 * cliente). Em CENTAVOS INTEIROS, com o meio centavo arredondado para cima (FIN-R2-33, auditoria do Financeiro, 29/11/2026):
 * em ponto flutuante, 30% de R$ 40,05 (R$ 12,015) dava R$ 12,01 e 50% de R$ 16,15 (R$ 8,075) dava R$ 8,07 — um centavo a
 * menos que a conta decimal do banco. O percentual vale com até duas casas (33,33%).
 */
export function valorDoSinal(totalReais: number, pct: number): number {
  const totalCent = Math.round((Number(totalReais) || 0) * 100);
  const pontosBase = Math.round((Number(pct) || 0) * 100); // 30% = 3000; 33,33% = 3333
  if (totalCent <= 0 || pontosBase <= 0) return 0;
  return Math.floor((totalCent * pontosBase + 5000) / 10000) / 100;
}

/** O sinal cobre o pedido inteiro (100%)? Em centavos. */
export function sinalCobreOTotal(totalReais: number, sinalReais: number | null | undefined): boolean {
  if (sinalReais == null) return false;
  const sinalCent = Math.round(Number(sinalReais) * 100);
  return sinalCent > 0 && sinalCent >= Math.round((Number(totalReais) || 0) * 100);
}

/**
 * As parcelas do pedido: com sinal menor que o total, duas (o sinal pré-pago + o resto na porta); com sinal de 100%, uma só — o
 * Pix do sinal, pré-pago (FIN-R2-03: antes ia na forma escolhida para o "resto", e o dinheiro inteiro caía na gaveta); sem sinal,
 * uma só, pré-paga quando a forma é online (o Pix do pedido inteiro) e na porta quando não é.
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
  if (sinalCent > 0 && sinalCent >= totalCent) return [{ rotulo: 'pix', valor: totalCent / 100, prepago: true, troco: null, sinal: true }];
  return [{ rotulo: o.forma, valor: o.total, prepago: o.online, troco: o.troco ?? null }];
}
