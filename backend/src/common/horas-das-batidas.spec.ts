import * as doPonto from '../modules/ponto-oficial/regras';
import {
  duracaoPaga,
  horaDaBatida,
  horasDasBatidas,
  limitesDoTurno,
  minutosReduzidos,
  resumoDasHoras,
  TOLERANCIA_NO_DIA_MIN,
  TOLERANCIA_POR_MARCACAO_MIN,
  type BatidaLocal,
  type HorasCompletas,
  type TipoDaBatidaNaConta,
  type TurnoConvocado,
} from './horas-das-batidas';

// AS HORAS DO TURNO PELAS BATIDAS (contratação, frente 3, fase 8; protótipo, aba "Conta do dia", C:80–104): os casos centavo a
// centavo da especificação (o de dia, o da noite que passa da meia-noite, o do Igor sem a saída, a tolerância da CLT e a hora
// extra), o que falta em cada batida errada, os avisos e as frases.

const DIA: TurnoConvocado = { data: '2027-01-19', inicio: '10:00', fim: '19:00', pausaInicio: '14:00', pausaFim: '15:00' };
const NOITE: TurnoConvocado = { data: '2027-01-16', inicio: '19:00', fim: '03:00', pausaInicio: '21:00', pausaFim: '22:00' };
const TIPO: Record<string, TipoDaBatidaNaConta> = { E: 'entrada', I: 'saida_intervalo', V: 'volta', S: 'saida' };
/** "E 10:00" no dia do turno; "S 03:00+1" no dia seguinte. */
function batidas(data: string, ...xs: string[]): BatidaLocal[] {
  return xs.map((x) => {
    const [t, hora] = x.split(' ');
    const dia = hora.endsWith('+1') ? `${data.slice(0, 8)}${String(Number(data.slice(8)) + 1).padStart(2, '0')}` : data;
    return { tipo: TIPO[t], local: `${dia}T${hora.slice(0, 5)}` };
  });
}
const completas = (r: ReturnType<typeof horasDasBatidas>): HorasCompletas => {
  if (!r.completa) throw new Error(`incompleta: ${JSON.stringify(r)}`);
  return r;
};
const minutos = (r: HorasCompletas) => [r.minDia, r.minNoite, r.minExtraDia, r.minExtraNoite];

