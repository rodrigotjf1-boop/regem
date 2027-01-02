import { somarDias } from '../perfil-cliente/calendario-regra';
import { COISAS, doDesenho, HOJE, MUDANCA, NA_TELA } from './desenho-do-lixo.teste-spec';
import {
  antesEDepois, calada, diasSemRegistro, linhasDoLixo, oQueSeRepete, paraFalar, periodoDoMes, proximasDatas, quantoAMenos, situacaoDoLixo, tetoDeHoje, totalDoLixo, valeHoje,
  valeuEmCentavos, type Anotacao, type Mudanca,
} from './o-que-se-repete';

const MES = periodoDoMes(HOJE);
const noMes = (l: Anotacao[]) => l.filter((a) => a.dia >= MES.de && a.dia <= MES.ate);
const dias = (l: Anotacao[]) => new Set(l.map((a) => a.dia));
/** Um item anotado nestes dias, com a quantidade de cada um. */
const anotado = (l: [string, number | null, string?][], o: Partial<Anotacao> = {}): Anotacao[] =>
  l.map(([dia, quanto, motivo = 'Sobra do dia']) => ({ dia, loja: 'n', item: 'x', nome: 'Arroz', unidade: 'kg', quanto, motivo, centavos: quanto === null ? null : Math.round(quanto * 500), ...o }));

describe('a aba "O lixo" do protótipo', () => {
  it('soma o mês até ontem, por motivo, e as duas lojas dão o total', () => {
    const t = totalDoLixo(noMes(doDesenho()), true);
    expect(t.centavos).toBe(NA_TELA.total);
    expect(t.motivos.map((m) => [m.motivo, m.vezes, m.centavos])).toEqual(NA_TELA.motivos);
    expect(totalDoLixo(noMes(doDesenho('n')), true).centavos).toBe(NA_TELA.totalDaNorte);
    expect(totalDoLixo(noMes(doDesenho('n')), false).motivos.map((m) => [m.motivo, m.vezes])).toEqual([['Sobra do dia', 4], ['Validade', 1]]);
  });

  it('a lista sai na ordem e com a situação do desenho', () => {
    const l = linhasDoLixo(doDesenho(), MES, HOJE, [MUDANCA], true);
    expect(l.map((x) => [x.item, x.loja, x.quanto, x.vezes, x.motivo, x.centavos, x.situacao])).toEqual(NA_TELA.lista);
  });

  it('o molho sobra toda terça, e a mudança é o menor dos três, de meio em meio quilo', () => {
    const molho = linhasDoLixo(doDesenho('n'), MES, HOJE, [], false).find((x) => x.item === 'molho')!;
    expect(molho.repete).toEqual({ motivo: 'Sobra do dia', toda: 2, dias: [{ dia: '2027-05-25', quanto: 1.9 }, { dia: '2027-06-01', quanto: 2.1 }, { dia: '2027-06-08', quanto: 1.8 }] });
    expect(quantoAMenos(molho.repete!, molho.unidade)).toBe(1.5);
    expect(proximasDatas(2, 3, HOJE)).toEqual(['2027-06-15', '2027-06-22', '2027-06-29']);
  });

  it('a alface se repete por validade, sem dia certo', () => {
    const r = oQueSeRepete(doDesenho().filter((a) => a.item === 'alface'), HOJE)!;
    expect([r.motivo, r.dias.length, r.toda]).toEqual(['Validade', 5, null]);
  });

  it('diz quantos dias ficaram sem nenhuma anotação, por loja', () => {
    expect(diasSemRegistro(MES, dias(doDesenho('n')), null)).toBe(NA_TELA.semRegistroNaNorte);
    expect(diasSemRegistro(MES, dias(doDesenho('c')), null)).toBe(NA_TELA.semRegistroNaCentro);
  });

  it('a mudança do brownie valeu R$ 120,90', () => {
    expect(valeuEmCentavos({ somaAntes: 9 + 8 + 10 + 9, somaDepois: 2 + 0 + 3 + 0 }, COISAS.brownie.custo)).toBe(12090);
  });
});

describe('o período do mês', () => {
  it.each([
    ['2027-06-11', '2027-06-01', '2027-06-10', '2027-05-01', '2027-05-10', false],
    // No dia 1º, o mês que fechou contra o anterior a ele, inteiros.
    ['2027-06-01', '2027-05-01', '2027-05-31', '2027-04-01', '2027-04-30', true],
    ['2027-01-01', '2026-12-01', '2026-12-31', '2026-11-01', '2026-11-30', true],
    // O mês passado mais curto para no último dia dele.
    ['2027-03-31', '2027-03-01', '2027-03-30', '2027-02-01', '2027-02-28', false],
    ['2027-01-02', '2027-01-01', '2027-01-01', '2026-12-01', '2026-12-01', false],
    ['2028-03-30', '2028-03-01', '2028-03-29', '2028-02-01', '2028-02-29', false],
  ])('em %s, de %s a %s contra %s a %s', (hoje, de, ate, antesDe, antesAte, fechado) => {
    expect(periodoDoMes(hoje)).toEqual({ de, ate, antes: { de: antesDe, ate: antesAte }, fechado });
  });
});

