import { randomUUID } from 'node:crypto';
import { somarDias } from '../../common/data';
import { diaDaSemanaDe } from '../../common/horario-da-data';
import type { Titulo } from '../agenda-obrigacoes/caixa-da-agenda';
import type { SaidaDoCaixa } from '../agenda-obrigacoes/dinheiro-da-agenda';
import type { ContratoNoCaixa } from '../contratos-da-loja/contratos-no-caixa.service';
import { BASE, FIM, FORMAS, HOJE, LOJA, peso, SALDO_NO_FIM, SEMANAS } from './desenho.teste-spec';
import { prever } from './e-se';
import { mediaPorDiaDaSemana, oQueEntra, type FormaQueEntra } from './entradas-do-caixa';
import {
  cobrancasDosContratos, comAsCombinadas, comMudancas, contasQueFaltamChegar, costumeDasCompras, diaQueSai, gastosDeCostume, gastosJaFeitos, oQueSai, proximasCompras, saidasDasContas, semAsJaLancadas,
  type ContaParecida, type DataCombinada, type DeOndeSai, type Entrega,
} from './saidas-do-caixa';

// O QUE ENTRA E O QUE SAI, cada coisa uma vez só: a conta lançada vence o costume, a previsão diz que é previsão, e o feriado muda o dia.

const CARNE = randomUUID();
const HORTI = randomUUID();
const BEBIDA = randomUUID();
const OUTRA_LOJA = randomUUID();

const titulo = (dia: string, nome: string, centavos: number, mais: Partial<Titulo> = {}): Titulo => ({ id: randomUUID(), lojaId: LOJA, nome, categoria: null, dia, centavos, prevista: false, fornecedorId: null, ...mais });
/** Como a agenda as entrega: a saída e, ao lado, de que conta a pagar ela veio. */
function contas(...titulos: Titulo[]) {
  const daConta = new Map<SaidaDoCaixa, Titulo>();
  const saidas = titulos.map((t): SaidaDoCaixa => {
    const s: SaidaDoCaixa = { dia: t.dia, nome: t.nome, centavos: t.centavos, estimado: t.prevista, ids: [], folha: false, paga: false };
    daConta.set(s, t);
    return s;
  });
  return saidasDasContas(saidas, daConta);
}
/** Uma entrega por semana, nas últimas `vezes` semanas antes de hoje. */
const todaSemana = (diaDaSemana: number, fornecedorId: string, fornecedor: string, centavos: number, prazo: number | null, vezes = 8, hoje = HOJE): Entrega[] => {
  let ultimo = somarDias(hoje, -1);
  while (diaDaSemanaDe(ultimo) !== diaDaSemana) ultimo = somarDias(ultimo, -1);
  return Array.from({ length: vezes }, (_, i) => {
    const dia = somarDias(ultimo, -7 * i);
    return { lojaId: LOJA, fornecedorId, fornecedor, dia, vencimento: prazo === null ? null : somarDias(dia, prazo), centavos };
  });
};
const ENTREGAS = [...todaSemana(2, CARNE, 'Carne', 820_000, null), ...todaSemana(4, HORTI, 'Hortifruti', 240_000, null), ...todaSemana(4, BEBIDA, 'Bebida e mercearia', 450_000, 1)];
const NADA: DeOndeSai = { hoje: HOJE, ate: FIM, contas: [], comCostume: true, entregas: [], pedidos: [], gastos: [], saldoEm: () => HOJE, todoMes: [], orcamentos: [], combinadas: [], contratos: [], parecidas: [] };
const nomesEDias = (L: readonly { nome: string; dia: string }[]) => L.map((s) => [s.nome, s.dia]);

