import {
  aReceberNoDespacho,
  aReceberNoPainel,
  comandaDoAcerto,
  finalizaSozinhoEm,
  formasNaPorta,
  fraseJaTemQuemLeva,
  grupoDaForma,
  oQueMudou,
  pedeQuemLeva,
  recebimentoDaComanda,
  somarComandas,
  versaoDaComanda,
} from './acerto-entregador';

// O acerto do entregador (frente 2, `mockups/regem-acerto-entregador.html`): o que ele apresenta à loja por comanda e por
// forma, com o troco que a loja deu (AE-1 a AE-3), e o que a conferência de hoje recebe de cada comanda.
const base = { id: 'p1', status: 'entregue', pago: false, tipo: 'entrega', canal: 'cardapio', entregadorId: 'e1' };

describe('acerto do entregador — o grupo da forma', () => {
  it.each([
    ['Dinheiro', 'dinheiro'],
    ['CASH', 'dinheiro'],
    ['money', 'dinheiro'],
    ['Pix', 'pix'],
    ['Cartão de crédito', 'credito'],
    ['CREDIT', 'credito'],
    ['credit_card', 'credito'],
    ['Cartão de débito', 'debito'],
    ['DEBIT', 'debito'],
    ['Cartão', 'cartao'],
    ['cartao', 'cartao'],
    ['Vale-refeição', 'vr'],
    ['MEAL_VOUCHER', 'vr'],
    ['Vale-alimentação', 'va'],
    ['FOOD_VOUCHER', 'va'],
    ['', 'outro'],
    ['A combinar', 'outro'],
    ['Pago online', 'outro'],
  ])('%s → %s', (texto, grupo) => {
    expect(grupoDaForma(texto)).toBe(grupo);
  });

  it('o cartão genérico da Anota Aí segue o detalhe do canal', () => {
    expect(grupoDaForma('card', { payments: [{ cardSelected: 'Débito Elo' }] })).toBe('debito');
    expect(grupoDaForma('card', { payments: [{ cardSelected: 'Crédito Visa' }] })).toBe('credito');
    expect(grupoDaForma('card', { payments: [{}] })).toBe('cartao');
  });
});

