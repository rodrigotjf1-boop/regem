import { randomUUID } from 'node:crypto';
import { somarDias } from '../../common/data';
import { LEITURA_VAZIA, type LeituraDoCaixa } from '../mister/mister-caixa-banco';
import { BASE, HOJE, LOJA, SALDO } from './desenho.teste-spec';
import { prever } from './e-se';
import { aProva, compararComOExtrato, DIAS_DA_PROVA, saldosDeVerdade, type ExtratoDaConta } from './previsto-e-real';
import { pedacoQueFalta, saldoDeHoje, saldoServe, type SaldoDigitado } from './saldo-do-caixa';
import { LUCRO_SEM_IMPOSTO_NO_MES, reservaDeDezembro, retiradasDoMes, type Retirada } from './socios';
import { provaNaTela } from './tela-do-caixa';

// DE ONDE SAI O SALDO, as retiradas dos sócios, a reserva e a prova da previsão. O extrato velho ou com um pedaço faltando não começa a conta.

const CONTA = randomUUID();
const OUTRA = randomUUID();
const OUTRA_CONTA = randomUUID();
const todosOsDias = (de: string, ate: string): string[] => {
  const L: string[] = [];
  for (let d = de; d <= ate; d = somarDias(d, 1)) L.push(d);
  return L;
};
/** Um extrato inteiro das últimas semanas, com lançamento e venda em todo dia. */
const extrato = (o: { ate?: string; saldoEm?: string; de?: string; conta?: string; loja?: string; semLancamento?: [string, string]; periodos?: [string, string][] } = {}): LeituraDoCaixa => {
  const { ate = '2027-01-28', de = '2026-12-01', conta = CONTA, loja = LOJA } = o;
  const [furoDe, furoAte] = o.semLancamento ?? ['', ''];
  return {
    lojas: [{ id: loja, nome: 'Loja Centro' }],
    contas: [{ id: conta, unidadeId: loja, final: '1234', saldoCentavos: SALDO, saldoEm: o.saldoEm ?? ate }],
    periodos: (o.periodos ?? [[de, ate]]).map(([x, y]) => ({ contaId: conta, de: x, ate: y })),
    dias: todosOsDias(de, ate).filter((d) => !(d >= furoDe && d <= furoAte)).map((dia) => ({ contaId: conta, dia, entrouCentavos: 100, saiuCentavos: 40 })),
    vendas: todosOsDias(de, ate).map((dia) => ({ unidadeId: loja, dia })),
  };
};
const EMPRESA = [{ escopo: 'Empresa toda', lojas: [{ id: LOJA, nome: 'Loja Centro' }] }];
const dito = (dia: string, quando: string): SaldoDigitado => ({ centavos: 123, dia, quando: new Date(quando), quem: 'Presidente Exemplo' });
const saldo = (leitura: LeituraDoCaixa, mais: { digitado?: SaldoDigitado | null; ultimaImportacao?: Date | null; hoje?: string } = {}) =>
  saldoDeHoje({ hoje: HOJE, leitura, empresas: EMPRESA, digitado: null, ultimaImportacao: new Date('2027-01-29T11:40:00Z'), ...mais });

