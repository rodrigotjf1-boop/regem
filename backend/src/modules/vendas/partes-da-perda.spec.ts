import { BadRequestException } from '@nestjs/common';
import { divisaoQueBateComARegistrada, mesmoConsumo, perdaDasPartes, somarConsumos, type ParteDoItem } from './partes-da-perda';

// AS PARTES DE UM ITEM NA PERDA DO CANCELAMENTO (pedido do dono, 06/12/2026: "o trio [burguer + batata + refri]: tem momentos
// que a perda é somente a batata"). Puro. A integração com o estoque (a venda baixa, o cancelamento devolve, só a parte sai como
// desperdício) está em `perda-por-parte-pg.spec.ts`, contra o Postgres.

const m = (o: Record<string, number>) => new Map(Object.entries(o));

/** O trio vendido 2 vezes: o lanche (pão e carne), a batata (batata e óleo) e o refri (uma lata). */
const trio = (): ParteDoItem[] => [
  { chave: 'base', descricao: 'Lanche', porUnidade: 1, consumo: m({ pao: 2, carne: 0.3 }) },
  { chave: 'comp:a', descricao: 'Batata Frita - Media', porUnidade: 1, consumo: m({ batata: 0.4, oleo: 0.02 }) },
  { chave: 'comp:b', descricao: 'Coca', porUnidade: 1, consumo: m({ lata: 2 }) },
];

describe('partes da perda: a soma e a comparação', () => {
  it('a soma das partes é o consumo da linha', () => {
    expect(somarConsumos(trio())).toEqual(m({ pao: 2, carne: 0.3, batata: 0.4, oleo: 0.02, lata: 2 }));
  });

  it('o mesmo consumo: a folga das frações; zero conta como ausente; insumo a mais ou a menos não é o mesmo', () => {
    expect(mesmoConsumo(m({ a: 0.1 + 0.2 }), m({ a: 0.3 }))).toBe(true);
    expect(mesmoConsumo(m({ a: 1, b: 0 }), m({ a: 1 }))).toBe(true);
    expect(mesmoConsumo(m({ a: 1 }), m({ a: 1, b: 0.5 }))).toBe(false);
    expect(mesmoConsumo(m({ a: 1, b: 0.5 }), m({ a: 1 }))).toBe(false);
    expect(mesmoConsumo(m({ a: 1 }), m({ a: 1.01 }))).toBe(false);
  });
});

describe('partes da perda: a divisão que vale (V143 — o registrado da linha manda)', () => {
  it('a venda não baixou nada: vale a composição de agora (a primeira forma)', () => {
    const a = trio();
    expect(divisaoQueBateComARegistrada(null, [a, []])).toBe(a);
  });

  it('a composição de agora reproduz o que a linha baixou: vale', () => {
    const a = trio();
    expect(divisaoQueBateComARegistrada(somarConsumos(a), [a])).toBe(a);
  });

  it('a primeira forma não bate (o pedido baixou só os ingredientes) e a segunda bate: vale a segunda', () => {
    const comEmbalagem = trio();
    comEmbalagem[0].consumo.set('caixa', 2);
    const soIngredientes = trio();
    expect(divisaoQueBateComARegistrada(somarConsumos(soIngredientes), [comEmbalagem, soIngredientes])).toBe(soIngredientes);
  });

  it('a composição mudou depois da venda (a batata passou a ter outro insumo): nenhuma vale', () => {
    const agora = trio();
    agora[1].consumo = m({ batataPalito: 0.4 });
    expect(divisaoQueBateComARegistrada(somarConsumos(trio()), [agora])).toBeNull();
  });

  it('a linha não baixou nada e a composição de agora baixa: não vale (ligaram o "Controlar estoque" depois)', () => {
    expect(divisaoQueBateComARegistrada(new Map(), [trio()])).toBeNull();
  });

  it('a linha não baixou nada e a composição de agora também não: vale (a perda fica só no registro)', () => {
    const semEstoque = trio().map((p) => ({ ...p, consumo: new Map<string, number>() }));
    expect(divisaoQueBateComARegistrada(new Map(), [semEstoque])).toBe(semEstoque);
  });

  it('sem nenhuma forma calculada: nenhuma vale', () => {
    expect(divisaoQueBateComARegistrada(null, [])).toBeNull();
  });
});

describe('partes da perda: as escolhas', () => {
  const base = { descricaoDoItem: 'TRIO 07', quantidadeDoItem: 2, partes: trio() };

  it('só a batata, nos 2 trios: o consumo inteiro da batata, nada do lanche nem do refri', () => {
    const r = perdaDasPartes({ ...base, escolhidas: [{ chave: 'comp:a' }] });
    expect(r.map((x) => [x.parte.descricao, x.qtd, Object.fromEntries(x.consumo)])).toEqual([
      ['Batata Frita - Media', 2, { batata: 0.4, oleo: 0.02 }],
    ]);
  });

  it('o lanche de 1 dos 2 trios: a metade do lanche', () => {
    const r = perdaDasPartes({ ...base, escolhidas: [{ chave: 'base', quantidade: 1 }] });
    expect(r).toHaveLength(1);
    expect(r[0].qtd).toBe(1);
    expect(r[0].consumo.get('pao')).toBeCloseTo(1, 9);
    expect(r[0].consumo.get('carne')).toBeCloseTo(0.15, 9);
  });

  it('a chave aceita em maiúsculas (a do banco vem em minúsculas)', () => {
    const partes: ParteDoItem[] = [{ chave: 'comp:7d2c4b8e-1f3a-4e9b-8c5d-2a6f0e1b3c4d', descricao: 'X', porUnidade: 1, consumo: m({ a: 1 }) }];
    expect(perdaDasPartes({ descricaoDoItem: 'Y', quantidadeDoItem: 1, partes, escolhidas: [{ chave: 'COMP:7D2C4B8E-1F3A-4E9B-8C5D-2A6F0E1B3C4D' }] })).toHaveLength(1);
  });

  it('parte que não é do item, repetida, quantidade fora do item ou lista vazia = 400, com o nome', () => {
    expect(() => perdaDasPartes({ ...base, escolhidas: [{ chave: 'comp:outra' }] })).toThrow(/não é de "TRIO 07"/);
    expect(() => perdaDasPartes({ ...base, escolhidas: [{ chave: 'base' }, { chave: 'base' }] })).toThrow(/"Lanche" veio duas vezes/);
    expect(() => perdaDasPartes({ ...base, escolhidas: [{ chave: 'comp:b', quantidade: 3 }] })).toThrow(/"Coca" vai de 1 a 2/);
    expect(() => perdaDasPartes({ ...base, escolhidas: [{ chave: 'comp:b', quantidade: 0 }] })).toThrow(BadRequestException);
    expect(() => perdaDasPartes({ ...base, escolhidas: [] })).toThrow(/ao menos uma parte de "TRIO 07"/);
  });
});
