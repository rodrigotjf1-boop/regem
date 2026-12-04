import { BadRequestException } from '@nestjs/common';
import {
  CUPOM_MAX_DIAS,
  RECUPERACAO_MAX_DIAS,
  dentroDaJanelaDaCampanha,
  lerDiasDeRecuperacao,
  lerDuracaoDoCupom,
  lerHorarioDaCampanha,
  momentoNaOperacao,
  validadeDoCupom,
} from './regras-da-campanha';

// As regras de calendário e de cadastro das campanhas (auditoria de Promoções R1, 04/12/2026). O "agora" vai fixo, em
// instantes UTC — São Paulo é UTC−3 o ano todo: sexta 04/12/2026 23h em SP = sábado 05/12 02h em UTC.
const SP = (diaHora: string) => new Date(`${diaHora}-03:00`);

describe('PROMO-R1-17: a faixa que passa da meia-noite tem a madrugada do dia em que COMEÇOU', () => {
  const sextaDas22As2 = { agendada: true, dias_semana: [5], hora_inicio: '22:00:00', hora_fim: '02:00:00' };

  it('o dia e a hora saem no fuso da operação, seja qual for o fuso do servidor', () => {
    expect(momentoNaOperacao(SP('2026-12-04T23:00'))).toEqual({ dia: 5, hhmm: '23:00' }); // sexta
    expect(momentoNaOperacao(SP('2026-12-05T01:00'))).toEqual({ dia: 6, hhmm: '01:00' }); // sábado
    expect(momentoNaOperacao(SP('2026-12-06T00:00'))).toEqual({ dia: 0, hhmm: '00:00' }); // domingo, meia-noite
  });

  it('sexta das 22h às 2h: sexta 23h e sábado 1h mandam; sexta 1h (a madrugada da faixa de quinta) não', () => {
    expect(dentroDaJanelaDaCampanha(sextaDas22As2, SP('2026-12-04T23:00'))).toBe(true);
    expect(dentroDaJanelaDaCampanha(sextaDas22As2, SP('2026-12-05T01:00'))).toBe(true);
    expect(dentroDaJanelaDaCampanha(sextaDas22As2, SP('2026-12-04T01:00'))).toBe(false);
  });

  it('as bordas: sexta 22h e sábado 2h mandam; sexta 21h59, sábado 2h01 e sábado 22h não', () => {
    expect(dentroDaJanelaDaCampanha(sextaDas22As2, SP('2026-12-04T22:00'))).toBe(true);
    expect(dentroDaJanelaDaCampanha(sextaDas22As2, SP('2026-12-05T02:00'))).toBe(true);
    expect(dentroDaJanelaDaCampanha(sextaDas22As2, SP('2026-12-04T21:59'))).toBe(false);
    expect(dentroDaJanelaDaCampanha(sextaDas22As2, SP('2026-12-05T02:01'))).toBe(false);
    expect(dentroDaJanelaDaCampanha(sextaDas22As2, SP('2026-12-05T22:00'))).toBe(false); // sábado à noite: outro dia
  });

  it('a virada da semana: sábado 22h–2h manda no domingo 1h; domingo 22h–2h manda na segunda 1h e não no domingo 1h', () => {
    const sabado = { agendada: true, dias_semana: [6], hora_inicio: '22:00', hora_fim: '02:00' };
    expect(dentroDaJanelaDaCampanha(sabado, SP('2026-12-06T01:00'))).toBe(true); // domingo 1h = madrugada de sábado
    expect(dentroDaJanelaDaCampanha(sabado, SP('2026-12-05T01:00'))).toBe(false); // sábado 1h = madrugada de sexta
    const domingo = { agendada: true, dias_semana: [0], hora_inicio: '22:00', hora_fim: '02:00' };
    expect(dentroDaJanelaDaCampanha(domingo, SP('2026-12-06T23:30'))).toBe(true); // domingo 23h30
    expect(dentroDaJanelaDaCampanha(domingo, SP('2026-12-07T01:00'))).toBe(true); // segunda 1h = madrugada de domingo
    expect(dentroDaJanelaDaCampanha(domingo, SP('2026-12-06T01:00'))).toBe(false); // domingo 1h = madrugada de sábado
  });

  it('a faixa no mesmo dia e a faixa sem dias marcados seguem como antes', () => {
    const almoco = { agendada: true, dias_semana: [5], hora_inicio: '11:00:00', hora_fim: '14:00:00' };
    expect(dentroDaJanelaDaCampanha(almoco, SP('2026-12-04T12:00'))).toBe(true);
    expect(dentroDaJanelaDaCampanha(almoco, SP('2026-12-04T15:00'))).toBe(false);
    expect(dentroDaJanelaDaCampanha(almoco, SP('2026-12-05T12:00'))).toBe(false);
    const todoDia = { agendada: true, dias_semana: null, hora_inicio: '22:00:00', hora_fim: '02:00:00' };
    expect(dentroDaJanelaDaCampanha(todoDia, SP('2026-12-04T01:00'))).toBe(true);
    expect(dentroDaJanelaDaCampanha(todoDia, SP('2026-12-04T12:00'))).toBe(false);
    expect(dentroDaJanelaDaCampanha({ agendada: false, dias_semana: [1], hora_inicio: '22:00', hora_fim: '02:00' }, SP('2026-12-04T12:00'))).toBe(true);
  });

  it('o período da campanha (começa e termina) continua valendo', () => {
    const c = { ...sextaDas22As2, inicia_em: '2026-12-04T22:30:00-03:00', termina_em: '2026-12-05T01:30:00-03:00' };
    expect(dentroDaJanelaDaCampanha(c, SP('2026-12-04T22:10'))).toBe(false);
    expect(dentroDaJanelaDaCampanha(c, SP('2026-12-05T01:00'))).toBe(true);
    expect(dentroDaJanelaDaCampanha(c, SP('2026-12-05T01:45'))).toBe(false);
  });
});

