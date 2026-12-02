import { adaptarDidiFood } from './adapters';
import { formaDoCaixa } from '../../common/forma-do-caixa';

// A FORMA DE PAGAMENTO DA 99 (o dono, 02/12/2026, comparando a doc "Get Order Details"): o `pay_type` é LEGADO ("use
// pay_channel"), e a maquininha da entrega — 262 crédito, 263 débito, 264 vale-refeição — chega com pay_type 2, o do
// dinheiro. O pedido saía "Dinheiro" (133 pedidos na nuvem, nenhum de dinheiro de verdade: o canal 153 nunca veio).
const pedido = (pay_type: number, pay_channel?: number) =>
  adaptarDidiFood({ order_id: '1', pay_type, pay_method: pay_type === 2 ? 2 : 1, ...(pay_channel != null ? { pay_channel } : {}), price: { customer_need_paying_money: 3000 } });

describe('a forma de pagamento da 99 pelo pay_channel', () => {
  it('a maquininha da entrega (pay_type 2): crédito, débito e vale-refeição — a cobrar na porta, nunca "Dinheiro"', () => {
    for (const [canal, forma, caixa] of [
      [262, 'Cartão de crédito', 'cartao'],
      [263, 'Cartão de débito', 'cartao'],
      [264, 'Vale-refeição', 'vr'],
    ] as const) {
      const r = pedido(2, canal);
      expect(r.formaPagamento).toBe(forma);
      expect(r.pagamentos).toEqual([expect.objectContaining({ rotulo: forma, prepago: false, valor: 30, codigo: `pay_channel_${canal}` })]);
      expect(formaDoCaixa(r.formaPagamento)).toBe(caixa);
    }
  });

  it('dinheiro de verdade (153) e a maquininha genérica (154) na entrega', () => {
    expect(pedido(2, 153).formaPagamento).toBe('Dinheiro');
    expect(pedido(2, 153).pagamentos?.[0].prepago).toBe(false);
    expect(pedido(3, 154).formaPagamento).toBe('Cartão (maquininha)');
    expect(pedido(3, 154).pagamentos?.[0].prepago).toBe(false);
  });

  it('o que se paga no app (Pix, cartão online, vale online, carteira): "Pago online", como antes', () => {
    for (const canal of [212, 150, 257, 259, 229, 235, 283, 272]) {
      expect(pedido(1, canal).formaPagamento).toBe('Pago online');
      expect(pedido(1, canal).pagamentos?.[0].prepago).toBe(true);
    }
    expect(pedido(4, 190).formaPagamento).toBe('Pago online');
  });

  it('sem o pay_channel, o pay_type decide, como antes', () => {
    expect(pedido(2).formaPagamento).toBe('Dinheiro');
    expect(pedido(1).formaPagamento).toBe('Pago online');
    expect(pedido(1).pagamentos?.[0].codigo).toBe('pay_type_1');
  });
});
