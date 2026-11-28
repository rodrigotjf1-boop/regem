import { centavosDevidosNaPorta, centavosPrePagos } from '../delivery/valor-na-porta';
import { parcelasDoCheckout, valorDoSinal } from './parcelas-do-checkout';

// FIN-R1-01 (auditoria do Financeiro, 28/11/2026): a encomenda de R$ 100 com 30% de sinal gravava R$ 100 como pré-pago — na entrega,
// a conta do recebimento ("total − pré-pago", a MESMA da tela) dava R$ 0 a receber e a gaveta recebia o total, sem a entrada online
// do sinal. As parcelas do checkout agora separam o sinal (pré-pago) do resto (na porta).
describe('as parcelas do pedido do cardápio (FIN-R1-01)', () => {
  it('encomenda de R$ 100 com 30% de sinal: R$ 30 pré-pagos (o Pix do sinal) e R$ 70 a receber na porta', () => {
    const sinal = valorDoSinal(100, 30);
    const p = parcelasDoCheckout({ forma: 'dinheiro', total: 100, online: true, troco: 100, sinal });
    expect(p).toEqual([
      { rotulo: 'pix', valor: 30, prepago: true, troco: null, sinal: true },
      { rotulo: 'dinheiro', valor: 70, prepago: false, troco: 100 },
    ]);
    expect(centavosPrePagos(p)).toBe(3000);
    expect(centavosDevidosNaPorta(100, p)).toBe(7000);
    // O que se gravava antes: o total inteiro como pré-pago — nada a receber na porta.
    expect(centavosDevidosNaPorta(100, [{ rotulo: 'dinheiro', valor: 100, prepago: true }])).toBe(0);
  });

  it('centavos: o sinal e o resto somam o total, sem sobra de ponto flutuante', () => {
    const total = 87.35;
    const sinal = valorDoSinal(total, 33);
    const p = parcelasDoCheckout({ forma: 'pix', total, online: true, sinal });
    expect(Math.round(p[0].valor * 100) + Math.round(p[1].valor * 100)).toBe(8735);
    expect(centavosDevidosNaPorta(total, p)).toBe(8735 - Math.round(sinal * 100));
  });

  it('sem sinal: o Pix do pedido inteiro é pré-pago; o "na entrega" é todo da porta; o sinal de 100% é uma parcela só, pré-paga', () => {
    expect(centavosDevidosNaPorta(50, parcelasDoCheckout({ forma: 'pix', total: 50, online: true }))).toBe(0);
    expect(centavosDevidosNaPorta(50, parcelasDoCheckout({ forma: 'dinheiro', total: 50, online: false }))).toBe(5000);
    expect(parcelasDoCheckout({ forma: 'dinheiro', total: 50, online: true, sinal: valorDoSinal(50, 100) })).toEqual([
      { rotulo: 'dinheiro', valor: 50, prepago: true, troco: null },
    ]);
  });
});
