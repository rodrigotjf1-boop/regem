import { atribuirConsumoRegistrado, consumoGravadoPorLinha, ratearConsumoRegistrado } from './consumo-registrado';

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

// EST-R3-02, reteste da rodada 4: a composição AMBÍGUA (o combo que mudou e outro item que ainda usa o mesmo insumo).
describe('atribuirConsumoRegistrado — o consumo de cada item e se a atribuição é certa', () => {
  const m = (o: Record<string, number>) => new Map(Object.entries(o));
  const obj = (x: Map<string, Map<string, number>>) => Object.fromEntries([...x].map(([k, v]) => [k, Object.fromEntries(v)]));

  it('o cenário do auditor: combo de 3 latas (agora 4 sucos) + 1 lata avulsa, 4 latas baixadas → 3 ao combo, 1 à avulsa (certo)', () => {
    const r = atribuirConsumoRegistrado(m({ lata: 4 }), [
      { id: 'combo', quantidade: 1, teorico: m({ suco: 4 }) },
      { id: 'avulsa', quantidade: 1, teorico: m({ lata: 1 }) },
    ]);
    expect(r.certo).toBe(true);
    expect(obj(r.porItem)).toEqual({ combo: { lata: 3 }, avulsa: { lata: 1 } }); // antes: combo {} e avulsa {lata: 4}
  });

  it('um item só (dois combos iguais): tudo dele, certo', () => {
    const r = atribuirConsumoRegistrado(m({ lata: 6 }), [{ id: 'combo', quantidade: 2, teorico: m({ suco: 8 }) }]);
    expect(r).toEqual({ porItem: new Map([['combo', m({ lata: 6 })]]), certo: true });
  });

  it('nada mudou: cada item com o teórico dele, certo', () => {
    const r = atribuirConsumoRegistrado(m({ pao: 3, lata: 1 }), [
      { id: 'x-burger', quantidade: 2, teorico: m({ pao: 2 }) },
      { id: 'duplo', quantidade: 1, teorico: m({ pao: 1, lata: 1 }) },
    ]);
    expect(r.certo).toBe(true);
    expect(obj(r.porItem)).toEqual({ 'x-burger': { pao: 2 }, duplo: { pao: 1, lata: 1 } });
  });

  it('a quantidade mudou num item estável (o combo de 3 latas passou a 2): a sobra não tem dono — incerto', () => {
    const r = atribuirConsumoRegistrado(m({ lata: 4 }), [
      { id: 'combo', quantidade: 1, teorico: m({ lata: 2 }) },
      { id: 'avulsa', quantidade: 1, teorico: m({ lata: 1 }) },
    ]);
    expect(r.certo).toBe(false);
  });

  it('os estáveis pedem MAIS do que a venda baixou: incerto', () => {
    const r = atribuirConsumoRegistrado(m({ lata: 2 }), [
      { id: 'combo', quantidade: 1, teorico: m({ lata: 3 }) },
      { id: 'avulsa', quantidade: 1, teorico: m({ lata: 1 }) },
    ]);
    expect(r.certo).toBe(false);
  });

  it('dois itens que mudaram dividem a sobra: incerto', () => {
    const r = atribuirConsumoRegistrado(m({ lata: 7 }), [
      { id: 'combo', quantidade: 1, teorico: m({ suco: 4 }) },
      { id: 'kit', quantidade: 1, teorico: m({ agua: 2 }) },
      { id: 'avulsa', quantidade: 1, teorico: m({ lata: 1 }) },
    ]);
    expect(r.certo).toBe(false);
  });

  it('fração de quilo: a folga da comparação não vira sobra', () => {
    const r = atribuirConsumoRegistrado(m({ queijo: 0.3 }), [
      { id: 'a', quantidade: 1, teorico: m({ queijo: 0.1 }) },
      { id: 'b', quantidade: 1, teorico: m({ queijo: 0.2 }) },
    ]);
    expect(r.certo).toBe(true);
  });
});

// EST-R3-02 (reteste da rodada 5): o consumo GRAVADO por linha na venda (mig 536) — sem adivinhar pela composição de agora.
describe('consumoGravadoPorLinha — o que cada linha levou, gravado na venda', () => {
  const m = (o: Record<string, number>) => new Map(Object.entries(o));
  const obj = (x: Map<string, Map<string, number>> | null) => x && Object.fromEntries([...x].map(([k, v]) => [k, Object.fromEntries(v)]));

  it('kit A (3 latas) e kit B (1 suco): cada linha com o seu, por mais que as composições tenham mudado depois', () => {
    const r = consumoGravadoPorLinha(m({ lata: 3, suco: 1 }), [
      { id: 'A', gravado: { lata: 3 } },
      { id: 'B', gravado: { suco: 1 } },
    ]);
    expect(obj(r)).toEqual({ A: { lata: 3 }, B: { suco: 1 } });
  });

  it('linha sem registro (venda antiga ou loja com o pacote antigo): não serve — a regra de antes', () => {
    expect(consumoGravadoPorLinha(m({ lata: 3, suco: 1 }), [{ id: 'A', gravado: { lata: 3 } }, { id: 'B', gravado: null }])).toBeNull();
    expect(consumoGravadoPorLinha(m({ lata: 3 }), [])).toBeNull();
  });

  it('a soma das linhas diferente das saídas registradas: não serve (o que saiu do estoque manda)', () => {
    expect(consumoGravadoPorLinha(m({ lata: 3 }), [{ id: 'A', gravado: { lata: 5 } }])).toBeNull();
    expect(consumoGravadoPorLinha(m({ lata: 3, suco: 1 }), [{ id: 'A', gravado: { lata: 3 } }])).toBeNull(); // suco sem dono
  });

  it('valor que não é número, negativo ou lista: não serve', () => {
    expect(consumoGravadoPorLinha(m({ lata: 3 }), [{ id: 'A', gravado: { lata: 'x' } }])).toBeNull();
    expect(consumoGravadoPorLinha(m({ lata: 3 }), [{ id: 'A', gravado: { lata: -3 } }])).toBeNull();
    expect(consumoGravadoPorLinha(m({ lata: 3 }), [{ id: 'A', gravado: [3] }])).toBeNull();
  });

  it('a linha que não levou nada ({}) e a fração de quilo com a folga do binário', () => {
    const r = consumoGravadoPorLinha(m({ queijo: 0.30000000000000004 }), [
      { id: 'a', gravado: { queijo: 0.1 } },
      { id: 'b', gravado: { queijo: 0.2 } },
      { id: 'agua', gravado: {} },
    ]);
    expect(obj(r)).toEqual({ a: { queijo: 0.1 }, b: { queijo: 0.2 }, agua: {} });
  });
});
