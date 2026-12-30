import { LUGARES, porLugar, type Lugar } from './conta-do-prato';
import type { CustosDaLoja, LinhaDoCadastro } from './custos-dos-pratos';
import {
  CUSTOS_DO_DESENHO, DO_DESENHO, linhaDoDesenho, PRATOS_DO_DESENHO, pratoDoDesenho, vendasDoDesenho,
} from './desenho-do-lucro.teste-spec';
import type { VendaDoPrato } from './lucro.leitura';
import { corteDe, efeitoDe, montarQuadro, sugestaoDe, voltaPorMes, type EntradaDoQuadro, type Quadro } from './quadro-do-lucro';

// O quadro do lucro contra os números do desenho, e o que o desenho não mostra: várias lojas, promoção, cardápio em branco, variação,
// aplicativo sem ligação e o prato que ficou sem custo numa loja só.

const LOJA = 'loja-a';
const TUDO_LIGADO = { ifood: true, '99food': true };
const quadro = (o: Partial<EntradaDoQuadro> = {}): Quadro =>
  montarQuadro({
    cadastro: PRATOS_DO_DESENHO.map(linhaDoDesenho), lojas: [{ id: LOJA, custos: CUSTOS_DO_DESENHO, taxas: DO_DESENHO }], vendas: vendasDoDesenho(LOJA),
    direitos: TUDO_LIGADO, ...o,
  });
const linha = (id: string, muda: Partial<LinhaDoCadastro> = {}): LinhaDoCadastro => ({ ...linhaDoDesenho(pratoDoDesenho(id)), ...muda });
const doPrato = (q: Quadro, id: string) => q.pratos.find((p) => p.id === id)!;
const venda = (prato: string, lugar: VendaDoPrato['lugar'], quantidade: number, lojaId: string | null = LOJA): VendaDoPrato => ({ lojaId, lugar, prato, quantidade });
/** Um custo por prato, em centavos; sem número, falta. */
const custos = (de: Record<string, number>): CustosDaLoja => ({
  custo: (p) => (de[p.id] === undefined ? null : { custo: de[p.id] / 100, fonte: 'ficha' }),
  falta: (p) => ({ motivo: 'insumo', nomes: [`insumo do ${p.id}`], fichaId: null, ficha: null }),
});

describe('o quadro do desenho', () => {
  const q = quadro();

  it('cada prato sai com o tipo, a sobra de cada lugar, o que sobrou e a média do desenho, na ordem da lista', () => {
    expect(q.pratos.map((p) => p.id)).toEqual(['escond', 'refri', 'exec', 'batata', 'pudim', 'salada', 'pernil', 'caldo', 'burger', 'suco', 'parmeg']);
    for (const d of PRATOS_DO_DESENHO) {
      const p = doPrato(q, d.id);
      expect([d.id, p.tipo, p.resumo?.sobrou ?? null, p.resumo ? Math.round(p.resumo.media) : null]).toEqual([d.id, d.tipo, d.sobrou, d.media]);
      expect(d.sobras && porLugar((l) => p.lugares.find((x) => x.lugar === l)?.conta.sobra ?? null)).toEqual(d.sobras);
      expect(p.vendeu).toBe(LUGARES.reduce((n, l) => n + d.vendeu[l], 0));
    }
  });

  it('o prato sem custo não tem conta, diz o que falta e fica fora da soma e do corte; o que ele vendeu continua à vista', () => {
    const caldo = doPrato(q, 'caldo');
    expect(caldo).toMatchObject({ tipo: 'custo', lugares: [], resumo: null, falta: { motivo: 'insumo', nomes: ['Músculo'], fichaId: 'ficha-caldo', ficha: 'Caldo do dia' }, vendeu: 64 });
    expect(caldo.onde).toEqual([{ lugar: 'balcao', preco: 1890, vendeu: 58 }, { lugar: 'cardapio', preco: 1890, vendeu: 6 }]);
    expect(corteDe(q, caldo)).toEqual(corteDe(quadro({ cadastro: PRATOS_DO_DESENHO.filter((p) => p.id !== 'caldo').map(linhaDoDesenho) }), doPrato(q, 'exec')));
    expect(q.totais).toEqual([
      { lugar: 'balcao', vendeu: 1625, vendas: 3506790, sobrou: 1731182 },
      { lugar: 'cardapio', vendeu: 470, vendas: 1103920, sobrou: 500105 },
      { lugar: 'ifood', vendeu: 951, vendas: 2414650, sobrou: 753250 },
      { lugar: '99food', vendeu: 228, vendas: 582050, sobrou: 204305 },
    ]);
    expect(q.fora).toEqual({ vendas: { aplicativo: 0, variacao: 0, semLoja: 0, foraDoCardapio: 0 }, semPreco: [], parados: [] });
  });

  it('as duas sugestões do desenho: o preço, o que passa a deixar e o que volta por mês', () => {
    const s = (id: string) => sugestaoDe(doPrato(q, id), corteDe(q, doPrato(q, id)), q.arredonda);
    expect(s('escond')).toEqual({ lugar: 'ifood', de: 2890, para: 3590, deixa: 489, volta: 35264, tambem: [] });
    expect(s('exec')).toEqual({ lugar: 'ifood', de: 3690, para: 4090, deixa: 1243, volta: 46620, tambem: [] });
    expect(s('caldo')).toBeNull();
  });
});

