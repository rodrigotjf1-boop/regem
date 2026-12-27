import type { Prato } from '../fichas/custo-do-prato';
import { FORNECEDORES, HOJE, insumo, MERCADO, NOTAS, PRATOS } from './compras-prontas.teste-spec';
import type { InsumoDoPreco } from './insumos-da-loja.leitura';
import { medidasDoPreco, type Situacao } from './preco-do-insumo';
import { doEstado, precoPorExtenso } from './preco-do-insumo.textos';
import type { NotaLida, ProdutoPublicado, SerieDoMercado } from './precos-do-insumo.leitura';
import {
  naGavetaDoPreco, naListaDosPrecos, naOrdem, olhar, pratosQueMudaram, precosComparados, SEM_MERCADO, semPrecoNovo, type LidoDoInsumo, type ParaAGaveta, type Quadro,
} from './precos.telas';
import { embalagemDaCompra } from './quanto-pedir';
import { quantoNoPrato } from './quanto-pedir.textos';
import { somarDias } from '../perfil-cliente/calendario-regra';

// A ABA PREÇOS com os números do protótipo (`mockups/regem-compras-e-fornecedores.html`, "Preços e cotação"): o que cada linha diz e o que
// a gaveta abre. Quem lê o banco está em `compras-prontas-pg.spec.ts`.

const gasto = (chave: string): number => {
  const n = NOTAS.find((x) => x.chave === chave)!;
  return n.notas.filter(([dia]) => dia > somarDias(HOJE, -30)).reduce((s, [, c]) => s + (n.veio * c) / 100 / n.por, 0);
};
const QUADRO: Quadro = {
  hoje: HOJE, gastoTotal: NOTAS.reduce((s, n) => s + gasto(n.chave), 0), regua: { pontosAcima: 5, altasSeguidas: 3 }, estado: { uf: 'RJ', motivo: null },
};

function lido(chave: string, o: Partial<InsumoDoPreco> = {}, notas?: NotaLida[]): LidoDoInsumo {
  const i = insumo(chave);
  const n = NOTAS.find((x) => x.chave === chave)!;
  const m = MERCADO.find((x) => x.chave === chave);
  const de = (f: keyof typeof FORNECEDORES) => ({ id: f, nome: FORNECEDORES[f].nome });
  const serie: SerieDoMercado | null = m
    ? { nivel: 'atacado', nome: m.produto, unidade: m.fonte === 'semanal' ? 'kg' : i.un, serie: [m.antes, m.agora].map(([data, c]) => ({ data, preco: c / 100 })) }
    : null;
  return {
    insumo: {
      id: chave, nome: i.nome, nomes: [i.nome], unidade: i.un, conversoes: [{ unidadeDe: i.emb, fator: i.por, unidadePara: i.un }],
      vendem: [de(i.de), ...(['blend', 'frango'].includes(chave) ? [de('queijos')] : [])],
      mercado: m ? { fonte: m.fonte, chave: m.produto, nome: m.produto, quem: 'Renata', em: '2027-01-08T14:00:00.000Z' } : { fonte: null, chave: null, nome: null, quem: null, em: null },
      umSo: null,
      ...o,
    },
    notas: notas ?? n.notas.map(([dia, c]) => ({ dia, preco: c / 100 / n.por, quantidade: n.veio, ...{ fornecedorId: i.de, fornecedor: FORNECEDORES[i.de].nome }, origem: 'entrada' as const, marca: null })),
    gasto: gasto(chave),
    serie,
  };
}
const linha = (chave: string, o: Partial<InsumoDoPreco> = {}, q = QUADRO) => naListaDosPrecos(olhar(lido(chave, o), q), q, null);
const NADA: ParaAGaveta = { usoPorDia: null, pratos: null, propostas: [], diaDe: (em) => em.slice(0, 10) };
const gaveta = (l: LidoDoInsumo, o: Partial<ParaAGaveta> = {}, q = QUADRO) => naGavetaDoPreco(olhar(l, q), q, { ...NADA, ...o });

