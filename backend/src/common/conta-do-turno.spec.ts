import {
  ADICIONAL_NOTURNO_PCT,
  arred,
  BASE_DA_MULTA,
  baseDaMulta,
  brutoDoTurno,
  brutoSemReducao,
  contaDoTurno,
  custoPorHora,
  HORA_EXTRA_PCT,
  minutosDoTurno,
  multa,
  MULTA_PCT,
  parcelasDoDia,
  parcelasSobre,
  vezesAHora,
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
      horas: 40000, periculosidade: 0,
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
      horas: 38571, periculosidade: 0,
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

// A CONTA DO DIA (fase 8; protótipo, aba "Conta do dia", C:105–152): as parcelas pelos minutos das batidas, com a hora extra, o
// que o ponto de hoje pagaria sem a hora reduzida e o custo por hora.
describe('a conta do dia, centavo a centavo', () => {
  const H = { horaDiaCentavos: 5000, horaNoiteCentavos: 6000 };

  it('casos 1 e 2: sem hora extra, as mesmas parcelas da conta do turno (R$ 557,41 e R$ 617,13)', () => {
    const dia = parcelasDoDia({ ...H, minDia: 480, minNoite: 0 });
    expect(dia).toEqual({ horas: 40000, periculosidade: 0, adicional: 0, extra: 0, dsr: 6667, ferias: 3889, terco: 1296, decimo: 3889, bruto: 55741 });
    const noite = parcelasDoDia({ ...H, minDia: 120, minNoite: 300, minExtraDia: 0, minExtraNoite: 0 });
    expect(noite).toEqual({ horas: 38571, periculosidade: 0, adicional: 5714, extra: 0, dsr: 7381, ferias: 4306, terco: 1435, decimo: 4306, bruto: 61713 });
    for (const [a, b] of [
      [dia, brutoDoTurno({ ...H, minDia: 480, minNoite: 0 })],
      [noite, brutoDoTurno({ ...H, minDia: 120, minNoite: 300 })],
    ] as const) {
      const { extra, ...resto } = a;
      expect(extra).toBe(0);
      expect(resto).toEqual(b);
    }
  });

  it('caso 11, 30 min a mais de dia: o acréscimo de R$ 12,50 entra na base do DSR, das férias e do 13º (R$ 609,68)', () => {
    expect(parcelasDoDia({ ...H, minDia: 510, minNoite: 0, minExtraDia: 30 })).toEqual({
      horas: 42500, periculosidade: 0, adicional: 0, extra: 1250, dsr: 7292, ferias: 4254, terco: 1418, decimo: 4254, bruto: 60968,
    });
    expect(HORA_EXTRA_PCT).toBe(50);
  });

  it('caso 12, 45 min a mais de noite: o acréscimo incide sobre a hora da noite com os 20% (R$ 748,51)', () => {
    expect(parcelasDoDia({ ...H, minDia: 120, minNoite: 360, minExtraNoite: 45 })).toEqual({
      horas: 44286, periculosidade: 0, adicional: 6857, extra: 2571, dsr: 8952, ferias: 5222, terco: 1741, decimo: 5222, bruto: 74851,
    });
    // a hora da noite do contrato maior que os 20%: a extra também parte dela
    expect(parcelasDoDia({ horaDiaCentavos: 5000, horaNoiteCentavos: 7000, minDia: 120, minNoite: 360, minExtraNoite: 45 }).extra).toBe(3000);
  });

  it('caso 13, o turno inteiro sem o intervalo: 60 min extras (R$ 661,92)', () => {
    const p = parcelasDoDia({ ...H, minDia: 540, minNoite: 0, minExtraDia: 60 });
    expect([p.extra, p.bruto]).toEqual([2500, 66192]);
  });

  it('o ponto de hoje, sem a hora reduzida: R$ 557,41 na noite de R$ 617,13 — R$ 59,72 a menos', () => {
    expect(brutoSemReducao({ horaDiaCentavos: 5000, minDia: 120, minNoite: 300 })).toBe(55741);
    expect(61713 - 55741).toBe(5972);
  });

  it('o custo: R$ 602,00 e R$ 666,50, por hora e quantas vezes a hora do contrato', () => {
    expect([custoPorHora(60200, 480), vezesAHora(7525, 5000)]).toEqual([7525, '1,5']);
    expect([custoPorHora(66650, 420), vezesAHora(9521, 5000)]).toEqual([9521, '1,9']);
    expect([custoPorHora(100, 0), vezesAHora(10000, 5000), vezesAHora(1, 0)]).toEqual([0, '2', '0']);
  });

  it('caso 16: a multa da fase 7 parte das mesmas parcelas e não muda (R$ 308,57)', () => {
    expect(multa(parcelasSobre(38571, 5714).bruto)).toBe(30857);
  });
});

// A PERICULOSIDADE DO ENTREGADOR DE MOTO (frente 5; protótipo, aba "Entregadores", "A conta de sáb., 23/01" e "Um sábado das 18h às
// 23h a R$ 50,00 por hora"): 30% só sobre as horas, na base do adicional noturno (OJ 259), da hora extra (Súmula 132) e dos reflexos.
describe('a conta do entregador de moto, centavo a centavo', () => {
  const SABADO = { horaInicio: '18:00', horaFim: '23:00', horaDiaCentavos: 5000 };

  it('o sábado do protótipo: R$ 486,52 de bruto, com R$ 77,14 de periculosidade', () => {
    expect(contaDoTurno({ ...SABADO, periculosidadePct: 30 })).toEqual({
      minDia: 240, minNoite: 60, horas: 25714, periculosidade: 7714, adicional: 1486, dsr: 5819, ferias: 3394, terco: 1131,
      decimo: 3394, bruto: 48652, baseDaMulta: 48652, multa: 24326,
    });
    // férias + 1/3 = R$ 45,25, como na tela
    expect(3394 + 1131).toBe(4525);
  });

  it('a mesma noite sem a periculosidade: R$ 374,25 (a coluna do protótipo)', () => {
    for (const pct of [undefined, null, 0]) {
      expect(contaDoTurno({ ...SABADO, periculosidadePct: pct })).toMatchObject({ periculosidade: 0, adicional: 1143, bruto: 37425 });
    }
  });

  it('a hora extra parte da hora com a periculosidade, de dia e de noite', () => {
    // de dia: 30 min × (50,00 + 15,00) × 50% = 16,25
    expect(parcelasDoDia({ horaDiaCentavos: 5000, minDia: 510, minNoite: 0, minExtraDia: 30, periculosidadePct: 30 })).toMatchObject({
      horas: 42500, periculosidade: 12750, extra: 1625,
    });
    // de noite, com a hora da noite do contrato em R$ 70,00: 60 min × 8/7 × (50,00 + 15,00 + 20,00) × 50% = 48,57
    expect(
      parcelasDoDia({ horaDiaCentavos: 5000, horaNoiteCentavos: 7000, minDia: 0, minNoite: 420, minExtraNoite: 60, periculosidadePct: 30 }),
    ).toMatchObject({ horas: 40000, periculosidade: 12000, adicional: 16000, extra: 4857 });
  });

  it('a base da multa só das horas leva os dois adicionais; a parcela entra no bruto uma vez', () => {
    const p = brutoDoTurno({ horaDiaCentavos: 5000, minDia: 240, minNoite: 60, periculosidadePct: 30 });
    expect(baseDaMulta(p, 'horas_e_adicional')).toBe(25714 + 7714 + 1486);
    expect(p.horas + p.periculosidade + p.adicional + p.dsr + p.ferias + p.terco + p.decimo).toBe(p.bruto);
    // sem a hora reduzida (a frase da gaveta): horas 250,00, periculosidade 75,00, adicional 13,00
    expect(brutoSemReducao({ horaDiaCentavos: 5000, minDia: 240, minNoite: 60, periculosidadePct: 30 })).toBe(
      parcelasSobre(25000, 1300, 0, 7500).bruto,
    );
  });
});
