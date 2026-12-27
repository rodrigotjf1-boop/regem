import { somarDias } from '../perfil-cliente/calendario-regra';
import { AGORA, consumo, DO_PEDIDO, FORNECEDORES, HOJE, insumo, JOGO, JOGOS_PASSADOS, RELOGIO, type InsumoDoPrototipo } from './compras-prontas.teste-spec';
import {
  chegouOuPediram, entregaDe, mudarQuantidades, nomeDoPedido, planejar, proximaConta, soInteira, totalDasLinhas,
  type Gravar, type InsumoDaConta, type LinhaDoRascunho, type OQueHa, type RascunhoAberto,
} from './pedidos-prontos';
import type { DoEnvio } from './envio/envio.telas';
import { naGaveta, naLista, porQueFechou, soInteiraPorExtenso } from './pedidos-prontos.telas';
import { embalagemDaCompra, usoPorDia, type Base, type Entrega, type Evento, type PedidoAberto } from './quanto-pedir';
import type { RascunhoLido } from './rascunhos.banco';

// O que acontece com cada rascunho quando a conta se refaz, com a loja do protótipo. Só regra: o banco entra em `compras-prontas-pg.spec.ts`.

const BASE: Base = { hoje: HOJE, semanas: 4, comEvento: new Set(JOGOS_PASSADOS) };
const JOGO_DE_DOMINGO: Evento = { dia: JOGO, nome: 'Time da Casa x Visitante', tipo: 'jogo', parecidos: JOGOS_PASSADOS };

/** O insumo do protótipo; o id é a chave dele, e o do fornecedor também. */
function daConta(i: InsumoDoPrototipo, o: Partial<InsumoDaConta> = {}, base = BASE): InsumoDaConta {
  const c = consumo(i.usa, i.jogo ? { dias: JOGOS_PASSADOS, quanto: i.jogo } : undefined);
  return {
    id: i.chave, unidade: i.un, saldo: i.tem, minimo: i.min, fornecedorId: i.de,
    embalagem: embalagemDaCompra(i.un, [{ unidadeDe: i.emb, fator: i.por, unidadePara: i.un }]),
    preco: i.preco / 100 / i.por, marca: null, consumo: c, saidas: { venda: 0, producao: 0, perda: 0 }, uso: usoPorDia(c, base), pedidos: [], ...o,
  };
}
const quemEntrega = (Object.entries(FORNECEDORES) as [string, (typeof FORNECEDORES)['horti']][]).flatMap(([id, f]) =>
  f.entrega ? [{ id, nome: f.nome, ...(f.entrega as Entrega) }] : [],
);
const ha = (o: Partial<OQueHa> = {}): OQueHa => ({
  agora: RELOGIO, base: BASE, eventos: [JOGO_DE_DOMINGO], fornecedores: quemEntrega, insumos: DO_PEDIDO.map((i) => daConta(i)), abertos: [], resolvidas: new Set(), ...o,
});
/** Os insumos do protótipo com alguns diferentes. */
const com = (mudados: Record<string, Partial<InsumoDaConta>>) => DO_PEDIDO.map((i) => daConta(i, mudados[i.chave]));

/** O que foi planejado, como estaria no banco na vez seguinte. */
const aberto = (g: Gravar, o: Partial<RascunhoAberto> = {}): RascunhoAberto => ({
  id: `r-${g.fornecedorId}`, numero: 4, versao: g.versao, fornecedorId: g.fornecedorId, entregaEm: g.quando.chega, entregaAs: g.entregaAs, seguinteEm: g.quando.volta,
  limiteDia: g.quando.limiteDia, limiteHora: g.quando.limiteHora, mexido: false, preso: false, linhas: g.linhas, ...o,
});
const doFornecedor = (p: { gravar: Gravar[] }, id: string) => p.gravar.find((g) => g.fornecedorId === id) as Gravar;
const primeiro = () => planejar(ha()).gravar.map((g) => aberto(g));
const quantos = (linhas: readonly LinhaDoRascunho[]) => Object.fromEntries(linhas.map((l) => [l.itemId, l.embalagens]));
/** O refrigerante a R$ 35,00 o fardo com R$ 20,00 de frete, ditos hoje numa cotação. */
const cotadoEm = (r: RascunhoAberto): RascunhoAberto => ({
  ...r,
  linhas: r.linhas.map((l) => (l.itemId === 'refri' ? { ...l, precoCentavos: 3500, conta: { ...l.conta, cotado: { em: HOJE, freteCentavos: 2000 } } } : l)),
});
/** O da Bebidas Litoral com as quantidades que a pessoa escreveu. */
const mexido = (pedidas: { itemId: string; embalagens: number }[]) => {
  const r = primeiro()[0];
  return { ...r, mexido: true, versao: 2, linhas: mudarQuantidades(r.linhas, pedidas, { em: AGORA.toISOString(), nome: 'Bruna' }).linhas };
};