describe('a lista dos preços', () => {
  it('a muçarela, o óleo e o gin: o que mudou, o mercado do mesmo período e a frase da faixa', () => {
    expect(linha('mucarela')).toEqual({
      itemId: 'mucarela', nome: 'Muçarela', fornecedor: 'Distribuidora Boa Mesa', ultima: { preco: 'R$ 39,90', de: 'o kg, 07/01' },
      mudou: { texto: 'Subiu 12%', antes: 'R$ 35,60' }, mercado: { texto: 'Subiu 3%', de: 'preço de 08/01' }, aConfirmar: false,
      situacoes: ['subiu', 'um_so'], porQue: '9 pontos acima do mercado', aviso: 'subiu 12% em uma nota. 9 pontos acima do mercado.',
    });
    expect(linha('oleo')).toMatchObject({
      ultima: { preco: 'R$ 132,50', de: 'o balde, 07/01' }, mudou: { texto: 'Subiu 2%', antes: 'R$ 129,90' }, situacoes: ['aos_poucos'],
      porQue: '5 notas seguidas, 10% no total', aviso: 'subiu em 5 notas seguidas, 10% no total.',
    });
    expect(linha('gin')).toMatchObject({
      ultima: { preco: 'R$ 186,00', de: 'a caixa, 12/01' }, mudou: { texto: 'Caiu 50%', antes: 'R$ 372,00' }, mercado: { texto: 'Sem preço público', de: 'só as suas notas' },
      situacoes: ['barato'], aviso: 'caiu 50% em uma nota. Metade do que a loja pagava.',
    });
    expect(linha('alface')).toMatchObject({ mercado: { texto: 'Subiu 14%' }, situacoes: ['sem_novidade'], porQue: 'Subiu para todo mundo', aviso: null });
  });

  it('com uma nota só, não há o que comparar', () => {
    expect(linha('cebola')).toMatchObject({ mudou: { texto: 'Primeira nota', antes: null }, situacoes: ['sem_novidade'], porQue: 'O preço começa a ser comparado na segunda nota', aviso: null });
  });

  it('a ordem: as que pedem um olhar, a que mais pesa na frente; depois, pelo nome', () => {
    const todos = NOTAS.map((n) => olhar(lido(n.chave), QUADRO));
    const nomes = naOrdem(todos).map((p) => p.insumo.nome);
    expect(nomes.slice(0, 5)).toEqual(['Muçarela', 'Óleo de fritura', 'Gin nacional', 'Água sem gás', 'Alface']);
    expect(naOrdem([...todos].reverse()).map((p) => p.insumo.nome)).toEqual(nomes);
  });

  it('o mercado de cada linha: a confirmar, sem estado, em estados diferentes e o que a pessoa disse que não tem', () => {
    const p = olhar(lido('cheddar'), QUADRO);
    expect(naListaDosPrecos(p, QUADRO, { fonte: 'semanal', chave: 'queijo prato', nome: 'Queijo prato' })).toMatchObject({ mercado: { texto: 'Falta confirmar', de: 'Queijo prato?' }, aConfirmar: true });
    const nenhum = { fonte: 'nenhum' as const, chave: null, nome: null, quem: null, em: null };
    expect(linha('mucarela', { mercado: nenhum }).mercado).toEqual({ texto: 'Sem preço público', de: 'só as suas notas' });
    // Sem o estado não há série: a leitura não traz nenhuma.
    const semEstado = (motivo: 'sem_estado' | 'estados_diferentes') => {
      const q: Quadro = { ...QUADRO, estado: { uf: null, motivo } };
      return naListaDosPrecos(olhar({ ...lido('mucarela'), serie: null }, q), q, null).mercado;
    };
    expect([semEstado('sem_estado').texto, semEstado('estados_diferentes').texto]).toEqual(['Falta o estado', 'Escolha uma loja']);
  });

  it('a Conab sem preço novo: a faixa só quando vale para todos os ligados', () => {
    const tarde: Quadro = { ...QUADRO, hoje: '2027-02-10' };
    const [mucarela, oleo, gin] = ['mucarela', 'oleo', 'gin'].map((c) => olhar(lido(c), tarde));
    expect(semPrecoNovo([mucarela, oleo, gin], tarde.estado)).toBe('O último é de 08/01. Até sair outro, comparo só com as suas notas e aviso a partir de 10%.');
    expect(semPrecoNovo([mucarela, olhar(lido('oleo'), QUADRO)], tarde.estado)).toBeNull();
    expect(semPrecoNovo([gin], tarde.estado)).toBeNull();
    expect(semPrecoNovo([olhar({ ...lido('mucarela'), serie: null }, QUADRO)], QUADRO.estado)).toContain('Ainda não há nenhum para o estado do Rio de Janeiro.');
    expect(semPrecoNovo([mucarela], { uf: null, motivo: 'sem_estado' })).toBeNull();
  });
});

