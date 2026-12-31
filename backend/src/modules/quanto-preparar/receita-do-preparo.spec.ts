import { porPratoVendido, quantoVaiDoItem, quemUsa, saidasPelaVenda, usadosComoReceita, type ItemPreparado, type VendaDoPrato } from './receita-do-preparo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O molho é feito pela ficha dele (rende 10 kg) e entra no lanche de três jeitos: como insumo do estoque, como receita dentro de outra
// ficha, e vendido sozinho, em pote, pela própria ficha.
const MOLHO: ItemPreparado = { itemId: 'molho', fichaId: 'f-molho' };
const ficha = (id: string, rendimento = 1, unidade = 'un') => ({ id, nome: id, rendimento, rendimentoUnidade: unidade, conversoes: [], margemPerda: 0 });
const linha = (fichaId: string, quantidade: number, o: Record<string, unknown> = {}) => ({
  fichaId, itemId: null, subFichaId: null, insumoNome: 'x', quantidade, fatorCorrecao: 1, custoUnitario: 0, somenteDelivery: false, somenteBalcao: false, ...o,
});
const estrutura = (o: { fichas?: any[]; ings?: any[]; fichaDoItem?: [string, string][] } = {}): any => ({
  fichas: [ficha('f-molho', 10, 'kg'), ...(o.fichas ?? [])], ings: [linha('f-molho', 8, { itemId: 'tomate' }), ...(o.ings ?? [])], fichaDoItem: new Map(o.fichaDoItem ?? [['molho', 'f-molho']]), mesmaEmbalagem: false,
});
const cadastro = (id: string, o: Record<string, unknown> = {}): any => ({ id, produtoId: id.split(':')[0], variacaoId: null, fichaId: null, itemId: null, fator: 1, combo: false, ...o });

describe('por onde se mede cada preparado', () => {
  it('usado como receita, a conta sai da venda; ligado como insumo, sai do estoque', () => {
    const comoInsumo = estrutura({ fichas: [ficha('f-lanche')], ings: [linha('f-lanche', 0.025, { itemId: 'molho' })] });
    const comoReceita = estrutura({ fichas: [ficha('f-lanche')], ings: [linha('f-lanche', 0.025, { subFichaId: 'f-molho' })] });
    expect(usadosComoReceita(comoInsumo, [MOLHO], [])).toEqual(new Set());
    expect(usadosComoReceita(comoReceita, [MOLHO], [])).toEqual(new Set(['molho']));
    // O produto vendido pela ficha do próprio preparado também não deixa movimento dele.
    expect(usadosComoReceita(comoInsumo, [MOLHO], [cadastro('pote', { fichaId: 'f-molho' })])).toEqual(new Set(['molho']));
  });
});

describe('quanto do preparado vai em cada prato', () => {
  const e = estrutura({
    fichas: [ficha('f-lanche'), ficha('f-montagem', 4), ficha('f-prato')],
    ings: [
      linha('f-lanche', 0.025, { itemId: 'molho' }), linha('f-lanche', 0.01, { itemId: 'molho', somenteDelivery: true }),
      linha('f-montagem', 0.4, { subFichaId: 'f-molho' }), linha('f-prato', 2, { subFichaId: 'f-montagem' }),
    ],
  });
  it('como insumo, como receita e por dentro de outra receita', () => {
    const quanto = quantoVaiDoItem(e, MOLHO);
    expect(quanto({ fichaId: 'f-lanche', itemId: null, fator: 1 })).toBeCloseTo(0.025, 9);
    expect(quanto({ fichaId: 'f-lanche', itemId: null, fator: 2 })).toBeCloseTo(0.05, 9);
    // 0,4 kg em 4 porções, e o prato leva 2.
    expect(quanto({ fichaId: 'f-prato', itemId: null, fator: 1 })).toBeCloseTo(0.2, 9);
    expect(quanto({ fichaId: null, itemId: 'molho', fator: 0.06 })).toBeCloseTo(0.06, 9);
    expect(quanto({ fichaId: 'f-molho', itemId: null, fator: 0.06 })).toBeCloseTo(0.06, 9);
    expect(quanto({ fichaId: null, itemId: 'tomate', fator: 1 })).toBe(0);
  });
  it('o que só vai na entrega não conta no balcão', () => {
    expect(quantoVaiDoItem(e, MOLHO, 'delivery')({ fichaId: 'f-lanche', itemId: null, fator: 1 })).toBeCloseTo(0.035, 9);
  });
  it('quem usa: do que leva mais ao que leva menos, e quem não leva não aparece', () => {
    const pratos = [
      { nome: 'Lanche', fichaId: 'f-lanche', itemId: null, fator: 1 }, { nome: 'Água', fichaId: null, itemId: 'agua', fator: 1 }, { nome: 'Prato', fichaId: 'f-prato', itemId: null, fator: 1 },
    ];
    expect(quemUsa(e, MOLHO, pratos)).toEqual([{ nome: 'Prato', quanto: 0.2 }, { nome: 'Lanche', quanto: 0.025 }]);
  });
  it('a venda de cada dia: a variação, a que saiu do cadastro e o combo, que soma os produtos dele', () => {
    const vende = porPratoVendido(e, MOLHO, [
      cadastro('lanche', { fichaId: 'f-lanche' }), cadastro('lanche:grande', { variacaoId: 'grande', fichaId: 'f-lanche', fator: 2 }), cadastro('prato', { fichaId: 'f-prato' }),
      cadastro('combo', { combo: true }), cadastro('roda', { combo: true }),
    ], new Map([['combo', [{ produtoId: 'lanche', quantidade: 2 }, { produtoId: 'prato', quantidade: 1 }]], ['roda', [{ produtoId: 'roda', quantidade: 1 }]]]) as any);
    const v = (produtoId: string, quantidade: number, o: Partial<VendaDoPrato> = {}): VendaDoPrato => ({ dia: '2027-06-10', produtoId, variacaoId: null, como: 'balcao', quantidade, ...o });
    expect(vende(v('lanche', 1, { variacaoId: 'grande' }))).toBeCloseTo(0.05, 9);
    expect(vende(v('lanche', 1, { variacaoId: 'apagada' }))).toBeCloseTo(0.025, 9);
    expect(vende(v('combo', 1))).toBeCloseTo(0.25, 9);
    expect(vende(v('combo', 1, { como: 'delivery' }))).toBeCloseTo(0.27, 9);
    // O combo que se contém e o produto que não existe mais não travam nem inventam.
    expect([vende(v('roda', 1)), vende(v('sumiu', 1))]).toEqual([0, 0]);
    const dias = saidasPelaVenda([v('lanche', 10), v('prato', 3), v('lanche', 4, { dia: '2027-06-09' }), v('sumiu', 9, { dia: '2027-06-08' })], vende);
    expect([...dias]).toEqual([['2027-06-10', 0.85], ['2027-06-09', 0.1]]);
  });
});