describe('os rascunhos da loja do protótipo', () => {
  it('três pedidos prontos, na ordem de quem precisa sair primeiro, e o que não falta vai com zero', () => {
    const { fechar, gravar } = planejar(ha());
    expect(fechar).toEqual([]);
    expect(gravar.map((g) => [g.fornecedorId, g.quando.limiteDia, g.quando.limiteHora, g.totalCentavos, g.versao, g.id])).toEqual([
      ['litoral', HOJE, '15:00', 183540, 1, null],
      ['horti', HOJE, '16:00', 40200, 1, null],
      ['mesa', '2027-01-13', '12:00', 292550, 1, null],
    ]);
    expect(quantos(gravar[0].linhas)).toEqual({ refri: 25, cerveja: 7, agua: 0 });
    expect(gravar[2].linhas.map((l) => l.itemId)).toEqual(['mucarela', 'cheddar', 'bacon', 'oleo', 'maionese']);
  });

  it('o rascunho nasce dois dias antes do último dia de pedir, e não antes', () => {
    // Embalagens Rio Claro entrega na segunda: o último dia de pedir é domingo, 17/01.
    const caixas = daConta({ ...insumo('refri'), chave: 'caixa', de: 'claro', jogo: undefined });
    const no = (dia: string) => planejar(ha({ agora: { dia, hora: '07:00' }, insumos: [caixas] })).gravar.map((g) => g.quando.limiteDia);
    expect(no('2027-01-14')).toEqual([]);
    expect(no('2027-01-15')).toEqual(['2027-01-17']);
  });

  it('sem dia de entrega, ou sem fornecedor conhecido, não há rascunho', () => {
    expect(planejar(ha({ fornecedores: [] }))).toEqual({ fechar: [], gravar: [] });
    const semDono = DO_PEDIDO.map((i) => daConta(i, { fornecedorId: null }));
    expect(planejar(ha({ insumos: semDono })).gravar).toEqual([]);
  });

  it('a entrega que já tem resposta não ganha outro rascunho, e o de antes sai', () => {
    const resolvidas = new Set([entregaDe('litoral', '2027-01-13')]);
    const { fechar, gravar } = planejar(ha({ abertos: primeiro(), resolvidas }));
    expect(fechar).toEqual([{ id: 'r-litoral', situacao: 'descartado' }]);
    expect(gravar.map((g) => g.fornecedorId)).toEqual(['horti', 'mesa']);
  });
});