describe('o que se repete', () => {
  it('três anotações na mesma noite são uma vez só', () => {
    expect(oQueSeRepete(anotado([['2027-06-08', 1], ['2027-06-08', 2], ['2027-06-08', 1], ['2027-06-01', 1]]), HOJE)).toBeNull();
    const r = oQueSeRepete(anotado([['2027-06-08', 0.1], ['2027-06-08', 0.2], ['2027-06-03', 1], ['2027-06-01', 1]]), HOJE)!;
    expect(r.dias.at(-1)).toEqual({ dia: '2027-06-08', quanto: 0.3 });
  });

  it('motivos diferentes não se somam, e o que se repete mais vence', () => {
    expect(oQueSeRepete(anotado([['2027-06-01', 1, 'Queda'], ['2027-06-02', 1, 'Validade'], ['2027-06-03', 1, 'Preparo']]), HOJE)).toBeNull();
    const dois = anotado([['2027-06-01', 1, 'Queda'], ['2027-06-02', 1, 'Queda'], ['2027-06-03', 1, 'Queda'], ['2027-06-04', 1, 'Validade'], ['2027-06-05', 1, 'Validade'], ['2027-06-06', 1, 'Validade'], ['2027-06-07', 1, 'Validade']]);
    expect(oQueSeRepete(dois, HOJE)!.motivo).toBe('Validade');
  });

  it('conta os últimos 30 dias: o que é mais velho não entra, nem o que foi anotado para a frente', () => {
    const limite = somarDias(HOJE, -30);
    expect(oQueSeRepete(anotado([[limite, 1], ['2027-06-02', 1], ['2027-06-03', 1]]), HOJE)!.dias).toHaveLength(3);
    expect(oQueSeRepete(anotado([[somarDias(limite, -1), 1], ['2027-06-02', 1], ['2027-06-03', 1]]), HOJE)).toBeNull();
    expect(oQueSeRepete(anotado([['2027-06-12', 1], ['2027-06-02', 1], ['2027-06-03', 1]]), HOJE)).toBeNull();
  });

  it('"toda terça" só quando foi em semanas seguidas e a última terça também', () => {
    expect(oQueSeRepete(anotado([['2027-05-18', 1], ['2027-06-01', 1], ['2027-06-08', 1]]), HOJE)!.toda).toBeNull();
    expect(oQueSeRepete(anotado([['2027-05-18', 1], ['2027-05-25', 1], ['2027-06-01', 1]]), HOJE)!.toda).toBeNull();
    // Na própria terça, a de hoje ainda não acabou: vale a da semana passada.
    expect(oQueSeRepete(anotado([['2027-05-18', 1], ['2027-05-25', 1], ['2027-06-01', 1]]), '2027-06-08')!.toda).toBe(2);
  });

  it('o que foi anotado sem escolher o item nunca se repete', () => {
    const sem = anotado([['2027-06-01', null], ['2027-06-02', null], ['2027-06-03', null], ['2027-06-04', null]], { item: null, nome: 'Anotado sem o item' });
    expect(oQueSeRepete(sem, HOJE)).toBeNull();
    expect(linhasDoLixo(sem, MES, HOJE, [], false)).toMatchObject([{ item: null, vezes: 4, quanto: null, situacao: 'solto', semValor: 4 }]);
  });

  it('no começo do mês, o que se repete aparece mesmo sem anotação nova; o que foi poucas vezes, não', () => {
    const l = anotado([['2027-05-18', 1], ['2027-05-25', 1], ['2027-06-01', 1]]);
    const t = periodoDoMes('2027-06-03');
    expect(linhasDoLixo(l.slice(0, 2), t, '2027-06-03', [], false)).toEqual([]);
    expect(linhasDoLixo(anotado([['2027-05-11', 1], ['2027-05-18', 1], ['2027-05-25', 1]]), t, '2027-06-03', [], false)).toMatchObject([{ vezes: 0, quanto: 0, situacao: 'repete' }]);
  });

  it('a mesma coisa em duas lojas são duas linhas, e a mudança de uma não vale na outra', () => {
    const l = [...anotado([['2027-06-01', 1]]), ...anotado([['2027-06-01', 1]], { loja: 'c' })];
    const m: Mudanca = { ...MUDANCA, loja: 'c', item: 'x' };
    expect(linhasDoLixo(l, MES, HOJE, [m], false).map((x) => [x.loja, x.situacao])).toEqual([['c', 'testa'], ['n', 'solto']]);
  });

  it('sem quantidade em algum dia, não há mudança para propor', () => {
    const r = oQueSeRepete(anotado([['2027-05-25', 1], ['2027-06-01', null], ['2027-06-08', 1]]), HOJE)!;
    expect(r.toda).toBe(2);
    expect(quantoAMenos(r, 'kg')).toBeNull();
  });
  it.each([['kg', 0.3, null], ['kg', 1.5, 1.5], ['un', 2.9, 2], ['g', 350, 300], ['litro', 0.7, 0.5]])('a mudança em %s, com %s no menor dia, é %s', (unidade, menor, da) => {
    expect(quantoAMenos({ motivo: 'x', toda: 2, dias: [{ dia: 'a', quanto: menor }, { dia: 'b', quanto: menor + 1 }] }, unidade)).toBe(da);
  });
});

