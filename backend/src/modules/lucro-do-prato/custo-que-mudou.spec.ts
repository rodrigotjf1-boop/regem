import type { EstruturaDasFichas } from '../fichas/custo-do-prato';
import type { ProdutosDosCombos } from '../produto/custo-do-combo';
import { composicaoDosPratos, decidir, marcaDasNotas, mesmaBase, olharOCusto, type Apertou, type Base, type NotaDoInsumo, type Subiu } from './custo-que-mudou';
import type { LinhaDoCadastro } from './custos-dos-pratos';
import { CUSTOS_DO_DESENHO, DO_DESENHO, linhaDoDesenho, PRATOS_DO_DESENHO, pratoDoDesenho, vendasDoDesenho } from './desenho-do-lucro.teste-spec';
import { montarQuadro } from './quadro-do-lucro';

// O custo que mudou na nota, no tempo: cada passo é uma vez que o Regem olha, e a base anda como o serviço a grava. Os números do primeiro
// grupo são os do desenho: a carne sobe 14% na nota de 29/12, e o Executivo vai de R$ 16,40 para R$ 17,90.

type Ingrediente = { ficha: string; item?: string; sub?: string; quantidade?: number; so?: 'delivery' | 'balcao'; digitado?: number };
/** As fichas de uma empresa. `feitos`: o insumo feito na casa e a ficha que o produz. */
const fichas = (ings: readonly Ingrediente[], feitos: Record<string, string> = {}): EstruturaDasFichas => {
  const ids = [...new Set(ings.map((i) => i.ficha))];
  return {
    fichas: ids.map((id) => ({ id, nome: id, rendimento: '1', margemPerda: '0' })), nome: Object.fromEntries(ids.map((id) => [id, id])), feitos: [], fichaDoItem: new Map(Object.entries(feitos)), mesmaEmbalagem: false,
    ings: ings.map((i) => ({
      fichaId: i.ficha, itemId: i.item ?? null, subFichaId: i.sub ?? null, insumoNome: i.item ?? i.sub ?? 'à mão', quantidade: String(i.quantidade ?? 1), fatorCorrecao: '1',
      custoUnitario: String(i.digitado ?? 0), somenteDelivery: i.so === 'delivery', somenteBalcao: i.so === 'balcao',
    })),
  };
};
const prato = (id: string, muda: Partial<LinhaDoCadastro> = {}): LinhaDoCadastro => ({ ...linhaDoDesenho(pratoDoDesenho('exec')), id, produtoId: id, nome: id, fichaId: null, ...muda });

const AS_DO_DESENHO = fichas([
  { ficha: 'ficha-exec', item: 'carne' }, { ficha: 'ficha-exec', item: 'arroz' }, { ficha: 'ficha-exec', item: 'embalagem', so: 'delivery' },
  { ficha: 'ficha-escond', item: 'seca' }, { ficha: 'ficha-escond', item: 'mandioca' }, { ficha: 'ficha-escond', item: 'embalagem', so: 'delivery' },
]);
const EXEC = linhaDoDesenho(pratoDoDesenho('exec'));
const ESCOND = linhaDoDesenho(pratoDoDesenho('escond'));
const QUADRO = montarQuadro({
  cadastro: PRATOS_DO_DESENHO.map(linhaDoDesenho), lojas: [{ id: 'loja', custos: CUSTOS_DO_DESENHO, taxas: DO_DESENHO }], vendas: vendasDoDesenho('loja'), direitos: { ifood: true, '99food': true },
});
const noDesenho = (id: string) => QUADRO.pratos.find((p) => p.id === id);
/** Um prato à venda no salão, sem conta: só o limite decide. */
const SO_NO_SALAO = () => ({ onde: [{ lugar: 'balcao' as const, preco: 5000, vendeu: 1 }], lugares: [] });

const nota = (dia: string, preco: number): NotaDoInsumo => ({ dia, preco, quantidade: 10 });
type Passo = { custos: Record<string, number>; notas?: Record<string, NotaDoInsumo[]>; estrutura?: EstruturaDasFichas; cadastro?: LinhaDoCadastro[] };
type Regras = { limiteCusto?: 5 | 10 | 15; avisarPrejuizo?: boolean };