describe('PROMO-R1-17 (decisão do dono): só o início ou só o fim é recusado no cadastro', () => {
  it('os dois vazios = o dia todo; os dois preenchidos = a faixa', () => {
    expect(lerHorarioDaCampanha(null, undefined)).toEqual({ horaInicio: null, horaFim: null });
    expect(lerHorarioDaCampanha('', '')).toEqual({ horaInicio: null, horaFim: null });
    expect(lerHorarioDaCampanha('22:00', '02:00')).toEqual({ horaInicio: '22:00', horaFim: '02:00' });
    expect(lerHorarioDaCampanha('19:00:00', '23:30:00')).toEqual({ horaInicio: '19:00:00', horaFim: '23:30:00' });
  });

  it('só um dos dois: 400 dizendo qual falta', () => {
    expect(() => lerHorarioDaCampanha('19:00', null)).toThrow('Informe também o horário de fim');
    expect(() => lerHorarioDaCampanha('', '23:00')).toThrow('Informe também o horário de início');
    expect(() => lerHorarioDaCampanha('19:00', null)).toThrow(BadRequestException);
  });

  it('fora do formato HH:MM: 400', () => {
    for (const torto of ['7h', '24:00', '19:60', 19, '19:00:00:00'])
      expect(() => lerHorarioDaCampanha(torto, '23:00')).toThrow('precisa estar no formato HH:MM');
  });
});

describe('PROMO-R1-18: os dias da Recuperação são um inteiro de 1 em diante', () => {
  it('aceita o inteiro (número ou texto de dígitos) e ignora o valor fora da Recuperação', () => {
    expect(lerDiasDeRecuperacao('recuperacao', 45)).toBe(45);
    expect(lerDiasDeRecuperacao('recuperacao', '45')).toBe(45);
    expect(lerDiasDeRecuperacao('recuperacao', 1)).toBe(1);
    expect(lerDiasDeRecuperacao('recuperacao', RECUPERACAO_MAX_DIAS)).toBe(RECUPERACAO_MAX_DIAS);
    expect(lerDiasDeRecuperacao('todos', -1)).toBeUndefined();
  });

  it('recusa −1, 0, vazio, fração, texto e acima do teto', () => {
    for (const torto of [-1, '-1', 0, '0', '', undefined, null, 1.5, '1.5', 'abc', RECUPERACAO_MAX_DIAS + 1, Infinity])
      expect(() => lerDiasDeRecuperacao('recuperacao', torto)).toThrow('Recuperação de clientes: informe os dias sem pedir');
  });
});

describe('PROMO-R1-16: a validade do cupom de N dias parte do dia da operação', () => {
  it('às 22h de 04/12 em São Paulo (já 05/12 em UTC), o cupom de 1 dia vale até 05/12', () => {
    expect(validadeDoCupom(SP('2026-12-04T22:00'), 1)).toBe('2026-12-05');
    expect(validadeDoCupom(SP('2026-12-04T23:59'), 7)).toBe('2026-12-11');
    expect(validadeDoCupom(SP('2026-12-05T00:30'), 1)).toBe('2026-12-06');
    expect(validadeDoCupom(SP('2026-12-31T22:00'), 1)).toBe('2027-01-01');
  });

  it('a duração: inteiro de 1 ao teto; vazio = sem duração; o resto 400', () => {
    expect(lerDuracaoDoCupom(7)).toBe(7);
    expect(lerDuracaoDoCupom('7')).toBe(7);
    expect(lerDuracaoDoCupom(null)).toBeNull();
    expect(lerDuracaoDoCupom('')).toBeNull();
    for (const torto of [0, -1, 1.5, 'x', CUPOM_MAX_DIAS + 1]) expect(() => lerDuracaoDoCupom(torto)).toThrow('A validade do cupom precisa ser');
  });
});
