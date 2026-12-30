import { randomUUID } from 'node:crypto';
import { somarDias } from '../../common/data';
import { diaDaSemanaDe } from '../../common/horario-da-data';
import type { TaxaCombinada } from '../conciliacao/conciliacao.regras';
import { avisosDoQueEntra, avisosDoQueSai, avisosSemAgenda } from './avisos-do-caixa';
import { BASE, FIM, FORMAS, HOJE, LOJA, TAXAS } from './desenho.teste-spec';
import { oQueResolve, prever } from './e-se';
import { formasDaVenda, oQueEntra, pesoDosDias, repassesDoExtrato, type App, type DepositoDoApp, type VendaDaForma } from './entradas-do-caixa';
import type { FicouFora } from './saidas-do-caixa.leitura';

// DA VENDA AO DIA EM QUE ELA CAI (CX-3) — a taxa e o prazo combinados, a loja nova, a parada e a fechada, o repasse do aplicativo e os dias
// fracos. E as frases do que ficou fora: o que a conta não viu, ela diz.

const NORTE = randomUUID();
const CENTRO = { id: LOJA, nome: 'Loja Centro' };
const DUAS = [CENTRO, { id: NORTE, nome: 'Loja Norte' }];
const ONTEM = somarDias(HOJE, -1);
const TERCA = 2;

const combinada = (forma: TaxaCombinada['forma'], centesimos: number, prazoDias: number, valeDesde = '2026-01-01', unidadeId = LOJA): TaxaCombinada => ({
  id: randomUUID(), unidadeId, forma, quemCobra: 'Maquininha A', centesimos, prazoDias, valeDesde, temContrato: false,
});
/** Todos os dias, do começo até ontem. */
const todoDia = (forma: VendaDaForma['forma'], centavos: number, dias = 56, lojaId: string | null = LOJA): VendaDaForma[] =>
  Array.from({ length: dias }, (_, i) => ({ lojaId, dia: somarDias(ONTEM, -i), forma, centavos }));
const daVenda = (vendas: readonly VendaDaForma[], mais: Partial<Parameters<typeof formasDaVenda>[0]> = {}) =>
  formasDaVenda({ hoje: HOJE, lojas: [CENTRO], taxas: [], fechada: () => false, vendas, ...mais });

describe('a venda, por forma', () => {
  it('cai no prazo combinado, sem a taxa; a que mudou no meio vale para cada venda pelo dia dela', () => {
    const { formas, semTaxa } = daVenda(todoDia('credito', 100_000), { taxas: [combinada('credito', 300, 30), combinada('credito', 200, 14, '2027-01-20')] });
    expect(semTaxa).toEqual([]);
    expect(formas).toMatchObject([{ nome: 'Cartão de crédito', cartao: true, prazo: 14 }]);
    expect(formas[0].porDia).toEqual(Array(7).fill(98_000));
    expect(['2027-01-19', '2027-01-20'].map((d) => formas[0].vendas.get(d))).toEqual([97_000, 98_000]);
  });
  it('o dinheiro e o Pix caem na hora; o Pix do cardápio, pelo combinado dele', () => {
    const { formas } = daVenda([...todoDia('dinheiro', 100), ...todoDia('pix', 200), ...todoDia('pix_cardapio', 10_000)], { taxas: [combinada('pix_cardapio', 99, 1)] });
    expect(formas.map((f) => [f.nome, f.prazo, Math.round(f.porDia[TERCA])])).toEqual([['Dinheiro', 0, 100], ['Pix', 0, 200], ['Pix do cardápio', 1, 9_901]]);
  });
  it('o cartão sem o combinado conta cheio, no dia de banco seguinte, e isso se diz; o vale fica fora', () => {
    const r = daVenda([...todoDia('debito', 100), ...todoDia('vr', 100), ...todoDia('outro', 900)]);
    expect(r.formas).toMatchObject([{ nome: 'Cartão de débito', debito: true, prazo: 1, porDia: Array(7).fill(100) }]);
    expect([r.semTaxa, r.semPrazo]).toEqual([['Cartão de débito'], ['Vale-refeição']]);
  });
  it('o vale combinado cai pela quinzena: a operadora junta as vendas, e o prazo conta do fim dela', () => {
    const { formas } = daVenda([{ lojaId: LOJA, dia: '2027-01-10', forma: 'vr', centavos: 700 }, { lojaId: LOJA, dia: '2027-01-16', forma: 'vr', centavos: 900 }, ...todoDia('dinheiro', 1)], { taxas: [combinada('vr', 0, 15)] });
    const entra = oQueEntra({ hoje: HOJE, ate: '2027-02-28', formas: formas.filter((f) => f.quinzena).map((f) => ({ ...f, porDia: Array(7).fill(0) })) });
    // Fim de semana, 30/01: na segunda. Fim de janeiro mais 15 dias: 15/02.
    expect([...entra].map(([dia, L]) => [dia, L.map((p) => p.centavos)])).toEqual([['2027-02-01', [700]], ['2027-02-15', [900]]]);
  });
  it('a loja nova entra pela média desde o primeiro dia; sem nenhuma com 4 semanas, não há histórico', () => {
    const r = daVenda([...todoDia('pix', 100), ...todoDia('pix', 900, 14, NORTE)], { lojas: DUAS });
    expect([r.semHistorico, r.novas.map((l) => l.nome)]).toEqual([false, ['Loja Norte']]);
    expect(r.formas.map((f) => f.porDia[TERCA])).toEqual([100, 900]);
    expect(daVenda(todoDia('pix', 900, 27))).toMatchObject({ semHistorico: true });
    expect(daVenda(todoDia('pix', 900, 28))).toMatchObject({ semHistorico: false, novas: [] });
    expect(daVenda([])).toMatchObject({ semHistorico: true, formas: [] });
  });
  it('a loja parada não vende mais, e o que ela já vendeu no cartão ainda cai', () => {
    const antigas = todoDia('credito', 100).map((v) => ({ ...v, dia: somarDias(v.dia, -15) }));
    const parou = daVenda(antigas, { taxas: [combinada('credito', 0, 30)] });
    expect(parou.paradas).toEqual([{ ...CENTRO, desde: '2027-01-13' }]);
    expect([parou.semHistorico, parou.formas[0].porDia, parou.formas[0].vendas.get('2027-01-13')]).toEqual([true, Array(7).fill(0), 100]);
    // Fechada por aviso (uma reforma, as férias), não está parada: volta a vender.
    const deFerias = daVenda(antigas, { fechada: (_, dia) => dia > '2027-01-13' });
    expect([deFerias.paradas, deFerias.formas[0].porDia[TERCA]]).toEqual([[], 100]);
  });
  it('a venda sem loja é da única que existe; com duas, fica fora, e o valor é dito', () => {
    const semLoja = todoDia('pix', 100, 56, null);
    expect(daVenda(semLoja)).toMatchObject({ semLojaCentavos: 0, formas: [{ lojaId: LOJA }] });
    expect(daVenda([...semLoja, ...todoDia('pix', 50)], { lojas: DUAS })).toMatchObject({ semLojaCentavos: 5_600, formas: [{ lojaId: LOJA, porDia: Array(7).fill(50) }] });
  });
});