describe('as horas do turno pelas batidas', () => {
  it('as tolerâncias são as MESMAS do ponto oficial (CLT, art. 58 §1º)', () => {
    expect([TOLERANCIA_POR_MARCACAO_MIN, TOLERANCIA_NO_DIA_MIN]).toEqual([5, 10]);
    expect([doPonto.TOLERANCIA_POR_MARCACAO_MIN, doPonto.TOLERANCIA_NO_DIA_MIN]).toEqual([TOLERANCIA_POR_MARCACAO_MIN, TOLERANCIA_NO_DIA_MIN]);
  });

  it('caso 1, o dia de 8 h: 480 min de dia, sem noite, sem extra e sem aviso', () => {
    const r = completas(horasDasBatidas(batidas('2027-01-19', 'E 10:00', 'I 14:00', 'V 15:00', 'S 19:00'), DIA));
    expect(minutos(r)).toEqual([480, 0, 0, 0]);
    expect(r.avisos).toEqual([]);
    expect(r.toleranciaAplicada).toBe(false);
    expect(r.pares).toEqual([
      { de: '2027-01-19T10:00', ate: '2027-01-19T14:00' },
      { de: '2027-01-19T15:00', ate: '2027-01-19T19:00' },
    ]);
    expect(resumoDasHoras(r)).toBe('8 h trabalhadas: das 10h às 14h e das 15h às 19h.');
  });

  it('caso 2, a noite das 19h às 3h: 120 min de dia e 300 de noite, a saída no dia seguinte, também com as batidas fora da ordem de chegada', () => {
    const b = batidas('2027-01-16', 'E 19:00', 'I 21:00', 'V 22:00', 'S 03:00+1');
    const r = completas(horasDasBatidas([b[3], b[1], b[0], b[2]], NOITE));
    expect(minutos(r)).toEqual([120, 300, 0, 0]);
    expect(r.avisos).toEqual([]);
    expect(r.marcacoes.map((m) => m.local)).toEqual(['2027-01-16T19:00', '2027-01-16T21:00', '2027-01-16T22:00', '2027-01-17T03:00']);
    expect(resumoDasHoras(r)).toBe(
      '7 h de relógio: 2 h de dia (19h às 21h) e 5 h de noite (22h às 3h). O intervalo das 21h às 22h fica a confirmar com a contabilidade.',
    );
    expect(duracaoPaga(r.minDia, r.minNoite)).toBe('7 h 42 min 51 s');
  });

  it('caso 8, o Igor sem a saída: incompleta, falta a saída do dia em que o turno acaba', () => {
    const r = horasDasBatidas(batidas('2027-01-16', 'E 19:02', 'I 21:00', 'V 22:01'), NOITE);
    expect(r).toMatchObject({ completa: false, falta: { tipo: 'saida', dia: '2027-01-17' } });
    expect(r.marcacoes).toHaveLength(3);
  });

  it('casos 9 e 10, a tolerância: 4 + 3 min valem o horário convocado; 6 min na entrada contam inteiros', () => {
    const dentro = completas(horasDasBatidas(batidas('2027-01-19', 'E 10:04', 'I 14:00', 'V 15:00', 'S 19:03'), DIA));
    expect(minutos(dentro)).toEqual([480, 0, 0, 0]);
    expect(dentro.toleranciaAplicada).toBe(true);
    const fora = completas(horasDasBatidas(batidas('2027-01-19', 'E 10:06', 'I 14:00', 'V 15:00', 'S 19:03'), DIA));
    expect(minutos(fora)).toEqual([477, 0, 0, 0]);
    expect(fora.toleranciaAplicada).toBe(false);
    // o limite de cada marcação: 5 + 5 = 10 ainda vale; 5 e 6, não
    expect(minutos(completas(horasDasBatidas(batidas('2027-01-19', 'E 09:55', 'I 14:00', 'V 15:00', 'S 19:05'), DIA)))).toEqual([480, 0, 0, 0]);
    expect(minutos(completas(horasDasBatidas(batidas('2027-01-19', 'E 09:55', 'I 14:00', 'V 15:00', 'S 19:06'), DIA)))).toEqual([491, 0, 11, 0]);
  });

  it('caso 11, 30 min além: extra de dia; caso 12, a noite até as 4h: os 45 min depois das 8 h pagas são extras da noite', () => {
    const dia = completas(horasDasBatidas(batidas('2027-01-19', 'E 10:00', 'I 14:00', 'V 15:00', 'S 19:30'), DIA));
    expect(minutos(dia)).toEqual([510, 0, 30, 0]);
    expect(dia.avisos).toEqual([
      { codigo: 'alem_do_convocado', minutos: 30 },
      { codigo: 'hora_extra', minutos: 30 },
    ]);
    const noite = completas(
      horasDasBatidas(batidas('2027-01-16', 'E 19:00', 'I 21:00', 'V 22:00', 'S 04:00+1'), { ...NOITE, fim: '04:00' }),
    );
    expect(minutos(noite)).toEqual([120, 360, 0, 45]);
    expect(noite.avisos).toEqual([{ codigo: 'hora_extra', minutos: 45 }]);
  });

  it('caso 13, sem a marcação do intervalo: a conta paga o turno inteiro e avisa (o horário foi cumprido: não diz "além")', () => {
    const r = completas(horasDasBatidas(batidas('2027-01-19', 'E 10:00', 'S 19:00'), DIA));
    expect(minutos(r)).toEqual([540, 0, 60, 0]);
    expect(r.avisos).toEqual([
      { codigo: 'sem_intervalo', minutos: 540 },
      { codigo: 'hora_extra', minutos: 60 },
    ]);
    // até 6 h num par só não pede o intervalo (CLT, art. 71)
    const curto: TurnoConvocado = { data: '2027-01-19', inicio: '10:00', fim: '16:00' };
    expect(completas(horasDasBatidas(batidas('2027-01-19', 'E 10:00', 'S 16:00'), curto)).avisos).toEqual([]);
  });

  it('casos 14 e 15, o que falta: fora de ordem, nenhuma marcação e a 1ª que sai', () => {
    expect(horasDasBatidas(batidas('2027-01-19', 'E 10:00', 'E 10:01', 'S 14:00', 'E 15:00'), DIA)).toMatchObject({
      completa: false,
      falta: { tipo: 'fora_de_ordem', dia: '2027-01-19' },
    });
    expect(horasDasBatidas([], DIA)).toEqual({ completa: false, falta: { tipo: 'nenhuma' }, marcacoes: [] });
    expect(horasDasBatidas(batidas('2027-01-19', 'S 19:00'), DIA)).toMatchObject({ completa: false, falta: { tipo: 'entrada', dia: '2027-01-19' } });
    // duas saídas seguidas depois da meia-noite: o dia é o da 2ª
    expect(horasDasBatidas(batidas('2027-01-16', 'E 19:00', 'I 21:00', 'S 03:00+1'), NOITE)).toMatchObject({
      falta: { tipo: 'fora_de_ordem', dia: '2027-01-17' },
    });
  });

  it('trabalhou menos que o convocado: o aviso com os minutos, além da tolerância do dia', () => {
    const r = completas(horasDasBatidas(batidas('2027-01-19', 'E 10:00', 'I 14:00', 'V 15:00', 'S 18:00'), DIA));
    expect(r.avisos).toEqual([{ codigo: 'aquem_do_convocado', minutos: 60 }]);
  });

  it('as frases: a hora da batida, o tempo pago, a noite inteira e os minutos da hora reduzida', () => {
    expect([horaDaBatida('10:00'), horaDaBatida('03:00'), horaDaBatida('22:01')]).toEqual(['10h00', '3h00', '22h01']);
    expect([duracaoPaga(480, 0), duracaoPaga(120, 300), duracaoPaga(0, 300), duracaoPaga(0, 0), duracaoPaga(1, 0)]).toEqual([
      '8 h',
      '7 h 42 min 51 s',
      '5 h 42 min 51 s',
      '0 min',
      '1 min',
    ]);
    expect(minutosReduzidos(300)).toBe(343);
    // a noite sem intervalo e o turno que sai depois das 5h: as faixas cortadas às 22h e às 5h
    expect(
      resumoDasHoras({ pares: [{ de: '2027-01-16T21:00', ate: '2027-01-17T06:00' }], minDia: 120, minNoite: 420 }),
    ).toBe('9 h de relógio: 2 h de dia (21h às 22h e 5h às 6h) e 7 h de noite (22h às 5h).');
    expect(resumoDasHoras({ pares: [{ de: '2027-01-16T22:00', ate: '2027-01-17T02:30' }], minDia: 0, minNoite: 270 })).toBe(
      '4 h 30 min de relógio: 4 h 30 min de noite (22h às 2h30).',
    );
    expect(limitesDoTurno(NOITE)).toEqual({ inicio: '2027-01-16T19:00', fim: '2027-01-17T03:00' });
    expect(limitesDoTurno({ data: '2026-12-31', inicio: '19:00:00', fim: '00:00:00' })).toEqual({ inicio: '2026-12-31T19:00', fim: '2027-01-01T00:00' });
  });
});