describe('acerto do entregador — a comanda', () => {
  it('dinheiro com troco: apresenta a nota do cliente (R$ 55 com troco para R$ 100 = R$ 100), o caixa recebe a venda', () => {
    const c = comandaDoAcerto({ ...base, total: '55.00', formaPagamento: 'Dinheiro', trocoPara: '100.00' });
    expect(c.partes).toEqual([
      { grupo: 'dinheiro', rotulo: 'Dinheiro', valor: 55, troco: 45, trocoPara: 100, apresentar: 100, bandeira: null },
    ]);
    expect([c.aReceber, c.troco, c.apresentar]).toEqual([55, 45, 100]);
    expect(c.aConferir).toBeNull();
    expect(c.versao).toBe('e=e1;dinheiro=5500+4500');
    // A conferência de hoje recebe a venda; as notas (com o troco) passam a conferência do "dinheiro a menos" (CAR-C-04).
    expect(recebimentoDaComanda(c)).toEqual({ forma: 'dinheiro', valorRecebido: 100 });
  });

  it('dinheiro sem troco: apresenta a venda', () => {
    const c = comandaDoAcerto({ ...base, total: 38.5, formaPagamento: 'dinheiro', trocoPara: null });
    expect(c.partes[0]).toMatchObject({ grupo: 'dinheiro', valor: 38.5, troco: 0, apresentar: 38.5 });
    expect(recebimentoDaComanda(c)).toEqual({ forma: 'dinheiro', valorRecebido: 38.5 });
  });

  it('crédito com a bandeira do pedido: o comprovante, sem troco; o caixa grava "cartão de crédito"', () => {
    const c = comandaDoAcerto({ ...base, total: 74, formaPagamento: 'Cartão de crédito', bandeira: 'Visa', trocoPara: 100 });
    // O troco é do DINHEIRO (C14, FP-7): no cartão não há troco a devolver.
    expect(c.partes).toEqual([
      { grupo: 'credito', rotulo: 'Crédito', valor: 74, troco: 0, trocoPara: null, apresentar: 74, bandeira: 'Visa' },
    ]);
    expect(recebimentoDaComanda(c)).toEqual({ forma: 'cartão de crédito' });
  });

  it('pedido dividido: cada forma com a parte dela, o troco só no dinheiro (a nota da parte)', () => {
    const c = comandaDoAcerto({
      ...base,
      total: 88.5,
      formaPagamento: 'dinheiro + crédito',
      pagamentos: [
        { rotulo: 'Dinheiro', valor: 30, prepago: false, troco: 50 },
        { rotulo: 'Cartão de crédito', valor: 58.5, prepago: false, bandeira: 'Mastercard' },
      ],
    });
    expect(c.partes.map((x) => [x.grupo, x.valor, x.troco, x.apresentar, x.bandeira])).toEqual([
      ['dinheiro', 30, 20, 50, null],
      ['credito', 58.5, 0, 58.5, 'Mastercard'],
    ]);
    expect([c.aReceber, c.troco, c.apresentar]).toEqual([88.5, 20, 108.5]);
    expect(recebimentoDaComanda(c)).toEqual({
      pagamentos: [
        { forma: 'dinheiro', valor: 30 },
        { forma: 'cartão de crédito', valor: 58.5 },
      ],
    });
  });

  it('parte já paga no canal: a comanda é só a da porta, e o troco é contra ela', () => {
    const c = comandaDoAcerto({
      ...base,
      total: 50,
      trocoPara: 50,
      pagamentos: [
        { rotulo: 'Pix', valor: 30, prepago: true },
        { rotulo: 'Dinheiro', valor: 20, prepago: false },
      ],
    });
    expect(c.partes.map((x) => [x.grupo, x.valor, x.troco, x.apresentar])).toEqual([['dinheiro', 20, 30, 50]]);
    expect(c.aConferir).toBeNull();
  });

  it('"a combinar" fica fora do lote: "Conferir esta"', () => {
    const c = comandaDoAcerto({ ...base, total: 40, formaPagamento: 'OTHER' });
    expect(c.aConferir).toBe('a_combinar');
    expect(recebimentoDaComanda(c)).toBeNull();
  });

  it('a conta da porta diferente da do caixa (V74) também vai para a conferência', () => {
    // O app cobra o `valorPagoCliente`; o caixa recebe `total − pré-pago`. Diferentes, o lote não decide por ninguém.
    const c = comandaDoAcerto({ ...base, total: 55, valorPagoCliente: 60, formaPagamento: 'Dinheiro' });
    expect(c.aConferir).toBe('valor_diferente');
    expect(recebimentoDaComanda(c)).toBeNull();
  });

  it('em rota com o código do Regem: pede o código; entregue, não pede mais', () => {
    const emRota = comandaDoAcerto({ ...base, status: 'despachado', total: 30, formaPagamento: 'Pix', codigoEntrega: '4821' });
    expect(emRota.pedeCodigo).toBe(true);
    expect(emRota.codigoDoCanal).toBeNull();
    // O código nunca vai na comanda (a lista da tela não leva o segredo — V169).
    expect(JSON.stringify(emRota)).not.toContain('4821');
    const entregue = comandaDoAcerto({ ...base, status: 'entregue', total: 30, formaPagamento: 'Pix', codigoEntrega: '4821' });
    expect(entregue.pedeCodigo).toBe(false);
  });

  it('entrega da loja no iFood: pede o código do iFood', () => {
    const c = comandaDoAcerto({
      ...base,
      status: 'despachado',
      canal: 'ifood',
      raw: { delivery: { deliveredBy: 'MERCHANT' } },
      total: 56.5,
      formaPagamento: 'CASH',
      trocoPara: 60,
    });
    expect(c.pedeCodigo).toBe(true);
    expect(c.codigoDoCanal).toBe('iFood');
    expect(c.partes[0]).toMatchObject({ grupo: 'dinheiro', troco: 3.5, apresentar: 60 });
  });
});

