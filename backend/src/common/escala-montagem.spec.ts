// As contas em volta do montador: o resumo do que a montagem leu, o que muda e o plano do que se grava ao publicar.
import { mudancas, planoDaPublicacao, resumoDaEscala, type LinhaDaEscala } from './escala-montagem';
import type { TurnoDoMontador, TurnoMontado } from './montador-da-escala';

const NOITE: TurnoDoMontador = { horaInicio: '19:00', horaFim: '03:40', pausaInicio: '22:00', pausaFim: '23:00' };
const HORARIOS = new Map([['noite', NOITE]]);

const linha = (id: string, p: string | null, d: string, extra: Partial<LinhaDaEscala> = {}): LinhaDaEscala => ({
  id,
  colaboradorId: p,
  data: d,
  daLoja: true,
  etiquetaId: 'AT1',
  funcaoId: 'at',
  turnoId: 'noite',
  horaInicio: '19:00',
  horaFim: '03:40',
  pausaInicio: '22:00',
  pausaFim: '23:00',
  presenca: 'prevista',
  oferecida: false,
  ...extra,
});
const turno = (p: string, d: string, extra: Partial<TurnoMontado> = {}): TurnoMontado => ({ colaboradorId: p, data: d, etiquetaId: 'AT1', funcaoId: 'at', turnoId: 'noite', pausaInicio: null, pausaFim: null, ...extra });

const plano = (o: { antes?: LinhaDaEscala[]; vagos?: LinhaDaEscala[]; ocupados?: string[]; turnos: TurnoMontado[]; semGente?: { regraId: string; data: string; pede: number; tem: number }[]; criarVagas?: boolean }) =>
  planoDaPublicacao(
    { antes: o.antes ?? [], vagos: o.vagos ?? [], ocupados: new Set(o.ocupados ?? []), postos: new Map([['at', ['AT1', 'AT2']], ['ge', ['GE1']]]), horarios: HORARIOS },
    { turnos: o.turnos, semGente: o.semGente ?? [] },
    new Map([['frente', ['ge', 'at']]]),
    o.criarVagas === true,
  );

describe('o resumo do que a montagem leu', () => {
  const base = [linha('a', 'lia', '2027-02-01'), linha('b', 'lia', '2027-01-20')];
  const r = (l: LinhaDaEscala[]) => resumoDaEscala(l, '2027-02-01', '2027-02-28');
  it('não depende da ordem e muda com a pessoa, o horário, o posto e a presença no período', () => {
    expect(r([...base].reverse())).toBe(r(base));
    for (const mudou of [{ colaboradorId: 'marta' }, { pausaInicio: '23:00' }, { etiquetaId: 'AT2' }, { presenca: 'presente' }, { oferecida: true }]) expect(r([{ ...base[0], ...mudou }, base[1]])).not.toBe(r(base));
  });
  it('a presença marcada num dia de antes do período não derruba a montagem', () => {
    expect(r([base[0], { ...base[1], presenca: 'presente' }])).toBe(r(base));
  });
});

describe('o que muda', () => {
  it('por pessoa e dia, com a pausa; trocar só o posto não é mudança', () => {
    const antes = [linha('a', 'lia', '2027-02-01'), linha('b', 'lia', '2027-02-02'), linha('c', 'marta', '2027-02-03', { etiquetaId: 'GE1' })];
    const depois = [turno('lia', '2027-02-01', { etiquetaId: 'AT2' }), turno('marta', '2027-02-03', { etiquetaId: 'GE1', pausaInicio: '23:00', pausaFim: '00:00' }), turno('bia', '2027-02-02')];
    expect(mudancas(antes, depois, HORARIOS)).toEqual([
      { p: 'bia', d: '2027-02-02', antes: null, depois: '19:00–03:40 (pausa 22:00)' },
      { p: 'lia', d: '2027-02-02', antes: '19:00–03:40 (pausa 22:00)', depois: null },
      { p: 'marta', d: '2027-02-03', antes: '19:00–03:40 (pausa 22:00)', depois: '19:00–03:40 (pausa 23:00)' },
    ]);
  });
});