describe('"já sei o motivo"', () => {
  const sabe: Mudanca = { ...MUDANCA, loja: 'n', item: 'x', tipo: 'motivo', situacao: 'sabe', menos: null, fazia: null, diaSemana: null, desde: HOJE, ate: somarDias(HOJE, 30) };
  it('o item continua na lista como se repete, e o Regem para de falar dele até o último dia', () => {
    const [l] = linhasDoLixo(anotado([['2027-05-25', 1], ['2027-06-01', 1], ['2027-06-08', 1]]), MES, HOJE, [sabe], false);
    expect([l.situacao, l.sabeAte, paraFalar(l)]).toEqual(['repete', somarDias(HOJE, 30), false]);
    expect(paraFalar({ ...l, sabeAte: null })).toBe(true);
    expect([calada(sabe, somarDias(HOJE, 30)), calada(sabe, somarDias(HOJE, 31))]).toEqual([true, false]);
  });
  it('a situação sai de uma régua só', () => {
    const repete = { motivo: 'x', dias: [], toda: null };
    expect([situacaoDoLixo({ emTeste: true, repete }), situacaoDoLixo({ emTeste: false, repete }), situacaoDoLixo({ emTeste: false, repete: null })]).toEqual(['testa', 'repete', 'solto']);
  });
});

describe('a mudança em teste', () => {
  // Terças: 15/06, 22/06 e 29/06.
  const m: Mudanca = { ...MUDANCA, loja: 'n', item: 'x', menos: 1.5, fazia: 6, diaSemana: 2, desde: '2027-06-15', ate: '2027-06-29' };
  const anotadas = anotado([['2027-05-25', 1.9], ['2027-06-01', 2.1], ['2027-06-08', 1.8], ['2027-06-22', 0.4]]);

  it('compara o mesmo número de terças dos dois lados', () => {
    const v = antesEDepois(m, anotadas, '2027-06-23', new Set(['2027-06-22']), new Set(['2027-06-15']));
    expect(v).toEqual({
      datas: 2, somaAntes: 3.9, somaDepois: 0.4, antes: [{ dia: '2027-06-01', quanto: 2.1 }, { dia: '2027-06-08', quanto: 1.8 }],
      depois: [{ dia: '2027-06-15', quanto: 0, semRegistro: true, faltou: true }, { dia: '2027-06-22', quanto: 0.4, semRegistro: false, faltou: false }],
    });
  });
  it('antes da primeira data não há o que comparar, e depois da quarta a conta para', () => {
    expect(antesEDepois(m, anotadas, '2027-06-15', new Set(), new Set()).datas).toBe(0);
    expect(antesEDepois(m, anotadas, '2027-09-01', new Set(), new Set())).toMatchObject({ datas: 4, antes: [{ dia: '2027-05-18' }, {}, {}, {}] });
  });

  it('na lista do preparo é um teto: vale nas datas do teste, e em toda terça depois que alguém a deixou', () => {
    expect(['2027-06-14', '2027-06-15', '2027-06-29', '2027-07-06'].map((d) => valeHoje(m, d))).toEqual([false, true, true, false]);
    const ficou: Mudanca = { ...m, situacao: 'ficou' };
    expect(['2027-06-08', '2027-07-06', '2027-07-07'].map((d) => valeHoje(ficou, d))).toEqual([false, true, false]);
    expect(valeHoje({ ...m, situacao: 'voltou' }, '2027-06-15')).toBe(false);
    expect(tetoDeHoje([m], 'x', '2027-06-15')).toEqual({ teto: 4.5, menos: m.menos, ficou: false });
    expect(tetoDeHoje([m], 'outro', '2027-06-15')).toBeNull();
    expect(tetoDeHoje([{ ...m, fazia: null }], 'x', '2027-06-15')).toBeNull();
    expect(tetoDeHoje([{ ...m, menos: 9 }], 'x', '2027-06-15')).toMatchObject({ teto: 0 });
  });
});
