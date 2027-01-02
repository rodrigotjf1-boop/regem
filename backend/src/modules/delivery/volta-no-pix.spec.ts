import { voltaNoPix } from './volta-no-pix';

// QUANTO VOLTA AO CLIENTE PELO PIX se a loja cancelar (pedido do dono, 02/01/2027). O aviso só pode aparecer quando o dinheiro volta
// mesmo, e com o valor certo: o que as rotinas do estorno devolvem (`estorno-pix-pg.spec`, `adicional-pix-pg.spec`).

const noPix = { canal: 'cardapio', status: 'confirmado', total: '45.50', pago: true, statusPagamento: 'aprovado', gatewayPaymentId: 'p1', gatewayProvider: 'mercadopago' };

describe('voltaNoPix', () => {
  it('pago no Pix do cardápio: o total, em andamento ou já concluído; cancelado não devolve de novo', () => {
    expect(voltaNoPix(noPix)).toBe(45.5);
    expect(voltaNoPix({ ...noPix, status: 'concluido' })).toBe(45.5);
    for (const gatewayProvider of ['pagseguro', 'rede']) expect(voltaNoPix({ ...noPix, gatewayProvider })).toBe(45.5);
    expect(voltaNoPix({ ...noPix, status: 'cancelado' })).toBeNull();
  });

  it('o Pix que ainda não caiu, o pago na porta e o pago no aplicativo não voltam por aqui', () => {
    expect(voltaNoPix({ ...noPix, pago: false, statusPagamento: 'aguardando' })).toBeNull();
    expect(voltaNoPix({ ...noPix, pago: false, statusPagamento: 'aguardando', pagamentos: [{ metodo: 'pix', valor: 45.5, prepago: true }] })).toBeNull();
    expect(voltaNoPix({ canal: 'cardapio', status: 'confirmado', total: 45.5, pago: true, statusPagamento: 'na_entrega' })).toBeNull();
    expect(voltaNoPix({ canal: 'ifood', status: 'confirmado', total: 45.5, pago: true, pagamentos: [{ metodo: 'pix', valor: 45.5, prepago: true }] })).toBeNull();
    expect(voltaNoPix({ ...noPix, total: 0 })).toBeNull();
    expect(voltaNoPix(null)).toBeNull();
  });

  it('parte no Pix pelo atendente e o resto na entrega: só a parte paga', () => {
    const pagamentos = [{ metodo: 'pix', valor: 20, prepago: true }, { metodo: 'dinheiro', valor: 25.5 }];
    expect(voltaNoPix({ canal: 'cardapio', status: 'despachado', total: 45.5, pago: false, statusPagamento: 'na_entrega', pagamentos })).toBe(20);
    expect(voltaNoPix({ canal: 'cardapio', status: 'despachado', total: 45.5, pago: false, statusPagamento: 'na_entrega', pagamentos: [pagamentos[1]] })).toBeNull();
  });

  it('encomenda: o sinal pago volta enquanto ela não foi concluída; o sinal que não caiu, não', () => {
    const encomenda = { canal: 'cardapio', status: 'confirmado', total: 200, sinalStatus: 'pago', sinalValor: '60.00' };
    expect(voltaNoPix(encomenda)).toBe(60);
    expect(voltaNoPix({ ...encomenda, status: 'concluido' })).toBeNull();
    expect(voltaNoPix({ ...encomenda, sinalStatus: 'aguardando' })).toBeNull();
  });
});
