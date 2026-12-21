import { descontoDoVale, diasDeContratoNoMes, percentualDoVale, valeDoMes } from './vale-transporte';

// A CONTA DO VALE-TRANSPORTE (mig 600): o desconto pela letra do Decreto 10.854/2021 (arts. 114 a 117), a mesma função na conta do
// dia do intermitente e no mês do CLT.

describe('o percentual do vale', () => {
  it('inteiro de 0 a 6; fora disso, o limite; sem número, os 6% da lei', () => {
    expect([percentualDoVale(6), percentualDoVale(4), percentualDoVale(0)]).toEqual([6, 4, 0]);
    expect([percentualDoVale(9), percentualDoVale(-1), percentualDoVale(4.9)]).toEqual([6, 0, 4]);
    expect([percentualDoVale(null), percentualDoVale('3'), percentualDoVale(Number.NaN)]).toEqual([6, 6, 6]);
  });
});

describe('o desconto do vale', () => {
  it('6% da base até o vale concedido (art. 114, I, e 116)', () => {
    // R$ 400,00 de horas: 6% = R$ 24,00, mais que o vale de R$ 10,00 → o vale inteiro
    expect(descontoDoVale({ baseCentavos: 40000, valeCentavos: 1000, percentual: 6 })).toBe(1000);
    // R$ 100,00 de horas: 6% = R$ 6,00, menos que o vale de R$ 12,00 → R$ 6,00 (a loja paga o resto)
    expect(descontoDoVale({ baseCentavos: 10000, valeCentavos: 1200, percentual: 6 })).toBe(600);
  });

  it('arredonda para baixo: nunca passa do percentual', () => {
    // 6% de R$ 123,45 = R$ 7,407 → R$ 7,40
    expect(descontoDoVale({ baseCentavos: 12345, valeCentavos: 5000, percentual: 6 })).toBe(740);
  });

  it('a convenção que baixa o percentual, e nada a descontar sem vale, sem base ou com 0%', () => {
    expect(descontoDoVale({ baseCentavos: 10000, valeCentavos: 1200, percentual: 4 })).toBe(400);
    expect(descontoDoVale({ baseCentavos: 10000, valeCentavos: null, percentual: 6 })).toBe(0);
    expect(descontoDoVale({ baseCentavos: 10000, valeCentavos: 0, percentual: 6 })).toBe(0);
    expect(descontoDoVale({ baseCentavos: null, valeCentavos: 1200, percentual: 6 })).toBe(0);
    expect(descontoDoVale({ baseCentavos: 10000, valeCentavos: 1200, percentual: 0 })).toBe(0);
  });
});

describe('os dias do contrato no mês (salário proporcional, CLT art. 64)', () => {
  it('quem já estava antes do mês e quem começou no dia 1: o mês inteiro, 30', () => {
    expect(diasDeContratoNoMes('2027-02', '2026-11-03')).toBe(30);
    expect(diasDeContratoNoMes('2027-02', '2027-02-01')).toBe(30);
    expect(diasDeContratoNoMes('2027-01', '2027-01-01')).toBe(30);
    expect(diasDeContratoNoMes('2027-01', null)).toBe(30);
  });

  it('quem começou no meio: do 1º dia ao fim do mês, no máximo 30', () => {
    expect(diasDeContratoNoMes('2027-01', '2027-01-16')).toBe(16); // 16 a 31
    expect(diasDeContratoNoMes('2027-02', '2027-02-15')).toBe(14); // 15 a 28
    expect(diasDeContratoNoMes('2027-01', '2027-01-02')).toBe(30); // 2 a 31 = 30
  });

  it('quem começa depois do mês: nenhum dia', () => {
    expect(diasDeContratoNoMes('2027-01', '2027-02-01')).toBe(0);
  });
});

describe('o vale do mês do CLT', () => {
  it('a escala de 12x36: 15 dias, 1 falta no mês anterior, R$ 11,00 por dia, salário de R$ 1.900,00', () => {
    // crédito: (15 − 1) × 11,00 = R$ 154,00; 6% de R$ 1.900,00 = R$ 114,00 → desconto R$ 114,00; a loja R$ 40,00
    expect(
      valeDoMes({ salarioMesCentavos: 190000, valorDiaCentavos: 1100, diasEscalados: 15, faltasAntes: 1, diasDeContrato: 30, percentual: 6 }),
    ).toEqual({
      diasEscalados: 15, faltasAntes: 1, diasACreditar: 14, valorDiaCentavos: 1100, creditoCentavos: 15400, baseCentavos: 190000, percentual: 6,
      descontoCentavos: 11400, lojaCentavos: 4000,
    });
  });

  it('o 5x2 com o vale barato: o desconto é o vale inteiro e a loja não paga nada', () => {
    const r = valeDoMes({ salarioMesCentavos: 200000, valorDiaCentavos: 400, diasEscalados: 22, faltasAntes: 0, diasDeContrato: 30, percentual: 6 });
    expect([r.creditoCentavos, r.descontoCentavos, r.lojaCentavos]).toEqual([8800, 8800, 0]);
  });

  it('quem começou no meio do mês: o salário proporcional na base', () => {
    // 16 dias de R$ 1.900,00 = R$ 1.013,33 → 6% = R$ 60,79
    const r = valeDoMes({ salarioMesCentavos: 190000, valorDiaCentavos: 1100, diasEscalados: 8, faltasAntes: 0, diasDeContrato: 16, percentual: 6 });
    expect([r.baseCentavos, r.creditoCentavos, r.descontoCentavos, r.lojaCentavos]).toEqual([101333, 8800, 6079, 2721]);
  });

  it('sem o valor do dia: o crédito, o desconto e a parte da loja ficam em aberto', () => {
    const r = valeDoMes({ salarioMesCentavos: 190000, valorDiaCentavos: null, diasEscalados: 15, faltasAntes: 0, diasDeContrato: 30, percentual: 6 });
    expect([r.creditoCentavos, r.descontoCentavos, r.lojaCentavos]).toEqual([null, null, null]);
  });

  it('mais faltas que dias escalados: nada a creditar, nunca negativo', () => {
    const r = valeDoMes({ salarioMesCentavos: 190000, valorDiaCentavos: 1100, diasEscalados: 2, faltasAntes: 5, diasDeContrato: 30, percentual: 6 });
    expect([r.diasACreditar, r.creditoCentavos, r.descontoCentavos, r.lojaCentavos]).toEqual([0, 0, 0, 0]);
  });
});
