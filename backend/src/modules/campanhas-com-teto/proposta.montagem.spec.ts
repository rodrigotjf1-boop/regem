import { randomUUID } from 'node:crypto';
import type { PratoDoQuadro } from '../lucro-do-prato/quadro-do-lucro';
import { oQueALeiNaoDeixa } from './o-que-a-lei-nao-deixa';
import {
  contaDoPedido, diaDaSobra, escolherPrato, horaDeSair, LETRAS_DA_MENSAGEM, nomeDoTexto, numaLinha, propostaDaData, propostaDaSobra, propostaDoDiaFraco, proximoDia, quandoDaData, valeDivulgar,
  type PratoDaOferta,
} from './proposta.montagem';
import { prato } from './prato-do-desenho.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A proposta montada, sem banco: qual prato, que dia, que hora e que texto.

const LOJA = randomUUID();
const escolher = (pratos: PratoDoQuadro[], o: Partial<Parameters<typeof escolherPrato>[1]> = {}) => escolherPrato(pratos, { comCusto: true, lojaId: LOJA, fora: new Set(), ...o });

describe('a conta de um pedido', () => {
  it('a do desenho: R$ 29,90 no lugar de R$ 34,80, e sobram R$ 11,51', () => {
    expect(contaDoPedido(prato({ preco: 2990 }), true)).toEqual({ preco: 2990, cheio: 3480, ingredientes: 1410, embalagem: 190, impostoETaxa: 239, sobra: 1151 });
  });
  it('sem a peça do lucro, ou sem o custo do prato, só o preço se sabe', () => {
    const soPreco = { preco: 2990, cheio: 3480, ingredientes: null, embalagem: null, impostoETaxa: null, sobra: null };
    expect(contaDoPedido(prato({ preco: 2990 }), false)).toEqual(soPreco);
    expect(contaDoPedido(prato({ preco: 2990, semCusto: true }), true)).toEqual(soPreco);
  });
  it('quem não está no cardápio digital não tem conta: é lá que a mensagem leva', () => expect(contaDoPedido(prato({ linha: { noCardapio: false } }), true)).toBeNull());
});

describe('o prato da mensagem', () => {
  it('o que mais deixa no mês: o que sobra vezes o que vendeu, e não o mais vendido', () => {
    const vendeMais = prato({ nome: 'Batata', ingredientes: 2800, vendeu: 400 });
    const deixaMais = prato({ nome: 'Praça Duplo', ingredientes: 1410, vendeu: 200 });
    expect(escolher([vendeMais, deixaMais])!.nome).toBe('Praça Duplo');
    expect(escolher([vendeMais, deixaMais], { comCusto: false })!.nome).toBe('Batata');
  });
  it('fora: o que tem bebida, o inativo, o parado, o de outra loja, o que não vende, o que dá prejuízo e o que não leva o insumo', () => {
    const bom = prato({ nome: 'Simples', vendeu: 1 });
    const chope = prato({ nome: 'Chope 500 ml' });
    const inativo = prato({ linha: { ativo: false } });
    const deOutra = prato({ linha: { lojaId: randomUUID() } });
    const parado = prato();
    const semVenda = prato({ vendeu: 0 });
    const prejuizo = prato({ ingredientes: 4000 });
    const todos = [chope, inativo, deOutra, parado, semVenda, prejuizo, bom];
    const fora = new Set([parado.linha.produtoId]);
    expect(escolher(todos, { fora })!.nome).toBe('Simples');
    expect(escolher([chope, inativo, deOutra, parado, semVenda, prejuizo], { fora })).toBeNull();
    expect(escolher([bom], { so: new Set([randomUUID()]) })).toBeNull();
    // O da própria loja serve; o de uma loja só não vai numa mensagem para as duas.
    const daLoja = prato({ linha: { lojaId: LOJA } });
    expect([escolher([daLoja])?.nome, escolher([daLoja], { lojaId: null })]).toEqual(['Praça Duplo', null]);
  });
  it('o que não tem custo não se compara com o que tem, e só entra quando nenhum tem', () => {
    const semCusto = prato({ nome: 'Sem ficha', semCusto: true, vendeu: 9000 });
    expect(escolher([semCusto, prato({ vendeu: 1 })])!.nome).toBe('Praça Duplo');
    expect(escolher([semCusto])).toMatchObject({ nome: 'Sem ficha', conta: { sobra: null } });
  });
  it('no empate, o mesmo sempre, em qualquer ordem', () => {
    const [a, b] = [prato(), prato()];
    expect(escolher([a, b])!.produtoId).toBe(escolher([b, a])!.produtoId);
  });
});

