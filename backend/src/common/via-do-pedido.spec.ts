import {
  ehDoTotem,
  enderecoDoPedido,
  linhaDoPedido,
  pedidoNoCanal,
  perfilDeProducao,
  rotuloDoCanal,
  senhaEhONumeroDoPedido,
  tipoDoPedido,
  tipoNaProducao,
} from './via-do-pedido';

// Os dados do pedido de canal como saem impressos (via do delivery, comanda do entregador, via de produção).
describe('via do pedido — dados do pedido de canal no papel', () => {
  it('o canal com o nome que o cliente e o entregador conhecem, e o nº do pedido nele', () => {
    expect(rotuloDoCanal('ifood')).toBe('iFood');
    expect(rotuloDoCanal('99food')).toBe('99Food');
    expect(rotuloDoCanal('n8n')).toBe('WhatsApp');
    expect(rotuloDoCanal('Cardápio')).toBe('Regem'); // o rótulo que o cartão da cozinha grava sai "Regem" (16/11/2026)
    expect(rotuloDoCanal('canal_novo')).toBe('canal_novo');
    // Sem "#" (dono, 28/10/2026): o "#" é do número do pedido no Regem, o do painel ("PEDIDO #10").
    expect(pedidoNoCanal('ifood', '6214')).toBe('iFood 6214');
    expect(pedidoNoCanal('99food', '60023')).toBe('99Food 60023');
    expect(pedidoNoCanal('cardapio', '#12')).toBe('Regem 12'); // o "#" que vier no código sai
    expect(pedidoNoCanal('anotaai', null)).toBe('Anota Aí');
    expect(pedidoNoCanal(null, null)).toBeUndefined();
  });

  it('"PEDIDO #10": o número do pedido no Regem, o mesmo do painel do delivery', () => {
    expect(linhaDoPedido(10)).toBe('PEDIDO #10');
    expect(linhaDoPedido('#284')).toBe('PEDIDO #284'); // sem "##"
    expect(linhaDoPedido(null)).toBeUndefined();
    expect(linhaDoPedido('')).toBeUndefined();
  });

  it('a senha do delivery É o número do pedido (24/12/2026): só a série D (ou sem série) e o mesmo número', () => {
    expect(senhaEhONumeroDoPedido(21, 'D', 21)).toBe(true);
    expect(senhaEhONumeroDoPedido('21', 'd', '#21')).toBe(true);
    expect(senhaEhONumeroDoPedido(21, null, '21')).toBe(true);
    expect(senhaEhONumeroDoPedido('021', 'D', 21)).toBe(true); // o mesmo número com o zero na frente
    // Outra série, outro número, ou falta um dos dois: não é o mesmo — cada um sai como sempre.
    expect(senhaEhONumeroDoPedido(12, 'T', 12)).toBe(false);
    expect(senhaEhONumeroDoPedido(12, 'B', 12)).toBe(false);
    expect(senhaEhONumeroDoPedido(21, 'D', 22)).toBe(false);
    expect(senhaEhONumeroDoPedido(null, 'D', 21)).toBe(false);
    expect(senhaEhONumeroDoPedido(21, 'D', null)).toBe(false);
    expect(senhaEhONumeroDoPedido('', 'D', '')).toBe(false);
    expect(senhaEhONumeroDoPedido('21A', 'D', '21')).toBe(false);
  });

  it('endereço pelos campos separados, uma informação por linha e sem repetir', () => {
    // O texto inteiro já trazia número e bairro: a comanda do entregador juntava os dois e repetia tudo.
    expect(
      enderecoDoPedido({
        endereco: 'Rua das Flores, 10 - Centro',
        enderecoRua: 'Rua das Flores',
        enderecoNumero: '10',
        enderecoBairro: 'Centro',
        enderecoCidade: 'Cidade Fictícia',
        enderecoReferencia: 'portão azul',
      }),
    ).toBe('Rua das Flores, 10\nCentro - Cidade Fictícia\nRef: portão azul');
    expect(enderecoDoPedido({ endereco: 'Rua das Flores, 10 - Centro' })).toBe('Rua das Flores, 10 - Centro');
    expect(enderecoDoPedido({ enderecoRua: 'Rua das Flores' })).toBe('Rua das Flores');
    expect(enderecoDoPedido({})).toBeUndefined();
  });

  it('o complemento sai logo depois da rua; igual à referência, sai uma vez só (pedido do dono, 21/12/2026)', () => {
    const base = { enderecoRua: 'Rua das Flores', enderecoNumero: '10', enderecoBairro: 'Centro' };
    expect(enderecoDoPedido({ ...base, enderecoComplemento: 'Apto 12 bloco B', enderecoReferencia: 'perto da padaria' })).toBe(
      'Rua das Flores, 10\nCompl: Apto 12 bloco B\nCentro\nRef: perto da padaria',
    );
    expect(enderecoDoPedido({ ...base, enderecoComplemento: '  Casa dos fundos ' })).toBe('Rua das Flores, 10\nCompl: Casa dos fundos\nCentro');
    expect(enderecoDoPedido({ ...base, enderecoComplemento: 'Apto 12', enderecoReferencia: ' apto  12 ' })).toBe('Rua das Flores, 10\nCompl: Apto 12\nCentro');
    // Só o texto inteiro: o complemento e a referência entram depois dele, se ainda não estão nele.
    expect(enderecoDoPedido({ endereco: 'Rua das Flores, 10 - Centro', enderecoComplemento: 'Apto 12', enderecoReferencia: 'portão azul' })).toBe(
      'Rua das Flores, 10 - Centro\nCompl: Apto 12\nRef: portão azul',
    );
    expect(enderecoDoPedido({ endereco: 'Rua das Flores, 10, apto 12 - Centro, ref portão azul', enderecoComplemento: 'Apto 12', enderecoReferencia: 'Portão azul' })).toBe(
      'Rua das Flores, 10, apto 12 - Centro, ref portão azul',
    );
    expect(enderecoDoPedido({ enderecoComplemento: 'Apto 12' })).toBeUndefined(); // sem endereço, o complemento sozinho não vira endereço
  });

  it('o tipo do pedido: entrega, retirada e encomenda', () => {
    expect(tipoDoPedido({ tipo: 'entrega' })).toBe('DELIVERY');
    expect(tipoDoPedido({ tipo: null })).toBe('DELIVERY');
    expect(tipoDoPedido({ tipo: 'retirada' })).toBe('RETIRADA');
    expect(tipoDoPedido({ tipo: 'retirada', retiradaTipo: 'encomenda' })).toBe('ENCOMENDA');
  });

  it('o totem (o nosso e o do GoGeM) é venda de balcão', () => {
    expect(ehDoTotem('totem')).toBe(true);
    expect(ehDoTotem('GoGeM')).toBe(true);
    expect(ehDoTotem('ifood')).toBe(false);
    expect(ehDoTotem(null)).toBe(false);
  });

  it('o modelo da via de produção: pedido de canal (entrega ou retirada) usa o do delivery', () => {
    expect(perfilDeProducao('delivery', 'iFood')).toBe('producao_delivery');
    expect(perfilDeProducao('balcao', 'iFood')).toBe('producao_delivery'); // retirada pedida no iFood
    expect(perfilDeProducao('balcao', 'Cardápio')).toBe('producao_delivery');
    expect(perfilDeProducao('balcao', null)).toBe('producao_balcao'); // venda do PDV
    expect(perfilDeProducao('mesa', null)).toBe('producao_balcao');
    expect(perfilDeProducao('totem', 'Totem')).toBe('producao_balcao');
    expect(perfilDeProducao('balcao', 'Totem')).toBe('producao_balcao'); // totem aceito pelo painel
    expect(perfilDeProducao('balcao', 'gogem')).toBe('producao_balcao');
  });

  it('a linha do tipo na via de produção: só no pedido de canal', () => {
    expect(tipoNaProducao({ origem: 'delivery', plataforma: 'iFood' })).toBe('DELIVERY');
    expect(tipoNaProducao({ origem: 'balcao', plataforma: 'iFood' })).toBe('RETIRADA');
    expect(tipoNaProducao({ origem: 'balcao', plataforma: 'Cardápio', tipoPedido: 'ENCOMENDA' })).toBe('ENCOMENDA');
    expect(tipoNaProducao({ origem: 'balcao', plataforma: null })).toBeUndefined();
    expect(tipoNaProducao({ origem: 'totem', plataforma: 'Totem' })).toBeUndefined();
  });
});
