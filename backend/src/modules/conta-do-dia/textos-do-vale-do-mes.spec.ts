import { valeDoMes } from '../../common/vale-transporte';
import {
  contaDoCredito,
  contaDoDescontoDoMes,
  fimDoMes,
  mesAnterior,
  mesPorExtenso,
  mesSeguinte,
  notaDoValeDoMes,
  textoDaOrigem,
} from './textos-do-vale-do-mes';
import { valorDoDiaDaAdmissao } from './vale-do-mes.service';

// O VALE DO MÊS DE QUEM É CLT (mig 600): as frases da parte "Vale-transporte" e o valor do dia (a loja vence a ficha).

const sp = (s: string) => s.replace(/\u00a0/g, ' ');

describe('os meses', () => {
  it('o nome, o de antes, o seguinte e o último dia', () => {
    expect(mesPorExtenso('2027-02')).toBe('fevereiro de 2027');
    expect([mesAnterior('2027-01'), mesAnterior('2027-03')]).toEqual(['2026-12', '2027-02']);
    expect([mesSeguinte('2026-12'), mesSeguinte('2027-09')]).toEqual(['2027-01', '2027-10']);
    expect([fimDoMes('2027-02'), fimDoMes('2028-02'), fimDoMes('2027-12')]).toEqual(['2027-02-28', '2028-02-29', '2027-12-31']);
  });
});

describe('o valor do dia', () => {
  it('o que a loja informou vence a ficha; a ficha soma a ida e a volta, ou usa o gasto do dia', () => {
    expect(valorDoDiaDaAdmissao({ vt_valor_dia_centavos: 1100, valor_ida: 5, valor_volta: 5, gasto_dia: null })).toEqual({ valorCentavos: 1100, origem: 'loja' });
    expect(valorDoDiaDaAdmissao({ vt_valor_dia_centavos: null, valor_ida: 5.5, valor_volta: 5.5, gasto_dia: 20 })).toEqual({ valorCentavos: 1100, origem: 'ficha' });
    expect(valorDoDiaDaAdmissao({ vt_valor_dia_centavos: null, valor_ida: null, valor_volta: null, gasto_dia: 9.4 })).toEqual({ valorCentavos: 940, origem: 'ficha' });
    expect(valorDoDiaDaAdmissao({ vt_valor_dia_centavos: null, valor_ida: null, valor_volta: null, gasto_dia: null })).toEqual({ valorCentavos: null, origem: null });
    expect([textoDaOrigem('loja'), textoDaOrigem('ficha'), textoDaOrigem(null)]).toEqual([
      'informado pela loja',
      'pelo que a pessoa disse na ficha',
      'sem o valor do dia',
    ]);
  });
});

describe('as contas escritas', () => {
  const base = { salarioMesCentavos: 190000, valorDiaCentavos: 1100, diasEscalados: 15, faltasAntes: 1, diasDeContrato: 30, percentual: 6 };

  it('o crédito: os dias da Escala, menos as faltas do mês anterior, vezes o valor do dia', () => {
    expect(sp(contaDoCredito(valeDoMes(base), '2027-02'))).toBe('15 dias na Escala de fevereiro, menos 1 falta de janeiro: 14 dias × R$ 11,00 = R$ 154,00');
    expect(sp(contaDoCredito(valeDoMes({ ...base, faltasAntes: 0 }), '2027-01'))).toBe('15 dias na Escala de janeiro: 15 dias × R$ 11,00 = R$ 165,00');
    expect(sp(contaDoCredito(valeDoMes({ ...base, faltasAntes: 2 }), '2027-01'))).toBe(
      '15 dias na Escala de janeiro, menos 2 faltas de dezembro: 13 dias × R$ 11,00 = R$ 143,00',
    );
    expect(contaDoCredito(valeDoMes({ ...base, diasEscalados: 0 }), '2027-02')).toBe('nenhum dia na Escala de fevereiro ainda');
    expect(contaDoCredito(valeDoMes({ ...base, valorDiaCentavos: null }), '2027-02')).toBe(
      '15 dias na Escala de fevereiro, menos 1 falta de janeiro; falta o valor do dia',
    );
  });

  it('o desconto: o percentual do salário, o proporcional de quem começou no mês e o teto do crédito', () => {
    expect(sp(contaDoDescontoDoMes(valeDoMes(base), base))).toBe('6% de R$ 1.900,00 (o salário)');
    const meio = { ...base, diasEscalados: 8, faltasAntes: 0, diasDeContrato: 16 };
    expect(sp(contaDoDescontoDoMes(valeDoMes(meio), meio))).toBe('6% de R$ 1.013,33 (16 dias do salário de R$ 1.900,00)');
    const barato = { ...base, valorDiaCentavos: 400, diasEscalados: 22, faltasAntes: 0 };
    expect(sp(contaDoDescontoDoMes(valeDoMes(barato), barato))).toBe('6% de R$ 1.900,00 (o salário), até o crédito de R$ 88,00');
    expect(contaDoDescontoDoMes(valeDoMes({ ...base, percentual: 0 }), base)).toBe('a loja não desconta o vale (0% nos ajustes da contratação)');
    expect(contaDoDescontoDoMes(valeDoMes({ ...base, valorDiaCentavos: null }), base)).toBe('sai com o crédito');
  });

  it('a nota com as fontes; a convenção da loja aparece só quando baixa o percentual', () => {
    const nota = notaDoValeDoMes([6]);
    expect(nota).toContain('Lei 7.418/1985, art. 1º');
    expect(nota).toContain('Decreto 10.854/2021, art. 110');
    expect(nota).toContain('(arts. 114, 116 e 117)');
    expect(nota).toContain('CLT, art. 64');
    expect(nota).not.toContain('Nesta loja');
    expect(notaDoValeDoMes([6, 4])).toContain('Nesta loja o desconto é de 4%, pela convenção (Pessoas › Contratação › Ajustes).');
  });
});