describe('a gaveta', () => {
  const PRATOS_DE_TESTE = { onde: 'Pelo preço e pela embalagem do balcão.', linhas: [], outros: null };

  it('a muçarela: as seis notas, a outra medida, o mercado, o mês e quem vende', () => {
    const g = gaveta(lido('mucarela'), { usoPorDia: 4.2, pratos: PRATOS_DE_TESTE });
    expect(g).toMatchObject({
      nome: 'Muçarela', fornecedor: 'Distribuidora Boa Mesa', por: 'o kg', tambem: 'A caixa de 4 kg sai a R$ 159,60.', situacoes: ['subiu', 'um_so'],
      topo: { tom: 'aviso', titulo: 'Subiu 12% em uma nota', texto: 'No mercado do Rio de Janeiro, subiu 3% no mesmo período. Diferença de 9 pontos.' },
      mercado: {
        ligado: { nome: 'QUEIJO MUSSARELA', quem: 'Confirmado por Renata em 08/01.' }, dispensado: null, propostas: [],
        antes: { preco: 'R$ 31,10 o kg', de: '25/12' }, agora: { preco: 'R$ 32,00 o kg', de: '08/01' }, mudou: 'Subiu 3%',
        dica: 'Preço no atacado do Rio de Janeiro, sem marca. Serve de termômetro.',
      },
      pratos: PRATOS_DE_TESTE,
      mes: {
        aMais: { rotulo: 'A mais por mês', valor: 'R$ 541,80', conta: '4,2 kg por dia, 30 dias' },
        peso: { valor: '16%', conta: expect.stringMatching(/^R\$ 5\.281,20 de R\$ 32\.\d{3},\d{2} em 30 dias$/) }, quemVende: 'Só Distribuidora Boa Mesa',
      },
      umSo: null,
    });
    expect(g.notas.map((n) => [n.dia, n.preco, n.mudou, n.parte])).toEqual([
      ['03/12', 'R$ 35,20', 'Primeira da lista', 88], ['10/12', 'R$ 35,60', 'Subiu 1%', 89], ['17/12', 'R$ 35,60', 'Igual', 89], ['24/12', 'R$ 35,60', 'Igual', 89],
      ['31/12', 'R$ 35,60', 'Igual', 89], ['07/01', 'R$ 39,90', 'Subiu 12%', 100],
    ]);
    // Todas do mesmo fornecedor: o nome não se repete em cada uma.
    expect(new Set(g.notas.map((n) => n.fornecedor))).toEqual(new Set([null]));
  });

  it('o óleo: a alta aos poucos se mede contra a nota de antes de ela começar', () => {
    expect(gaveta(lido('oleo'), { usoPorDia: 6 })).toMatchObject({
      por: 'o balde de 18 litros', tambem: 'O litro sai a R$ 7,36.', topo: { titulo: '10% em 5 notas' },
      // (132,50 - 120,00) por balde de 18, 6 litros por dia: 10 baldes.
      mes: { aMais: { valor: 'R$ 125,00', conta: '6 litros por dia, 30 dias, contra o preço de 03/12' } },
    });
  });

  it('o gin pela metade do preço, e o tomate que caiu', () => {
    expect(gaveta(lido('gin'), { usoPorDia: 0.4 })).toMatchObject({
      topo: { tom: 'critico', titulo: 'Metade do que a loja pagava' }, tambem: 'A garrafa sai a R$ 31,00.', mes: { aMais: { rotulo: 'A menos por mês', valor: 'R$ 372,00' } },
    });
    expect(gaveta(lido('tomate')).mes.aMais).toEqual({ rotulo: 'A menos por mês', valor: null, conta: 'Sem saída gravada nas últimas semanas, não dá para dizer.' });
    expect(gaveta(lido('tomate')).topo).toEqual({ tom: 'ok', titulo: 'Caiu 4% em uma nota', texto: 'No mercado do Rio de Janeiro, caiu 6% no mesmo período.' });
  });

  it('o preço que não mudou não tem conta de mês nem de prato', () => {
    const p = olhar(lido('cheddar'), QUADRO);
    expect(precosComparados(p)).toBeNull();
    expect(gaveta(lido('cheddar'), { usoPorDia: 2 })).toMatchObject({
      topo: { titulo: 'Igual à nota anterior', texto: 'Sem um preço público ligado a ele, comparo só com as suas notas.' }, mes: { aMais: null },
    });
    expect(gaveta(lido('cebola')).topo).toEqual({ tom: 'ok', titulo: 'Primeira nota', texto: 'O preço começa a ser comparado na segunda.' });
  });

  it('"é de propósito": diz quem anotou e até quando, e volta a perguntar depois', () => {
    const umSo = { ate: '2027-07-12', quem: 'Renata', em: '2027-01-12T10:00:00.000Z' };
    const l = lido('mucarela', { umSo });
    expect(gaveta(l)).toMatchObject({ situacoes: ['subiu'], umSo: 'Um fornecedor só, por escolha da loja. Anotado por Renata em 12/01. Volto a perguntar em 12/07.' });
    const venceu: Quadro = { ...QUADRO, hoje: '2027-07-13' };
    expect(olhar(l, venceu).situacoes).toContain('um_so' satisfies Situacao);
    expect(gaveta(l, {}, venceu).umSo).toBeNull();
    // Entrou outro fornecedor no cadastro: a anotação não diz mais nada.
    expect(gaveta(lido('mucarela', { umSo, vendem: [{ id: 'mesa', nome: 'Distribuidora Boa Mesa' }, { id: 'serra', nome: 'Serra Azul' }] }))).toMatchObject({
      umSo: null, situacoes: ['subiu'], mes: { quemVende: 'Distribuidora Boa Mesa e Serra Azul' },
    });
  });

  it('notas de dois fornecedores, e a que ainda não entrou no estoque', () => {
    const notas = lido('mucarela').notas.slice(-2);
    const g = gaveta(lido('mucarela', {}, [notas[0], { ...notas[1], fornecedorId: null, fornecedor: 'Emitente da Nota', origem: 'sefaz' }]));
    expect(g.notas.map((n) => [n.fornecedor, n.aCaminho])).toEqual([['Distribuidora Boa Mesa', false], ['Emitente da Nota', true]]);
    expect(g.mes.quemVende).toBe('Distribuidora Boa Mesa e Emitente da Nota');
    expect(g.situacoes).toEqual(['subiu']);
  });

  it('o mercado da gaveta em cada caso', () => {
    const mercado = (l: LidoDoInsumo, o: Partial<ParaAGaveta> = {}, q = QUADRO) => gaveta(l, o, q).mercado;
    const proposta: ProdutoPublicado = { fonte: 'semanal', chave: 'queijo prato', nome: 'Queijo prato', unidade: 'kg', data: '2027-01-08', preco: 36.5 };
    expect(mercado(lido('cheddar'), { propostas: [proposta] }).propostas).toEqual([{ fonte: 'semanal', chave: 'queijo prato', nome: 'Queijo prato', preco: 'R$ 36,50 o kg, 08/01' }]);
    expect(mercado(lido('mucarela', { mercado: { fonte: 'nenhum', chave: null, nome: null, quem: 'Bruna', em: '2027-01-02T12:00:00.000Z' } })).dispensado).toBe(
      'Marcado por Bruna em 02/01. Ele não tem preço público, e comparo só com as suas notas.',
    );
    const semEstado: Quadro = { ...QUADRO, estado: { uf: null, motivo: 'sem_estado' } };
    expect(mercado({ ...lido('mucarela'), serie: null }, { propostas: [proposta] }, semEstado)).toMatchObject({ ligado: { nome: 'QUEIJO MUSSARELA' }, dica: SEM_MERCADO.sem_estado, propostas: [] });
    expect(mercado({ ...lido('mucarela'), serie: null }).dica).toBe('A Conab ainda não publicou o preço dele para o estado do Rio de Janeiro.');
    const velho: Quadro = { ...QUADRO, hoje: '2027-02-10' };
    const notas = lido('mucarela').notas.map((n, i) => ({ ...n, dia: somarDias('2027-01-28', i) }));
    expect(mercado(lido('mucarela', {}, notas), {}, velho)).toMatchObject({ antes: null, agora: null, mudou: null, dica: 'Sem dado novo. O último é de 08/01: R$ 32,00 o kg.' });
    // Uma nota só: há preço público, e ainda não há período para comparar.
    expect(mercado(lido('mucarela', {}, [lido('mucarela').notas[5]]))).toMatchObject({ antes: null, agora: { preco: 'R$ 32,00 o kg' }, mudou: null });
  });
});