describe('ninguém mexeu: a conta nova passa por cima', () => {
  it('nada mudou, a versão é a mesma; mudou o que vai no pedido, ela sobe', () => {
    const abertos = primeiro();
    expect(planejar(ha({ abertos })).gravar.map((g) => [g.id, g.versao])).toEqual([['r-litoral', 1], ['r-horti', 1], ['r-mesa', 1]]);

    const depois = planejar(ha({ abertos, insumos: com({ refri: { saldo: 60 }, tomate: { saldo: 29.9 } }) }));
    // O refrigerante passou de 25 para 28 fardos. O tomate só mudou a conta escrita: a caixa cobre do mesmo jeito.
    expect([doFornecedor(depois, 'litoral').versao, quantos(doFornecedor(depois, 'litoral').linhas).refri]).toEqual([2, 28]);
    expect([doFornecedor(depois, 'horti').versao, doFornecedor(depois, 'horti').linhas[0].conta.conta.saldo]).toEqual([1, 29.9]);
  });

  it('chegou mercadoria e nada mais falta: ele se fecha sozinho', () => {
    const { fechar } = planejar(ha({ abertos: primeiro(), insumos: com({ refri: { saldo: 900 }, cerveja: { saldo: 900 } }) }));
    expect(fechar).toEqual([{ id: 'r-litoral', situacao: 'sem_itens' }]);
  });

  it('passou a hora de pedir: ele se fecha, e o da entrega seguinte só vem quando chegar a hora dele', () => {
    const as16 = planejar(ha({ agora: { dia: HOJE, hora: '16:00' }, abertos: primeiro() }));
    expect(as16.fechar).toEqual([{ id: 'r-litoral', situacao: 'passou' }, { id: 'r-horti', situacao: 'passou' }]);
    // A Litoral só entrega de novo no dia 20. O hortifrúti entrega na sexta: o rascunho novo já nasce, para quinta.
    expect(as16.gravar.map((g) => [g.fornecedorId, g.id, g.quando.chega, g.quando.limiteDia])).toEqual([
      ['mesa', 'r-mesa', '2027-01-14', '2027-01-13'],
      ['horti', null, '2027-01-15', '2027-01-14'],
    ]);
  });

  it('o fornecedor ficou sem dia de entrega: o rascunho dele não vale mais', () => {
    const { fechar } = planejar(ha({ abertos: primeiro(), fornecedores: quemEntrega.filter((f) => f.id !== 'mesa') }));
    expect(fechar).toEqual([{ id: 'r-mesa', situacao: 'descartado' }]);
  });
});

