import { custoTotalFicha } from '../../common/regras-negocio';
import { contaDosPratos, quantoVaiNoPrato, type FeitoDe } from './custo-do-prato';
import { fichaCustoDe } from './fichas-carga';

// QUANTO CUSTA UM PRATO com o preço de cada insumo dado por quem chama: a mesma conta das Fichas técnicas, perguntada duas vezes.

type Linha = { ficha: string; item?: string; sub?: string; q: number; correcao?: number; gravado?: number; balcao?: boolean; delivery?: boolean };

function estrutura(fichas: { id: string; rende?: number; perda?: number }[], linhas: Linha[], feitoNaLoja: Record<string, string> = {}, mesmaEmbalagem = false) {
  return {
    fichas: fichas.map((f) => ({ id: f.id, rendimento: String(f.rende ?? 1), margemPerda: String(f.perda ?? 0) })),
    // Como a linha vem do banco: o número em texto, e o custo gravado quando a ficha foi salva.
    ings: linhas.map((l) => ({
      fichaId: l.ficha, itemId: l.item ?? null, subFichaId: l.sub ?? null, quantidade: String(l.q), fatorCorrecao: String(l.correcao ?? 1),
      custoUnitario: String(l.gravado ?? 0), somenteBalcao: !!l.balcao, somenteDelivery: !!l.delivery,
    })),
    fichaDoItem: new Map(Object.entries(feitoNaLoja)),
    mesmaEmbalagem,
  };
}
const daFicha = (fichaId: string, fator = 1): FeitoDe => ({ fichaId, itemId: null, fator });
const revenda = (itemId: string, fator = 1): FeitoDe => ({ fichaId: null, itemId, fator });
const precos = (p: Record<string, number>) => (id: string) => p[id] ?? 0;
const centavos = (reais: number) => Math.round(reais * 100);

describe('o prato com muçarela, antes e depois da alta', () => {
  const e = estrutura(
    [{ id: 'batata' }, { id: 'xbacon' }, { id: 'xsalada' }],
    [
      { ficha: 'batata', item: 'mucarela', q: 0.12, gravado: 20 }, { ficha: 'batata', item: 'resto1', q: 1 },
      { ficha: 'xbacon', item: 'mucarela', q: 0.06 }, { ficha: 'xbacon', item: 'resto2', q: 1 },
      { ficha: 'xsalada', item: 'mucarela', q: 0.03 }, { ficha: 'xsalada', item: 'resto3', q: 1 },
    ],
  );
  const resto = { resto1: 6.83, resto2: 11.28, resto3: 8.77 };
  const antes = contaDosPratos(e, precos({ ...resto, mucarela: 35.6 }));
  const agora = contaDosPratos(e, precos({ ...resto, mucarela: 39.9 }));

  it('só o preço da muçarela muda; a conta é a mesma', () => {
    const contas = ['batata', 'xbacon', 'xsalada'].map((f) => [antes(daFicha(f)), agora(daFicha(f))].map((c) => centavos(c.custo)));
    expect(contas).toEqual([[1110, 1162], [1342, 1367], [984, 997]]);
    expect(antes(daFicha('batata')).completo).toBe(true);
  });

  it('é o número das Fichas técnicas, com a mesma régua do custo gravado', () => {
    const mapa = { batata: fichaCustoDe(e.fichas[0], e.ings.filter((i) => i.fichaId === 'batata'), e.fichaDoItem, precos({ ...resto, mucarela: 35.6 })) };
    expect(antes(daFicha('batata')).custo).toBe(custoTotalFicha('batata', mapa, 'balcao', false));
    // Sem preço de hoje, vale o custo gravado na linha.
    expect(centavos(contaDosPratos(e, precos(resto))(daFicha('batata')).custo)).toBe(centavos(0.12 * 20 + 6.83));
  });

  it('diz quanto de muçarela vai em cada um, na medida do estoque', () => {
    const vai = quantoVaiNoPrato(e, 'mucarela');
    expect(['batata', 'xbacon', 'xsalada'].map((f) => vai(daFicha(f)))).toEqual([0.12, 0.06, 0.03]);
    expect(quantoVaiNoPrato(e, 'tomate')(daFicha('batata'))).toBe(0);
  });
});

