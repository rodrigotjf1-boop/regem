import { mesDaPessoa, type DiaLido } from '../../pacote-contador/pacote.ponto';
import { noPonto, semAHoraDeNinguem, type DoPonto } from './ponto-do-mes';

const ESCALA = { inicio: '11:00', fim: '19:20' };
const dia = (d: string, mais: Partial<DiaLido> = {}): DiaLido => ({
  dia: `2026-11-${d}`, escala: ESCALA, dito: null, extraMin: 0, noiteMin: 0,
  batidas: [['entrada', '11:00'], ['intervalo_inicio', '15:00'], ['intervalo_fim', '16:00'], ['saida', '19:20']], ...mais,
});
const SEM_BATER = { batidas: [] };
const pessoa = (dias: DiaLido[], mais: Partial<DoPonto> = {}): DoPonto => ({
  mes: mesDaPessoa(dias), trabalhadoMin: 440 * dias.filter((d) => d.batidas.length).length, semHoras: false, diasSemHoras: [], naSecullum: null, ...mais,
});
const LA = { faltam: [], semLigacao: false, veio: true };

describe('o ponto de cada pessoa na divisão da gorjeta', () => {
  it('quem bateu tudo: as horas, e nada a dizer', () => {
    expect(noPonto(pessoa([dia('02'), dia('03')]))).toEqual({
      minutos: 880, trabalhou: true, semBatida: false, incompleto: null, naSecullum: null, faltas: 0, abonados: 0,
    });
  });

  it('a saída que falta sai com o dia; a falta e o dia abonado são contados, sem o motivo', () => {
    const p = noPonto(pessoa([
      dia('02'), dia('03', { batidas: [['entrada', '11:00']] }), dia('04', SEM_BATER), dia('05', { ...SEM_BATER, dito: 'abonado' }),
    ]))!;
    expect(p).toMatchObject({ trabalhou: true, semBatida: false, faltas: 1, abonados: 1 });
    expect(p.incompleto).toContain('03/11');
    expect(JSON.stringify(p)).not.toMatch(/atestado|justific/i);
  });

  it('estava na escala e não bateu nenhuma vez: a hora falta, e não vale zero trabalhado', () => {
    expect(noPonto(pessoa([dia('02', SEM_BATER), dia('03', SEM_BATER)]))).toMatchObject({ minutos: 0, trabalhou: false, semBatida: true, faltas: 0 });
  });

  it('nada no mês, nem turno: a pessoa não é da conta', () => {
    expect(noPonto(pessoa([]))).toBeNull();
  });

  it.each([
    ['os dias que ainda não chegaram', { faltam: ['2026-11-14', '2026-11-15'], semLigacao: false, veio: true }, {}, 'o ponto de 14 e 15/11 ainda não chegou da Secullum'],
    ['sem ligação com o cadastro de lá', { faltam: ['2026-11-14'], semLigacao: true, veio: false }, {}, 'sem ligação com o cadastro da Secullum'],
    ['bateu, e o cálculo de um dia não veio', LA, { diasSemHoras: ['2026-11-03'], semHoras: true }, 'as horas de 03/11 ainda não chegaram da Secullum'],
    ['bateu, e o cálculo do mês não veio', LA, { semHoras: true }, 'as horas do mês ainda não chegaram da Secullum'],
  ])('na Secullum, %s', (_nome, naSecullum, mais, texto) => {
    expect(noPonto(pessoa([dia('02'), dia('03')], { naSecullum, ...mais }))!.naSecullum).toBe(texto);
  });

  it('na Secullum, quem só teve folga e abono não espera hora nenhuma', () => {
    expect(noPonto(pessoa([dia('02', { ...SEM_BATER, dito: 'abonado' })], { naSecullum: LA, semHoras: true }))).toMatchObject({ naSecullum: null, abonados: 1 });
  });
});

describe('quando não há a hora de ninguém', () => {
  const de = (...L: DoPonto[]) => L.map((p) => noPonto(p)!);
  const semBater = pessoa([dia('02', SEM_BATER)]);
  const esperando = pessoa([dia('02')], { trabalhadoMin: 0, semHoras: true, naSecullum: LA });

  it('ninguém bateu o ponto no Regem: diz uma vez só', () => {
    expect(semAHoraDeNinguem('2026-11', de(semBater, semBater), false)).toBe('Ninguém bateu o ponto em novembro nesta loja');
  });

  it('a Secullum ainda não mandou nada do mês', () => {
    expect(semAHoraDeNinguem('2026-11', de(esperando, esperando), true)).toBe('As horas de novembro ainda não chegaram da Secullum');
  });

  it('basta a hora de uma pessoa, ou não haver ninguém no mês, para o recado não aparecer', () => {
    expect(semAHoraDeNinguem('2026-11', de(semBater, pessoa([dia('02')])), false)).toBeNull();
    expect(semAHoraDeNinguem('2026-11', [], false)).toBeNull();
  });
});
