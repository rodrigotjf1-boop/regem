import type { ContaDaLoja, ContaDoItem } from './conta-do-preparo';
import { exemploDaData, linhaDoPreparo, montarLista, naoAbreHoje, oQueTem, oQueTirarDoFreezer, type AoVivo, type DitoDoItem, type InsumoCongelado } from './lista-do-preparo';
import type { OrdemLida } from './preparo.leitura';

/* eslint-disable @typescript-eslint/no-explicit-any */

const HOJE = '2027-06-11';
const PREVISAO = { n: 8, media: 100, chuva: null, data: null, valor: 100 };
const item = (o: Partial<ContaDoItem> = {}): ContaDoItem =>
  ({
    id: 'burger', nome: 'Hambúrguer', unidade: 'un', fichaId: 'f', ficha: 'Hambúrguer', passo: 5, rendeEm: 'un', validadeDias: 3, pelaReceita: false, desdeQuando: '2027-01-04', folgaDeFabrica: 5,
    custaCaro: true, tempo: { base: 20, cada: 0.45, ordens: 3 }, parecidos: [], previsao: PREVISAO, amanha: { ...PREVISAO, valor: 120 }, falta: null, semanaPassada: null, conta: 'oferece', emTesteAte: null, ultimos: [],
    ritmo: null, quemUsa: [], ...o,
  }) as any;
const ordem = (o: Partial<OrdemLida> = {}): OrdemLida => ({ id: 'o', fichaId: 'f', status: 'liberada', planejada: 40, produzida: 0, unidade: 'un', comeca: '15:00', pronto: '17:30', abertaAs: '10:00', concluidaEm: null, origem: null, ...o });
const NADA_DITO: DitoDoItem = { folga: null, prontoAte: null, pacote: null, tem: null };
const vivo = (o: Partial<Omit<AoVivo, 'ordens'>> & { ordens?: OrdemLida[] } = {}): AoVivo => ({
  hoje: HOJE, ajuste: { prontaAs: '14:00', chuvaEDatas: true, folga: null, freezer: true }, dito: new Map([['burger', { ...NADA_DITO, prontoAte: '17:30' }]]), saldos: new Map([['burger', 0]]), saiuHoje: new Map(), ...o,
  ordens: new Map(o.ordens ? [['f', o.ordens]] : []),
});
const conta = (o: Partial<ContaDaLoja> = {}): ContaDaLoja => ({ hoje: HOJE, fechada: null, amanhaFechada: false, itens: [item()], dataDeAmanha: null, ...o }) as any;

describe('o que já tem pronto', () => {
  const tem = (v: AoVivo, i = item()) => oQueTem(i, v);
  it('sem o estoque controlado e sem ninguém dizer, é "não sei", e nunca zero', () => {
    expect(tem(vivo({ saldos: new Map() }))).toEqual({ tem: null, saiuHoje: 0, aCaminho: 0, deQuem: null, quem: null });
    // Negativo é entrada que ninguém lançou: também não se sabe.
    expect(tem(vivo({ saldos: new Map([['burger', -4]]) })).tem).toBeNull();
    // Quem sai pela receita não tem saldo dele.
    expect(tem(vivo({ saldos: new Map([['burger', 9]]) }), item({ pelaReceita: true })).tem).toBeNull();
    expect(tem(vivo({ saldos: new Map([['burger', 9]]) }))).toMatchObject({ tem: 9, deQuem: 'estoque' });
  });
  it('o que a pessoa disse hoje vence o estoque, e anda com o que saiu e o que ficou pronto depois', () => {
    const dito = (o: Partial<NonNullable<DitoDoItem['tem']>> = {}) => new Map([['burger', { ...NADA_DITO, tem: { quanto: 30, saiu: 4, dia: HOJE, em: '2027-06-11T17:00:00.000Z', quem: 'Rita', ...o } }]]);
    const saldos = new Map([['burger', 9]]);
    expect(tem(vivo({ dito: dito(), saldos }))).toMatchObject({ tem: 30, deQuem: 'pessoa', quem: 'Rita' });
    expect(tem(vivo({ dito: dito(), saiuHoje: new Map([['burger', 14]]) })).tem).toBe(20);
    expect(tem(vivo({ dito: dito(), saiuHoje: new Map([['burger', 90]]) })).tem).toBe(0);
    const pronta = (concluidaEm: string) => [ordem({ status: 'concluida_total', produzida: 25, concluidaEm })];
    expect(tem(vivo({ dito: dito(), ordens: pronta('2027-06-11T18:00:00.000Z') })).tem).toBe(55);
    // A que já estava pronta quando ela olhou já estava na conta dela.
    expect(tem(vivo({ dito: dito(), ordens: pronta('2027-06-11T16:00:00.000Z') })).tem).toBe(30);
    // O que ela disse ontem não vale para hoje.
    expect(tem(vivo({ dito: dito({ dia: '2027-06-10' }), saldos }))).toMatchObject({ tem: 9, deQuem: 'estoque' });
  });
  it('sem saber o que tem, o que a ordem de hoje entregou não se desconta duas vezes', () => {
    const v = (saiu: number) => vivo({ saldos: new Map(), saiuHoje: new Map([['burger', saiu]]), ordens: [ordem({ status: 'concluida_parcial', produzida: 25 })] });
    expect([tem(v(10)).saiuHoje, tem(v(40)).saiuHoje]).toEqual([25, 40]);
  });
});