/** Uma loja no tempo. Devolve, a cada passo, os pratos que apertaram. */
function noTempo(cadastro: LinhaDoCadastro[], estrutura: EstruturaDasFichas, o: Regras & { combos?: ProdutosDosCombos; quadro?: (id: string) => Parameters<typeof decidir>[1] } = {}) {
  const bases = new Map<string, Base>();
  const combos = o.combos ?? new Map();
  const quadro = o.quadro ?? SO_NO_SALAO;
  const olhar = (p: Passo): Record<string, Apertou> => {
    const [e, c] = [p.estrutura ?? estrutura, p.cadastro ?? cadastro];
    const olhada = olharOCusto(
      { id: 'loja', estrutura: e, cadastro: c, combos, custo: (id) => p.custos[id] ?? 0, notas: new Map(Object.entries(p.notas ?? {})), bases }, composicaoDosPratos(e, c, combos),
    );
    for (const id of olhada.saem) bases.delete(id);
    for (const [id, base] of olhada.andam) bases.set(id, base);
    const apertaram: Record<string, Apertou> = {};
    for (const s of olhada.subiram) {
      const d = decidir(s, quadro(s.prato), { limiteCusto: o.limiteCusto ?? 10, avisarPrejuizo: o.avisarPrejuizo ?? true });
      bases.set(s.prato, d.base);
      if (d.apertou) apertaram[s.prato] = d.apertou;
    }
    return apertaram;
  };
  return { olhar, bases };
}

const ANTES = { custos: { carne: 10.71, arroz: 5.69, embalagem: 1.1, seca: 10, mandioca: 10.4 }, notas: { carne: [nota('2026-12-15', 10.71)], seca: [nota('2026-12-04', 10)] } };
const A_CARNE_SUBIU = { custos: { ...ANTES.custos, carne: 12.21 }, notas: { ...ANTES.notas, carne: [...ANTES.notas.carne, nota('2026-12-29', 12.21)] } };
const A_SECA_SUBIU = { custos: { ...ANTES.custos, seca: 11.1 }, notas: { ...ANTES.notas, seca: [...ANTES.notas.seca, nota('2026-12-18', 11.1)] } };

describe('a nota que apertou o prato, nos números do desenho', () => {
  const depoisDe = (passo: Passo, o: Regras) => {
    const loja = noTempo([EXEC, ESCOND], AS_DO_DESENHO, { ...o, quadro: noDesenho });
    expect(loja.olhar(ANTES)).toEqual({}); // a primeira vez só guarda
    return loja.olhar(passo);
  };

  it('avisa pelo limite da empresa, com o antes e o depois do prato e o insumo que puxou', () => {
    const exec = { exec: { canal: 'balcao', de: 1640, para: 1790, causas: [{ itemId: 'carne', dia: '2026-12-29', pct: 14 }], perdeEm: [] } };
    expect(depoisDe(A_CARNE_SUBIU, { limiteCusto: 5 })).toEqual(exec);
    // De 16,40 para 17,90 são 9,1%.
    expect([depoisDe(A_CARNE_SUBIU, { limiteCusto: 10 }), depoisDe(A_CARNE_SUBIU, { limiteCusto: 15 })]).toEqual([{}, {}]);
  });

  it('avisa também quando o prato passa a dar prejuízo num lugar em que não dava, mesmo abaixo do limite', () => {
    const escond = { escond: { canal: 'balcao', de: 2040, para: 2150, causas: [{ itemId: 'seca', dia: '2026-12-18', pct: 11 }], perdeEm: ['ifood'] } };
    expect(depoisDe(A_SECA_SUBIU, { limiteCusto: 10 })).toEqual(escond);
    expect(depoisDe(A_SECA_SUBIU, { limiteCusto: 10, avisarPrejuizo: false })).toEqual({});
    // Pelo limite, o prejuízo novo vai dito do mesmo jeito.
    expect(depoisDe(A_SECA_SUBIU, { limiteCusto: 5, avisarPrejuizo: false })).toEqual(escond);
  });

  it('a mesma nota não avisa duas vezes, e quem já perdia antes dela só avisa pelo limite', () => {
    const loja = noTempo([ESCOND], AS_DO_DESENHO, { quadro: noDesenho });
    loja.olhar(ANTES);
    expect(Object.keys(loja.olhar(A_SECA_SUBIU))).toEqual(['escond']);
    expect(loja.olhar(A_SECA_SUBIU)).toEqual({});
    // Mais uma alta pequena: no iFood ele já perdia.
    expect(loja.olhar({ custos: { ...A_SECA_SUBIU.custos, seca: 11.6 }, notas: { seca: [...A_SECA_SUBIU.notas.seca, nota('2026-12-30', 11.6)] } })).toEqual({});
  });
});