describe('do cadastro da loja aos números do desenho', () => {
  const doMes = ['2027-02', '2027-03', '2027-04'].flatMap((mes, i) => [
    titulo(['2027-02-05', '2027-03-05', '2027-04-06'][i], 'Salários', 3_820_000), titulo(`${mes}-05`, 'Aluguel da Loja Norte', 697_600), titulo(`${mes}-05`, 'Retirada dos sócios', 800_000),
    titulo(`${mes}-08`, 'Internet, sistemas e segurança', 130_000), titulo(`${mes}-10`, 'Aluguel da Loja Centro', 974_000), titulo(`${mes}-10`, 'Contador, IPTU e seguro', 305_000),
    titulo(`${mes}-15`, 'Luz da Loja Norte, água e gás', 700_000), titulo(`${mes}-18`, 'Luz da Loja Centro', 712_000), titulo(`${mes}-20`, 'FGTS, INSS e IR', 780_000), titulo(`${mes}-20`, 'DAS', 890_000),
  ]);
  const daLoja = contas(
    ...doMes, titulo('2027-03-22', 'Férias do Bruno', 310_000), ...['2027-02-07', '2027-02-08', '2027-02-09'].map((d) => titulo(d, 'Diárias do Carnaval', 120_000)),
    titulo(HOJE, 'Boleto da bebida', 450_000, { fornecedorId: BEBIDA }),
  );
  it('as entregas das últimas 8 semanas e os vencimentos dão as mesmas 14 semanas, no centavo', () => {
    const { saidas } = oQueSai({ ...NADA, contas: daLoja, entregas: ENTREGAS });
    const p = prever({ ...BASE, saidas });
    expect(p.semanas.map((s) => [s.id, s.menor.centavos, s.situacao])).toEqual(SEMANAS);
    expect(p.dias[90].saldoCentavos).toBe(SALDO_NO_FIM);
  });
  it('só a conta lançada não é previsão, e cada compra de costume diz que é', () => {
    const { saidas } = oQueSai({ ...NADA, contas: daLoja, entregas: ENTREGAS });
    expect(new Set(saidas.filter((s) => !s.previsao).map((s) => s.deOnde))).toEqual(new Set(['lancada']));
    expect(saidas.filter((s) => s.deOnde === 'costume').every((s) => s.previsao && s.estimado)).toBe(true);
  });
});

describe('o dia em que cada conta sai do banco', () => {
  it('o boleto passa ao dia útil, o FGTS e o INSS vêm antes, e o que se paga a uma pessoa sai no dia', () => {
    expect(diaQueSai(titulo('2027-02-07', 'Aluguel', 1))).toBe('2027-02-10');
    expect(diaQueSai(titulo('2027-02-20', 'DAS', 1))).toBe('2027-02-22');
    expect(diaQueSai(titulo('2027-02-20', 'FGTS de janeiro', 1))).toBe('2027-02-19');
    expect(diaQueSai(titulo('2027-02-07', 'Diária do João', 1))).toBe('2027-02-07');
    expect(diaQueSai(titulo('2027-02-07', 'Pix do dia', 1, { categoria: 'Pró-labore' }))).toBe('2027-02-07');
  });
  it('o que já foi pago fica no dia em que foi pago, e não é previsão nem se muda', () => {
    const t = titulo('2027-01-30', 'Aluguel', 1);
    const s: SaidaDoCaixa = { dia: t.dia, nome: t.nome, centavos: 1, estimado: false, ids: [], folha: false, paga: true };
    expect(saidasDasContas([s], new Map([[s, t]]))).toMatchObject([{ dia: '2027-01-30', previsao: false, chave: 'paga:0' }]);
  });
  it('a obrigação da agenda com o valor certo é conta; a estimada é previsão', () => {
    const da = (estimado: boolean): SaidaDoCaixa => ({ dia: '2027-02-19', nome: 'FGTS', centavos: 1, estimado, ids: ['x'], folha: true, paga: false });
    expect(saidasDasContas([da(false), da(true)], new Map()).map((s) => [s.deOnde, s.previsao, s.chave])).toEqual([['agenda', false, 'agenda:x'], ['agenda', true, 'agenda:x']]);
  });
});

