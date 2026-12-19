import { FUSO_OPERACAO } from './data';
import { ehDiaUtil, fusoValido, meiaNoiteNoFuso, prazoDaResposta, proximoDiaUtil, SABADO_E_DIA_UTIL } from './dia-util';

// O DIA ÚTIL DO PRAZO DA CONVOCAÇÃO (frente 3 da contratação, fase 7; CLT, art. 452-A §2º): 1 dia útil para responder, sem
// contar o dia da convocação; o domingo e os feriados (os nacionais por lei, com a Sexta-feira da Paixão, e os que a loja marcou)
// não contam; o sábado conta [confirmar com a contabilidade]. O instante gravado é a meia-noite que abre o dia seguinte ao dia
// útil, NO FUSO DA LOJA — nunca a do processo (a nuvem roda em UTC). Funções puras: nenhuma depende do relógio nem do fuso do
// processo (o teste roda igual com `TZ=UTC`).

describe('o dia útil do prazo da convocação', () => {
  it('os casos da especificação: o 1º dia útil depois do dia da convocação', () => {
    expect(SABADO_E_DIA_UTIL).toBe(true);
    // qua. 20/01/2027 → qui. 21/01: o prazo vai até a meia-noite que abre sex. 22/01.
    expect(proximoDiaUtil('2027-01-20')).toBe('2027-01-21');
    // sex. 22/01 → sáb. 23/01 (o sábado conta).
    expect(proximoDiaUtil('2027-01-22')).toBe('2027-01-23');
    // sáb. 23/01 → seg. 25/01 (o domingo não conta).
    expect(proximoDiaUtil('2027-01-23')).toBe('2027-01-25');
    // qui. 25/03/2027 → sáb. 27/03: a Sexta-feira da Paixão é 26/03 (a Páscoa de 2027 é em 28/03).
    expect(proximoDiaUtil('2027-03-25')).toBe('2027-03-27');
    // ter. 20/04 → qui. 22/04: 21/04 é Tiradentes.
    expect(proximoDiaUtil('2027-04-20')).toBe('2027-04-22');
  });

  it('o prazo: o dia útil e a meia-noite que abre o dia seguinte, no fuso da loja', () => {
    expect(prazoDaResposta('2027-01-20', [], 'America/Sao_Paulo')).toEqual({
      diaUtil: '2027-01-21',
      instante: new Date('2027-01-22T03:00:00.000Z'),
    });
    // A loja em UTC (ou num fuso que o Intl conhece) acaba o dia à meia-noite dela.
    expect(prazoDaResposta('2027-01-20', [], 'UTC').instante.toISOString()).toBe('2027-01-22T00:00:00.000Z');
    expect(prazoDaResposta('2027-01-20', [], 'America/Manaus').instante.toISOString()).toBe('2027-01-22T04:00:00.000Z');
    // Sem fuso (ou um que o Intl não conhece — o fuso gravado na loja é texto livre): o da operação.
    expect(prazoDaResposta('2027-01-20', [], null).instante.toISOString()).toBe('2027-01-22T03:00:00.000Z');
    expect(prazoDaResposta('2027-01-20', [], 'Fuso/Que_Nao_Existe').instante.toISOString()).toBe('2027-01-22T03:00:00.000Z');
    // A virada do ano: qui. 31/12/2026 → 01/01 é feriado → sáb. 02/01/2027.
    expect(prazoDaResposta('2026-12-31', [], 'America/Sao_Paulo')).toEqual({
      diaUtil: '2027-01-02',
      instante: new Date('2027-01-03T03:00:00.000Z'),
    });
  });

  it('os feriados da loja (marcados na Escala) também não contam, e se juntam aos nacionais', () => {
    // qua. 20/01 com a loja fechada na qui. 21/01 → sex. 22/01.
    expect(proximoDiaUtil('2027-01-20', ['2027-01-21'])).toBe('2027-01-22');
    // Dois feriados da loja seguidos e o domingo: sex. 22/01 → seg. 25/01 fechado → ter. 26/01.
    expect(proximoDiaUtil('2027-01-22', ['2027-01-23', '2027-01-25'])).toBe('2027-01-26');
    // O feriado da loja no meio da Semana Santa: qua. 24/03 → qui. 25/03 da loja → sex. 26/03 (Paixão) → sáb. 27/03.
    expect(proximoDiaUtil('2027-03-24', ['2027-03-25'])).toBe('2027-03-27');
    expect(prazoDaResposta('2027-01-20', ['2027-01-21'], 'America/Sao_Paulo').diaUtil).toBe('2027-01-22');
  });

  it('ehDiaUtil: o domingo e o feriado não; o sábado e os dias comuns sim', () => {
    expect(ehDiaUtil('2027-01-24', [])).toBe(false); // domingo
    expect(ehDiaUtil('2027-01-23', [])).toBe(true); // sábado
    expect(ehDiaUtil('2027-01-21', [])).toBe(true);
    expect(ehDiaUtil('2027-01-21', ['2027-01-21'])).toBe(false);
    expect(ehDiaUtil('2027-01-21', new Set(['2027-01-21']))).toBe(false);
    expect(ehDiaUtil('2027-01-21T15:00:00Z', ['2027-01-21'])).toBe(false);
  });

  it('a meia-noite no fuso da loja, a do horário de verão e o fuso desconhecido', () => {
    expect(meiaNoiteNoFuso('2027-01-22', 'America/Sao_Paulo').toISOString()).toBe('2027-01-22T03:00:00.000Z');
    expect(meiaNoiteNoFuso('2027-01-22', 'UTC').toISOString()).toBe('2027-01-22T00:00:00.000Z');
    expect(meiaNoiteNoFuso('2027-01-22', 'America/Rio_Branco').toISOString()).toBe('2027-01-22T05:00:00.000Z');
    // Um fuso com horário de verão (Nova York, −5 no inverno e −4 no verão): as duas passadas acertam a virada.
    expect(meiaNoiteNoFuso('2027-01-22', 'America/New_York').toISOString()).toBe('2027-01-22T05:00:00.000Z');
    expect(meiaNoiteNoFuso('2027-07-22', 'America/New_York').toISOString()).toBe('2027-07-22T04:00:00.000Z');
    expect(meiaNoiteNoFuso('2027-03-15', 'America/New_York').toISOString()).toBe('2027-03-15T04:00:00.000Z');
    expect(fusoValido('America/Sao_Paulo')).toBe('America/Sao_Paulo');
    expect(fusoValido('UTC')).toBe('UTC');
    expect(fusoValido('')).toBe(FUSO_OPERACAO);
    expect(fusoValido(null)).toBe(FUSO_OPERACAO);
    expect(fusoValido(undefined)).toBe(FUSO_OPERACAO);
    expect(fusoValido("America/Sao_Paulo'; drop table x; --")).toBe(FUSO_OPERACAO);
  });

  it('dia que não é dia de calendário é recusado (nunca vira "Invalid Date" calado)', () => {
    expect(() => proximoDiaUtil('20/01/2027')).toThrow('dia inválido');
    expect(() => proximoDiaUtil('')).toThrow('dia inválido');
  });
});