describe('o que conta como alta, no tempo', () => {
  const FICHA = fichas([{ ficha: 'f', item: 'a' }, { ficha: 'f', item: 'b' }]);
  const P = prato('p', { fichaId: 'f' });
  const NOTAS = [nota('2026-11-02', 6), nota('2026-11-09', 6.6), nota('2026-11-16', 7.3), nota('2026-11-23', 7.3)];
  const com = (a: number, quantasNotas: number, b = 4): Passo => ({ custos: { a, b }, notas: { a: NOTAS.slice(0, quantasNotas) } });

  it('a alta aos poucos soma até passar do limite, e depois do aviso a conta recomeça', () => {
    const loja = noTempo([P], FICHA);
    expect(loja.olhar(com(6, 1))).toEqual({});
    expect(loja.olhar(com(6.6, 2))).toEqual({}); // 6%
    expect(loja.bases.get('p')!.a).toEqual({ custo: 6.6, notas: marcaDasNotas(NOTAS.slice(0, 2)), antes: 6 });
    // 13% desde a primeira; a nota que subiu por último foi a de 16/11.
    expect(loja.olhar(com(7.3, 3))).toEqual({ p: { canal: 'balcao', de: 1000, para: 1130, causas: [{ itemId: 'a', dia: '2026-11-16', pct: 11 }], perdeEm: [] } });
    expect(loja.bases.get('p')!.a.antes).toBeUndefined();
    expect(loja.olhar(com(7.3, 4))).toEqual({});
    expect(loja.olhar(com(7.9, 4))).toEqual({});
  });

  it('o custo corrigido à mão não avisa, e não entra na conta da alta que vinha somando', () => {
    const loja = noTempo([P], FICHA);
    loja.olhar(com(6, 1));
    expect(loja.olhar(com(9, 1))).toEqual({}); // 30% à mão
    expect(loja.olhar(com(9.6, 2))).toEqual({}); // 4,6% pela nota
    expect(loja.olhar(com(12.6, 2))).toEqual({}); // mais R$ 3,00 à mão
    expect(loja.bases.get('p')!.a.antes).toBe(12);
    expect(loja.olhar(com(13.6, 3))).toEqual({ p: { canal: 'balcao', de: 1600, para: 1760, causas: [{ itemId: 'a', dia: '2026-11-16', pct: 11 }], perdeEm: [] } });
  });

  it('o custo que desce recomeça a conta do ponto mais baixo', () => {
    const loja = noTempo([P], FICHA);
    loja.olhar(com(7, 1));
    expect(loja.olhar(com(6, 2))).toEqual({});
    expect(loja.bases.get('p')!.a.antes).toBeUndefined();
    expect(loja.olhar(com(7, 3))).toMatchObject({ p: { de: 1000, para: 1100 } });
  });

  it('trocar a receita, ou o insumo que ganha o primeiro custo, não é alta de nota', () => {
    const loja = noTempo([P], FICHA);
    loja.olhar(com(6, 1));
    const comOutro = fichas([{ ficha: 'f', item: 'a' }, { ficha: 'f', item: 'c' }]);
    expect(loja.olhar({ ...com(6, 1), custos: { a: 6, b: 4, c: 9 }, estrutura: comOutro, notas: { a: NOTAS.slice(0, 1), c: [nota('2026-11-09', 9)] } })).toEqual({});
    // Uma linha com o custo escrito na ficha, e o insumo dela sem custo no estoque: a primeira nota só passa a valer.
    const comCopia = fichas([{ ficha: 'f', item: 'a' }, { ficha: 'f', item: 'd', digitado: 2 }]);
    expect(loja.olhar({ ...com(6, 1), estrutura: comCopia })).toEqual({});
    expect(loja.olhar({ custos: { a: 6, d: 5 }, estrutura: comCopia, notas: { a: NOTAS.slice(0, 1), d: [nota('2026-11-09', 5)] } })).toEqual({});
  });

  it('enquanto falta o custo de um insumo nada muda; quando ele volta, a conta é contra o que estava guardado', () => {
    const loja = noTempo([P], FICHA);
    loja.olhar(com(6, 1));
    const guardada = loja.bases.get('p');
    expect(loja.olhar({ custos: { a: 7.3, b: 0 }, notas: { a: NOTAS.slice(0, 3) } })).toEqual({});
    expect(loja.bases.get('p')).toBe(guardada);
    expect(loja.olhar(com(7.3, 3))).toMatchObject({ p: { de: 1000, para: 1130 } });
  });

  it('o prato que não está à venda só anda a base; o que sai do cardápio perde a dele, e volta sem avisar o que passou', () => {
    const foraDeVenda = noTempo([P], FICHA, { quadro: () => undefined });
    foraDeVenda.olhar(com(6, 1));
    expect(foraDeVenda.olhar(com(7.3, 3))).toEqual({});
    expect(foraDeVenda.bases.get('p')!.a.antes).toBeUndefined();

    const loja = noTempo([P], FICHA);
    loja.olhar(com(6, 1));
    loja.olhar({ ...com(6, 1), cadastro: [{ ...P, ativo: false }] });
    expect(loja.bases.size).toBe(0);
    expect(loja.olhar(com(7.3, 3))).toEqual({});
    // O custo passou a ser digitado: não há o que comparar. E o prato de outra loja não é desta.
    loja.olhar({ ...com(7.3, 3), cadastro: [{ ...P, digitado: 20 }] });
    expect(loja.bases.size).toBe(0);
    loja.olhar({ ...com(7.3, 3), cadastro: [{ ...P, lojaId: 'outra' }] });
    expect(loja.bases.size).toBe(0);
  });
});