describe('o saldo do extrato', () => {
  it('serve o do último dia de banco e o de antes dele: na sexta, o de quarta; na segunda, o de quinta', () => {
    expect(['2027-01-26', '2027-01-27', '2027-01-28', HOJE, '2027-01-30'].map((d) => saldoServe(d, HOJE))).toEqual([false, true, true, true, false]);
    expect(['2027-01-27', '2027-01-28', '2027-01-31'].map((d) => saldoServe(d, '2027-02-01'))).toEqual([false, true, true]);
    // Na quinta depois do Carnaval, o de sexta ainda serve: a segunda e a terça não têm banco.
    expect(['2027-02-04', '2027-02-05'].map((d) => saldoServe(d, '2027-02-11'))).toEqual([false, true]);
  });
  it('o de agora começa a conta, com o dia dele', () => {
    expect(saldo(extrato())).toMatchObject({ saldos: [{ lojas: [LOJA], centavos: SALDO, em: '2027-01-28' }], de: 'extrato', centavos: SALDO, em: '2027-01-28', faltam: [], avisos: [] });
  });
  it('o velho não vira folga: não há conta, e a tela diz de quando ele é', () => {
    expect(saldo(extrato({ ate: '2027-01-26' }))).toMatchObject({ saldos: [], de: null, em: null, faltam: ['O último extrato é de terça, 26/01.'] });
  });
  it('com um pedaço faltando também não: diz até onde vai e que dias faltam', () => {
    expect(saldo(extrato({ semLancamento: ['2027-01-11', '2027-01-19'] })).faltam).toEqual(['O extrato vai até 10/01: faltam os dias 11/01 a 19/01.']);
    expect(saldo(extrato({ periodos: [['2026-12-01', '2027-01-14'], ['2027-01-16', '2027-01-28']] })).faltam).toEqual(['O extrato vai até 14/01: falta o dia 15/01.']);
    expect(saldo(extrato({ semLancamento: ['2027-01-11', '2027-01-19'] })).saldos).toEqual([]);
  });
  it('não é falha: o sábado entre dois arquivos, a semana em que a loja não vendeu, o pedaço de meses atrás e o extrato que começa agora', () => {
    const conta = { id: CONTA, unidadeId: LOJA };
    const falta = (l: LeituraDoCaixa) => pedacoQueFalta(l, conta, '2027-01-28');
    expect(falta(extrato({ periodos: [['2026-12-01', '2027-01-15'], ['2027-01-18', '2027-01-28']] }))).toBeNull();
    expect(falta({ ...extrato({ semLancamento: ['2027-01-11', '2027-01-19'] }), vendas: [] })).toBeNull();
    expect(falta(extrato({ semLancamento: ['2026-12-05', '2026-12-20'] }))).toBeNull();
    expect(falta(extrato({ de: '2027-01-20' }))).toBeNull();
    expect(falta({ ...extrato(), periodos: [] })).toBeNull();
  });
  it('o arquivo que acaba bem antes do dia do saldo tem uma falha no fim', () => {
    expect(pedacoQueFalta(extrato({ ate: '2027-01-15' }), { id: CONTA, unidadeId: LOJA }, '2027-01-28')).toEqual({ de: '2027-01-16', ate: '2027-01-28' });
  });
  it('sem extrato, sem o saldo dentro dele e com só uma das contas: cada caso com a sua frase', () => {
    expect(saldo(LEITURA_VAZIA).faltam).toEqual(['Ainda não há extrato do banco.']);
    const l = extrato();
    expect(saldo({ ...l, contas: [{ ...l.contas[0], saldoCentavos: null }] }).faltam).toEqual(['O último extrato não trouxe o saldo da conta.']);
    const velha = extrato({ conta: OUTRA_CONTA, loja: OUTRA, ate: '2027-01-20' });
    const duas: LeituraDoCaixa = { lojas: [], contas: [...l.contas, ...velha.contas], periodos: [...l.periodos, ...velha.periodos], dias: [...l.dias, ...velha.dias], vendas: l.vendas };
    const empresas = [{ escopo: 'Empresa toda', lojas: [{ id: LOJA, nome: 'Loja Centro' }, { id: OUTRA, nome: 'Loja Norte' }] }];
    expect(saldoDeHoje({ hoje: HOJE, leitura: duas, empresas, digitado: null, ultimaImportacao: null })).toMatchObject({ saldos: [], de: null, faltam: ['O último extrato da Loja Norte é de quarta, 20/01.'] });
  });
  it('a loja sem conta própria recebe na da empresa, e a tela avisa', () => {
    const empresas = [{ escopo: 'Empresa toda', lojas: [{ id: LOJA, nome: 'Loja Centro' }, { id: OUTRA, nome: 'Loja Norte' }] }];
    const s = saldoDeHoje({ hoje: HOJE, leitura: extrato(), empresas, digitado: null, ultimaImportacao: null });
    expect(s.saldos).toEqual([{ lojas: [LOJA, OUTRA], centavos: SALDO, em: '2027-01-28' }]);
    expect(s.avisos).toEqual([expect.stringContaining('Não há extrato de Loja Norte')]);
  });
});