describe('a medida em que o preço aparece', () => {
  const medidas = (un: string, ...conversoes: [string, number, string][]) =>
    medidasDoPreco(un, embalagemDaCompra(un, conversoes.map(([unidadeDe, fator, unidadePara]) => ({ unidadeDe, fator, unidadePara })))).map((m) => [m!.unidade, m!.fator]);

  it('peso aparece por quilo; o resto, na embalagem em que se compra', () => {
    expect(medidas('kg', ['caixa', 4, 'kg'])).toEqual([['kg', 1], ['caixa', 4]]);
    expect(medidas('grama', ['pacote', 500, 'grama'])).toEqual([['kg', 1000], ['pacote', 500]]);
    expect(medidas('lata', ['fardo', 12, 'lata'])).toEqual([['fardo', 12], ['lata', 1]]);
    expect(medidas('ml', ['garrafa', 900, 'ml'])).toEqual([['garrafa', 900], ['litro', 1000]]);
  });

  it('sem embalagem no cadastro, uma medida só', () => {
    expect([medidas('kg'), medidas('grama'), medidas('ml'), medidas('caixa')]).toEqual([[['kg', 1]], [['kg', 1000]], [['litro', 1000]], [['caixa', 1]]]);
  });

  it('o preço de menos de dez centavos não vira zero', () => {
    expect([39.9, 0.1, 0.0421, 0.00423].map(precoPorExtenso)).toEqual(['R$ 39,90', 'R$ 0,10', 'R$ 0,042', 'R$ 0,0042']);
  });

  it('o estado com o artigo dele, e a quantidade do prato como se diz', () => {
    expect(['RJ', 'BA', 'SP', 'MG'].map(doEstado)).toEqual(['do Rio de Janeiro', 'da Bahia', 'de São Paulo', 'de Minas Gerais']);
    expect([quantoNoPrato(0.12, 'kg'), quantoNoPrato(120, 'grama'), quantoNoPrato(1.5, 'kg'), quantoNoPrato(0.09, 'litro'), quantoNoPrato(2, 'fatia')]).toEqual([
      '120 g', '120 g', '1,5 kg', '90 ml', '2 fatias',
    ]);
  });
});

