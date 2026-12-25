import { minimoDasEscolhas } from './minimo-das-escolhas';

// O preço de "Monte o seu açaí": o produto custa zero e o valor vem das escolhas obrigatórias. A conta é uma só para o cardápio
// em imagem e para o cardápio de papel.
describe('minimoDasEscolhas', () => {
  const grupo = (min: number, obrigatorio: boolean, precos: Array<number | string | null>, informativas: number[] = []) => ({
    min,
    obrigatorio,
    opcoes: precos.map((precoDelta, i) => ({ precoDelta, informativa: informativas.includes(i) })),
  });

  it('soma as mais baratas de cada etapa obrigatória, até o mínimo dela', () => {
    expect(minimoDasEscolhas([grupo(1, true, [18, 12, 25]), grupo(2, true, [3, '2.50', 4])])).toBeCloseTo(17.5);
  });

  it('a etapa sem mínimo não conta; a obrigatória sem mínimo pede uma', () => {
    expect(minimoDasEscolhas([grupo(0, false, [5, 6])])).toBe(0);
    expect(minimoDasEscolhas([grupo(0, true, [5, 6])])).toBe(5);
  });

  it('a opção sem código PDV não cobra e não entra na conta', () => {
    expect(minimoDasEscolhas([grupo(1, true, [1, 9], [0])])).toBe(9);
  });

  it('lista vazia, nula ou com preço estranho não derruba a conta', () => {
    expect(minimoDasEscolhas(null)).toBe(0);
    expect(minimoDasEscolhas([{ min: 1 }, null, grupo(1, true, [null, 'x', 7])])).toBe(0);
    expect(minimoDasEscolhas([grupo(1, true, [-3, 7])])).toBe(0);
  });
});