describe('o saldo que a pessoa disse', () => {
  it('começa a conta quando o extrato não serve, e vale até o próximo extrato', () => {
    const velho = extrato({ ate: '2027-01-26' });
    expect(saldo(velho, { digitado: dito(HOJE, '2027-01-29T12:00:00Z') })).toMatchObject({ saldos: [{ lojas: null, centavos: 123, em: HOJE }], de: 'digitado', digitado: { quem: 'Presidente Exemplo' }, faltam: [] });
    expect(saldo(extrato(), { digitado: dito(HOJE, '2027-01-29T12:00:00Z') }).de).toBe('digitado');
    expect(saldo(extrato(), { digitado: dito(HOJE, '2027-01-29T11:00:00Z') }).de).toBe('extrato');
  });
  it('o que a pessoa disse na semana passada também é velho', () => {
    expect(saldo(LEITURA_VAZIA, { digitado: dito('2027-01-22', '2027-01-22T12:00:00Z') })).toMatchObject({ saldos: [], faltam: ['Ainda não há extrato do banco.'] });
  });
});

describe('as retiradas dos sócios', () => {
  const [eu, socio] = [randomUUID(), randomUUID()];
  const r = (dia: string, quemId: string | null, quem: string | null, centavos: number, oQueE: Retirada['oQueE']): Retirada => ({ id: randomUUID(), dia, quemId, quem, centavos, oQueE });
  const janeiro = [r('2027-01-05', eu, 'Você', 400_000, 'pro_labore'), r('2027-01-05', socio, 'Renato', 400_000, 'pro_labore'), r('2027-01-18', socio, 'Renato', 350_000, null), r('2027-01-22', eu, 'Você', 1_200_000, 'lucro')];
  it('somam por pessoa e por mês, com o lucro à parte', () => {
    expect(retiradasDoMes(janeiro, '2027-01')).toEqual([
      { quemId: eu, quem: 'Você', totalCentavos: 1_600_000, lucroCentavos: 1_200_000, passou: false },
      { quemId: socio, quem: 'Renato', totalCentavos: 750_000, lucroCentavos: 0, passou: false },
    ]);
    expect(retiradasDoMes(janeiro, '2027-02')).toEqual([]);
  });
  it('só o lucro acima do limite do mês, da mesma pessoa, é pergunta ao contador; e a sem dono não entra na soma', () => {
    const muito = [...janeiro, r('2027-01-25', eu, 'Você', LUCRO_SEM_IMPOSTO_NO_MES - 1_200_000, 'lucro'), r('2027-01-26', socio, 'Renato', LUCRO_SEM_IMPOSTO_NO_MES * 2, 'pro_labore'), r('2027-01-27', null, null, 900, null)];
    expect(retiradasDoMes(muito, '2027-01').map((p) => p.passou)).toEqual([false, false]);
    expect(retiradasDoMes([...muito, r('2027-01-28', eu, 'Você', 1, 'lucro')], '2027-01').find((p) => p.quemId === eu)).toMatchObject({ passou: true });
  });
});

