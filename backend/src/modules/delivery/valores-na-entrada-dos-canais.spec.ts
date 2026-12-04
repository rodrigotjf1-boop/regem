/* eslint-disable @typescript-eslint/no-explicit-any */
import { adaptarCardapioWeb, adaptarOpenDelivery, adaptarIfood, adaptarAnotaAi } from './adapters';
import { centavosDevidosNaPorta } from './valor-na-porta';
import { OpenDeliveryPoller } from '../integracoes/open-delivery/open-delivery.poller';

// Auditoria de Integrações, rodada 1 (28/11/2026): o que o canal cobrou tem de ser o que entra no pedido, na comanda e no caixa.
// A comanda e o caixa somam quantidade × unitário de cada linha (`venderExterno`), então o teste confere essa soma em centavos.
const centavosDaVenda = (itens: { quantidade: number; precoUnitario: number }[]) =>
  itens.reduce((s, i) => s + Math.round((Number(i.quantidade) || 1) * Number(i.precoUnitario) * 100), 0);

describe('INT-R1-01 — Cardápio Web: a linha com os adicionais entra inteira', () => {
  it('dois hambúrgueres de R$ 12,90 com adicionais (linha R$ 103,80) entram por R$ 103,80, não pelo preço-base', () => {
    const r = adaptarCardapioWeb({
      id: 1, order_type: 'delivery', total: 103.8,
      items: [{ item_id: 9, name: 'Hamburguer', quantity: 2, unit_price: 12.9, total_price: 103.8, options: [{ item_id: 5, name: 'Bacon', quantity: 2, unit_price: 6 }] }],
    });
    expect(centavosDaVenda(r.itens)).toBe(10380);
  });

  it('o exemplo oficial da API fecha: Hamburguer 28,90 + combo 137,90 = 166,80 nos itens', () => {
    const r = adaptarCardapioWeb({
      id: 7637461, order_type: 'delivery', total: 181.3,
      items: [
        { item_id: 208907, name: 'Hamburguer', quantity: 1, unit_price: 12.9, total_price: 28.9, kind: 'regular_item', options: [] },
        { item_id: 208909, name: 'Hamburguer + Pizza', quantity: 1, unit_price: 0, total_price: 137.9, kind: 'combo', options: [] },
      ],
    });
    expect(centavosDaVenda(r.itens)).toBe(16680);
    expect(centavosDaVenda(r.itens)).toBe(Math.round(r.valorBruto! * 100));
  });

  it('linha que não divide pela quantidade não perde o centavo (R$ 100,00 em 3 unidades)', () => {
    const r = adaptarCardapioWeb({ id: 2, items: [{ name: 'Marmita', quantity: 3, unit_price: 30, total_price: 100 }], total: 100 });
    expect(centavosDaVenda(r.itens)).toBe(10000);
  });

  it('os outros canais que dividem a linha também guardam o resto', () => {
    const ifood = adaptarIfood({ id: 'o', items: [{ name: 'X', quantity: 3, unitPrice: 30, totalPrice: 100 }], total: { orderAmount: 100 } });
    const od = adaptarOpenDelivery({ id: 'o', items: [{ name: 'X', quantity: 3, totalPrice: { value: 100, currency: 'BRL' } }] });
    const anota = adaptarAnotaAi({ info: { _id: 'a', items: [{ name: 'X', quantity: 3, price: 30, total: 100 }], total: 100 } });
    expect([centavosDaVenda(ifood.itens), centavosDaVenda(od.itens), centavosDaVenda(anota.itens)]).toEqual([10000, 10000, 10000]);
  });

  it('controle: sem o total da linha, vale o preço-base (como antes)', () => {
    const r = adaptarCardapioWeb({ id: 3, items: [{ name: 'Refri', quantity: 2, unit_price: 6.5 }], total: 13 });
    expect(r.itens[0].precoUnitario).toBe(6.5);
  });
});

// Open Delivery 1.0 (o contrato publicado pelo Delivery Direto): pagamento em `payments.methods[]` com `value` número e `type`
// PREPAID/PENDING; taxas em `otherFees[]` com o preço `{ value, currency }`; agendado em `orderTiming` + `schedule`.
function pedidoOD(over: any = {}) {
  return {
    id: 'od-1', displayId: '51', type: 'DELIVERY',
    items: [{ name: 'Pizza', quantity: 1, totalPrice: { value: 40, currency: 'BRL' } }],
    otherFees: [{ name: 'Entrega', type: 'DELIVERY_FEE', receivedBy: 'MERCHANT', price: { value: 10.5, currency: 'BRL' } }],
    total: { itemsPrice: { value: 40, currency: 'BRL' }, otherFees: { value: 10.5, currency: 'BRL' }, discount: { value: 0, currency: 'BRL' }, orderAmount: { value: 50.5, currency: 'BRL' } },
    payments: {
      prepaid: 30, pending: 20.5,
      methods: [
        { value: 30, currency: 'BRL', type: 'PREPAID', method: 'PIX' },
        { value: 20.5, currency: 'BRL', type: 'PENDING', method: 'CASH', changeFor: 50 },
      ],
    },
    ...over,
  };
}

