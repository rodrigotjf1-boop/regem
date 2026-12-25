import { consumoDoPedido, consumoNoTotem, senhaImpressaNoTotem } from './pedido-do-totem';

// O pedido do totem que nasce antes do pagamento: o que o cliente escolheu ("comer aqui" ou "viagem") e a senha do papel
// dele viajam no pedido até a venda nascer.

describe('o consumo escolhido no totem', () => {
  it('só "local" e "viagem" valem; o resto é nulo, e a via sai sem a linha', () => {
    expect(consumoNoTotem('local')).toBe('local');
    expect(consumoNoTotem('viagem')).toBe('viagem');
    for (const v of [undefined, null, '', 'VIAGEM', 'mesa', 1, true, {}, ['viagem']]) expect(consumoNoTotem(v)).toBeNull();
  });

  it('sai do pedido do totem, e só dele: nos outros canais o `raw` é o conteúdo do canal', () => {
    expect(consumoDoPedido({ canal: 'totem', raw: { consumo: 'viagem' } })).toBe('viagem');
    expect(consumoDoPedido({ canal: 'totem', raw: { consumo: 'local' } })).toBe('local');
    expect(consumoDoPedido({ canal: 'gogem', raw: { consumo: 'local' } })).toBe('local');
    expect(consumoDoPedido({ canal: 'ifood', raw: { consumo: 'viagem' } })).toBeNull();
    expect(consumoDoPedido({ canal: 'cardapio', raw: { consumo: 'local' } })).toBeNull();
  });

  it('pedido sem a escolha (o de antes, ou de um totem antigo): nulo', () => {
    for (const raw of [undefined, null, {}, { consumo: null }, { consumo: 'outra coisa' }])
      expect(consumoDoPedido({ canal: 'totem', raw })).toBeNull();
  });
});

describe('a senha impressa no papel do cliente enquanto a venda não existe', () => {
  it('é o número do pedido com a letra do totem', () => {
    expect(senhaImpressaNoTotem({ canal: 'totem', displayId: '12' })).toEqual({ senha: 12, senhaPrefixo: 'T' });
  });

  it('sem número utilizável, ou de outro canal, não inventa senha', () => {
    for (const displayId of [null, undefined, '', '0', '-3', '1.5', '#B12', 'AB12'])
      expect(senhaImpressaNoTotem({ canal: 'totem', displayId })).toBeNull();
    for (const canal of ['cardapio', 'ifood', '99food', 'manual', null])
      expect(senhaImpressaNoTotem({ canal, displayId: '12' })).toBeNull();
  });
});