describe('a reserva de dezembro', () => {
  const doAno = (valor: (mes: number) => number) => new Map(Array.from({ length: 12 }, (_, i) => [`2026-${String(i + 1).padStart(2, '0')}`, valor(i + 1)]));
  const vendas = doAno((m) => (m === 1 ? 17_000_000 : 18_500_000));
  const compras = doAno((m) => (m === 1 ? 5_610_000 : m === 12 ? 6_900_000 : 6_000_000));
  it('o 13º, o estoque e o janeiro mais fraco, de março a novembro, em dez em dez reais', () => {
    expect(reservaDeDezembro({ hoje: HOJE, decimoCentavos: 3_980_000, vendas, compras })).toEqual({
      deQueAno: 2026, paraOAno: 2027, de: '2027-03', ate: '2027-11', totalCentavos: 5_990_000, porMesCentavos: 666_000,
      linhas: [{ oQue: 'decimo', centavos: 3_980_000 }, { oQue: 'estoque', centavos: 900_000 }, { oQue: 'janeiro', centavos: 1_110_000 }],
    });
  });
  it('o que o Regem não tem como saber fica nulo, e não entra como zero', () => {
    const r = reservaDeDezembro({ hoje: HOJE, decimoCentavos: 3_980_000, vendas: new Map([['2026-12', 1]]), compras: new Map([['2026-11', 5], ['2026-12', 9]]) });
    expect(r.linhas.map((l) => l.centavos)).toEqual([3_980_000, null, null]);
    expect(r.porMesCentavos).toBe(443_000);
    expect(reservaDeDezembro({ hoje: HOJE, decimoCentavos: null, vendas: new Map(), compras: new Map() })).toMatchObject({ totalCentavos: null, porMesCentavos: null });
  });
  it('em dezembro já é a do ano que vem, com o mês ainda aberto fora da conta; em novembro, é o que falta agora', () => {
    expect(reservaDeDezembro({ hoje: '2026-12-10', decimoCentavos: 1, vendas, compras })).toMatchObject({ deQueAno: 2026, paraOAno: 2027, de: '2027-02', linhas: [{}, { centavos: null }, { centavos: 1_110_000 }] });
    expect(reservaDeDezembro({ hoje: '2027-11-05', decimoCentavos: 5_000, vendas, compras })).toMatchObject({ de: '2027-11', ate: '2027-11' });
    expect(reservaDeDezembro({ hoje: '2027-01-02', decimoCentavos: 1, vendas, compras }).de).toBe('2027-02');
  });
  it('dezembro que comprou menos não tira nada da reserva', () => {
    expect(reservaDeDezembro({ hoje: HOJE, decimoCentavos: 1, vendas, compras: doAno((m) => (m === 12 ? 1 : 6_000_000)) }).linhas[1].centavos).toBe(0);
  });
});