describe('do prato ao insumo', () => {
  const E = fichas(
    [{ ficha: 'lanche', sub: 'molho' }, { ficha: 'lanche', item: 'pao' }, { ficha: 'lanche', item: 'caixa', so: 'delivery' }, { ficha: 'molho', item: 'tomate' }, { ficha: 'pao-da-casa', item: 'farinha', quantidade: 2 }],
    { pao: 'pao-da-casa' },
  );
  const lanche = prato('lanche', { fichaId: 'lanche' });
  const lata = prato('lata', { itemId: 'lata' });
  const combo = prato('combo', { combo: true });
  const combos: ProdutosDosCombos = new Map([['combo', [{ produtoId: 'lanche', quantidade: 1 }, { produtoId: 'lata', quantidade: 2 }, { produtoId: 'brinde', quantidade: 1 }]]]);
  const cadastro = [lanche, lata, combo, prato('brinde', { digitado: 1, ativo: false }), prato('vazio')];

  it('chega pela sub-receita, pelo que é feito na casa, pela revenda e pelas partes do combo', () => {
    const de = composicaoDosPratos(E, cadastro, combos);
    expect(cadastro.map((p) => [p.id, de(p).insumos])).toEqual([
      ['lanche', ['caixa', 'farinha', 'pao', 'tomate']], ['lata', ['lata']], ['combo', ['caixa', 'farinha', 'lata', 'pao', 'tomate']], ['brinde', []], ['vazio', []],
    ]);
    // Só as fichas e os produtos de que a conta precisa.
    expect(de(lanche).estrutura.fichas.map((f) => f.id).sort()).toEqual(['lanche', 'molho', 'pao-da-casa']);
    expect([de(lata).estrutura.fichas, de(combo).cadastro.map((p) => p.id)]).toEqual([[], ['combo', 'lanche', 'lata', 'brinde']]);
  });

  it('a farinha que subiu aperta o lanche e o combo, com a conta de cada um', () => {
    const custos = { tomate: 2, farinha: 3, lata: 2.5, caixa: 1, pao: 99 };
    const notas = { farinha: [nota('2026-12-01', 3)], pao: [nota('2026-12-01', 99)] };
    const loja = noTempo(cadastro, E, { combos });
    expect(loja.olhar({ custos, notas })).toEqual({});
    expect([...loja.bases.keys()]).toEqual(['lanche', 'lata', 'combo']);
    const causas = [{ itemId: 'farinha', dia: '2026-12-08', pct: 33 }];
    expect(loja.olhar({ custos: { ...custos, farinha: 4 }, notas: { ...notas, farinha: [...notas.farinha, nota('2026-12-08', 4)] } })).toEqual({
      lanche: { canal: 'balcao', de: 800, para: 1000, causas, perdeEm: [] }, combo: { canal: 'balcao', de: 1400, para: 1600, causas, perdeEm: [] },
    });
  });

  it('mostra o custo do canal em que o prato é vendido e mais subiu; a embalagem da entrega não aperta o salão', () => {
    const subiu = (onde: ('balcao' | 'ifood')[]) => {
      const loja = noTempo([lanche], E, { quadro: () => ({ onde: onde.map((lugar) => ({ lugar, preco: 5000, vendeu: 1 })), lugares: [] }) });
      const custos = { tomate: 2, farinha: 3, caixa: 1, pao: 99 };
      loja.olhar({ custos, notas: { caixa: [nota('2026-12-01', 1)] } });
      return loja.olhar({ custos: { ...custos, caixa: 3 }, notas: { caixa: [nota('2026-12-01', 1), nota('2026-12-08', 3)] } });
    };
    expect(subiu(['balcao', 'ifood'])).toEqual({ lanche: { canal: 'delivery', de: 900, para: 1100, causas: [{ itemId: 'caixa', dia: '2026-12-08', pct: 200 }], perdeEm: [] } });
    expect(subiu(['balcao'])).toEqual({});
  });
});

