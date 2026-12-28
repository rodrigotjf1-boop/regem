import { diaParaPedir, mensagemParaAClinica, movimentoDaLoja, type ParaEscolher, type QuemVai } from './dia-calmo';

// O DIA QUE A MENSAGEM PEDE À CLÍNICA. Hoje é o do desenho: terça, 23/02/2027.

const HOJE = '2027-02-23';
/** Segunda a sexta com a mesma venda, menos a terça, a manhã mais calma. */
const VENDAS = [1, 2, 3, 4, 5].map((dia) => ({ dia, dias: 8, manha: dia === 2 ? 400 : 900 + dia, total: 9000 - dia }));
const vai = (nome: string, x: Partial<QuemVai> = {}): QuemVai => ({ nome, antesDe: null, valeAte: null, jaDevia: false, naoTrabalha: () => false, ...x });
const pedir = (quem: QuemVai[], x: Partial<ParaEscolher> = {}) => diaParaPedir({ hoje: HOJE, quem, feriados: new Map(), movimento: movimentoDaLoja(VENDAS), ...x });
const CALMA = 'Terça é a manhã mais calma da loja, pelas vendas das últimas 8 semanas.';

describe('a manhã mais calma da loja', () => {
  it('pela média da manhã de cada dia da semana; quem não vende de manhã compara o dia inteiro', () => {
    expect(movimentoDaLoja(VENDAS)).toEqual({ parte: 'manhã', dias: [2, 1, 3, 4, 5] });
    expect(movimentoDaLoja(VENDAS.map((v) => ({ ...v, manha: 0 })))).toEqual({ parte: 'dia', dias: [5, 4, 3, 2, 1] });
    // A segunda em que a loja abriu só metade das vezes não parece calma por isso.
    expect(movimentoDaLoja(VENDAS.map((v) => (v.dia === 1 ? { ...v, dias: 4, manha: 2400 } : v)))!.dias).toEqual([2, 3, 4, 5, 1]);
  });

  it('com pouca venda para comparar, nenhuma é a mais calma; o fim de semana não entra', () => {
    expect(movimentoDaLoja([])).toBeNull();
    expect(movimentoDaLoja(VENDAS.map((v) => ({ ...v, dias: 3 })))).toBeNull();
    expect(movimentoDaLoja([0, 1, 5, 6].map((dia) => ({ dia, dias: 8, manha: 1, total: 1 })))).toBeNull();
  });
});