describe('alguém mexeu: a pessoa manda na quantidade', () => {
  const pediu = [{ itemId: 'refri', embalagens: 30 }, { itemId: 'cerveja', embalagens: 0 }];

  it('a conta nova não desfaz a mudança, e continua ao lado dela', () => {
    const g = doFornecedor(planejar(ha({ abertos: [mexido(pediu)] })), 'litoral');
    expect([g.id, g.versao, quantos(g.linhas)]).toEqual(['r-litoral', 2, { refri: 30, cerveja: 0, agua: 0 }]);
    expect(g.linhas[0]).toMatchObject({ quantidade: 360, embalagensDaConta: 25, mexidoPorNome: 'Bruna' });
    expect(g.totalCentavos).toBe(30 * 3780);

    // A venda do dia baixou o saldo: a conta pede mais, a quantidade dela não muda, e a versão também não.
    const depois = doFornecedor(planejar(ha({ abertos: [mexido(pediu)], insumos: com({ refri: { saldo: 60 } }) })), 'litoral');
    expect([depois.versao, depois.linhas[0].embalagens, depois.linhas[0].embalagensDaConta]).toEqual([2, 30, 28]);
  });

  it('chegou mercadoria, ou alguém pediu por outro caminho: a versão sobe, e quem for mandar vê antes', () => {
    const chegou = doFornecedor(planejar(ha({ abertos: [mexido(pediu)], insumos: com({ refri: { saldo: 900 } }) })), 'litoral');
    expect([chegou.versao, chegou.linhas[0].embalagens, chegou.linhas[0].embalagensDaConta]).toEqual([3, 30, 0]);
    const outro: PedidoAberto = { listaId: 'x', nome: 'Pedido à mão', quantidade: 24, esperado: '2027-01-13', daLoja: true };
    const pediram = doFornecedor(planejar(ha({ abertos: [mexido(pediu)], insumos: com({ refri: { pedidos: [outro] } }) })), 'litoral');
    expect([pediram.versao, pediram.linhas[0].embalagens, pediram.linhas[0].conta.conta.jaPedido]).toEqual([3, 30, 24]);
    // Na linha que a pessoa zerou, tanto faz.
    const naZerada = doFornecedor(planejar(ha({ abertos: [mexido(pediu)], insumos: com({ cerveja: { saldo: 900 } }) })), 'litoral');
    expect(naZerada.versao).toBe(2);
  });

  it('o insumo novo entra com zero, e a tela mostra o que a conta pediria', () => {
    const suco = daConta({ ...insumo('refri'), chave: 'suco', jogo: undefined });
    const g = doFornecedor(planejar(ha({ abertos: [mexido(pediu)], insumos: [...ha().insumos, suco] })), 'litoral');
    expect(g.linhas.find((l) => l.itemId === 'suco')).toMatchObject({ embalagens: 0, quantidade: 0, embalagensDaConta: 22, mexidoPorNome: null });
    expect(g.versao).toBe(2);
  });

  it('a unidade do estoque mudou no cadastro: aquela linha volta à conta', () => {
    const emFardo = com({ refri: { unidade: 'fardo', saldo: 8, minimo: 4, embalagem: { unidade: 'fardo', fator: 1, origem: 'propria' } } });
    const g = doFornecedor(planejar(ha({ abertos: [mexido(pediu)], insumos: emFardo })), 'litoral');
    expect(g.versao).toBe(3);
    expect(g.linhas[0]).toMatchObject({ mexidoPorNome: null, conta: { unidade: 'fardo' } });
    expect(g.linhas[0].embalagens).toBe(g.linhas[0].embalagensDaConta);
  });

  it('o preço da cotação vale até o pedido ir: a conta de depois não passa por cima, e o frete entra no total', () => {
    const r = cotadoEm(mexido([{ itemId: 'refri', embalagens: 30 }]));
    const g = doFornecedor(planejar(ha({ abertos: [r], insumos: com({ refri: { preco: 9, saldo: 90 } }) })), 'litoral');
    expect(g.linhas[0]).toMatchObject({ embalagens: 30, precoCentavos: 3500, conta: { cotado: { em: HOJE, freteCentavos: 2000 } } });
    expect(g.totalCentavos).toBe(30 * 3500 + 2000 + 7 * 12720);
    // Quantidade zero não paga frete.
    expect(totalDasLinhas(mudarQuantidades(r.linhas, [{ itemId: 'refri', embalagens: 0 }], { em: AGORA.toISOString(), nome: 'Bruna' }).linhas)).toBe(7 * 12720);
  });

  it('ele fica até o dia da entrega, mesmo depois da hora de pedir e sem o dia no cadastro', () => {
    const no = (dia: string, fornecedores = quemEntrega) => planejar(ha({ agora: { dia, hora: '18:00' }, fornecedores, abertos: [mexido(pediu)] }));
    expect(no(HOJE, []).gravar.map((g) => g.id)).toEqual(['r-litoral']);
    expect(no('2027-01-13').fechar).toEqual([]);
    expect(no('2027-01-14').fechar).toEqual([{ id: 'r-litoral', situacao: 'passou' }]);
  });

  it('o insumo preso num rascunho mexido não entra em outro: o mesmo saldo não é prometido duas vezes (V148)', () => {
    // O refrigerante e a cerveja passaram a ser da Boa Mesa no cadastro, com a pessoa já no meio do pedido à Litoral.
    const insumos = com({ refri: { fornecedorId: 'mesa' }, cerveja: { fornecedorId: 'mesa' } });
    const { gravar } = planejar(ha({ abertos: [mexido(pediu)], insumos }));
    expect(quantos(doFornecedor({ gravar }, 'litoral').linhas)).toEqual({ refri: 30, agua: 0 });
    // A cerveja, que ela zerou, está livre: vai com o fornecedor de agora.
    expect(quantos(doFornecedor({ gravar }, 'mesa').linhas)).toEqual({ cerveja: 8, mucarela: 10, cheddar: 5, bacon: 2, oleo: 3, maionese: 0 });
    const todos = gravar.flatMap((g) => g.linhas.map((l) => l.itemId));
    expect(new Set(todos).size).toBe(todos.length);
  });
});

describe('quando a conta se refaz sozinha', () => {
  const limites = [{ limiteDia: HOJE, limiteHora: '15:00' }, { limiteDia: '2027-01-13', limiteHora: '12:00' }, { limiteDia: HOJE, limiteHora: null }];
  it.each([
    ['de madrugada, às 07:00 de hoje', '05:00', { dia: HOJE, hora: '07:00' }],
    ['de manhã, quando passar a primeira hora de pedir', '07:00', { dia: HOJE, hora: '15:00' }],
    ['de tarde, amanhã às 07:00', '15:00', { dia: '2027-01-13', hora: '07:00' }],
  ])('%s', (_nome, hora, esperado) => {
    expect(proximaConta({ dia: HOJE, hora }, limites)).toEqual(esperado);
  });
});

