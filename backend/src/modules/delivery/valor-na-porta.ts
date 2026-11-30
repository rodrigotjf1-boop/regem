// O QUE O CLIENTE DEVE NA PORTA — revisão do cardápio e delivery de 25/11/2026 (CAR-C-03, CAR-C-04, CAR-D-04).
//
// O total do pedido (`pedido_externo.total`) já é o que o cliente paga: os itens, mais o frete, menos o desconto. Desse total sai o que
// ele já pagou ANTES — a parcela pré-paga que o canal informa (`pedido_externo.pagamentos[].prepago`, mig 241: na Anota Aí, R$ 30 de
// Pix antecipado e R$ 20 em dinheiro na entrega). O resto é o que o entregador (ou o balcão) recebe e o que a gaveta tem de esperar.
// Tudo em CENTAVOS inteiros. A tela tem a mesma conta em `frontend/src/lib/valor-na-porta.ts`.

type Parcela = { valor?: unknown; prepago?: unknown; sinal?: unknown; rotulo?: unknown; troco?: unknown };

/** O sinal gravado no próprio pedido (`pedido_externo.sinal_valor` / `sinal_status`), nos dois formatos de nome. */
export type SinalDoPedido = { sinalValor?: unknown; sinalStatus?: unknown; sinal_valor?: unknown; sinal_status?: unknown } | null | undefined;

/**
 * As parcelas do pedido RECONCILIADAS com o sinal confirmado nele (FIN-R1-01, retestado na rodada 4). O checkout ANTIGO gravava a
 * encomenda com sinal como UMA parcela pré-paga do total inteiro (a forma ficava "online" só por causa do sinal): na porta,
 * "total − pré-pago" dava R$ 0 — a tela não pedia os R$ 70 do resto e o caixa fechava com R$ 100 online e nada na gaveta.
 * Formato antigo = há sinal no pedido, nenhuma parcela marcada `sinal` e TODAS pré-pagas. Aí valem as parcelas do formato novo
 * (`parcelasDoCheckout`): o sinal PAGO como pré-pago e o resto na porta, na forma de antes; sinal não pago = nada pré-pago.
 * `null` = o pedido não está no formato antigo (as parcelas valem como estão).
 */
export function parcelasReconciliadas(total: unknown, pagamentos: unknown, pedido: SinalDoPedido): Parcela[] | null {
  const sinalCent = Math.round((Number(pedido?.sinalValor ?? pedido?.sinal_valor) || 0) * 100);
  const ps = parcelas(pagamentos);
  if (sinalCent <= 0 || !ps.length || ps.some((p) => p?.sinal === true || p?.sinal === 'true')) return null;
  if (!ps.every((p) => p?.prepago === true || p?.prepago === 'true')) return null;
  const totalCent = Math.round((Number(total) || 0) * 100);
  const rotulo = String(ps[0]?.rotulo ?? 'online');
  const pago = String(pedido?.sinalStatus ?? pedido?.sinal_status ?? '') === 'pago';
  if (!pago) return [{ rotulo, valor: totalCent / 100, prepago: false, troco: null }];
  if (sinalCent >= totalCent) return [{ rotulo: 'pix', valor: totalCent / 100, prepago: true, troco: null, sinal: true }];
  return [
    { rotulo: 'pix', valor: sinalCent / 100, prepago: true, troco: null, sinal: true },
    { rotulo, valor: (totalCent - sinalCent) / 100, prepago: false, troco: null },
  ];
}

/** As parcelas que valem para a conta da porta: as reconciliadas (formato antigo com sinal) ou as gravadas. */
function parcelasQueValem(total: unknown, pagamentos: unknown, pedido?: SinalDoPedido): unknown {
  return (pedido && parcelasReconciliadas(total, pagamentos, pedido)) ?? pagamentos;
}

/** As parcelas do canal como vieram (jsonb): lista, texto JSON ou nada. */
function parcelas(pagamentos: unknown): Parcela[] {
  if (Array.isArray(pagamentos)) return pagamentos as Parcela[];
  if (typeof pagamentos === 'string') {
    try {
      const v = JSON.parse(pagamentos);
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Centavos já pagos antes da entrega (as parcelas marcadas como pré-pagas). Com `total` e o `pedido` (o sinal dele), o formato
 * antigo do checkout é reconciliado antes (FIN-R1-01).
 */
export function centavosPrePagos(pagamentos: unknown, total?: unknown, pedido?: SinalDoPedido): number {
  return parcelas(pedido ? parcelasQueValem(total, pagamentos, pedido) : pagamentos)
    .filter((p) => p?.prepago === true || p?.prepago === 'true')
    .reduce((s, p) => s + Math.max(0, Math.round((Number(p?.valor) || 0) * 100)), 0);
}

/** Centavos que o cliente deve na porta: o total menos o pré-pago (nunca negativo). 0 = nada a conferir. */
export function centavosDevidosNaPorta(total: unknown, pagamentos: unknown, pedido?: SinalDoPedido): number {
  const t = Math.round((Number(total) || 0) * 100);
  return Math.max(0, t - centavosPrePagos(pagamentos, total, pedido));
}

/** O pedido está quitado pelas parcelas do canal? Só quando TODAS são pré-pagas (a ordem das parcelas não muda nada — CAR-D-04). */
export function todasPrePagas(pagamentos: unknown): boolean {
  const ps = parcelas(pagamentos).filter((p) => (Number(p?.valor) || 0) > 0);
  return ps.length > 0 && ps.every((p) => p?.prepago === true || p?.prepago === 'true');
}

/** "R$ 1.234,56" a partir de centavos (para a frase de recusa). */
export function reaisDeCentavos(c: number): string {
  return (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