describe('o insumo que puxou', () => {
  const ITENS = ['a', 'b', 'c', 'd', 'e'];
  const P = prato('p', { fichaId: 'f' });
  const FICHA = fichas(ITENS.map((item) => ({ ficha: 'f', item })));
  const causasDe = (antes: Record<string, number>, depois: Record<string, number>, notas: (item: string) => NotaDoInsumo[]) => {
    const loja = noTempo([P], FICHA);
    loja.olhar({ custos: antes, notas: Object.fromEntries(ITENS.map((i) => [i, notas(i).slice(0, -1)])) });
    return loja.olhar({ custos: depois, notas: Object.fromEntries(ITENS.map((i) => [i, notas(i)])) }).p.causas;
  };

  it('até três, o que mais pesa primeiro; o que explica menos de um décimo da alta fica fora', () => {
    const antes = { a: 10, b: 10, c: 10, d: 10, e: 10 };
    const depois = { a: 12, b: 15, c: 13, d: 11.5, e: 10.5 };
    const notas = (i: string) => [nota('2026-12-01', 10), nota('2026-12-08', depois[i as 'a'])];
    expect(causasDe(antes, depois, notas).map((c) => [c.itemId, c.pct])).toEqual([['b', 50], ['c', 30], ['a', 20]]);
    // Só dois pesam: o resto não chega a um décimo.
    expect(causasDe(antes, { a: 20, b: 14, c: 10.2, d: 10, e: 9 }, notas).map((c) => c.itemId)).toEqual(['a', 'b']);
  });

  it('é a nota que subiu contra a anterior; quando nenhuma subiu, a alta é a do custo do insumo', () => {
    const custos = [{ a: 10, b: 10, c: 1, d: 1, e: 1 }, { a: 13, b: 10, c: 1, d: 1, e: 1 }] as const;
    const com = (...precos: number[]) => causasDe(custos[0], custos[1], () => precos.map((p, n) => nota(`2026-12-0${n + 1}`, p)));
    expect(com(10, 13)).toEqual([{ itemId: 'a', dia: '2026-12-02', pct: 30 }]);
    // A alta foi na de 02/12, e a de 03/12, no mesmo preço, só trouxe o custo médio para perto dela.
    expect(com(10, 14, 14)).toEqual([{ itemId: 'a', dia: '2026-12-02', pct: 40 }]);
    expect(com(14, 14)).toEqual([{ itemId: 'a', dia: '2026-12-02', pct: 30, contra: 'custo' }]);
  });
});

it('as marcas: as mesmas notas dão a mesma, e a corrigida dá outra; bases iguais não se gravam de novo', () => {
  expect(marcaDasNotas([])).toBe('');
  expect(marcaDasNotas([nota('2026-12-01', 10)])).toBe(marcaDasNotas([nota('2026-12-01', 10)]));
  expect(marcaDasNotas([nota('2026-12-01', 10)])).not.toBe(marcaDasNotas([nota('2026-12-01', 10.5)]));
  const base: Base = { a: { custo: 1, notas: 'x' }, b: { custo: 2, notas: '', antes: 1.5 } };
  expect([mesmaBase({ ...base }, base), mesmaBase(undefined, base), mesmaBase({ a: base.a }, base), mesmaBase({ ...base, b: { custo: 2, notas: '' } }, base)]).toEqual([true, false, false, false]);
});

it('a alta que não chega a um centavo no prato não vira aviso', () => {
  const s: Subiu = { prato: 'p', canais: { balcao: { de: 0.041, para: 0.044 }, delivery: null }, agora: {}, somando: { a: { custo: 1, notas: 'x', antes: 0.9 } }, causas: () => [] };
  expect(decidir(s, SO_NO_SALAO(), { limiteCusto: 5, avisarPrejuizo: true })).toEqual({ base: s.somando, apertou: null });
});