describe('o plano do que se grava', () => {
  it('o turno igual fica; o que mudou sai e entra de novo', () => {
    const p = plano({
      antes: [linha('fica', 'lia', '2027-02-01'), linha('pausa', 'lia', '2027-02-02'), linha('horario', 'lia', '2027-02-03', { horaFim: '01:00' }), linha('folga', 'lia', '2027-02-04')],
      turnos: [turno('lia', '2027-02-01'), turno('lia', '2027-02-02', { pausaInicio: '23:00', pausaFim: '00:00' }), turno('lia', '2027-02-03')],
    });
    expect(p.manter).toEqual(['fica']);
    expect(p.tirar.sort()).toEqual(['folga', 'horario', 'pausa']);
    expect(p.por.map((t) => [t.data, t.pausaInicio])).toEqual([['2027-02-02', '23:00'], ['2027-02-03', null]]);
  });

  it('o turno com o horário do dia (cobrindo outro horário) fica com o horário dele, igual ou novo', () => {
    const cedo = { horaInicio: '18:00', horaFim: '02:40', pausaInicio: '21:00', pausaFim: '22:00' };
    const p = plano({ antes: [linha('fica', 'lia', '2027-02-01', cedo)], turnos: [turno('lia', '2027-02-01', cedo), turno('lia', '2027-02-02', cedo)] });
    expect(p).toMatchObject({ manter: ['fica'], tirar: [], por: [{ data: '2027-02-02', ...cedo }] });
    expect(mudancas([linha('fica', 'lia', '2027-02-01', cedo)], [turno('lia', '2027-02-01', cedo)], HORARIOS)).toEqual([]);
    expect(mudancas([linha('x', 'lia', '2027-02-01')], [turno('lia', '2027-02-01', cedo)], HORARIOS)).toEqual([{ p: 'lia', d: '2027-02-01', antes: '19:00–03:40 (pausa 22:00)', depois: '18:00–02:40 (pausa 21:00)' }]);
  });

  it('a vaga sem gente sai quando a montagem ocupa o posto dela; a outra fica', () => {
    const p = plano({ vagos: [linha('v1', null, '2027-02-01'), linha('v2', null, '2027-02-02')], turnos: [turno('lia', '2027-02-01')] });
    expect(p.tirar).toEqual(['v1']);
    expect(p.vagas).toEqual([]);
  });

  it('os turnos sem gente só viram vagas quando a pessoa pede, num posto livre da função', () => {
    const semGente = [{ regraId: 'frente', data: '2027-02-01', pede: 2, tem: 1 }];
    expect(plano({ turnos: [turno('lia', '2027-02-01')], semGente }).vagas).toEqual([]);
    // A gerente é a primeira função da regra, mas o posto dela já tem dono.
    expect(plano({ turnos: [turno('lia', '2027-02-01')], semGente, ocupados: ['GE1|2027-02-01|noite'], criarVagas: true })).toMatchObject({
      vagas: [{ data: '2027-02-01', turnoId: 'noite', etiquetaId: 'AT2', funcaoId: 'at' }],
      vagasSemPosto: 0,
    });
  });

  it('a vaga que já existia conta, a mesma vaga serve a duas regras e a falta de posto é dita', () => {
    const semGente = [{ regraId: 'frente', data: '2027-02-01', pede: 2, tem: 1 }];
    // A que já existia volta na lista do que dá para oferecer; a de outro dia, não.
    const comVaga = plano({ turnos: [turno('lia', '2027-02-01')], vagos: [linha('v', null, '2027-02-01', { etiquetaId: 'AT2' }), linha('w', null, '2027-02-05')], semGente, criarVagas: true });
    expect(comVaga.vagas).toEqual([]);
    expect(comVaga.vagasDeAntes.map((v) => v.id)).toEqual(['v']);
    expect(plano({ turnos: [turno('lia', '2027-02-01')], semGente: [...semGente, ...semGente], criarVagas: true }).vagas).toHaveLength(1);
    expect(plano({ turnos: [turno('lia', '2027-02-01')], semGente: [{ regraId: 'frente', data: '2027-02-01', pede: 5, tem: 1 }], criarVagas: true })).toMatchObject({ vagas: [{ etiquetaId: 'GE1' }, { etiquetaId: 'AT2' }], vagasSemPosto: 2 });
  });
});