describe('o preço novo', () => {
  it('mudar o do salão com o cardápio digital em branco muda os dois; com preço próprio, só o do salão', () => {
    const emBranco = efeitoDe(doPrato(quadro(), 'exec'), { balcao: 3690 });
    expect(emBranco.map((e) => [e.lugar, e.de, e.para])).toEqual([['balcao', 3490, 3690], ['cardapio', 3490, 3690]]);
    expect(voltaPorMes(emBranco)).toBe((emBranco[0].depois!.sobra - 1390) * 214 + (emBranco[1].depois!.sobra - 1266) * 62);
    const comProprio = doPrato(quadro({ cadastro: [linha('exec', { cardapio: 34.9 })] }), 'exec');
    expect(efeitoDe(comProprio, { balcao: 3690 }).map((e) => e.lugar)).toEqual(['balcao']);
    // Apagar o do cardápio devolve os dois ao mesmo preço.
    expect(efeitoDe(doPrato(quadro({ cadastro: [linha('exec', { cardapio: 38.9 })] }), 'exec'), { cardapio: null }).map((e) => [e.lugar, e.de, e.para])).toEqual([['cardapio', 3890, 3490]]);
  });

  it('o preço igual não é mudança, e o prato sem custo mostra só o antes e o depois', () => {
    expect(efeitoDe(doPrato(quadro(), 'exec'), { balcao: 3490, ifood: 3690 })).toEqual([]);
    expect(efeitoDe(doPrato(quadro(), 'caldo'), { balcao: 1990 })).toEqual([
      { lugar: 'balcao', de: 1890, para: 1990, antes: null, depois: null, volta: null },
      { lugar: 'cardapio', de: 1890, para: 1990, antes: null, depois: null, volta: null },
    ]);
  });

  it('a promoção vale só no cardápio digital: a conta de lá é a do preço que o cliente paga, e o preço sugerido não a esconde', () => {
    const q = quadro({ cadastro: [linha('exec', { promocao: 20 })] });
    const p = doPrato(q, 'exec');
    expect(p.onde.map((o) => [o.lugar, o.preco])).toEqual([['balcao', 3490], ['cardapio', 2000], ['ifood', 3690], ['99food', 3690]]);
    expect(p).toMatchObject({ tipo: 'preju', resumo: { pior: 'cardapio', perde: true } });
    expect(p.lugares[1].conta).toEqual({ preco: 2000, custo: 1790, taxa: 20, imposto: 120, entrega: 190, sobra: -120 });
    expect(sugestaoDe(p, corteDe(q, p), true)).toEqual({ lugar: 'cardapio', porque: 'promocao' });
    // Com a promoção no ar, subir o preço do salão não muda o que o cliente do cardápio paga.
    expect(efeitoDe(p, { balcao: 3990 }).map((e) => e.lugar)).toEqual(['balcao']);
  });

  it('o preço sugerido é para um lugar em que o prato vende; onde a loja perde, ele vale mesmo sem venda', () => {
    const doExec = (vendas: VendaDoPrato[]) => {
      const q = quadro({ cadastro: ['exec', 'parmeg', 'burger'].map((id) => linha(id)), vendas: [...vendas, venda('parmeg', 'balcao', 60), venda('burger', 'balcao', 60)] });
      const p = doPrato(q, 'exec');
      return { pior: p.resumo!.pior, sugestao: sugestaoDe(p, corteDe(q, p), true) };
    };
    // No iFood ele deixa menos do que em qualquer outro lugar, mas quem vende é a 99.
    expect(doExec([venda('exec', '99food', 30)])).toMatchObject({ pior: 'ifood', sugestao: { lugar: '99food', de: 3690 } });
    expect(doExec([venda('exec', '99food', 30), venda('exec', 'ifood', 1)])).toMatchObject({ pior: 'ifood', sugestao: { lugar: 'ifood', de: 3690 } });
    expect(doExec([])).toMatchObject({ pior: 'ifood', sugestao: { lugar: 'ifood', volta: 0 } });
    // Só vendeu onde já deixa mais: não há preço a mudar.
    expect(doExec([venda('exec', 'balcao', 30)])).toEqual({ pior: 'ifood', sugestao: null });
    const semVendaOndePerde = quadro({ vendas: vendasDoDesenho(LOJA).filter((v) => !(v.prato === 'escond' && v.lugar === 'ifood')) });
    const escond = doPrato(semVendaOndePerde, 'escond');
    expect([escond.tipo, sugestaoDe(escond, corteDe(semVendaOndePerde, escond), true)]).toMatchObject(['preju', { lugar: 'ifood', de: 2890, volta: 0 }]);
  });

  it('quando nada no grupo deixa dinheiro, o alvo é o preço recomendado da calculadora; subir demais vira aviso, e não sugestão', () => {
    const perde = (margem: number) => {
      const taxas = { ...DO_DESENHO, taxas: { ...DO_DESENHO.taxas, geral: { ...DO_DESENHO.taxas.geral, margem } } };
      const q = quadro({ cadastro: [linha('exec', { venda: 0, precoIfood: 12.5, preco99: null, na99: false })], lojas: [{ id: LOJA, custos: custos({ exec: 1000 }), taxas }], vendas: [] });
      return sugestaoDe(doPrato(q, 'exec'), corteDe(q, doPrato(q, 'exec')), true);
    };
    expect(perde(5)).toMatchObject({ lugar: 'ifood', de: 1250, para: 1490, volta: 0 });
    expect(perde(30)).toEqual({ lugar: 'ifood', porque: 'demais' });
  });
});