describe('a linha', () => {
  const linha = (v: AoVivo, i = item()) => linhaDoPreparo(i, v);
  it('a folga, o que já tem e a hora de começar', () => {
    expect(linha(vivo({ saldos: new Map([['burger', 12]]) }))).toMatchObject({ situacao: 'abrir', deveSair: 100, folga: { pct: 5, soma: 5 }, tem: 12, fazer: 95, comecarAs: '16:25', prontoAte: '17:30' });
    expect(linha(vivo({ ajuste: { prontaAs: '14:00', chuvaEDatas: true, folga: 15, freezer: true } }))).toMatchObject({ folga: { pct: 15 }, fazer: 115 });
    expect(linha(vivo({ dito: new Map([['burger', { ...NADA_DITO, folga: 0 }]]) }))).toMatchObject({ folga: { pct: 0 }, fazer: 100, comecarAs: null });
  });
  it('a ordem que ainda vai entregar segura a linha, e a quantidade dela sai do que falta', () => {
    expect(linha(vivo({ ordens: [ordem()] }))).toMatchObject({ situacao: 'aberta', fazer: 65, ordem: { quantidade: 40, abertaAs: '10:00', pronta: false, quantas: 1 } });
    expect(linha(vivo({ ordens: [ordem({ status: 'concluida_total', produzida: 45 })] }))).toMatchObject({ situacao: 'aberta', ordem: { quantidade: 45, pronta: true } });
    // Cancelada, não feita ou feita pela metade: a linha volta a pedir.
    for (const status of ['cancelada', 'nao_concluida', 'concluida_parcial']) expect(linha(vivo({ ordens: [ordem({ status })] }))).toMatchObject({ situacao: 'abrir', fazer: 105, ordem: null });
  });
  it('só oferece a ordem quando a conta ganhou e a receita rende na unidade do item', () => {
    for (const c of ['mostra', 'vivo', 'cedo'] as const) expect(linha(vivo(), item({ conta: c })).situacao).toBe('mostra');
    expect(linha(vivo(), item({ passo: null }))).toMatchObject({ situacao: 'mostra', fazer: null, deveSair: 100, comecarAs: null });
    expect(linha(vivo(), item({ previsao: null, conta: 'cedo' }))).toMatchObject({ situacao: 'cedo', fazer: null, deveSair: null, folga: null });
    expect(linha(vivo({ saldos: new Map([['burger', 300]]) }))).toMatchObject({ situacao: 'tem', fazer: 0, comecarAs: null });
  });
});

it('a loja fechada não tem lista; se alguma coisa saiu hoje, ela abriu', () => {
  const fechada = conta({ fechada: { motivo: 'avisou' } });
  expect([naoAbreHoje(fechada, vivo()), montarLista(fechada, vivo())]).toEqual([true, []]);
  expect(montarLista(fechada, vivo({ saiuHoje: new Map([['burger', 1]]) }))).toHaveLength(1);
  expect(montarLista(conta(), vivo())[0]).not.toHaveProperty('exato');
});

describe('o freezer', () => {
  const carne: InsumoCongelado = { id: 'carne', nome: 'Carne moída', unidade: 'kg', pacote: 2, porUnidade: new Map([['burger', 0.15]]) };
  const dito = (tem: DitoDoItem['tem']) => new Map([['burger', { ...NADA_DITO }], ['carne', { ...NADA_DITO, pacote: 2, tem }]]);
  it('o preparo de amanhã, menos o que alguém viu descongelado, em pacotes fechados', () => {
    // 120 mais 5% são 126 hambúrgueres: 18,9 kg.
    expect(oQueTirarDoFreezer(conta(), vivo({ dito: dito(null) }), [carne])).toEqual([{ item: 'carne', nome: 'Carne moída', unidade: 'kg', pacotes: 10, pacote: 2, quanto: 20, tem: null }]);
    const tem = { quanto: 3, saiu: 0, dia: HOJE, em: '', quem: null };
    expect(oQueTirarDoFreezer(conta(), vivo({ dito: dito(tem) }), [carne])[0]).toMatchObject({ pacotes: 8, tem: 3 });
    expect(oQueTirarDoFreezer(conta(), vivo({ dito: dito({ ...tem, dia: '2027-06-10' }) }), [carne])[0]).toMatchObject({ pacotes: 10, tem: null });
  });
  it('desligado, com a loja fechada amanhã ou sem a conta de amanhã, nada', () => {
    const v = vivo({ dito: dito(null) });
    expect(oQueTirarDoFreezer(conta(), { ...v, ajuste: { ...v.ajuste, freezer: false } }, [carne])).toEqual([]);
    expect(oQueTirarDoFreezer(conta({ amanhaFechada: true }), v, [carne])).toEqual([]);
    expect(oQueTirarDoFreezer(conta({ itens: [item({ amanha: null })] }), v, [carne])).toEqual([]);
    expect(oQueTirarDoFreezer(conta(), v, [{ ...carne, porUnidade: new Map() }])).toEqual([]);
  });
});

it('a data de amanhã mostra o tamanho da mudança no item que mais sai', () => {
  const itens = [item(), item({ id: 'brownie', nome: 'Brownie', amanha: { ...PREVISAO, valor: 20 } }), item({ id: 'batata', nome: 'Batata', unidade: 'kg', amanha: { ...PREVISAO, valor: 900 } })];
  const data = (vezes: number, vale = false) => ({ nome: 'Dia dos Namorados', vezes, variacao: 0.31, vale, podeContar: !vale && vezes > 0 });
  expect(exemploDaData(conta({ itens, dataDeAmanha: data(1) }))).toEqual({ nome: 'Hambúrguer', unidade: 'un', de: 120, para: 157 });
  // Sem nenhuma vez não há o que mandar contar, e a que já vale não precisa.
  expect([exemploDaData(conta({ itens, dataDeAmanha: data(0) })), exemploDaData(conta({ itens, dataDeAmanha: data(3, true) })), exemploDaData(conta({ itens }))]).toEqual([null, null, null]);
});