describe('INT-R1-04 — Open Delivery: pago só com o saldo zero, em qualquer ordem das parcelas', () => {
  it.each([
    ['Pix pré-pago primeiro', pedidoOD()],
    ['dinheiro na entrega primeiro', pedidoOD({ payments: { prepaid: 30, pending: 20.5, methods: [...pedidoOD().payments.methods].reverse() } })],
  ])('%s: R$ 20,50 a receber na porta, em dinheiro', (_o, raw) => {
    const r = adaptarOpenDelivery(raw);
    expect(r.pago).toBe(false);
    expect(r.formaPagamento).toBe('Dinheiro');
    expect(centavosDevidosNaPorta(r.total, r.pagamentos)).toBe(2050);
  });

  it('tudo pré-pago (saldo zero) é pago', () => {
    const r = adaptarOpenDelivery(pedidoOD({ payments: { prepaid: 50.5, pending: 0, methods: [{ value: 30, type: 'PREPAID', method: 'PIX' }, { value: 20.5, type: 'PREPAID', method: 'CREDIT' }] } }));
    expect(r.pago).toBe(true);
  });

  it('pré-pago que não cobre o total (pagamento parcial) não é pago', () => {
    const r = adaptarOpenDelivery(pedidoOD({ payments: { prepaid: 30, pending: 20.5, methods: [{ value: 30, type: 'PREPAID', method: 'PIX' }] } }));
    expect(r.pago).toBe(false);
  });

  it('o `pending` do contrato acima de zero também segura o pago', () => {
    const r = adaptarOpenDelivery(pedidoOD({ payments: { prepaid: 50.5, pending: 5, methods: [{ value: 50.5, type: 'PREPAID', method: 'PIX' }] } }));
    expect(r.pago).toBe(false);
  });
});

describe('INT-R1-05 e INT-R1-12 — o poller do Open Delivery manda a taxa de entrega e a janela do agendado', () => {
  const log: any = { log() {}, warn() {}, error() {} };
  async function rodar(raw: any) {
    const extras: any[] = [];
    const od: any = {
      integracoesAtivas: async () => [{ id: 'ig', tenantId: 't1', unidadeId: 'u1', canal: 'delivery_direto' }],
      polling: async () => [{ eventId: 'e1', eventType: 'CREATED', orderId: raw.id }],
      pedido: async () => raw,
      confirmar: async () => undefined,
      // Nenhum cancelamento guardado antes do pedido (INT-R2-02), como o serviço real sem o CANCELLED antecipado.
      desfechosAntesDoPedido: () => ({ tem: async () => false, desfecho: async () => null, guardar: async () => true, tirar: async () => undefined }),
      // A obrigação de confirmar (INT-R1-41): guardada antes do ACK, como o serviço real.
      guardarConfirmacao: async () => 'nova',
      tirarDetalheAusente: async () => undefined,
      tentarConfirmar: async () => 'confirmado',
      retomarConfirmacoes: async () => 0,
      acknowledge: async () => undefined,
    };
    const delivery: any = { ingest: async (_t: any, _u: any, _c: any, _raw: any, extra: any) => { extras.push(extra); return { displayId: '#1' }; } };
    const antes = process.env.EDGE_MODE;
    delete process.env.EDGE_MODE;
    const p = new OpenDeliveryPoller(od, delivery);
    (p as any).logger = log;
    try {
      await p.tick();
    } finally {
      if (antes !== undefined) process.env.EDGE_MODE = antes;
    }
    return extras[0];
  }

  it('R$ 40 em itens + R$ 10,50 de entrega em `otherFees`: a taxa entra 10,50 (não zero)', async () => {
    expect((await rodar(pedidoOD())).taxaEntrega).toBe(10.5);
  });

  it('duas taxas de entrega somam; taxa de outro tipo não entra; sem taxa = zero', async () => {
    const duas = pedidoOD({ otherFees: [
      { type: 'DELIVERY_FEE', price: { value: 7, currency: 'BRL' } },
      { type: 'DELIVERY_FEE', price: { value: 3.5, currency: 'BRL' } },
      { type: 'SERVICE_FEE', price: { value: 2, currency: 'BRL' } },
    ] });
    expect((await rodar(duas)).taxaEntrega).toBe(10.5);
    expect((await rodar(pedidoOD({ otherFees: [{ type: 'SERVICE_FEE', price: { value: 2, currency: 'BRL' } }] }))).taxaEntrega).toBe(0);
    expect((await rodar(pedidoOD({ otherFees: [] }))).taxaEntrega).toBe(0);
  });

  it('pedido SCHEDULED leva o início da janela; o imediato não leva agendamento', async () => {
    const agendado = await rodar(pedidoOD({
      orderTiming: 'SCHEDULED',
      schedule: { scheduledDateTimeStart: '2026-11-30T15:00:00Z', scheduledDateTimeEnd: '2026-11-30T15:30:00Z' },
    }));
    expect(new Date(agendado.agendamento).toISOString()).toBe('2026-11-30T15:00:00.000Z');
    const imediato = await rodar(pedidoOD({ orderTiming: 'INSTANT' }));
    expect(imediato.agendamento).toBeUndefined();
  });
});