describe('a compra que se repete', () => {
  it('é a mesma loja, o mesmo fornecedor e o mesmo dia da semana, três vezes ou mais, e que ainda vem', () => {
    const [c] = costumeDasCompras(todaSemana(2, CARNE, 'Carne', 820_000, null), HOJE);
    expect(c).toMatchObject({ lojaId: LOJA, fornecedorId: CARNE, nome: 'Carne', diaDaSemana: 2, centavos: 820_000, prazo: 0, vezes: 8, semanas: 8 });
    expect(costumeDasCompras(todaSemana(2, CARNE, 'Carne', 820_000, null, 2), HOJE)).toEqual([]);
    const antigas = todaSemana(2, CARNE, 'Carne', 820_000, null, 4, somarDias(HOJE, -28));
    expect(costumeDasCompras(antigas, HOJE)).toEqual([]);
  });
  it('quem vem a cada duas semanas entra pela média: no fim do mês, o total é o mesmo', () => {
    const quinzenal = todaSemana(2, CARNE, 'Carne', 800_000, null).filter((_, i) => i % 2 === 1);
    expect(costumeDasCompras(quinzenal, HOJE)).toMatchObject([{ centavos: 400_000, vezes: 4, semanas: 8 }]);
  });
  it('o que chega na loja nova conta só as semanas desde a primeira vez', () => {
    expect(costumeDasCompras(todaSemana(2, CARNE, 'Carne', 820_000, null, 3), HOJE)).toMatchObject([{ centavos: 820_000, semanas: 3 }]);
  });
  it('com prazo, sai no dia do boleto, e o do feriado passa ao dia de banco', () => {
    const costumes = costumeDasCompras(todaSemana(4, BEBIDA, 'Bebida', 450_000, 1), HOJE);
    const dias = proximasCompras(costumes, [], { hoje: HOJE, ate: FIM }).map((s) => s.dia);
    expect(dias).toContain('2027-03-29');
    expect(dias).not.toContain('2027-03-26');
    expect(dias.every((d) => d <= FIM)).toBe(true);
  });
  it('a de hoje que já chegou não se prevê de novo', () => {
    const terca = '2027-02-02';
    const L = todaSemana(2, CARNE, 'Carne', 820_000, null, 8, terca);
    const de = (entregas: Entrega[]) => proximasCompras(costumeDasCompras(entregas, terca), entregas, { hoje: terca, ate: FIM })[0].dia;
    expect(de(L)).toBe(terca);
    expect(de([...L, { ...L[0], dia: terca }])).toBe('2027-02-09');
  });
  it('desligado o costume, sai só o que já é conta', () => {
    const o = { ...NADA, contas: contas(titulo('2027-02-10', 'Aluguel', 100)), entregas: ENTREGAS, comCostume: false };
    expect(nomesEDias(oQueSai(o).saidas)).toEqual([['Aluguel', '2027-02-10']]);
  });
});

describe('a conta lançada e a compra de costume contam uma vez só', () => {
  const nestaSemana = (t: Titulo[], entregas = ENTREGAS) => oQueSai({ ...NADA, ate: '2027-02-07', contas: contas(...t), entregas }).saidas.filter((s) => /carne/i.test(s.nome) || s.fornecedorId === CARNE);
  it('pelo fornecedor, ainda que o dia não seja o mesmo', () => {
    expect(nomesEDias(nestaSemana([]))).toEqual([['Carne', '2027-02-02']]);
    expect(nestaSemana([titulo('2027-02-03', 'Boleto 123', 900_000, { fornecedorId: CARNE })])).toMatchObject([{ deOnde: 'lancada', centavos: 900_000 }]);
  });
  it('pelo nome, quando a conta foi digitada sem o fornecedor', () => {
    expect(nestaSemana([titulo('2027-02-02', 'Carne da semana', 900_000)])).toMatchObject([{ deOnde: 'lancada' }]);
    expect(nestaSemana([titulo('2027-02-02', 'Carnes nobres', 900_000)])).toHaveLength(2);
  });
  it('a de outra loja, de outro fornecedor ou longe do dia não esconde a compra', () => {
    expect(nestaSemana([titulo('2027-02-02', 'Boleto', 900_000, { fornecedorId: CARNE, lojaId: OUTRA_LOJA })])).toHaveLength(2);
    expect(nestaSemana([titulo('2027-02-02', 'Boleto', 900_000, { fornecedorId: HORTI })]).map((s) => s.deOnde)).toEqual(['costume']);
    expect(nestaSemana([titulo('2027-02-06', 'Boleto', 900_000, { fornecedorId: CARNE })])).toHaveLength(2);
  });
  it('cada conta vale por uma compra só: a de terça não esconde a de sexta', () => {
    const duasPorSemana = [...ENTREGAS, ...todaSemana(5, CARNE, 'Carne', 300_000, null)];
    expect(nomesEDias(nestaSemana([titulo('2027-02-03', 'Boleto', 900_000, { fornecedorId: CARNE })], duasPorSemana)).sort()).toEqual([['Boleto', '2027-02-03'], ['Carne', '2027-01-29'], ['Carne', '2027-02-05']]);
  });
  it('a conta que a pessoa adiou continua valendo pela compra: o costume não volta a contar', () => {
    const t = titulo('2027-02-02', 'Boleto', 820_000, { fornecedorId: CARNE });
    const combinada: DataCombinada = { id: randomUUID(), chave: `titulo:${t.id}`, deOnde: 'lancada', de: '2027-02-02', para: '2027-02-18', centavos: 820_000, totalCentavos: 820_000, nome: 'Boleto', lojaId: LOJA, fornecedorId: CARNE };
    const o = { ...NADA, ate: '2027-02-20', contas: contas(t), entregas: ENTREGAS, combinadas: [combinada] };
    expect(nomesEDias(oQueSai(o).saidas.filter((s) => s.fornecedorId === CARNE)).sort()).toEqual([['Boleto', '2027-02-18'], ['Carne', '2027-02-09'], ['Carne', '2027-02-16']]);
  });
  it('o conserto escolhido que já virou conta, pelo nome e pelo valor, sai uma vez', () => {
    const orcamentos = [{ id: randomUUID(), lojaId: LOJA, nome: 'Refrigeração Exemplo', dia: '2027-02-12', centavos: 90_000 }];
    expect(oQueSai({ ...NADA, orcamentos }).saidas).toMatchObject([{ deOnde: 'orcamento', previsao: true, dia: '2027-02-12' }]);
    const ja = contas(titulo('2027-03-01', 'Refrigeração Exemplo, câmara fria', 90_000));
    expect(oQueSai({ ...NADA, orcamentos, contas: ja }).saidas.map((s) => s.deOnde)).toEqual(['lancada']);
    expect(semAsJaLancadas([...ja, ...oQueSai({ ...NADA, orcamentos: [{ ...orcamentos[0], centavos: 91_000 }] }).saidas])).toHaveLength(2);
  });
});