describe('onde o prato está', () => {
  it('pausado e sem venda, o lugar sai da conta; pausado hoje, mas vendido no período, ainda conta', () => {
    const semOApp = quadro({ cadastro: [linha('exec', { noIfood: false })], vendas: [venda('exec', 'balcao', 5)] });
    expect(doPrato(semOApp, 'exec').onde.map((o) => o.lugar)).toEqual(['balcao', 'cardapio', '99food']);
    const vendido = quadro({ cadastro: [linha('exec', { noIfood: false })], vendas: [venda('exec', 'ifood', 5)] });
    expect(doPrato(vendido, 'exec').onde).toContainEqual({ lugar: 'ifood', preco: 3690, vendeu: 5 });
  });

  it('num aplicativo que a empresa não ligou, o Regem não tem o preço: o lugar não existe, e a venda de lá é contada à parte', () => {
    const q = quadro({ direitos: { ifood: false, '99food': true }, vendas: [venda('exec', 'ifood', 7), venda('exec', 'outro', 2), venda('exec', 'balcao', 1)] });
    expect(doPrato(q, 'exec').onde.map((o) => o.lugar)).toEqual(['balcao', 'cardapio', '99food']);
    expect(q.fora.vendas).toEqual({ aplicativo: 9, variacao: 0, semLoja: 0, foraDoCardapio: 0 });
    expect(q.totais.map((t) => t.lugar)).toEqual(['balcao', 'cardapio', '99food']);
  });

  it('marcado no aplicativo e sem preço: o prato diz onde falta; sem preço em lugar nenhum, ou pausado em tudo, ele fica fora da lista, pelo nome', () => {
    const q = quadro({
      cadastro: [
        linha('exec', { precoIfood: null }), linha('batata', { venda: 0, precoIfood: null, preco99: null }),
        linha('refri', { noBalcao: false, noCardapio: false, noIfood: false, na99: false }),
      ],
      vendas: [venda('exec', 'ifood', 3)],
    });
    expect(q.pratos.map((p) => p.id)).toEqual(['exec']);
    expect(doPrato(q, 'exec')).toMatchObject({ semPreco: ['ifood'], vendeu: 3, resumo: { comConta: 0 } });
    expect(q.fora).toMatchObject({ semPreco: ['Batata frita grande'], parados: ['Refrigerante lata'] });
  });

  it('cada variação é um prato no salão e no cardápio; nos aplicativos vale o preço do produto, e a venda de uma variação lá fica à parte', () => {
    const produto = linha('burger', { noBalcao: false, noCardapio: false });
    const duplo = linha('burger', { id: 'burger:duplo', variacaoId: 'duplo', nome: 'Hambúrguer da casa, Duplo', venda: 39.9, noIfood: false, na99: false, precoIfood: null, preco99: null });
    const q = quadro({
      cadastro: [produto, duplo], lojas: [{ id: LOJA, custos: custos({ burger: 1120, 'burger:duplo': 1800 }), taxas: DO_DESENHO }],
      vendas: [venda('burger:duplo', 'balcao', 4), venda('burger:duplo', 'ifood', 6), venda('burger', 'ifood', 2)],
    });
    expect(q.pratos.map((p) => [p.id, p.onde.map((o) => o.lugar)])).toEqual([['burger:duplo', ['balcao', 'cardapio']], ['burger', ['ifood', '99food']]]);
    expect(q.fora.vendas.variacao).toBe(6);
    // Fora dos aplicativos, a linha do produto não é prato nem "parado": quem está no cardápio são as variações.
    const soNaLoja = quadro({ cadastro: [{ ...produto, noIfood: false, na99: false }, duplo], vendas: [], lojas: [{ id: LOJA, custos: custos({ 'burger:duplo': 1800 }), taxas: DO_DESENHO }] });
    expect(soNaLoja.pratos.map((p) => p.id)).toEqual(['burger:duplo']);
    expect(soNaLoja.fora.parados).toEqual([]);
  });
});