describe('o que pesa no prato', () => {
  const estrutura = (linhas: { ficha: string; item: string; q: number; delivery?: boolean }[]) =>
    ({
      fichas: [...new Set(linhas.map((l) => l.ficha))].map((id) => ({ id, rendimento: '1', margemPerda: '0' })),
      ings: linhas.map((l) => ({
        fichaId: l.ficha, itemId: l.item, subFichaId: null, quantidade: String(l.q), fatorCorrecao: '1', custoUnitario: '0', somenteBalcao: false, somenteDelivery: !!l.delivery,
      })),
      fichaDoItem: new Map<string, string>(), mesmaEmbalagem: false,
    }) as any;
  const prato = (nome: string, venda: number, o: Partial<Prato> = {}): Prato => ({
    produtoId: nome, variacaoId: null, nome, fichaId: nome, itemId: null, fator: 1, precoCentavos: venda, cardapioCentavos: venda, unidadeId: null, ...o,
  });
  const DO_QUEIJO = estrutura(PRATOS.flatMap((p) => [{ ficha: p.nome, item: 'mucarela', q: p.mucarela / 1000 }, { ficha: p.nome, item: `resto ${p.nome}`, q: 1 }]));
  const custoDe = (id: string) => (PRATOS.find((p) => id === `resto ${p.nome}`)?.resto ?? 0) / 100;
  const base = { insumo: { id: 'mucarela', unidade: 'kg' }, antes: 35.6, agora: 39.9, lojas: new Map([['centro', 'Centro']]) };

  it('os três pratos do protótipo, o que mais perdeu margem primeiro', () => {
    const r = pratosQueMudaram({ ...base, estrutura: DO_QUEIJO, custoDe, pratos: PRATOS.map((p) => prato(p.nome, p.venda)).reverse() })!;
    expect(r.linhas).toEqual([
      { nome: 'Batata com queijo', loja: null, leva: '120 g', vende: 'R$ 32,00', custo: { antes: 'R$ 11,10', agora: 'R$ 11,62' }, sobra: { antes: '65,3%', agora: '63,7%' } },
      { nome: 'X-bacon especial', loja: null, leva: '60 g', vende: 'R$ 36,90', custo: { antes: 'R$ 13,42', agora: 'R$ 13,67' }, sobra: { antes: '63,6%', agora: '62,9%' } },
      { nome: 'X-salada', loja: null, leva: '30 g', vende: 'R$ 28,90', custo: { antes: 'R$ 9,84', agora: 'R$ 9,97' }, sobra: { antes: '66,0%', agora: '65,5%' } },
    ]);
    expect([r.outros, r.onde]).toEqual([null, 'Pelo preço e pela embalagem do balcão.']);
  });

  it('sem custo inteiro ou sem preço, o prato fica de fora e é contado; o que não leva o insumo nem isso', () => {
    const e = estrutura([
      { ficha: 'a', item: 'mucarela', q: 0.1 }, { ficha: 'b', item: 'mucarela', q: 0.1 }, { ficha: 'b', item: 'sem custo', q: 1 }, { ficha: 'c', item: 'outro', q: 1 },
    ]);
    const r = pratosQueMudaram({ ...base, estrutura: e, custoDe: () => 0, pratos: [prato('a', 1000), prato('b', 1000), prato('c', 1000), prato('de graça', 0, { fichaId: 'a' })] })!;
    expect([r.linhas.map((l) => l.nome), r.outros]).toEqual([['a'], '2 ficaram de fora: falta o custo de um ingrediente ou o preço de venda.']);
    expect(pratosQueMudaram({ ...base, estrutura: e, custoDe: () => 1, pratos: [prato('c', 1000)] })).toBeNull();
  });

  it('a lista para nos oito que mais mudaram, e o nome da loja aparece com mais de uma', () => {
    const e = estrutura([{ ficha: 'a', item: 'mucarela', q: 0.1 }]);
    const pratos = Array.from({ length: 10 }, (_, i) => prato(`Prato ${i}`, 1000, { fichaId: 'a', fator: i + 1, unidadeId: i % 2 ? 'centro' : 'norte' }));
    const r = pratosQueMudaram({ ...base, estrutura: e, custoDe: () => 0, pratos, lojas: new Map([['centro', 'Centro'], ['norte', 'Norte']]) })!;
    expect(r.linhas.map((l) => [l.nome, l.loja])).toEqual([9, 8, 7, 6, 5, 4, 3, 2].map((i) => [`Prato ${i}`, i % 2 ? 'Centro' : 'Norte']));
    expect(r.outros).toBe('Mais 2 pratos levam este insumo.');
  });

  it('a embalagem que só vai no delivery é olhada lá, com o preço do cardápio digital', () => {
    const e = estrutura([{ ficha: 'a', item: 'mucarela', q: 0.1 }, { ficha: 'a', item: 'caixa', q: 1, delivery: true }]);
    const r = pratosQueMudaram({ ...base, insumo: { id: 'caixa', unidade: 'unidade' }, antes: 1, agora: 1.5, estrutura: e, custoDe: () => 40, pratos: [prato('a', 1000, { cardapioCentavos: 1250 })] })!;
    expect(r.onde).toBe('Ele só vai no delivery: o preço é o do cardápio digital.');
    expect(r.linhas).toEqual([
      { nome: 'a', loja: null, leva: '1 unidade', vende: 'R$ 12,50', custo: { antes: 'R$ 5,00', agora: 'R$ 5,50' }, sobra: { antes: '60,0%', agora: '56,0%' } },
    ]);
  });
});