describe('acerto do entregador — a soma por forma', () => {
  it('na ordem dos grupos, com as comandas, o troco e as bandeiras somadas', () => {
    const cs = [
      comandaDoAcerto({ ...base, id: 'a', total: 55, formaPagamento: 'Dinheiro', trocoPara: 100 }),
      comandaDoAcerto({ ...base, id: 'b', total: 74, formaPagamento: 'Cartão de crédito', bandeira: 'Visa' }),
      comandaDoAcerto({
        ...base,
        id: 'c',
        total: 88.5,
        pagamentos: [
          { rotulo: 'Dinheiro', valor: 30, troco: 50 },
          { rotulo: 'Cartão de crédito', valor: 58.5, bandeira: 'Mastercard' },
        ],
      }),
      comandaDoAcerto({ ...base, id: 'd', total: 36, formaPagamento: 'Pix' }),
    ];
    const s = somarComandas(cs);
    expect(s.formas.map((f) => [f.grupo, f.comandas, f.vendas, f.troco, f.apresentar])).toEqual([
      ['dinheiro', 2, 85, 65, 150],
      ['credito', 2, 132.5, 0, 132.5],
      ['pix', 1, 36, 0, 36],
    ]);
    expect(s.formas[1].bandeiras).toEqual([
      { bandeira: 'Visa', apresentar: 74 },
      { bandeira: 'Mastercard', apresentar: 58.5 },
    ]);
    expect(s.total).toEqual({ comandas: 4, vendas: 253.5, troco: 65, apresentar: 318.5 });
  });

  it('sem comandas: nada a apresentar', () => {
    expect(somarComandas([])).toEqual({ formas: [], total: { comandas: 0, vendas: 0, troco: 0, apresentar: 0 } });
  });

  it('centavos sem erro de ponto flutuante (0,1 + 0,2)', () => {
    const cs = [
      comandaDoAcerto({ ...base, id: 'a', total: 0.1, formaPagamento: 'Pix' }),
      comandaDoAcerto({ ...base, id: 'b', total: 0.2, formaPagamento: 'Pix' }),
    ];
    expect(somarComandas(cs).total.vendas).toBe(0.3);
  });
});

describe('acerto do entregador — o que mudou', () => {
  it('outro entregador', () => {
    expect(oQueMudou('e=a;pix=3600', 'e=b;pix=3600')).toBe('o pedido passou para outro entregador');
  });
  it('a forma', () => {
    expect(oQueMudou(versaoDaComanda('a', [{ grupo: 'vr', valor: 41.9, troco: 0 }]), versaoDaComanda('a', [{ grupo: 'credito', valor: 41.9, troco: 0 }]))).toBe(
      'a forma de pagamento mudou (de vale-refeição R$ 41,90 para crédito R$ 41,90)',
    );
  });
  it('o valor', () => {
    expect(oQueMudou('e=a;dinheiro=5500+4500', 'e=a;dinheiro=6000+4000')).toBe('o valor mudou (de R$ 55,00 para R$ 60,00)');
  });
  it('a versão que não é desta conta', () => {
    expect(oQueMudou('qualquer coisa', 'e=a;pix=1')).toBe('a comanda mudou depois que a tela abriu');
  });
});

describe('acerto do entregador — o pago finaliza sozinho 30 minutos depois de entregue (AE-14)', () => {
  it('a hora', () => {
    expect(finalizaSozinhoEm('2026-12-07T21:44:00.000Z')).toBe('2026-12-07T22:14:00.000Z');
  });
  it('em rota (sem "entregue"): não finaliza sozinho', () => {
    expect(finalizaSozinhoEm(null)).toBeNull();
  });
});

