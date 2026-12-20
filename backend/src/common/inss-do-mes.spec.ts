import {
  aliquotaPorExtenso,
  faixasUsadas,
  fgts,
  inssDaConta,
  inssDoMes,
  irAConfirmar,
  MULTA_TEM_INSS,
  tabelaDoAcumulado,
  tabelaDoInss,
  TABELAS_DO_INSS,
  tabelaPorExtenso,
} from './inss-do-mes';

// O INSS PELO ACUMULADO DO MÊS (contratação, frente 3, fase 8, CI-3; protótipo, aba "Conta do dia", C:129–138 e C:250–258):
// os números do protótipo, centavo a centavo, com a tabela de 2026; o arredondamento uma vez só; o teto; a tabela do ano que
// ainda não saiu; o imposto de renda, que só avisa.

const T26 = TABELAS_DO_INSS[0];

describe('o INSS pelo acumulado do mês', () => {
  it('caso 3, a 1ª conta do mês (a noite de R$ 617,13): R$ 46,28, líquido R$ 570,85', () => {
    const r = inssDaConta({ brutoAntes: 0, retidoAntes: 0, bruto: 61713, tabela: T26 });
    expect(r).toEqual({ brutoDoMes: 61713, inssDoMes: 4628, inss: 4628 });
    expect(61713 - r.inss).toBe(57085);
  });

  it('caso 4, a 2ª conta (o dia de R$ 557,41): o mês de R$ 1.174,54 dá R$ 88,09; esta retém R$ 41,81, líquido R$ 515,60', () => {
    const r = inssDaConta({ brutoAntes: 61713, retidoAntes: 4628, bruto: 55741, tabela: T26 });
    expect(r).toEqual({ brutoDoMes: 117454, inssDoMes: 8809, inss: 4181 });
    expect(55741 - r.inss).toBe(51560);
  });

  it('caso 5, a tabela contra a soma dos 7,5% de cada dia; o arredondamento é UM só (176,35, e não 176,36)', () => {
    expect(tabelaDoAcumulado(55741, T26)).toEqual([
      { n: 2, brutoDoMes: 111482, inssDoMes: 8361, somaDosDias: 8362, acerto: -1 },
      { n: 3, brutoDoMes: 167223, inssDoMes: 12619, somaDosDias: 12543, acerto: 76 },
      { n: 4, brutoDoMes: 222964, inssDoMes: 17635, somaDosDias: 16724, acerto: 911 },
    ]);
    expect(inssDaConta({ brutoAntes: 111482, retidoAntes: 8361, bruto: 55741, tabela: T26 }).inss).toBe(4258);
  });

  it('caso 6, o teto: acima dele, o INSS do teto; a conta seguinte retém zero, nunca negativo', () => {
    expect(inssDoMes(847555, T26)).toBe(98809);
    expect(inssDoMes(900000, T26)).toBe(98809);
    expect(inssDaConta({ brutoAntes: 900000, retidoAntes: 98809, bruto: 55741, tabela: T26 }).inss).toBe(0);
    expect(inssDaConta({ brutoAntes: 0, retidoAntes: 5000, bruto: 100, tabela: T26 }).inss).toBe(0);
    expect([inssDoMes(0, T26), inssDoMes(-5, T26)]).toEqual([0, 0]);
  });

  it('caso 7, o imposto de renda: até R$ 5.000,00 nada; um centavo a mais, a contabilidade confirma', () => {
    expect([irAConfirmar(500000), irAConfirmar(500001)]).toEqual([false, true]);
    expect([irAConfirmar(9 * 55741), irAConfirmar(8 * 55741)]).toEqual([true, false]);
    expect([9 * 55741, 8 * 55741]).toEqual([501669, 445928]);
    expect(MULTA_TEM_INSS).toBe(false);
  });

  it('o FGTS de 8%: R$ 44,59 e R$ 49,37', () => {
    expect([fgts(55741), fgts(61713), fgts(0)]).toEqual([4459, 4937, 0]);
  });

  it('a tabela da competência: a de 2026 em dezembro; em janeiro de 2027, ainda a de 2026, marcada como a confirmar', () => {
    expect(tabelaDoInss('2026-12-01')).toEqual({ tabela: T26, daCompetencia: true });
    expect(tabelaDoInss('2027-01-01')).toEqual({ tabela: T26, daCompetencia: false });
    expect(tabelaDoInss('2025-03-01')).toEqual({ tabela: T26, daCompetencia: false });
    expect(T26.faixas.map((f) => f.ateCentavos)).toEqual([162100, 290284, 435427, 847555]);
  });

  it('as faixas na frase', () => {
    expect(faixasUsadas(117454, T26)).toBe('7,5% até R$ 1.621,00');
    expect(faixasUsadas(162100, T26)).toBe('7,5% até R$ 1.621,00');
    expect(faixasUsadas(162101, T26)).toBe('7,5% até R$ 1.621,00 e 9% até R$ 2.902,84');
    expect(faixasUsadas(900000, T26)).toBe('7,5% até R$ 1.621,00, 9% até R$ 2.902,84, 12% até R$ 4.354,27 e 14% até R$ 8.475,55');
    expect(tabelaPorExtenso(T26)).toBe('7,5% até R$ 1.621,00; 9% até R$ 2.902,84; 12% até R$ 4.354,27; 14% até R$ 8.475,55');
    expect([aliquotaPorExtenso(750), aliquotaPorExtenso(1400)]).toEqual(['7,5%', '14%']);
  });
});