describe('o contrato e a conta lançada contam uma vez só', () => {
  const VILA = randomUUID();
  const ALUGUEL: ContratoNoCaixa = {
    id: randomUUID(), lojaId: LOJA, fornecedorId: null, nome: 'Aluguel da Loja Centro', comQuem: 'Imobiliária Vila Nova', categoria: 'aluguel', centavos: 974_000, dias: ['2027-02-10', '2027-03-10', '2027-04-10'],
  };
  const conta = (dia: string, texto: string, centavos: number, mais: Partial<ContaParecida> = {}): ContaParecida => ({ lojaId: LOJA, fornecedorId: null, textos: [texto], dia, centavos, ...mais });
  const falta = (parecidas: ContaParecida[], contratos = [ALUGUEL]) => cobrancasDosContratos(contratos, parecidas, { hoje: HOJE, ate: FIM }).map((s) => s.dia);
  const TODOS = ['2027-02-10', '2027-03-10', '2027-04-12'];

  it('sem conta nenhuma, sai nos três meses, no dia de banco, e a tela diz que veio do contrato', () => {
    expect(cobrancasDosContratos([ALUGUEL], [], { hoje: HOJE, ate: FIM })).toMatchObject(
      TODOS.map((dia) => ({ chave: `contrato:${ALUGUEL.id}:${dia.slice(0, 7)}`, deOnde: 'contrato', nome: 'Aluguel da Loja Centro', dia, centavos: 974_000, previsao: true, estimado: true, lojaId: LOJA })),
    );
  });
  it('a conta do mesmo aluguel tira só o mês dela: pela palavra, pelo nome de com quem é ou pelo fornecedor', () => {
    expect(falta([conta('2027-02-10', 'Aluguel', 974_000)])).toEqual(TODOS.slice(1));
    expect(falta([conta('2027-03-05', 'Boleto Imobiliária Vila Nova', 1_050_000)])).toEqual([TODOS[0], TODOS[2]]);
    expect(falta([conta('2027-02-10', 'Boleto 123', 974_000, { fornecedorId: VILA })], [{ ...ALUGUEL, fornecedorId: VILA }])).toEqual(TODOS.slice(1));
    // Sem loja na conta, ela ainda pode ser a deste aluguel.
    expect(falta([conta('2027-02-10', 'Locação do ponto', 974_000, { lojaId: null })])).toEqual(TODOS.slice(1));
  });
  it('o que só parece não esconde o aluguel: outra loja, outro valor, longe do dia, ou uma conta para dois contratos', () => {
    expect(falta([conta('2027-02-10', 'Aluguel', 974_000, { lojaId: OUTRA_LOJA })])).toEqual(TODOS);
    expect(falta([conta('2027-02-10', 'Aluguel de mesas', 30_000)])).toEqual(TODOS);
    expect(falta([conta('2027-02-23', 'Aluguel', 974_000)])).toEqual(TODOS);
    const deposito = { ...ALUGUEL, id: randomUUID(), nome: 'Aluguel do depósito', centavos: 700_000 };
    const L = cobrancasDosContratos([ALUGUEL, deposito], [conta('2027-02-10', 'Aluguel', 690_000)], { hoje: HOJE, ate: '2027-02-28' });
    expect(L.map((s) => s.nome)).toEqual(['Aluguel da Loja Centro']);
  });
  it('a conta de todo mês do mesmo aluguel vence o contrato, e a cobrança do sábado ainda sai na segunda', () => {
    const todoMes = [{ id: randomUUID(), lojaId: LOJA, nome: 'Aluguel', dia: 10, centavos: 960_000, jaTem: new Set<string>() }];
    expect(oQueSai({ ...NADA, todoMes, contratos: [ALUGUEL] }).saidas.map((s) => s.deOnde)).toEqual(['todo_mes', 'todo_mes', 'todo_mes']);
    const o = { hoje: '2027-01-31', ate: FIM };
    expect(cobrancasDosContratos([{ ...ALUGUEL, dias: ['2027-01-29', '2027-01-30'] }], [], o).map((s) => s.dia)).toEqual(['2027-02-01']);
  });
});

