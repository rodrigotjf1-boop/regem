import { formaDoPedidoPago, normalizarFormaPagamento, type TipoForma } from './formas-pagamento-normaliza';

// Os valores que os canais gravam de verdade em `pedido_externo.forma_pagamento` e `comanda.forma` (ERR-587).
const CASOS: [string, TipoForma][] = [
  ['Dinheiro', 'dinheiro'],
  ['money', 'dinheiro'],
  ['CASH', 'dinheiro'],
  ['Pix', 'pix'],
  ['pix_auto', 'pix'],
  ['ifood-online-pix-payin', 'pix'],
  ['Cartão de crédito', 'credito'],
  ['CREDIT', 'credito'],
  ['credit_card', 'credito'],
  ['cartao_credito', 'credito'],
  ['Cartão de débito', 'debito'],
  ['DEBIT', 'debito'],
  ['debit_card', 'debito'],
  ['cartao_debito', 'debito'],
  ['card', 'credito'],
  ['Cartão', 'credito'],
  ['Vale-refeição', 'vr'],
  ['vr', 'vr'],
  ['meal_voucher', 'vr'],
  ['MEAL_VOUCHER', 'vr'],
  ['online', 'online'],
  ['Pago online', 'online'],
  ['digital_wallet', 'online'],
  ['DIGITAL_WALLET', 'online'],
  // Fiado não é débito: `debt` não pode cair em `debit`.
  ['debt_book', 'outro'],
  ['custom', 'outro'],
  ['OTHER', 'outro'],
  ['entrega', 'outro'],
  ['', 'outro'],
];

describe('normalizarFormaPagamento', () => {
  it.each(CASOS)('%s → %s', (cru, tipo) => {
    expect(normalizarFormaPagamento(cru).tipo).toBe(tipo);
  });

  it('o cartão genérico do Anota Aí continua decidido pelo detalhe do pedido', () => {
    const raw = { payments: [{ cardSelected: 'Débito Visa' }] };
    expect(normalizarFormaPagamento('card', raw).tipo).toBe('debito');
  });

  // ERR-2019: 24 pedidos do iFood em 10 dias com OTHER, todos pagos no app, viravam "A combinar".
  it('o OTHER do iFood pago no app é "Pago online"; pago na entrega, dividido com a entrega ou de outro jeito, não', () => {
    const ifood = (...methods: any[]) => ({ payments: { methods } });
    expect(normalizarFormaPagamento('OTHER', ifood({ method: 'OTHER', type: 'ONLINE' }))).toEqual({ tipo: 'online', label: 'Pago online' });
    expect(normalizarFormaPagamento('', ifood({ method: 'OTHER', prepaid: true })).tipo).toBe('online');
    expect(normalizarFormaPagamento('OTHER', ifood({ method: 'OTHER', type: 'OFFLINE' })).tipo).toBe('outro');
    expect(normalizarFormaPagamento('OTHER', ifood({ method: 'OTHER', type: 'ONLINE' }, { method: 'CASH', type: 'OFFLINE' })).tipo).toBe('outro');
    expect(normalizarFormaPagamento('OTHER', { payments: { methods: [] } }).tipo).toBe('outro');
    expect(normalizarFormaPagamento('debt_book', ifood({ method: 'OTHER', type: 'ONLINE' })).tipo).toBe('outro'); // a forma dita vence
    expect(normalizarFormaPagamento('CREDIT', ifood({ method: 'CREDIT', type: 'ONLINE' })).tipo).toBe('credito');
  });

  it('no papel, o pedido já pago nunca sai "A combinar"; a forma própria da loja fica como está', () => {
    expect(['A combinar', 'a_combinar', 'OTHER', 'outro'].map((f) => formaDoPedidoPago(f, true))).toEqual(Array(4).fill('Pago online'));
    expect([formaDoPedidoPago('A combinar', false), formaDoPedidoPago('Pix', true), formaDoPedidoPago('Fiado', true), formaDoPedidoPago('', true)]).toEqual(['A combinar', 'Pix', 'Fiado', undefined]);
  });

  it('devolve o rótulo do Regem', () => {
    expect(normalizarFormaPagamento('credit_card').label).toBe('Cartão de crédito');
    expect(normalizarFormaPagamento('debit_card').label).toBe('Cartão de débito');
  });
});
