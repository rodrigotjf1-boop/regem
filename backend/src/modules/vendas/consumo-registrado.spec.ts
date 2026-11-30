import { ratearConsumoRegistrado } from './consumo-registrado';

// EST-R3-02 (auditoria do Estoque, rodada 3): a perda do cancelamento sai do que a venda BAIXOU, rateado entre os itens.
describe('ratearConsumoRegistrado — o consumo registrado da venda por item', () => {
  const m = (o: Record<string, number>) => new Map(Object.entries(o));
  const obj = (x: Map<string, Map<string, number>>) => Object.fromEntries([...x].map(([k, v]) => [k, Object.fromEntries(v)]));

  it('o combo que passou de 3 latas para 4 sucos: as 6 latas registradas vão ao item (nada de suco)', () => {
    const r = ratearConsumoRegistrado(m({ lata: 6 }), [{ id: 'combo', quantidade: 2, teorico: m({ suco: 8 }) }]);
    expect(obj(r)).toEqual({ combo: { lata: 6 } });
  });

  it('o insumo que a composição de agora ainda usa é dividido pela proporção teórica de cada item', () => {
    const r = ratearConsumoRegistrado(m({ pao: 9 }), [
      { id: 'x-burger', quantidade: 2, teorico: m({ pao: 2 }) },
      { id: 'duplo', quantidade: 1, teorico: m({ pao: 1 }) },
    ]);
    expect(obj(r)).toEqual({ 'x-burger': { pao: 6 }, duplo: { pao: 3 } });
  });

  it('o insumo órfão vai só aos itens que MUDARAM (pela quantidade); o que não mudou não o recebe', () => {
    const r = ratearConsumoRegistrado(m({ lata: 6, pao: 2 }), [
      { id: 'combo', quantidade: 2, teorico: m({ suco: 8 }) }, // mudou: tem suco, que a venda não baixou
      { id: 'lanche', quantidade: 2, teorico: m({ pao: 2 }) },
    ]);
    expect(obj(r)).toEqual({ combo: { lata: 6 }, lanche: { pao: 2 } });
  });

  it('vários itens que mudaram: o órfão se divide entre eles pela quantidade', () => {
    const r = ratearConsumoRegistrado(m({ gelo: 4 }), [
      { id: 'a', quantidade: 3, teorico: m({ pao: 3 }) },
      { id: 'b', quantidade: 1, teorico: m({ pao: 1 }) },
    ]);
    expect(obj(r)).toEqual({ a: { gelo: 3 }, b: { gelo: 1 } });
  });

  it('nada registrado: nada a ratear', () => {
    expect(obj(ratearConsumoRegistrado(new Map(), [{ id: 'a', quantidade: 1, teorico: m({ pao: 1 }) }]))).toEqual({ a: {} });
  });
});