describe('o pedido pronto, a conta de todo mês e o gasto do caixa', () => {
  it('o pedido pronto toma o lugar da compra daquela entrega, com o valor dele e o prazo do fornecedor', () => {
    const pedidos = [{ id: randomUUID(), lojaId: LOJA, fornecedorId: BEBIDA, fornecedor: 'Bebida e mercearia', entrega: '2027-02-05', centavos: 610_000 }];
    const { saidas } = oQueSai({ ...NADA, ate: '2027-02-14', entregas: ENTREGAS.filter((e) => e.fornecedorId === BEBIDA), pedidos });
    expect(saidas.map((s) => [s.deOnde, s.entrega, s.dia, s.centavos])).toEqual([['costume', '2027-02-11', '2027-02-12', 450_000], ['pedido', '2027-02-05', '2027-02-10', 610_000]]);
    // O pedido que já diz o vencimento sai nele, e o de Carnaval passa ao dia de banco.
    const comVencimento = oQueSai({ ...NADA, ate: '2027-02-14', pedidos: [{ ...pedidos[0], vence: '2027-02-09' }] }).saidas;
    expect(comVencimento.map((s) => [s.entrega, s.dia])).toEqual([['2027-02-05', '2027-02-10']]);
  });
  it('a conta de todo mês sai pelo último valor nos meses em que ainda não chegou', () => {
    const conta = { id: randomUUID(), lojaId: LOJA, nome: 'Luz', dia: 31, centavos: 712_000, jaTem: new Set(['2027-02']) };
    expect(contasQueFaltamChegar([conta], { hoje: HOJE, ate: FIM }).map((s) => [s.dia, s.previsao])).toEqual([['2027-02-01', true], ['2027-03-31', true]]);
    // A que chegou e espera a conferência vale pelo dia e pelo valor dela; as seguintes, pelo último valor.
    const chegou = new Map([['2027-03', { dia: '2027-03-18', centavos: 749_000 }]]);
    expect(contasQueFaltamChegar([{ ...conta, chegou }], { hoje: HOJE, ate: FIM }).map((s) => [s.dia, s.centavos])).toEqual([['2027-02-01', 712_000], ['2027-03-18', 749_000]]);
  });
  it('a sangria que é gasto, repetida no mesmo dia da semana, também sai', () => {
    const tipoId = randomUUID();
    const gastos = todaSemana(6, CARNE, '', 12_000, null).map(({ dia, centavos }) => ({ lojaId: LOJA, tipoId, nome: 'Pagar entregador', dia, centavos }));
    expect(gastosDeCostume(gastos, { hoje: HOJE, ate: '2027-02-10' }).map((s) => [s.dia, s.centavos, s.deOnde])).toEqual([['2027-01-30', 12_000, 'caixa'], ['2027-02-06', 12_000, 'caixa']]);
    expect(gastosDeCostume(gastos.slice(0, 2), { hoje: HOJE, ate: FIM })).toEqual([]);
  });
  it('o que já saiu do caixa depois do dia do saldo sai uma vez: o de hoje não se prevê de novo', () => {
    const sexta = (dia: string) => ({ lojaId: LOJA, tipoId: 'entregador', nome: 'Pagar entregador', dia, centavos: 18_000 });
    const gastos = [HOJE, ...[1, 2, 3].map((n) => somarDias(HOJE, -7 * n))].map(sexta);
    const feitos = (saldoEm: string) => gastosJaFeitos(gastos, { hoje: HOJE, saldoEm: () => saldoEm }).map((s) => [s.dia, s.paga, s.previsao]);
    expect(feitos('2027-01-28')).toEqual([[HOJE, true, false]]);
    expect(feitos(HOJE)).toEqual([]);
    expect(oQueSai({ ...NADA, ate: '2027-02-05', gastos, saldoEm: () => '2027-01-28' }).saidas.map((s) => [s.dia, s.paga])).toEqual([[HOJE, true], ['2027-02-05', false]]);
  });
});

