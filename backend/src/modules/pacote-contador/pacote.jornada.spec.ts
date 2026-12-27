// As horas por semana, o horário e as folgas de cada pessoa. Funções puras, sem banco.
import { CENTRO, doPresidente, NORTE } from './pacote.exemplo.teste-spec';
import type { JornadaDaPessoa } from './pacote.fatos';
import { jornada } from './pacote.folha';
import { jornadaDaPessoa, pelasRegras, type RegraDaEscala, type TurnoDaPessoa } from './pacote.jornada';

const turno = (inicio: string, fim: string, pausaInicio: string | null = null, pausaFim: string | null = null): TurnoDaPessoa => ({ inicio, fim, pausaInicio, pausaFim });
const TARDE = turno('14:00', '23:00', '18:00', '19:00');
const regra = (tipo: string, folgas: number[], t: TurnoDaPessoa = TARDE): RegraDaEscala => ({ ...t, tipo, folgas });

describe('pela regra da Escala', () => {
  it('5x2: os cinco dias, sem o intervalo, e as folgas de segunda a domingo', () => {
    expect(pelasRegras([regra('5x2', [0, 1])])).toEqual({ horasPorSemana: 40, horario: '14:00 às 23:00', folgas: 'segunda e domingo' });
    expect(pelasRegras([regra('4x3', [1, 2, 3], turno('11:00', '22:00', '15:00', '16:00'))])).toMatchObject({ horasPorSemana: 40, folgas: 'segunda, terça e quarta' });
  });

  it('12x36: três dias e meio por semana, em média', () => {
    expect(pelasRegras([regra('12x36', [], turno('18:00', '06:00', '00:00', '01:00'))])).toEqual({ horasPorSemana: 38.5, horario: '18:00 às 06:00', folgas: 'dia sim, dia não' });
  });

  it('dois turnos fixos somam, e a folga é o dia livre nos dois', () => {
    const almoco = regra('horista', [0, 4, 5, 6], turno('11:00', '15:00'));
    const noite = regra('horista', [0, 1, 2, 3], turno('18:00', '23:00'));
    expect(pelasRegras([almoco, noite])).toEqual({ horasPorSemana: 27, horario: '11:00 às 15:00 e 18:00 às 23:00', folgas: 'domingo' });
    expect(pelasRegras([regra('horista', [1]), regra('horista', [2])])).toMatchObject({ folgas: 'sem dia fixo' });
  });

  it('a regra que não diz os dias, ou duas que revezam, não dão uma conta certa', () => {
    expect(pelasRegras([])).toBeNull();
    expect(pelasRegras([regra('horista', [])])).toBeNull();
    expect(pelasRegras([regra('12x36', []), regra('horista', [0])])).toBeNull();
    expect(pelasRegras([regra('5x2', [0, 1], turno('', ''))])).toBeNull();
  });
});

describe('pelo cadastro e pelos turnos, quando não há regra', () => {
  it('o tipo diz os dias e os turnos dizem as horas, em qualquer horário', () => {
    expect(jornadaDaPessoa('5x2', [], [turno('10:00', '18:00'), turno('14:00', '22:00')])).toEqual({ horasPorSemana: 40, horario: '10:00 às 18:00 e 14:00 às 22:00', folgas: '2 por semana, sem dia fixo' });
    expect(jornadaDaPessoa('12x36', [], [turno('07:00', '19:00', '12:00', '13:00')])).toMatchObject({ horasPorSemana: 38.5, folgas: 'dia sim, dia não' });
  });

  it('sem o tipo ou sem um turno só, diz o que falta em vez de um número', () => {
    expect(jornadaDaPessoa('outro', [], [TARDE])).toEqual({ falta: 'jornada' });
    expect(jornadaDaPessoa('horista', [], [TARDE])).toEqual({ falta: 'jornada' });
    expect(jornadaDaPessoa('5x2', [], [])).toEqual({ falta: 'horario' });
    expect(jornadaDaPessoa('5x2', [], [turno('10:00', '18:00'), turno('14:00', '20:00')])).toEqual({ falta: 'horario' });
  });

  it('a regra vale antes do cadastro', () => {
    expect(jornadaDaPessoa('outro', [regra('5x2', [1, 2])], [])).toMatchObject({ horasPorSemana: 40, folgas: 'segunda e terça' });
  });
});

describe('a parte "Jornada nova"', () => {
  const pessoa = (id: string, o: Partial<JornadaDaPessoa> = {}): JornadaDaPessoa => ({
    id, nome: `Pessoa ${id}`, loja: CENTRO, funcao: 'Atendente', horasPorSemana: 38.5, horario: '14:00 às 23:00', folgas: 'segunda e terça', falta: null, ...o,
  });
  const sem = (id: string, falta: 'jornada' | 'horario', loja = CENTRO): JornadaDaPessoa => pessoa(id, { loja, falta, horasPorSemana: null, horario: null, folgas: null });

  it('cada falta leva à tela que a resolve', () => {
    const p = jornada({ pessoas: [pessoa('a'), sem('b', 'horario'), sem('c', 'jornada', NORTE)] }, doPresidente);
    expect(p.faltas.map((f) => [f.lojaId, f.texto, f.onde?.rota])).toEqual([
      ['centro', 'Pessoa b: o horário não está na Escala', '/escala'],
      ['norte', 'Pessoa c: a jornada não está no cadastro', '/cadastros'],
    ]);
    expect(p.linhas.map((l) => l.v)).toEqual(['38,5 horas por semana, 14:00 às 23:00, folga: segunda e terça', 'Sem o horário na Escala', 'Sem a jornada no cadastro']);
  });

  it('muita gente sem a jornada vira uma linha por loja', () => {
    const p = jornada({ pessoas: [sem('a', 'jornada'), sem('b', 'jornada'), sem('c', 'horario'), sem('d', 'jornada', NORTE)] }, doPresidente);
    expect(p.faltas.map((f) => f.texto)).toEqual([
      'Loja Centro: 2 pessoas sem a jornada no cadastro', 'Loja Centro: 1 pessoa sem o horário na Escala', 'Loja Norte: 1 pessoa sem a jornada no cadastro',
    ]);
  });
});