describe('o que a pessoa escreve', () => {
  const quem = { em: AGORA.toISOString(), nome: 'Bruna' };
  const litoral = () => primeiro()[0].linhas;

  it('muda só o que ela mudou, com a quantidade do estoque e o nome dela', () => {
    const m = mudarQuantidades(litoral(), [{ itemId: 'refri', embalagens: 30 }, { itemId: 'cerveja', embalagens: 7 }], quem);
    expect(m).toMatchObject({ mudancas: [{ itemId: 'refri', de: 25, para: 30 }], fora: [], quebradas: [] });
    expect(m.linhas[0]).toMatchObject({ embalagens: 30, quantidade: 360, embalagensDaConta: 25, mexidoEm: quem.em, mexidoPorNome: 'Bruna' });
    expect(m.linhas[1].mexidoEm).toBeNull();
    expect(totalDasLinhas(m.linhas)).toBe(30 * 3780 + 7 * 12720);
  });

  it('meio fardo não vai, meio quilo vai, e o insumo de outro pedido é recusado', () => {
    expect(mudarQuantidades(litoral(), [{ itemId: 'refri', embalagens: 2.5 }], quem).quebradas).toEqual(['refri']);
    expect(mudarQuantidades(litoral(), [{ itemId: 'tomate', embalagens: 2 }], quem).fora).toEqual(['tomate']);
    const emQuilo = [{ ...litoral()[0], conta: { ...litoral()[0].conta, conta: { ...litoral()[0].conta.conta, embalagem: { unidade: 'kg', fator: 1, origem: 'sem' as const } } } }];
    expect(mudarQuantidades(emQuilo, [{ itemId: 'refri', embalagens: 2.5 }], quem)).toMatchObject({ quebradas: [], linhas: [{ quantidade: 2.5 }] });
    expect(['unidade', 'porção', 'litro', 'grama'].map((unidade) => soInteira({ unidade, origem: 'sem' }))).toEqual([true, true, false, false]);
  });

  it('na hora de abrir: a venda do dia não atrapalha, e a mercadoria que chegou ou o pedido de outro caminho param', () => {
    const refri = litoral()[0];
    const abre = (agora: { unidade: string; saldo: number } | undefined, pedidos: PedidoAberto[] = []) => chegouOuPediram(refri, agora, pedidos, HOJE, '2027-01-20');
    expect(abre({ unidade: 'lata', saldo: 60 })).toBe(false);
    expect(abre({ unidade: 'lata', saldo: 200 })).toBe(false); // chegou um pouco: ainda falta
    expect(abre({ unidade: 'lata', saldo: 392 })).toBe(true); // 96 + 296: nada mais falta
    expect(abre({ unidade: 'lata', saldo: 96 }, [{ listaId: 'x', nome: 'À mão', quantidade: 12, esperado: '2027-01-13', daLoja: true }])).toBe(true);
    expect(abre({ unidade: 'fardo', saldo: 8 })).toBe(true);
    expect(abre(undefined)).toBe(true);
  });

  it('o nome do pedido diz de quem é, para quando e qual rascunho', () => {
    expect(nomeDoPedido({ fornecedor: ' Bebidas Litoral ', entregaEm: '2027-01-13', numero: 4 })).toBe('Bebidas Litoral, 13/01 (nº 4)');
  });
});