describe('a data combinada', () => {
  const de = (mais: Partial<DataCombinada>): DataCombinada => ({
    id: randomUUID(), chave: `costume:${LOJA}:${CARNE}:2027-02-09`, deOnde: 'costume', de: '2027-02-09', para: '2027-02-11', centavos: 820_000, totalCentavos: 820_000, nome: 'Carne', lojaId: LOJA, fornecedorId: CARNE, ...mais,
  });
  const em = (hoje: string, c: DataCombinada, entregas: Entrega[]) => oQueSai({ ...NADA, hoje, ate: '2027-02-15', entregas, combinadas: [c] });
  it('muda o dia, guarda o de antes, e a parte vira duas', () => {
    expect(em(HOJE, de({}), ENTREGAS).saidas.filter((s) => s.nome === 'Carne').map((s) => [s.dia, s.mudouDe])).toEqual([['2027-02-02', null], ['2027-02-11', '2027-02-09']]);
    const [s] = contas(titulo('2027-02-05', 'Retirada dos sócios', 800_000));
    expect(comMudancas([s], [{ chave: s.chave, para: '2027-02-19', centavos: 300_000 }]).map((x) => [x.nome, x.dia, x.centavos])).toEqual([['Retirada dos sócios', '2027-02-05', 500_000], ['Retirada dos sócios, a outra parte', '2027-02-19', 300_000]]);
  });
  it('no dia seguinte ao de antes, a compra adiada continua na conta enquanto não chega', () => {
    const c = de({});
    const entregas = todaSemana(2, CARNE, 'Carne', 820_000, null, 8, '2027-02-09');
    const quarta = em('2027-02-10', c, entregas);
    expect(quarta.saidas).toMatchObject([{ nome: 'Carne', dia: '2027-02-11', mudouDe: '2027-02-09', previsao: true, centavos: 820_000 }]);
    expect(quarta.valendo).toEqual(new Set([c.id]));
    const chegou = em('2027-02-10', c, [...entregas, { ...entregas[0], dia: '2027-02-09' }]);
    expect([chegou.saidas, chegou.valendo]).toEqual([[], new Set()]);
    expect(em('2027-02-12', c, entregas).valendo).toEqual(new Set());
  });
  it('a conta que mudou de dia em Contas a pagar vale pelo dia de lá, e a combinada cai', () => {
    const t = titulo('2027-02-08', 'Retirada dos sócios', 800_000);
    const c = de({ chave: `titulo:${t.id}`, deOnde: 'lancada', nome: t.nome, de: '2027-02-05', para: '2027-02-19', centavos: 400_000, fornecedorId: null });
    expect(comAsCombinadas(contas(t), [c], { hoje: HOJE, entregas: [] })).toMatchObject({ saidas: [{ dia: '2027-02-08', mudouDe: null }], valendo: new Set() });
  });
  it('a próxima de uma que se repete vira conta com outro id, e a data combinada vai junto', () => {
    const t = titulo('2027-02-05', 'Retirada dos sócios', 800_000);
    const c = de({ chave: `serie:${randomUUID()}:2027-02-05`, deOnde: 'recorrente', nome: t.nome, de: '2027-02-05', para: '2027-02-19', centavos: 400_000, fornecedorId: null });
    expect(comAsCombinadas(contas(t), [c], { hoje: HOJE, entregas: [] }).saidas.map((s) => [s.dia, s.centavos])).toEqual([['2027-02-05', 400_000], ['2027-02-19', 400_000]]);
  });
});