describe('o dia para pedir', () => {
  it('como no desenho: a terça que vem para quem tem tempo, e o dia seguinte para quem volta ou muda antes dela', () => {
    const rotina = pedir([vai('Dora', { valeAte: '2027-03-10' }), vai('Nilo', { valeAte: '2027-03-10' })]);
    expect(rotina).toEqual({ de: '2027-02-24', ate: '2027-05-24', dia: '2027-03-02', antesDe: null, dica: CALMA });
    expect(pedir([vai('Caíque', { antesDe: '2027-02-25' })])).toEqual({ de: '2027-02-24', ate: '2027-02-24', dia: '2027-02-24', antesDe: '2027-02-25', dica: 'Pedi o primeiro dia livre, porque o prazo é curto.' });
    expect(pedir([vai('Igor', { antesDe: '2027-03-01' })])).toMatchObject({ ate: '2027-02-28', dia: '2027-02-24', antesDe: '2027-03-01' });
  });

  it('fora da folga, das férias e do feriado; se a mais calma não serve, a mais calma entre as que servem', () => {
    const dora = vai('Dora', { valeAte: '2027-03-10', naoTrabalha: (d) => d === '2027-03-02' });
    expect(pedir([dora])).toMatchObject({ dia: '2027-03-09', dica: CALMA });
    const nuncaNaTerca = vai('Dora', { valeAte: '2027-03-10', naoTrabalha: (d) => ['2027-03-02', '2027-03-09'].includes(d) });
    expect(pedir([nuncaNaTerca])).toMatchObject({ dia: '2027-03-01', dica: 'Segunda é a manhã mais calma entre os dias que servem, pelas vendas das últimas 8 semanas.' });
    expect(pedir([vai('Dora')], { feriados: new Map([['2027-03-02', 'Aniversário da cidade']]) }).dia).toBe('2027-03-09');
    expect(pedir([vai('Dora')], { movimento: null })).toMatchObject({ dia: '2027-02-24', dica: 'Pedi o primeiro dia livre.' });
  });

  it('o que já devia ter sido feito vai para o primeiro dia livre, sem esperar a manhã calma', () => {
    const antes = { dia: '2027-02-24', dica: 'Quanto antes, melhor: pedi o primeiro dia livre.' };
    for (const x of [{ jaDevia: true }, { antesDe: '2027-02-20' }, { valeAte: '2027-02-10' }, { valeAte: HOJE }]) expect(pedir([vai('Bia', x)])).toMatchObject({ ...antes, antesDe: null });
    // Junto com quem ainda tem prazo, o limite é o dele.
    expect(pedir([vai('Bia', { jaDevia: true }), vai('Igor', { antesDe: '2027-03-01' })])).toMatchObject({ ...antes, ate: '2027-02-28', antesDe: '2027-03-01' });
  });

  it('quando nenhum dia serve a todos, vai o mais perto e a frase diz; quem volta amanhã só pode fazer hoje', () => {
    const sempreFora = vai('Dora', { antesDe: '2027-02-27', naoTrabalha: () => true });
    expect(pedir([sempreFora])).toMatchObject({ dia: '2027-02-24', dica: 'Até sexta, 26/02, não há dia em que Dora trabalhe. Pedi o primeiro.' });
    expect(pedir([sempreFora, vai('Nilo')]).dica).toBe('Até sexta, 26/02, não há dia em que todos trabalhem. Pedi o primeiro.');
    expect(pedir([vai('Caíque', { antesDe: '2027-02-24' })])).toMatchObject({ de: HOJE, ate: HOJE, dia: HOJE });
    // Sexta, 26/02: quem volta na segunda só tem o sábado e o domingo.
    expect(diaParaPedir({ hoje: '2027-02-26', quem: [vai('Caíque', { antesDe: '2027-03-01' })], feriados: new Map(), movimento: null })).toMatchObject({
      dia: '2027-02-27', dica: 'Não há dia útil antes do prazo. Pedi o mais perto: confira se a clínica abre.',
    });
  });

  it('o dia que a pessoa trocou fica como ela quis, com o que conferir nele', () => {
    const dica = (escolhido: string, quem = [vai('Dora')]) => pedir(quem, { escolhido, feriados: new Map([['2027-03-03', 'Aniversário da cidade']]) });
    expect(dica('2027-03-04')).toEqual({ de: '2027-02-24', ate: '2027-05-24', dia: '2027-03-04', antesDe: null, dica: '' });
    expect(dica('2027-02-27').dica).toBe('Cai num sábado: confira se a clínica abre.');
    expect(dica('2027-02-28').dica).toBe('Cai num domingo: confira se a clínica abre.');
    expect(dica('2027-03-03').dica).toBe('É feriado: Aniversário da cidade.');
    const folga = { naoTrabalha: () => true };
    expect(dica('2027-03-04', [vai('Dora', folga), vai('Nilo', folga)]).dica).toBe('Nesse dia Dora e Nilo não trabalham.');
    expect(dica('2027-02-27', [vai('Dora', folga)]).dica).toBe('Cai num sábado: confira se a clínica abre. Nesse dia Dora não trabalha.');
  });
});

describe('a mensagem', () => {
  it('leva o nome, a função e o tipo do exame, e o prazo de quem tem menos tempo', () => {
    expect(
      mensagemParaAClinica({
        loja: 'Burger da Praça · Loja Centro', hoje: HOJE, dia: '2027-03-02', antesDe: null,
        quem: [{ nome: 'Dora', funcao: 'Auxiliar de limpeza', exame: 'rotina' }, { nome: 'Nilo', funcao: '', exame: 'rotina' }],
      }),
    ).toBe('Olá. Aqui é da Burger da Praça · Loja Centro. Queremos marcar:\n\nDora, auxiliar de limpeza: exame de rotina\nNilo: exame de rotina\n\nPode ser terça, 02/03, de manhã?');
    const volta = { loja: 'Loja Norte', hoje: HOJE, quem: [{ nome: 'Caíque', funcao: 'Atendente', exame: 'volta' as const }] };
    expect(mensagemParaAClinica({ ...volta, dia: '2027-02-24', antesDe: '2027-02-25' })).toMatch(/: exame da volta ao trabalho\n\nPode ser quarta, 24\/02, de manhã\? Precisa ser antes de quinta, 25\/02\.$/);
    expect(mensagemParaAClinica({ ...volta, dia: HOJE, antesDe: '2027-02-24' })).toMatch(/Pode ser hoje\? Precisa ser antes de quarta, 24\/02\.$/);
    // Para onde ele vai: é para o risco da função nova que a clínica examina.
    const igor = { nome: 'Igor', funcao: 'Atendente', exame: 'mudanca' as const, para: 'Chapeiro' };
    expect(mensagemParaAClinica({ ...volta, quem: [igor], dia: '2027-02-24', antesDe: '2027-03-01' })).toContain('\n\nIgor, atendente: exame de mudança de função, para chapeiro\n\n');
  });
});
