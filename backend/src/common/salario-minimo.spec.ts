import { horaMinimaNaData } from './piso-na-data';
import { SALARIOS_MINIMOS, salarioMinimoNaData } from './salario-minimo';

describe('o salário mínimo pela data', () => {
  it('vira no dia 1º de janeiro: R$ 1.621,00 em 2026 e R$ 1.743,00 em 2027 (Decreto 13.219/2026)', () => {
    expect(salarioMinimoNaData('2026-12-31')).toMatchObject({ centavos: 162_100, doAno: true });
    expect(salarioMinimoNaData('2027-01-01')).toMatchObject({ centavos: 174_300, doAno: true, fonte: 'Decreto 13.219/2026' });
    expect(salarioMinimoNaData('2027-12-31').centavos).toBe(174_300);
  });

  it('a hora do decreto: R$ 8,30 com o divisor 210 e R$ 8,72 com o 200, a partir de 16/12/2027', () => {
    expect(horaMinimaNaData(null, '2027-01-01')).toEqual({ divisor: 210, pisoHora: null, minimoHora: 830, minima: 830 });
    expect(horaMinimaNaData(null, '2027-12-15').minima).toBe(830);
    expect(horaMinimaNaData(null, '2027-12-16')).toMatchObject({ divisor: 200, minimoHora: 872 });
  });

  it('o piso do ano anterior abaixo do mínimo não abaixa a hora', () => {
    const piso = { centavos: 163_721, fonte: 'convenção de 2026' };
    expect(horaMinimaNaData(piso, '2026-12-20')).toMatchObject({ pisoHora: 780, minimoHora: 772, minima: 780 });
    expect(horaMinimaNaData(piso, '2027-01-01')).toMatchObject({ pisoHora: 780, minimoHora: 830, minima: 830 });
  });

  it('o ano sem linha usa a última e diz que não é a do ano; antes da primeira, a primeira', () => {
    const ultima = SALARIOS_MINIMOS[SALARIOS_MINIMOS.length - 1];
    expect(salarioMinimoNaData('2099-01-01')).toEqual({ ...ultima, doAno: false });
    expect(salarioMinimoNaData('2020-05-01').centavos).toBe(162_100);
  });

  it('a lista está em ordem, uma linha por ano, sempre no dia 1º de janeiro e com a fonte', () => {
    const anos = SALARIOS_MINIMOS.map((s) => s.desde);
    expect(anos).toEqual([...new Set(anos)].sort());
    for (const s of SALARIOS_MINIMOS) {
      expect(s.desde).toMatch(/^\d{4}-01-01$/);
      expect(s.fonte).toMatch(/^Decreto /);
    }
  });
});