describe('o que entra', () => {
  const forma = (mais: Partial<FormaQueEntra>): FormaQueEntra => ({ ...FORMAS[1], ...mais });
  it('a venda já feita entra pelo valor dela; a que ainda não foi, pela média, com o peso do dia', () => {
    const entra = oQueEntra({ hoje: HOJE, ate: FIM, formas: [forma({ vendas: new Map([['2027-01-28', 77], [HOJE, 99]]) })], peso });
    expect(entra.get(HOJE)).toMatchObject([{ venda: '2027-01-28', centavos: 77 }]);
    expect(entra.get('2027-02-01')!.map((p) => [p.venda, p.centavos])).toEqual([[HOJE, 630_000], ['2027-01-30', 670_000], ['2027-01-31', 450_000]]);
    expect(entra.get('2027-02-10')!.find((p) => p.venda === '2027-02-09')).toMatchObject({ centavos: 245_000 });
  });
  it('no prazo de 30 dias, o que cai em fevereiro é o que se vendeu em janeiro', () => {
    const entra = oQueEntra({ hoje: HOJE, ate: FIM, formas: [forma({ prazo: 30, vendas: new Map([['2027-01-04', 55]]) })] });
    expect(entra.get('2027-02-03')).toMatchObject([{ venda: '2027-01-04', centavos: 55 }]);
    expect([...entra.keys()].filter((d) => d > '2027-02-03' && d < '2027-03-01')).toEqual([]);
  });
  it('a loja fechada não vende, e o repasse anunciado toma o lugar do costume daquela semana', () => {
    expect(oQueEntra({ hoje: HOJE, ate: '2027-02-04', formas: [forma({ prazo: 0, vendas: new Map() })], peso: () => 0 }).size).toBe(0);
    const quarta = [0, 0, 0, 500, 0, 0, 0];
    const entra = oQueEntra({ hoje: HOJE, ate: '2027-02-20', formas: [], repasses: [{ lojaId: LOJA, nome: 'iFood', porDia: quarta, sabidos: new Map([['2027-02-11', 750]]) }] });
    expect([...entra].map(([dia, L]) => [dia, L[0].centavos]).sort()).toEqual([['2027-02-03', 500], ['2027-02-11', 750], ['2027-02-17', 500]]);
  });
  it('o que o aplicativo costuma depositar entre o extrato e hoje conta: já caiu, e o extrato ainda não mostrou', () => {
    const quarta = [{ lojaId: LOJA, nome: 'iFood', porDia: [0, 0, 0, 500, 0, 0, 0], sabidos: new Map<string, number>() }];
    const dias = (desde?: string): string[] => [...oQueEntra({ hoje: HOJE, ate: '2027-02-04', desde, formas: [], repasses: quarta }).keys()].sort();
    expect([dias('2027-01-26'), dias('2027-01-27'), dias(HOJE), dias()]).toEqual([['2027-01-27', '2027-02-03'], ['2027-02-03'], ['2027-02-03'], ['2027-02-03']]);
  });
  it('a média não conta o dia fechado, e conta o dia aberto que não vendeu', () => {
    const vendas = new Map([['2027-01-05', 100], ['2027-01-12', 300]]);
    const terca = (fora?: (d: string) => boolean) => mediaPorDiaDaSemana(vendas, { de: '2027-01-04', ate: '2027-01-24', fora })[2];
    expect(terca()).toBeCloseTo(400 / 3);
    expect(terca((d) => d === '2027-01-19')).toBe(200);
  });
});
