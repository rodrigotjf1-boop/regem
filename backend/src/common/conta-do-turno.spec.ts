import {
  ADICIONAL_NOTURNO_PCT,
  arred,
  BASE_DA_MULTA,
  baseDaMulta,
  brutoDoTurno,
  contaDoTurno,
  minutosDoTurno,
  multa,
  MULTA_PCT,
} from './conta-do-turno';

// A CONTA DO TURNO DO INTERMITENTE (frente 3 da contratação, fase 7: a base da multa do desmarcar; a fase 8 parte das mesmas
// parcelas). Centavo a centavo, em inteiros: as horas (a da noite com 52 min 30 s — o minuto da noite vale 8/7), o adicional
// noturno de 20%, o DSR (1/6), as férias (1/12), o terço delas e o 13º (1/12), cada parcela arredondada com a metade para cima.

describe('a conta do turno, centavo a centavo', () => {
  it('as constantes da lei e as propostas', () => {
    expect(ADICIONAL_NOTURNO_PCT).toBe(20);
    expect(MULTA_PCT).toBe(50);
    expect(BASE_DA_MULTA).toBe('conta_inteira');
    // a metade para cima, em inteiros
    expect(arred(5, 2)).toBe(3);
    expect(arred(4, 2)).toBe(2);
    expect(arred(7, 3)).toBe(2);
    expect(arred(8, 3)).toBe(3);
  });

  it('o turno de dia, das 10h às 19h com 1 h de intervalo, a R$ 50,00: 8 h e R$ 557,41', () => {
    const c = contaDoTurno({ horaInicio: '10:00', horaFim: '19:00', pausaInicio: '14:00', pausaFim: '15:00', horaDiaCentavos: 5000 });
    expect(c).toEqual({
      minDia: 480,
      minNoite: 0,
      horas: 40000,
      adicional: 0,
      dsr: 6667,
      ferias: 3889,
      terco: 1296,
      decimo: 3889,
      bruto: 55741,
      baseDaMulta: 55741,
      multa: 27871,
    });
  });

  it('o turno da noite do protótipo, sáb. das 19h às 3h com o intervalo das 21h às 22h, a R$ 50,00: a multa de R$ 308,57', () => {
    const c = contaDoTurno({
      horaInicio: '19:00',
      horaFim: '03:00',
      pausaInicio: '21:00',
      pausaFim: '22:00',
      horaDiaCentavos: 5000,
      horaNoiteCentavos: 6000,
    });
    // 19h–21h de dia (120 min); 22h–3h de noite (300 min de relógio = 342 min 51 s de hora noturna).
    expect(c).toEqual({
      minDia: 120,
      minNoite: 300,
      horas: 38571,
      adicional: 5714,
      dsr: 7381,
      ferias: 4306,
      terco: 1435,
      decimo: 4306,
      bruto: 61713,
      baseDaMulta: 61713,
      multa: 30857,
    });
    // A hora da noite do contrato igual aos 20% (R$ 60,00) não muda nada; sem ela, a mesma conta.
    expect(contaDoTurno({ horaInicio: '19:00', horaFim: '03:00', pausaInicio: '21:00', pausaFim: '22:00', horaDiaCentavos: 5000 })).toEqual(c);
    expect(contaDoTurno({ horaInicio: '19:00:00', horaFim: '03:00:00', pausaInicio: '21:00:00', pausaFim: '22:00:00', horaDiaCentavos: 5000 })).toEqual(c);
  });

  it('a hora da noite do contrato maior que os 20% vale a do contrato', () => {
    const p = brutoDoTurno({ horaDiaCentavos: 5000, horaNoiteCentavos: 7000, minDia: 120, minNoite: 300 });
    expect(p.adicional).toBe(11429);
    expect(p.horas).toBe(38571);
    // abaixo dos 20%, vale o adicional da lei
    expect(brutoDoTurno({ horaDiaCentavos: 5000, horaNoiteCentavos: 5500, minDia: 120, minNoite: 300 }).adicional).toBe(5714);
  });

  it('a multa: 50% com a metade para cima, sobre a conta inteira (ou só horas e adicional)', () => {
    expect(multa(44285)).toBe(22143);
    expect(multa(61713)).toBe(30857);
    expect(multa(0)).toBe(0);
    expect(multa(-10)).toBe(0);
    const p = brutoDoTurno({ horaDiaCentavos: 5000, minDia: 120, minNoite: 300 });
    expect(baseDaMulta(p)).toBe(61713);
    expect(baseDaMulta(p, 'horas_e_adicional')).toBe(44285);
    expect(multa(baseDaMulta(p, 'horas_e_adicional'))).toBe(22143);
  });

  it('os minutos: sem intervalo, o turno que passa da meia-noite, o intervalo depois dela e o horário inválido', () => {
    expect(minutosDoTurno({ horaInicio: '10:00', horaFim: '19:00' })).toEqual({ dia: 540, noite: 0 });
    expect(minutosDoTurno({ horaInicio: '19:00', horaFim: '03:00' })).toEqual({ dia: 180, noite: 300 });
    // o intervalo da 1h às 2h (depois da meia-noite) sai da noite
    expect(minutosDoTurno({ horaInicio: '19:00', horaFim: '03:00', pausaInicio: '01:00', pausaFim: '02:00' })).toEqual({ dia: 180, noite: 240 });
    // da 4h às 12h: uma hora de noite (4h–5h) e sete de dia
    expect(minutosDoTurno({ horaInicio: '04:00', horaFim: '12:00' })).toEqual({ dia: 420, noite: 60 });
    expect(minutosDoTurno({ horaInicio: 'x', horaFim: '12:00' })).toEqual({ dia: 0, noite: 0 });
    // sem intervalo, o turno de dia: só as horas e os reflexos
    const semPausa = contaDoTurno({ horaInicio: '10:00', horaFim: '19:00', horaDiaCentavos: 5000 });
    expect(semPausa).toMatchObject({ minDia: 540, minNoite: 0, horas: 45000, adicional: 0, dsr: 7500, ferias: 4375, terco: 1458, decimo: 4375, bruto: 62708 });
  });
});