// O cartão do KDS de despacho e o "Quem leva?" (AE-8): o número é o da comanda (o mesmo do acerto e do app do entregador); a
// pergunta segue a régua do "Despachar" do servidor (`pedeQuemLeva`, V74).
describe('acerto do entregador — o cartão do KDS de despacho e o "Quem leva?" (AE-8)', () => {
  const entrega = { id: 'p9', status: 'pronto', pago: false, tipo: 'entrega', canal: 'cardapio', entregadorId: null };

  it('a escolha que trocaria quem leu o QR é recusada dizendo quem leu, sem inventar nome', () => {
    expect(fraseJaTemQuemLeva('Carlos')).toBe('Carlos leu o QR deste pedido e vai levá-lo.');
    expect(fraseJaTemQuemLeva('  Ana  ')).toBe('Ana leu o QR deste pedido e vai levá-lo.');
    expect(fraseJaTemQuemLeva('   ')).toBe('Alguém leu o QR deste pedido e vai levá-lo.');
    expect(fraseJaTemQuemLeva(null)).toBe('Alguém leu o QR deste pedido e vai levá-lo.');
  });

  it('dinheiro com troco: "A receber: R$ 55,00 · Dinheiro · levar troco R$ 45,00" e pergunta quem leva', () => {
    expect(aReceberNoDespacho({ ...entrega, total: '55.00', formaPagamento: 'Dinheiro', trocoPara: '100.00' })).toEqual({
      pedeQuemLeva: true,
      aReceber: 55,
      troco: 45,
      formas: ['Dinheiro'],
    });
  });

  it('pedido dividido: as formas na ordem e o troco só do dinheiro (a nota da parte)', () => {
    const p = {
      ...entrega,
      total: 88.5,
      pagamentos: [
        { rotulo: 'Dinheiro', valor: 30, prepago: false, troco: 50 },
        { rotulo: 'Cartão de crédito', valor: 58.5, prepago: false },
      ],
    };
    expect(aReceberNoDespacho(p)).toEqual({ pedeQuemLeva: true, aReceber: 88.5, troco: 20, formas: ['Dinheiro', 'Crédito'] });
  });

  it('pago: nada a receber e pode sair "Sem entregador (de fora)" — mesmo com a parcela "na entrega" gravada antes do pagamento', () => {
    const p = { ...entrega, pago: true, total: 40, formaPagamento: 'Dinheiro', pagamentos: [{ rotulo: 'Dinheiro', valor: 40, prepago: false }] };
    expect(aReceberNoDespacho(p)).toEqual({ pedeQuemLeva: false, aReceber: 0, troco: 0, formas: [] });
  });

  // Pedido do dono (25/12/2026): o prêmio da fidelidade cobriu tudo. Não há o que receber e ninguém pagou nada: vai marcado, para o KDS
  // e o "Quem leva?" dizerem "Sem custo", e não "Pago online".
  it('sem custo: nada a receber, pode sair sem entregador e vai marcado; o total zero sem desconto que o explique, não', () => {
    const deGraca = {
      ...entrega,
      total: '0.00',
      desconto: '42.90',
      descontos: [{ origem: 'fidelidade', quemBanca: 'loja', valor: 42.9 }],
      formaPagamento: 'a_combinar',
      pagamentos: [{ rotulo: 'a_combinar', valor: 0, prepago: false }],
    };
    expect(aReceberNoDespacho(deGraca)).toEqual({ pedeQuemLeva: false, aReceber: 0, troco: 0, formas: [], semCusto: true });
    expect(aReceberNoPainel(deGraca)).toEqual({ pedeQuemLeva: false, aReceber: 0, troco: 0, partes: [], semCusto: true });
    // Concluído, o pedido fica quitado — e segue sem custo.
    expect(aReceberNoPainel({ ...deGraca, pago: true })).toMatchObject({ aReceber: 0, semCusto: true });
    expect(aReceberNoPainel({ ...deGraca, desconto: '0.00', descontos: null })).not.toHaveProperty('semCusto');
    // O item acrescentado (R$ 8,00) volta a ser um pedido a receber.
    expect(aReceberNoPainel({ ...deGraca, total: '8.00', pagamentos: [{ rotulo: 'a_combinar', valor: 8, prepago: false }] })).toMatchObject({ pedeQuemLeva: true, aReceber: 8 });
  });

  it('pago antes, no Pix do canal: não pergunta', () => {
    const p = { ...entrega, total: 40, pagamentos: [{ rotulo: 'Pix', valor: 40, prepago: true }] };
    expect(aReceberNoDespacho(p)).toEqual({ pedeQuemLeva: false, aReceber: 0, troco: 0, formas: [] });
  });

  it('parte paga antes: pergunta pelo resto', () => {
    const p = {
      ...entrega,
      total: 50,
      pagamentos: [
        { rotulo: 'Pix', valor: 30, prepago: true },
        { rotulo: 'Dinheiro', valor: 20, prepago: false },
      ],
    };
    expect(aReceberNoDespacho(p)).toEqual({ pedeQuemLeva: true, aReceber: 20, troco: 0, formas: ['Dinheiro'] });
  });

  it('a encomenda do checkout antigo com o sinal pago: o resto na porta pede quem leva (a régua do servidor, FIN-R1-01)', () => {
    const p = { ...entrega, total: 100, sinalValor: '30', sinalStatus: 'pago', pagamentos: [{ rotulo: 'online', valor: 100, prepago: true }] };
    expect(pedeQuemLeva(p)).toBe(true);
  });

  it.each([
    ['retirada', { tipo: 'retirada' }],
    ['o iFood leva', { canal: 'ifood', raw: { delivery: { deliveredBy: 'IFOOD' } } }],
    ['a 99 leva (o campo em texto, como a leitura enxuta da fila traz)', { canal: '99food', raw: { delivery_type: '1' } }],
    ['retirada na 99', { canal: '99food', raw: { delivery_type: '0' } }],
  ])('%s: não pergunta', (_, extra) => {
    expect(pedeQuemLeva({ ...entrega, total: 40, formaPagamento: 'Dinheiro', ...extra })).toBe(false);
  });

  it.each([
    ['a entrega da loja no iFood', { canal: 'ifood', raw: { delivery: { deliveredBy: 'MERCHANT' } } }],
    ['a entrega da loja na 99', { canal: '99food', raw: { delivery_type: '2' } }],
  ])('%s, a receber na porta: pergunta', (_, extra) => {
    expect(pedeQuemLeva({ ...entrega, total: 40, formaPagamento: 'Dinheiro', ...extra })).toBe(true);
  });

  it('o "Quem leva?" do Painel: o mesmo a receber do KDS, com a nota do cliente e o troco de cada forma', () => {
    const p = { ...entrega, total: '55.00', formaPagamento: 'Dinheiro', trocoPara: '100.00' };
    expect(aReceberNoPainel(p)).toEqual({
      pedeQuemLeva: true,
      aReceber: 55,
      troco: 45,
      partes: [{ grupo: 'dinheiro', rotulo: 'Dinheiro', valor: 55, troco: 45, trocoPara: 100 }],
    });
    // O número é o do cartão do KDS (V74): a mesma venda e o mesmo troco.
    const kds = aReceberNoDespacho(p);
    expect([aReceberNoPainel(p).aReceber, aReceberNoPainel(p).troco]).toEqual([kds.aReceber, kds.troco]);
  });

  it('o "Quem leva?" do Painel com o pedido dividido: o troco só na parte em dinheiro', () => {
    const p = {
      ...entrega,
      total: 88.5,
      pagamentos: [
        { rotulo: 'Dinheiro', valor: 30, prepago: false, troco: 50 },
        { rotulo: 'Cartão de crédito', valor: 58.5, prepago: false },
      ],
    };
    expect(aReceberNoPainel(p)).toEqual({
      pedeQuemLeva: true,
      aReceber: 88.5,
      troco: 20,
      partes: [
        { grupo: 'dinheiro', rotulo: 'Dinheiro', valor: 30, troco: 20, trocoPara: 50 },
        { grupo: 'credito', rotulo: 'Crédito', valor: 58.5, troco: 0, trocoPara: null },
      ],
    });
  });

  it('o "Quem leva?" do Painel com o pedido pago: nada a receber, nenhuma forma, e pode sair sem entregador', () => {
    const p = { ...entrega, pago: true, total: 40, formaPagamento: 'Dinheiro', pagamentos: [{ rotulo: 'Dinheiro', valor: 40, prepago: false }] };
    expect(aReceberNoPainel(p)).toEqual({ pedeQuemLeva: false, aReceber: 0, troco: 0, partes: [] });
  });

  // ERR-2061: "Finalizar e pagar" abria sempre em Dinheiro. A janela abre com a forma do pedido.
  it.each([
    ['Cartão de débito, com a bandeira', { formaPagamento: 'Cartão de débito', bandeira: 'Visa' }, [{ grupo: 'debito', rotulo: 'Débito', valor: 40, trocoPara: null, bandeira: 'Visa' }]],
    ['o cartão que não diz qual', { formaPagamento: 'cartao' }, [{ grupo: 'cartao', rotulo: 'Cartão', valor: 40, trocoPara: null, bandeira: null }]],
    ['Dinheiro com o troco', { formaPagamento: 'Dinheiro', trocoPara: '50.00' }, [{ grupo: 'dinheiro', rotulo: 'Dinheiro', valor: 40, trocoPara: 50, bandeira: null }]],
    ['duas formas', { pagamentos: [{ rotulo: 'Pix', valor: 15, prepago: false }, { rotulo: 'MEAL_VOUCHER', valor: 25, prepago: false }] },
      [{ grupo: 'pix', rotulo: 'Pix na maquininha', valor: 15, trocoPara: null, bandeira: null }, { grupo: 'vr', rotulo: 'Vale-refeição', valor: 25, trocoPara: null, bandeira: null }]],
    ['já pago', { formaPagamento: 'Pix', pago: true }, null],
  ])('a forma na porta: %s', (_, extra, partes) => {
    expect(formasNaPorta({ ...entrega, total: '40.00', ...extra })).toEqual(partes);
  });
});