describe('o dia e a hora', () => {
  it.each([
    [18 * 60 + 40, '17:30'], [19 * 60, '18:00'], [24 * 60 + 30, '20:00'], [9 * 60, '10:00'], [12 * 60, '11:00'], [null, '17:30'],
  ])('com o costume no minuto %s, a mensagem sai às %s', (minuto, hora) => expect(horaDeSair(minuto)).toBe(hora));
  it('o próximo dia que serve, nunca hoje', () => {
    expect(proximoDia('2027-04-12', '2027-04-26', () => true)).toBe('2027-04-13');
    expect(proximoDia('2027-04-12', '2027-04-26', (d) => d === '2027-04-12' || d === '2027-04-20')).toBe('2027-04-20');
    expect(proximoDia('2027-04-12', '2027-04-13', () => false)).toBeNull();
  });
  it('a sobra sai em três dias, ou na véspera de vencer', () => {
    expect([diaDaSobra('2027-04-12', '2027-04-18'), diaDaSobra('2027-04-12', '2027-04-15'), diaDaSobra('2027-04-12', '2027-04-14')]).toEqual(['2027-04-15', '2027-04-14', '2027-04-13']);
  });
  it('o Dia das Mães sai seis dias antes, às 11 horas; o feriado, na véspera, às 18', () => {
    expect(quandoDaData('2027-04-12', { dia: '2027-05-09', tipo: 'comemorativa' })).toEqual({ dia: '2027-05-03', hora: '11:00' });
    expect(quandoDaData('2027-04-12', { dia: '2027-04-21', tipo: 'feriado' })).toEqual({ dia: '2027-04-20', hora: '18:00' });
    // Já não dá os seis dias: na véspera. No próprio dia, nada.
    expect(quandoDaData('2027-05-06', { dia: '2027-05-09', tipo: 'comemorativa' })).toEqual({ dia: '2027-05-08', hora: '11:00' });
    expect(quandoDaData('2027-04-20', { dia: '2027-04-21', tipo: 'feriado' })).toBeNull();
  });
  it('a sobra pequena não vira campanha: menos de dois dias de uso, ou menos de um décimo do que tem', () => {
    expect(valeDivulgar({ tem: 62, usaPorDia: 6, sobra: 20 })).toBe(true);
    expect(valeDivulgar({ tem: 62, usaPorDia: 6, sobra: 11 })).toBe(false);
    expect(valeDivulgar({ tem: 300, usaPorDia: 6, sobra: 20 })).toBe(false);
    expect(valeDivulgar({ tem: 10, usaPorDia: 0, sobra: 0 })).toBe(false);
  });
});

describe('o texto', () => {
  const oferta: PratoDaOferta = { produtoId: randomUUID(), variacaoId: null, nome: 'Praça Duplo', conta: contaDoPedido(prato({ preco: 2990 }), true)! };
  const publico = { produtoIds: [], nome: 'Pediram', dias: 90 };
  const base = { prato: oferta, publico, dia: '2027-04-13', hora: '17:30' };
  const fraco = { diaDaSemana: 2, media: 214000, vizinhos: 328667, queda: 35, semanas: 6, porDia: [] } as any;
  const feitas = [
    propostaDoDiaFraco({ ...base, unidadeId: LOJA, fraco, horaDeCostume: true }),
    propostaDaSobra({ ...base, unidadeId: LOJA, itemId: 'x', sobra: { item: 'Batata', unidade: 'kg', tem: 62, usaPorDia: 6, vence: '2027-04-18', sobra: 20 }, horaDeCostume: false }),
    propostaDaData({ ...base, unidadeId: null, chaveDaData: 'maes:2027', tipo: 'comemorativa', data: { nome: 'Dia das Mães', dia: '2027-05-09', variacao: 0.4, vezes: 1 }, dia: '2027-05-03', hora: '11:00' }),
    propostaDaData({ ...base, unidadeId: LOJA, chaveDaData: 'tiradentes:2027', tipo: 'feriado', data: { nome: 'Tiradentes', dia: '2027-04-21', variacao: 0.3, vezes: 1 }, dia: '2027-04-20', hora: '18:00' }),
  ];
  it('diz o dia, o prato e o preço que o cardápio cobra', () => {
    expect(feitas.map((f) => [f.nome, f.mensagem])).toEqual([
      ['A terça fraca', 'Terça tem Praça Duplo por R$ 29,90. É só pedir no nosso cardápio.'],
      ['Batata: vai sobrar', 'Hoje tem Praça Duplo por R$ 29,90. É só pedir no nosso cardápio.'],
      ['Dia das Mães', 'Dia das Mães é domingo, 09/05. Tem Praça Duplo por R$ 29,90, é só pedir no nosso cardápio.'],
      ['Tiradentes', 'Amanhã é feriado. Tem Praça Duplo por R$ 29,90, é só pedir no nosso cardápio.'],
    ]);
  });
  it('nenhum deles promete o que a lei não deixa, nem passa do tamanho', () => {
    for (const f of feitas) expect([f.nome, oQueALeiNaoDeixa(f.mensagem, { saiEm: f.dia }), f.mensagem.length <= LETRAS_DA_MENSAGEM]).toEqual([f.nome, [], true]);
  });
  it('a chave é a da ideia: a mesma terça da mesma loja é uma só, e a data de todas não é a de uma', () => {
    expect(feitas.map((f) => f.chave)).toEqual([`dia_fraco:${LOJA}:2`, `sobra:${LOJA}:x`, 'data:todas:maes:2027', `data:${LOJA}:tiradentes:2027`]);
  });
  it('o texto de uma pessoa vai numa linha só, e o nome é o começo dele', () => {
    expect(numaLinha('  Sexta  tem\n\nrodízio.\t ')).toBe('Sexta tem rodízio.');
    expect(nomeDoTexto('Sexta tem rodízio. Venha com a família.')).toBe('Sexta tem rodízio');
    const longo = nomeDoTexto('Neste fim de semana tem um combo novo para a família inteira comer bem');
    expect([longo.length <= 48, longo.endsWith('…')]).toEqual([true, true]);
  });
});
