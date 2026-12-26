import { acimaDoNormal, baseDoConsumo, nomeDaBase } from './consumo';
import { mudancaPorDia, type ConsumoDoMes } from './contas';

// O normal da loja (LD4): o mesmo mês do ano passado; sem ele, a média por dia dos meses de perto, com pelo menos três.

const mes = (m: string, consumo: number, mais: Partial<ConsumoDoMes> = {}): ConsumoDoMes => ({ tipo: 'luz', mes: `${m}-01`, dias: 30, de: null, ate: null, consumo, medida: 'kwh', valor: 900, ...mais });
const DEZEMBRO = mes('2026-12', 5180);
const DE_PERTO = [mes('2026-08', 4000), mes('2026-10', 4200), mes('2026-11', 4400)];

describe('o normal de uma conta de consumo', () => {
  it('o mesmo mês do ano passado vence a média', () => {
    const doAno = mes('2025-12', 4480, { dias: 31 });
    const base = baseDoConsumo(DEZEMBRO, [...DE_PERTO, doAno])!;
    expect(base).toEqual({ ...doAno, media: null });
    expect(nomeDaBase(base)).toBe('dezembro de 2025');
    expect(mudancaPorDia(DEZEMBRO, base)).toBe(19);
  });

  it('sem ele, a média por dia de três meses de perto ou mais, com o período inteiro deles', () => {
    const base = baseDoConsumo(DEZEMBRO, [DE_PERTO[2], DE_PERTO[0], DE_PERTO[1]])!;
    expect(base).toEqual({ tipo: 'luz', medida: 'kwh', mes: '2026-08-01', dias: 90, de: '2026-08-01', ate: '2026-12-01', consumo: 12_600, valor: null, media: 3 });
    expect(nomeDaBase(base)).toBe('a média de 3 meses anteriores');
    expect(mudancaPorDia(DEZEMBRO, base)).toBe(23); // 172,7 contra 140 por dia
    // A leitura escrita na conta vale mais que o mês de referência; e cada mês pesa pelos dias que tem.
    const lidas = baseDoConsumo(DEZEMBRO, [mes('2026-08', 3000, { de: '2026-07-18' }), mes('2026-09', 6000, { dias: 60 }), mes('2026-11', 3300, { ate: '2026-11-18' })])!;
    expect(lidas).toMatchObject({ de: '2026-07-18', ate: '2026-11-18', dias: 120, consumo: 12_300 });
  });

  it('com menos de três meses de perto, não há o que dizer', () => {
    expect(baseDoConsumo(DEZEMBRO, [])).toBeNull();
    expect(baseDoConsumo(DEZEMBRO, DE_PERTO.slice(0, 2))).toBeNull();
    // Não contam: o próprio mês e os seguintes, os de mais de seis meses, outra medida, outro tipo de conta e o mês zerado.
    const naoContam = [
      DEZEMBRO,
      mes('2027-01', 4000),
      mes('2026-05', 4000),
      mes('2026-09', 400, { medida: 'm3' }),
      mes('2026-09', 4000, { tipo: 'gas' }),
      mes('2026-07', 0),
    ];
    expect(baseDoConsumo(DEZEMBRO, [...DE_PERTO.slice(0, 2), ...naoContam])).toBeNull();
    // O ano passado em outra medida também não: sobra a média.
    expect(baseDoConsumo(DEZEMBRO, [...DE_PERTO, mes('2025-12', 4480, { medida: 'm3' })])?.media).toBe(3);
  });

  it('"mais de 15%" é mais de 15', () => {
    expect([acimaDoNormal(15, 15), acimaDoNormal(16, 15), acimaDoNormal(16, 25), acimaDoNormal(40, null), acimaDoNormal(null, 15), acimaDoNormal(-30, 15)]).toEqual([false, true, false, false, false, false]);
  });
});