describe('a prova: um mês de previsão contra o extrato', () => {
  const previsao = prever(BASE).dias.map((d) => ({ dia: d.dia, saldoCentavos: d.saldoCentavos }));
  const foto = { feitaEm: HOJE, dias: previsao };
  /** O extrato que o banco mostraria se tudo acontecesse como previsto, com o que mudou em alguns dias. */
  const aconteceu = (ate: string, mudou: Record<string, number> = {}): ExtratoDaConta[] => {
    const porDia = new Map(prever(BASE).dias.map((d) => [d.dia, d.entraCentavos - d.saiCentavos + (mudou[d.dia] ?? 0)]));
    const saldoCentavos = todosOsDias(HOJE, ate).reduce((s, d) => s + (porDia.get(d) ?? 0), SALDO);
    return [{ saldoCentavos, saldoEm: ate, porDia, cobre: (d) => d >= HOJE && d <= ate }];
  };
  const fim = somarDias(HOJE, DIAS_DA_PROVA - 1);
  it('refaz o saldo de cada dia a partir do último do banco, e acerta o dia do menor saldo', () => {
    const c = compararComOExtrato(foto, saldosDeVerdade(aconteceu(fim), HOJE))!;
    expect(c).toMatchObject({ completa: true, errouEmDias: 0, erroMedioCentavos: 0, previsto: { dia: '2027-02-09', centavos: -518_100 }, real: { dia: '2027-02-09', centavos: -518_100 } });
    expect(c.dias).toHaveLength(DIAS_DA_PROVA);
  });
  it('o que mudou aparece como erro, em dinheiro e no dia do menor saldo', () => {
    const c = compararComOExtrato(foto, saldosDeVerdade(aconteceu(fim, { '2027-02-09': 820_000, '2027-02-11': -820_000 }), HOJE))!;
    expect(c).toMatchObject({ errouEmDias: 4, real: { dia: '2027-02-05', centavos: 221_400 } });
    expect(c.erroMedioCentavos).toBe(Math.round((820_000 * 2) / DIAS_DA_PROVA));
  });
  it('no meio do mês, compara só o que já apareceu, e diz que ainda não acabou', () => {
    expect(compararComOExtrato(foto, saldosDeVerdade(aconteceu('2027-02-03'), HOJE))).toMatchObject({ completa: false, dias: { length: 6 } });
    expect(compararComOExtrato(foto, new Map())).toBeNull();
  });
  it('o dia que falta no extrato interrompe a conta para trás, e com duas contas só vale o dia que as duas cobrem', () => {
    const [c] = aconteceu(fim);
    const comFuro = saldosDeVerdade([{ ...c, cobre: (d) => c.cobre(d) && d !== '2027-02-12' }], HOJE);
    expect([...comFuro.keys()].sort()[0]).toBe('2027-02-12');
    const [curta] = aconteceu('2027-02-03');
    const duas = saldosDeVerdade([c, curta], HOJE);
    expect([...duas.keys()].sort()).toEqual(todosOsDias(HOJE, '2027-02-03'));
    expect(duas.get(HOJE)).toBe(2 * 2_944_000);
    expect(saldosDeVerdade([], HOJE).size).toBe(0);
  });
  it('na tela: o que ela disse ao lado do que o extrato mostrou, sem chamar de acerto o que ainda não fechou', () => {
    const naTela = (ate: string, mudou = {}, fotos = [foto]) => provaNaTela(aProva(fotos, saldosDeVerdade(aconteceu(ate, mudou), HOJE)));
    const limpo = (t: string | undefined) => t?.replace(/\u00a0/g, ' ');
    expect(naTela(fim)).toMatchObject({
      completas: 1, acertaramODia: 1, erroMedioCentavos: 0, placar: null, disse: { quando: 'na terça, 09/02', centavos: -518_100 }, mostrou: { quando: 'na terça, 09/02', centavos: -518_100 },
      faixa: { tom: 'ok', titulo: 'O menor saldo caiu no dia que eu disse.', texto: 'A conta de sexta, 29/01 já fechou os 30 dias.' },
    });
    const errou = naTela(fim, { '2027-02-09': 820_000, '2027-02-11': -820_000 });
    expect(errou).toMatchObject({ acertaramODia: 0, mostrou: { quando: 'na sexta, 05/02', centavos: 221_400 }, faixa: { tom: 'atencao', titulo: 'O menor saldo caiu em outro dia, com 4 dias de diferença.' } });
    expect(limpo(naTela('2027-02-03').faixa?.titulo)).toBe('O extrato já mostrou 6 dos 30 dias.');
    expect(naTela('2027-02-03').faixa?.texto).toBe('A conta de sexta, 29/01 vai até sábado, 27/02. Até aqui, o dia do menor saldo é o que ela disse.');
    // Duas que fecharam: uma acertou o dia, a outra não.
    const torta = { feitaEm: HOJE, dias: previsao.map((d) => (d.dia === '2027-02-20' ? { ...d, saldoCentavos: -9_000_000 } : d)) };
    expect(naTela(fim, {}, [foto, torta]).placar).toBe('Das 2 previsões que já fecharam 30 dias, 1 acertou o dia do menor saldo.');
    expect(naTela(fim, {}, [torta, torta]).placar).toBe('Das 2 previsões que já fecharam 30 dias, nenhuma acertou o dia do menor saldo.');
    expect(provaNaTela(aProva([], new Map()))).toMatchObject({ faixa: null, disse: null, mostrou: null, erroMedioCentavos: null, placar: null, dica: expect.stringMatching(/Quando o extrato mostrar/) });
  });
});