describe('o repasse do aplicativo, pelo que o extrato mostrou', () => {
  const quartas = (vezes: number, desde = 0): DepositoDoApp[] =>
    Array.from({ length: vezes }, (_, i) => ({ lojaId: LOJA, app: 'ifood' as App, dia: somarDias('2027-01-27', -7 * (i + desde)), centavos: 350_000 }));
  const repasse = (o: { creditos?: DepositoDoApp[]; sabidos?: DepositoDoApp[]; de?: string }) =>
    repassesDoExtrato({ hoje: HOJE, lojas: [CENTRO], creditos: o.creditos ?? [], sabidos: o.sabidos ?? [], trechos: new Map([[LOJA, [{ de: o.de ?? '2026-11-01', ate: ONTEM }]]]) });
  it('costuma cair no dia em que o extrato mostrou, pela média das semanas que ele cobre', () => {
    const inteiro = repasse({ creditos: quartas(8) });
    expect(inteiro).toMatchObject({ comCostume: [{ lojaId: LOJA, app: 'ifood' }], repasses: [{ nome: 'iFood', porDia: [0, 0, 0, 350_000, 0, 0, 0] }] });
    // O extrato começou há 5 semanas: as outras três não puxam a média para baixo.
    expect(repasse({ creditos: quartas(5), de: somarDias(HOJE, -35) }).repasses[0].porDia[3]).toBe(350_000);
  });
  it('sem 4 semanas de extrato, ou parado há mais de 2 semanas, só vale o que o aplicativo já anunciou', () => {
    expect(repasse({ creditos: quartas(3), de: somarDias(HOJE, -27) })).toEqual({ repasses: [], comCostume: [] });
    expect(repasse({ creditos: quartas(4, 3) })).toEqual({ repasses: [], comCostume: [] });
    const anunciado: DepositoDoApp = { lojaId: null, app: '99', dia: '2027-02-03', centavos: 81_000 };
    expect(repasse({ sabidos: [anunciado] })).toEqual({ comCostume: [], repasses: [{ lojaId: LOJA, nome: '99Food', porDia: Array(7).fill(0), sabidos: new Map([['2027-02-03', 81_000]]) }] });
  });
});

