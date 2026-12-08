import { BadRequestException } from '@nestjs/common';
import { diasCivisDoPeriodo, periodoDaConsulta, periodoDaTela } from './periodo';

// Período das listas de histórico (`?inicio=&fim=`): ausente não limita; data errada é 400.
describe('período da consulta', () => {
  it('sem nada (ou vazio) não limita — quem não manda continua recebendo tudo', () => {
    expect(periodoDaConsulta()).toEqual({ inicio: null, fim: null });
    expect(periodoDaConsulta('', '')).toEqual({ inicio: null, fim: null });
    expect(periodoDaConsulta(undefined, '2026-10-07')).toEqual({ inicio: null, fim: '2026-10-07' });
    expect(periodoDaConsulta('2026-09-07')).toEqual({ inicio: '2026-09-07', fim: null });
  });

  it('aceita o período certo, inclusive de um dia só', () => {
    expect(periodoDaConsulta('2026-09-07', '2026-10-07')).toEqual({ inicio: '2026-09-07', fim: '2026-10-07' });
    expect(periodoDaConsulta('2026-10-07', '2026-10-07')).toEqual({ inicio: '2026-10-07', fim: '2026-10-07' });
    expect(periodoDaConsulta('2028-02-29', '2028-03-01').inicio).toBe('2028-02-29'); // bissexto
  });

  it('recusa formato errado, data que não existe e o que não é texto', () => {
    for (const ruim of ['07/10/2026', '2026-10-7', '2026-13-01', '2026-02-31', '2027-02-29', 'ontem', '2026-10-07T10:00:00Z', "2026-10-07' or 1=1 --"])
      expect(() => periodoDaConsulta(ruim)).toThrow(BadRequestException);
    expect(() => periodoDaConsulta(['2026-10-01', '2026-10-02'])).toThrow(/AAAA-MM-DD/);
    expect(() => periodoDaConsulta('2026-10-01', 20261007)).toThrow(/fim/);
  });

  it('recusa período invertido', () => {
    expect(() => periodoDaConsulta('2026-10-08', '2026-10-07')).toThrow(/início do período é depois do fim/);
  });
});

// O período das telas de Relatórios (REL-R1-06 e D2 da auditoria de Relatórios, 07/12/2026): o fim é EXCLUSIVO.
describe('período da tela (fim exclusivo)', () => {
  it('a data pura vai da meia-noite à meia-noite do dia SEGUINTE', () => {
    expect(periodoDaTela('2026-12-05', '2026-12-05')).toEqual({
      inicio: '2026-12-05 00:00:00',
      fimExclusivo: '2026-12-06 00:00:00',
      diaInicial: '2026-12-05',
      diaFinal: '2026-12-05',
    });
    // Virada de mês, de ano e o 29 de fevereiro.
    expect(periodoDaTela('2026-11-30', '2026-11-30').fimExclusivo).toBe('2026-12-01 00:00:00');
    expect(periodoDaTela(undefined, '2026-12-31').fimExclusivo).toBe('2027-01-01 00:00:00');
    expect(periodoDaTela(undefined, '2028-02-28').fimExclusivo).toBe('2028-02-29 00:00:00');
  });

  it('com hora, o minuto final entra INTEIRO: o fim é o início do minuto seguinte (o ":59" da tela não muda nada)', () => {
    expect(periodoDaTela('2026-12-05 00:00:00', '2026-12-05 23:59:59')).toMatchObject({
      inicio: '2026-12-05 00:00:00',
      fimExclusivo: '2026-12-06 00:00:00',
    });
    expect(periodoDaTela('2026-12-05 18:00', '2026-12-06 02:00')).toMatchObject({
      inicio: '2026-12-05 18:00:00',
      fimExclusivo: '2026-12-06 02:01:00',
      diaInicial: '2026-12-05',
      diaFinal: '2026-12-06',
    });
    expect(periodoDaTela('2026-12-05T18:30:15.250', '2026-12-05T18:45:59').fimExclusivo).toBe('2026-12-05 18:46:00');
    expect(periodoDaTela('2026-12-05T18:30:15.250').inicio).toBe('2026-12-05 18:30:15.250');
  });

  it('ausente = sem aquele limite; formato errado, hora que não existe e período invertido = 400', () => {
    expect(periodoDaTela()).toEqual({ inicio: null, fimExclusivo: null, diaInicial: null, diaFinal: null });
    expect(periodoDaTela('', '')).toEqual({ inicio: null, fimExclusivo: null, diaInicial: null, diaFinal: null });
    for (const ruim of ['05/12/2026', '2026-13-01', '2026-02-31', '2026-12-05 24:00', '2026-12-05 10:60', '2026-12-05T10:00:00Z', "2026-12-05' or 1=1 --"])
      expect(() => periodoDaTela(ruim)).toThrow(BadRequestException);
    expect(() => periodoDaTela(['2026-12-05'])).toThrow(/inicio: use AAAA-MM-DD/);
    expect(() => periodoDaTela('2026-12-05', 20261205)).toThrow(/fim: use AAAA-MM-DD/);
    expect(() => periodoDaTela('2026-12-06', '2026-12-05')).toThrow(/início do período é depois do fim/);
    expect(() => periodoDaTela('2026-12-05 18:00', '2026-12-05 17:59')).toThrow(/início do período é depois do fim/);
    // O mesmo minuto vale (o minuto inteiro).
    expect(periodoDaTela('2026-12-05 18:00', '2026-12-05 18:00').fimExclusivo).toBe('2026-12-05 18:01:00');
  });

  it('dias civis: as datas das pontas, contadas as duas (a cobertura do estoque divide por elas)', () => {
    expect(diasCivisDoPeriodo('2026-12-05', '2026-12-05')).toBe(1);
    expect(diasCivisDoPeriodo('2026-12-05', '2026-12-06')).toBe(2);
    expect(diasCivisDoPeriodo('2026-11-06', '2026-12-05')).toBe(30);
    // O horário de verão (quando voltar) não muda a conta: as datas são contadas ao meio-dia em UTC.
    expect(diasCivisDoPeriodo('2026-10-01', '2026-10-31')).toBe(31);
    expect(diasCivisDoPeriodo('2026-12-06', '2026-12-05')).toBe(1);
  });
});
