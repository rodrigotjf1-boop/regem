import { meioDePagamentoNaNota } from './meio-de-pagamento';

// O MEIO DE PAGAMENTO DA NOTA (25/12/2026). A venda guarda a forma pelo NOME ("Dinheiro", "Pix", "A combinar"), e o montador só
// conhecia o código curto do balcão: toda venda de delivery ia como 99 (Outros) SEM a descrição, que a SEFAZ recusa (rejeição 441).
describe('meioDePagamentoNaNota', () => {
  // As formas como estão gravadas nas vendas: pelo nome que a loja vê e pelo código curto do balcão.
  it.each([
    ['Dinheiro', '01'],
    ['dinheiro', '01'],
    ['Cartão de crédito', '03'],
    ['credito', '03'],
    ['cartao', '03'],
    ['credit_card', '03'],
    ['Cartão de débito', '04'],
    ['debito', '04'],
    ['Vale-alimentação', '10'],
    ['vale alimentacao', '10'],
    ['VA', '10'],
    ['Vale-refeição', '11'],
    ['vr', '11'],
    ['Pix', '17'],
    ['PIX', '17'],
    ['Transferência bancária', '18'],
    ['bank_transfer', '18'],
  ])('%s → %s, sem descrição (só o 99 leva)', (forma, tPag) => {
    expect(meioDePagamentoNaNota(forma, 40)).toEqual({ tPag });
  });

  it.each([
    ['Pago online', 'Pago online'],
    ['online', 'Pago online'],
    ['pre-pago', 'Pago online'],
    ['A combinar', 'A combinar'],
    ['a_combinar', 'A combinar'],
    ['Voucher', 'Voucher'],
    ['fiado', 'Fiado'],
    ['multiplo', 'Mais de uma forma de pagamento'],
    ['dinheiro + pix', 'Mais de uma forma de pagamento'],
  ])('%s → 99 com a descrição "%s"', (forma, xPag) => {
    expect(meioDePagamentoNaNota(forma, 40)).toEqual({ tPag: '99', xPag });
  });

  it('a venda sem forma gravada sai como dinheiro, como sempre foi', () => {
    for (const nada of [null, undefined, '', '   ', '🎉']) expect(meioDePagamentoNaNota(nada, 40)).toEqual({ tPag: '01' });
  });

  // O prêmio da fidelidade cobriu tudo: a venda não tem forma, e o 90 ("sem pagamento") não vale na NFC-e (rejeição 899).
  it('a nota de R$ 0,00 sai como dinheiro, seja qual for a forma gravada', () => {
    for (const forma of ['A combinar', 'Pix', 'Cartão de crédito', 'multiplo', null]) {
      expect(meioDePagamentoNaNota(forma, 0)).toEqual({ tPag: '01' });
      expect(meioDePagamentoNaNota(forma, 0.004)).toEqual({ tPag: '01' });
    }
    expect(meioDePagamentoNaNota('A combinar', NaN)).toEqual({ tPag: '01' });
    // Um centavo já é pagamento.
    expect(meioDePagamentoNaNota('A combinar', 0.01)).toEqual({ tPag: '99', xPag: 'A combinar' });
  });

  // O esquema aceita de 2 a 60 letras do Latin-1, sem quebra de linha nem espaço nas pontas: fora disso é a rejeição 225.
  it('a descrição sai como o esquema da nota aceita', () => {
    expect(meioDePagamentoNaNota('  Conta\r\n do   mês 🧾 ', 40)).toEqual({ tPag: '99', xPag: 'Conta do mês' });
    expect(meioDePagamentoNaNota('X', 40)).toEqual({ tPag: '99', xPag: 'Outros' });
    const longa = meioDePagamentoNaNota(`Convênio ${'da empresa '.repeat(12)}`, 40);
    expect(longa.tPag).toBe('99');
    expect(longa.xPag!.length).toBeLessThanOrEqual(60);
    expect(longa.xPag).toBe(longa.xPag!.trim());
  });
});