describe('os dias em que a loja vende menos', () => {
  const evento = (dia: string, nome: string, variacao: number | null, forca = 'media') => ({ dia, nome, efeito: { variacao, forca } });
  it('só para baixo, com o nome do dia; a loja fechada vence, e o dia que já passou não entra', () => {
    const { peso, fracos } = pesoDosDias({
      hoje: HOJE, lojas: DUAS, fechados: new Map([[LOJA, new Set(['2027-02-09', '2027-01-20'])]]),
      calendario: new Map([[LOJA, [evento('2027-02-10', 'Quarta de Cinzas', -0.1), evento('2027-02-09', 'Carnaval', -0.3), evento('2027-02-14', 'Final do campeonato', 0.4), evento('2027-04-21', 'Tiradentes', -0.2, 'sem_efeito'), evento('2027-03-26', 'Sexta-feira Santa', null)]]]),
    });
    expect(fracos).toEqual([{ lojaId: LOJA, dia: '2027-02-09', nome: 'Loja fechada', peso: 0 }, { lojaId: LOJA, dia: '2027-02-10', nome: 'Quarta de Cinzas', peso: 0.9 }]);
    expect(['2027-02-09', '2027-02-10', '2027-02-14', '2027-04-21'].map((d) => peso(LOJA, d))).toEqual([0, 0.9, 1, 1]);
    expect(peso(NORTE, '2027-02-09')).toBe(1);
  });
});

it('o débito não se oferece para antecipar: ele já cai no dia seguinte', () => {
  const com = (debito: boolean) => {
    const b = { ...BASE, entra: oQueEntra({ hoje: HOJE, ate: FIM, formas: FORMAS.map((f) => (f.cartao ? { ...f, debito } : f)) }) };
    return oQueResolve(b, prever(b), TAXAS)?.opcoes.some((o) => o.chave === 'cartao');
  };
  expect([com(false), com(true)]).toEqual([true, false]);
});

describe('o que ficou fora da conta, dito', () => {
  const NADA_FORA: FicouFora = { comprasPeloCaixa: false, aConferir: { quantas: 0, centavos: 0 }, semValor: [], naoChegaram: [], orcamentosSemDia: [] };
  const entra = (mais: Partial<Parameters<typeof avisosDoQueEntra>[0]>, comTaxas = true) =>
    avisosDoQueEntra({ semHistorico: false, novas: [], paradas: [], semTaxa: [], semPrazo: [], semLojaCentavos: 0, appsDeFora: [], ...mais }, { comTaxas });
  it('nada fora, nada dito', () => {
    expect([entra({}), avisosDoQueSai({ ...NADA_FORA, semVencimento: [] }), avisosSemAgenda({ folha: false, imposto: false, temAAba: true })]).toEqual([[], [], []]);
  });
  it('sem a agenda, o salário e o imposto; e só se ela existe, onde abrir', () => {
    expect(avisosSemAgenda({ folha: true, imposto: true, temAAba: false })).toEqual(['Os salários e o imposto do mês não estão em Contas a pagar, e ficaram fora da conta.']);
    expect(avisosSemAgenda({ folha: true, imposto: false, temAAba: false })).toEqual(['Os salários não estão em Contas a pagar, e ficaram fora da conta.']);
    expect(avisosSemAgenda({ folha: false, imposto: true, temAAba: true })).toEqual(['O imposto do mês não está em Contas a pagar, e ficou fora da conta. Abra Impostos e obrigações uma vez, e a conta passa a ter.']);
  });
  it('o que entra: a loja nova, a parada, a taxa que falta e o aplicativo que não se vê', () => {
    expect(entra({ novas: DUAS, semTaxa: ['Cartão', 'Cartão de débito'] }, false)).toEqual([
      'Loja Centro e Loja Norte vendem no Regem há menos de 4 semanas: a média ainda pode mudar.', 'Falta a taxa combinada de cartão e cartão de débito: contei o valor cheio, no dia de banco seguinte.',
    ]);
    expect(entra({ semHistorico: true, novas: [CENTRO] })).toEqual([]);
    expect(entra({ appsDeFora: [{ app: '99', centavos: 1_234_567 }], semLojaCentavos: 5_600 })).toEqual([
      'Vendido pelo 99Food e pago nele nas últimas 4 semanas: R$ 12.345,67. Vejo a venda, não o que ele desconta: fica fora até o extrato mostrar 4 semanas do que ele deposita.',
      'R$ 56,00 vendidos sem loja, nas últimas 8 semanas, ficaram fora da média.',
    ]);
  });
  it('o que sai: uma ou várias contas esperando a conferência', () => {
    const conferir = (quantas: number) => avisosDoQueSai({ ...NADA_FORA, aConferir: { quantas, centavos: 555_000 }, semVencimento: [] });
    expect([...conferir(1), ...conferir(3)]).toEqual([
      '1 conta espera a sua conferência em Contas a pagar, e ficou fora: R$ 5.550,00.', '3 contas esperam a sua conferência em Contas a pagar, e ficaram fora: R$ 5.550,00.',
    ]);
  });
});

it('o cenário do desenho é o das terças: o dia da semana de hoje é sexta', () => {
  expect([diaDaSemanaDe(HOJE), diaDaSemanaDe('2027-02-02')]).toEqual([5, TERCA]);
});