describe('os caminhos do insumo até o prato', () => {
  // O molho rende 2 kg e leva 1 kg de queijo e 1 de creme; o lanche leva 100 g dele e 5% de perda.
  const e = estrutura(
    [{ id: 'lanche', perda: 5 }, { id: 'molho', rende: 2 }, { id: 'massa', rende: 10 }],
    [
      { ficha: 'molho', item: 'queijo', q: 1 }, { ficha: 'molho', item: 'creme', q: 1 },
      { ficha: 'lanche', sub: 'molho', q: 0.1 }, { ficha: 'lanche', item: 'pao', q: 1 },
      { ficha: 'lanche', item: 'sacola', q: 1, delivery: true }, { ficha: 'lanche', item: 'bandeja', q: 1, balcao: true },
      { ficha: 'massa', item: 'queijo', q: 5, correcao: 1.2 },
    ],
    { salgado: 'massa' },
  );
  const custos = { queijo: 40, creme: 20, pao: 1, sacola: 0.5, bandeja: 0.3, salgado: 99 };

  it('pela sub-receita, com a embalagem de cada venda e a perda por cima de tudo', () => {
    // 100 g do molho a R$ 30 o quilo: R$ 3,00.
    expect(contaDosPratos(e, precos(custos))(daFicha('lanche')).custo).toBeCloseTo((3 + 1 + 0.3) * 1.05, 9);
    expect(contaDosPratos(e, precos(custos), 'delivery')(daFicha('lanche')).custo).toBeCloseTo((3 + 1 + 0.5) * 1.05, 9);
    expect(quantoVaiNoPrato(e, 'queijo')(daFicha('lanche'))).toBeCloseTo(0.05, 9);
  });

  it('pelo que é feito na loja: o custo é o da ficha dele, e não o do cadastro', () => {
    const conta = contaDosPratos(e, precos(custos));
    expect(conta(revenda('salgado')).custo).toBeCloseTo((5 * 1.2 * 40) / 10, 9);
    expect(quantoVaiNoPrato(e, 'queijo')(revenda('salgado'))).toBeCloseTo(0.6, 9);
    expect(quantoVaiNoPrato(e, 'salgado')(revenda('salgado'))).toBe(1);
  });

  it('a variação e o que se revende levam o fator', () => {
    const conta = contaDosPratos(e, precos({ ...custos, refrigerante: 3.5 }));
    expect(conta(daFicha('lanche', 2)).custo).toBeCloseTo(conta(daFicha('lanche')).custo * 2, 9);
    // Fardo de 12 vendido por unidade.
    expect(conta(revenda('refrigerante', 1 / 12))).toEqual({ custo: expect.closeTo(3.5 / 12, 9), completo: true });
  });
});

describe('quando falta alguma coisa', () => {
  const e = estrutura([{ id: 'lanche' }, { id: 'vazia' }], [{ ficha: 'lanche', item: 'queijo', q: 0.1 }, { ficha: 'lanche', item: 'pao', q: 1 }]);

  it('o ingrediente sem custo deixa a conta pela metade, e ela diz', () => {
    expect(contaDosPratos(e, precos({ queijo: 40 }))(daFicha('lanche'))).toEqual({ custo: 4, completo: false });
    expect(contaDosPratos(e, precos({ queijo: 40, pao: 1 }))(daFicha('lanche'))).toEqual({ custo: 5, completo: true });
  });

  it('a ficha excluída, a ficha sem ingrediente e o fator zero não têm custo', () => {
    const conta = contaDosPratos(e, precos({ queijo: 40, pao: 1 }));
    expect([daFicha('excluida'), daFicha('vazia'), daFicha('lanche', 0), revenda('sem-custo')].map(conta)).toEqual([
      { custo: 0, completo: false }, { custo: 0, completo: false }, { custo: 0, completo: false }, { custo: 0, completo: false },
    ]);
  });
});