describe('como a pessoa vê o pedido', () => {
  const LOJA = { fuso: null };
  /** Quem manda, sem nada mandado ainda. O que muda aqui está em `envio/envio.telas.spec.ts`. */
  const ENVIO: DoEnvio = { acao: 'mandar', porque: null, pediu: null, ultimo: null };
  /** O rascunho do plano como o banco o devolve. */
  const lido = (g: Gravar, o: Partial<RascunhoLido> = {}): RascunhoLido => ({
    ...aberto(g), numero: 4, situacao: 'aberto', loja: { id: 'centro', nome: 'Loja Centro' },
    fornecedor: { id: 'litoral', nome: 'Bebidas Litoral', contato: 'Caio', telefone: null, email: null },
    totalCentavos: g.totalCentavos, contaEm: AGORA.toISOString(), mexidoEm: null, mexidoPorNome: null, pediu: null, fechadoEm: null, fechadoPorNome: null, listaId: null,
    linhas: g.linhas.map((l) => ({ ...l, nome: insumo(l.itemId).nome, marcas: [] })), ...o,
  });
  const litoral = () => planejar(ha()).gravar[0];

  it('a linha da lista', () => {
    expect(naLista(lido(litoral()), LOJA, AGORA, true, ENVIO)).toEqual({
      id: 'r-litoral', numero: 4, versao: 1, loja: { id: 'centro', nome: 'Loja Centro' }, fornecedor: { id: 'litoral', nome: 'Bebidas Litoral' },
      produtos: ['Refrigerante em lata', 'Cerveja long neck'], entrega: { dia: '2027-01-13', hora: '09:00' },
      limite: { dia: HOJE, hora: '15:00', passou: false, texto: 'Mande até hoje, 15:00' }, totalCentavos: 183540, semPreco: 0, mexido: false,
      envio: ENVIO,
    });
    // Depois da hora (só o mexido fica): a tela diz que passou.
    expect(naLista(lido(litoral(), { mexido: true }), LOJA, new Date('2027-01-12T18:00:00Z'), true, ENVIO).limite).toMatchObject({
      passou: true, texto: 'Era para mandar até hoje, 15:00',
    });
  });

  it('a gaveta: cada quantidade com a conta aberta, e o jogo explicado uma vez', () => {
    const g = naGaveta(lido(litoral()), LOJA, new Date('2027-01-12T12:30:00Z'), true, ENVIO);
    expect(g).toMatchObject({
      situacao: 'aberto', fechado: null, listaId: null, chega: 'Chega em quarta, 13/01, às 09:00. A entrega seguinte é em quarta, 20/01.',
      contaEm: 'hoje, às 07:00', quemMexeu: null,
      eventos: ['Domingo, 17/01, tem jogo (Time da Casa x Visitante). Pelos dias parecidos, somei 60 garrafas e 40 latas.'],
    });
    expect(g.itens[0]).toEqual({
      itemId: 'refri', nome: 'Refrigerante em lata', embalagens: 25, daConta: 25, inteira: true, embalagem: 'fardo de 12 latas', quantidade: '25 fardos',
      noEstoque: '300 latas', tem: '96 latas', acaba: 'Acaba em quinta, 14/01', dura: 'Dura 2 dias',
      conta: 'usa 38 por dia, até terça, 19/01, são 304, mais 40 do jogo, tem 96, mínimo 48 → 296, em fardo de 12: 300',
      saidas: null, avisos: [], quemMudou: null, marca: null, marcas: [], precoCentavos: 3780, totalCentavos: 94500, freteCentavos: null,
    });
    expect(g.daCotacao).toBe(false);
    expect(g.itens[2]).toMatchObject({ itemId: 'agua', embalagens: 0, tem: '140 garrafas', dura: 'Dura 11 dias', totalCentavos: 0 });
  });

  it('quem não vê valores recebe o mesmo pedido sem nenhum valor em reais', () => {
    const g = naGaveta(lido(litoral()), LOJA, AGORA, false, ENVIO);
    expect([g.totalCentavos, ...g.itens.flatMap((i) => [i.precoCentavos, i.totalCentavos])]).toEqual(Array(7).fill(null));
    expect(naLista(lido(litoral()), LOJA, AGORA, false, ENVIO).totalCentavos).toBeNull();
    expect(JSON.stringify(g)).not.toMatch(/R\$|3780|94500|183540/);
    expect(g.itens[0].conta).toContain('em fardo de 12: 300');
    // Sem o total à vista, o aviso do que ficou fora dele não diz nada; o do mínimo continua.
    const semPreco = naGaveta(lido(planejar(ha({ insumos: com({ refri: { minimo: 0, preco: null } }) })).gravar[0]), LOJA, AGORA, false, ENVIO);
    expect(semPreco.itens[0].avisos).toEqual(['Sem mínimo no cadastro: a conta não deixa folga.']);
  });

  it('o produto que veio da cotação diz de quando é o preço, e o frete só para quem vê valores', () => {
    const r = cotadoEm(mexido([{ itemId: 'refri', embalagens: 30 }]));
    const naTela = (ver: boolean) =>
      naGaveta(lido(litoral(), { ...r, linhas: r.linhas.map((l) => ({ ...l, nome: insumo(l.itemId).nome, marcas: [] })) }), LOJA, AGORA, ver, ENVIO);
    expect(naTela(true)).toMatchObject({ daCotacao: true });
    expect(naTela(true).itens[0]).toMatchObject({
      precoCentavos: 3500, totalCentavos: 105_000, freteCentavos: 2000, avisos: ['O preço é o da cotação de 12/01, e o frete de R$ 20,00 entra no total.'],
    });
    expect(naTela(false).itens[0]).toMatchObject({ precoCentavos: null, totalCentavos: null, freteCentavos: null, avisos: ['O preço é o da cotação de 12/01.'] });
  });

  it('a produção, a perda, a falta no cadastro e o pedido esquecido aparecem na linha', () => {
    const esquecido: PedidoAberto = { listaId: 'x', nome: 'Pedido velho', quantidade: 24, esperado: '2027-01-02', daLoja: true };
    const insumos = com({
      refri: { minimo: 0, preco: null, saldo: -3, saidas: { venda: 1000, producao: 40, perda: 6 }, pedidos: [esquecido, { ...esquecido, nome: 'Sem loja', daLoja: false }] },
    });
    const g = naGaveta(lido(planejar(ha({ insumos })).gravar[0]), LOJA, AGORA, true, ENVIO);
    expect(g.itens[0]).toMatchObject({ tem: '0 latas', precoCentavos: null, totalCentavos: null });
    expect(g.itens[0].saidas).toBe('No período olhado, saíram 1.000 latas na venda e 40 latas na produção. A perda de 6 latas ficou fora da conta.');
    expect(g.itens[0].avisos).toEqual([
      'Sem mínimo no cadastro: a conta não deixa folga.',
      'Sem preço de compra gravado: fica de fora do total.',
      'O saldo está abaixo de zero, e a conta usou zero. Confira se falta lançar alguma entrada.',
      'Não contei o pedido "Pedido velho", de 24 latas para 02/01: ele está atrasado há mais de 7 dias. Receba ou exclua em Estoque › Pedidos.',
      'Não contei o pedido "Sem loja", de 24 latas para 02/01: ele está sem loja. Receba ou exclua em Estoque › Pedidos.',
    ]);
    expect(g.semPreco).toBe(1);
  });

  it('quem mudou, e por que o que se fechou não abre mais', () => {
    const r = mexido([{ itemId: 'refri', embalagens: 30 }]);
    const g = naGaveta(
      lido(litoral(), { ...r, mexidoEm: '2027-01-11T19:20:00.000Z', mexidoPorNome: 'Bruna', linhas: r.linhas.map((l) => ({ ...l, nome: insumo(l.itemId).nome, marcas: [] })) }),
      LOJA, AGORA, true, ENVIO,
    );
    expect(g.quemMexeu).toEqual({ nome: 'Bruna', quando: 'ontem, às 16:20' });
    expect(g.itens.map((i) => i.quemMudou)).toEqual(['Bruna', null, null]);
    const por = (situacao: string, fechadoPorNome: string | null = null, listaId: string | null = 'lista') => porQueFechou({ situacao, fechadoPorNome, listaId });
    expect(por('aberto')).toBeNull();
    expect(por('virou_pedido', 'Bruna')).toBe('Já virou pedido: quem abriu foi Bruna. Ele está em Estoque › Pedidos.');
    expect(por('virou_pedido', 'Bruna', null)).toContain('O pedido que nasceu dele foi excluído.');
    expect(por('descartado', 'Bruna')).toBe('Bruna disse que não pede desta vez.');
    expect(por('descartado')).toContain('Não vale mais');
    expect([por('passou'), por('sem_itens'), por('enviado')].every(Boolean)).toBe(true);
  });

  it('a recusa da meia caixa diz o produto', () => {
    expect(soInteiraPorExtenso(lido(litoral()).linhas[0])).toBe('Refrigerante em lata: em fardo, só número inteiro.');
  });

  it('o rascunho atravessa o dia: a conta de hoje usa a média de agora', () => {
    const amanha = somarDias(HOJE, 1);
    const base: Base = { ...BASE, hoje: amanha };
    const g = planejar(ha({ agora: { dia: amanha, hora: '07:00' }, base, insumos: DO_PEDIDO.map((i) => daConta(i, {}, base)) })).gravar;
    // Quarta de manhã: a Litoral já entregou, o hortifrúti pede até quinta e a Boa Mesa, até o meio-dia.
    expect(g.map((x) => x.fornecedorId)).toEqual(['mesa', 'horti']);
  });
});