describe('várias lojas', () => {
  const lojas = (b: Record<string, number>, a: Record<string, number> = { exec: 1790 }) => [
    { id: 'a', custos: custos(a), taxas: DO_DESENHO }, { id: 'b', custos: custos(b), taxas: DO_DESENHO },
  ];
  const noIfood = (a: number, b: number) => [venda('exec', 'ifood', a, 'a'), venda('exec', 'ifood', b, 'b')];
  const contaDe = (q: Quadro, lugar: Lugar) => doPrato(q, 'exec').lugares.find((l) => l.lugar === lugar)!;

  it('o que sobrou é a soma de cada loja com o custo dela, e a conta mostrada é a média pela venda', () => {
    const q = quadro({ cadastro: [linha('exec')], lojas: lojas({ exec: 2090 }), vendas: noIfood(30, 10) });
    const { conta, sobrou, partes } = contaDe(q, 'ifood');
    expect(partes.map((p) => [p.lojaId, p.custo.ficha, p.vendeu])).toEqual([['a', 1790, 30], ['b', 2090, 10]]);
    expect(conta.custo).toBe(1865);
    // Sem embalagem aqui: 3690 − 1790 − 561 − 221 − 80 = 1038 na primeira, 738 na segunda.
    expect(sobrou).toBe(1038 * 30 + 738 * 10);
    // O preço novo também se conta loja a loja.
    const [e] = efeitoDe(doPrato(q, 'exec'), { ifood: 4090 });
    expect(e.volta).toBe(40 * (e.depois!.sobra - e.antes!.sobra));
  });

  it('a loja sem o custo e sem venda não puxa nada; se ela vendeu, o custo falta para o prato inteiro, com o que falta nela', () => {
    const semVenda = quadro({ cadastro: [linha('exec')], lojas: lojas({}), vendas: noIfood(30, 0) });
    expect(contaDe(semVenda, 'ifood').partes.map((p) => p.lojaId)).toEqual(['a']);
    const vendeu = quadro({ cadastro: [linha('exec')], lojas: lojas({}), vendas: noIfood(30, 1) });
    expect(doPrato(vendeu, 'exec')).toMatchObject({ tipo: 'custo', lugares: [], falta: { nomes: ['insumo do exec'] }, vendeu: 31 });
  });

  it('o produto de uma loja só conta com ela, e o de uma loja que a tela não mostra não aparece', () => {
    const q = quadro({ cadastro: [linha('exec', { lojaId: 'b' }), linha('parmeg', { lojaId: 'c' })], lojas: lojas({ exec: 2090 }), vendas: noIfood(0, 10) });
    expect(q.pratos.map((p) => p.id)).toEqual(['exec']);
    expect(contaDe(q, 'ifood').partes.map((p) => p.lojaId)).toEqual(['b']);
  });

  it('a venda sem loja, a de um produto que saiu do cardápio e a de outra loja não entram na conta: as duas primeiras são contadas', () => {
    const q = quadro({ cadastro: [linha('exec')], vendas: [venda('exec', 'balcao', 4, null), venda('sumiu', 'balcao', 3), venda('exec', 'balcao', 9, 'de fora')] });
    expect(doPrato(q, 'exec').vendeu).toBe(0);
    expect(q.fora.vendas).toEqual({ aplicativo: 0, variacao: 0, semLoja: 4, foraDoCardapio: 3 });
  });

  it('a venda por peso pode ter fração, e o que sobrou continua em centavos inteiros', () => {
    const q = quadro({ cadastro: [linha('exec')], vendas: [venda('exec', 'balcao', 1.235)] });
    expect(contaDe(q, 'balcao').sobrou).toBe(Math.round(1390 * 1.235));
  });
});
