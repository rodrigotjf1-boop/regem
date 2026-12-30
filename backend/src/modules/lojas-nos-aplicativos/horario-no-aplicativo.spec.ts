import { compararHorarios, diasEmPalavras, faixasIguais, quantoTempo, semanaDaLoja, semanaDoIfood } from './horario-no-aplicativo';

// O horário da semana da loja contra o do iFood: a diferença em uma frase, e nenhuma acusação por causa do jeito de escrever.

const DIAS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const loja = (dias: number[], abre: string, fecha: string) => dias.map((dia) => ({ dia, abre, fecha, ativo: true }));
const turno = (dia: number, inicio: string, duracao: number) => ({ id: `t${dia}${inicio}`, dia: DIAS[dia], inicio, duracao });
const TODOS = [0, 1, 2, 3, 4, 5, 6];
const comparar = (daLoja: unknown, turnos: unknown[]) => compararHorarios(semanaDaLoja(daLoja)!, semanaDoIfood({ shifts: turnos })!);

describe('o horário da loja contra o do iFood', () => {
  it('igual quando o iFood quebra na meia-noite o turno que vira o dia, também do sábado para o domingo', () => {
    const daLoja = loja(TODOS, '19:00', '02:00');
    const doApp = TODOS.flatMap((d) => [turno(d, '19:00:00', 299), turno(d, '00:00:00', 120)]);
    expect(comparar(daLoja, doApp)).toEqual({ igual: true });
  });

  it('23:59 no iFood é a meia-noite da loja', () => {
    expect(comparar(loja([1], '18:00', '00:00'), [turno(1, '18:00:00', 359)])).toEqual({ igual: true });
  });

  it('diz quanto fecha depois, abre antes, e o dia em que não abre', () => {
    const daLoja = loja([1, 2, 3, 4, 5, 6], '11:00', '23:00');
    const depois = comparar(daLoja, [1, 2, 3, 4, 5, 6].map((d) => turno(d, '11:00:00', 750)));
    expect(depois).toMatchObject({ igual: false, frase: 'Fecha 30 minutos depois da loja' });
    expect(faixasIguais((depois as any).dias, 'loja')).toEqual([{ faixa: '11:00 às 23:00', dias: 'segunda a sábado' }]);
    expect(faixasIguais((depois as any).dias, 'app')).toEqual([{ faixa: '11:00 às 23:30', dias: 'segunda a sábado' }]);
    expect(comparar(loja([2], '11:00', '15:00'), [turno(2, '09:30:00', 330)])).toMatchObject({ frase: 'Abre 1 hora e 30 minutos antes da loja' });
    expect(comparar(loja([1, 2], '11:00', '15:00'), [turno(1, '11:00:00', 240)])).toMatchObject({ frase: 'Não abre na terça' });
    expect(comparar(loja([1], '11:00', '15:00'), [turno(1, '11:00:00', 240), turno(0, '11:00:00', 240)])).toMatchObject({ frase: 'Abre no domingo, e a loja não' });
  });

  it('dois turnos no dia contra um corrido: é outro horário, com as duas faixas escritas', () => {
    const daLoja = [...loja([5], '11:00', '15:00'), ...loja([5], '18:00', '23:00')];
    const c = comparar(daLoja, [turno(5, '11:00:00', 720)]);
    expect(c).toEqual({ igual: false, frase: 'O horário é outro na sexta', dias: [{ dia: 5, loja: '11:00 às 15:00 e 18:00 às 23:00', app: '11:00 às 23:00' }] });
  });

  it('sem horário cadastrado, ou com um turno que não se entende, não compara', () => {
    expect(semanaDaLoja([])).toBeNull();
    expect(semanaDaLoja(null)).toBeNull();
    expect(semanaDoIfood({})).toBeNull();
    expect(semanaDoIfood(null)).toBeNull();
    expect(semanaDoIfood({ shifts: [turno(1, '11:00:00', 720), { dia: 'FERIADO', inicio: '11:00:00', duracao: 60 }] })).toBeNull();
    expect(semanaDoIfood({ shifts: [turno(1, '11:00:00', 0)] })).toBeNull();
  });

  it('o dia desligado no cadastro não abre', () => {
    expect(comparar([...loja([1], '11:00', '15:00'), { dia: 2, abre: '11:00', fecha: '15:00', ativo: false }], [turno(1, '11:00:00', 240)])).toEqual({ igual: true });
  });

  it('os dias e o tempo em palavras', () => {
    expect(diasEmPalavras(TODOS)).toBe('todos os dias');
    expect(diasEmPalavras([6, 0])).toBe('sábado e domingo');
    expect(diasEmPalavras([1, 2, 3, 5])).toBe('segunda a quarta e sexta');
    expect([quantoTempo(1), quantoTempo(60), quantoTempo(135)]).toEqual(['1 minuto', '1 hora', '2 horas e 15 minutos']);
  });
});
