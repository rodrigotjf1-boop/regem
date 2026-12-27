import { ASTERISCO, avisosDoPrato, avisosParaOCardapio } from '../../../common/avisos-do-prato';
import { brl, corLegivel, desenharCardapio, folhaDoMenu, impressaoDaFolha, planoDasFolhas, precoDoItem, textoDaFolha } from './desenho';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O desenho do cardápio em imagem (pedido do dono de 11/12/2026; PC-1 e PC-2): os textos que a folha consegue escrever, o
// preço pela regra do cardápio digital, a cor legível, a folha montada do cardápio público, a impressão digital (as mesmas
// imagens para o mesmo conteúdo) e o plano das folhas — duas com a descrição; três com ela; três sem ela; e o enorme, que
// corta e manda ao link.

/** Um cardápio público com `n` itens numa categoria só, todos com a descrição. */
const menuCom = (n: number, extra: any = {}) => ({
  loja: { nome: 'Mister Burguer', subtitulo: 'Hambúrgueres artesanais', temaConfig: { corPrimaria: '#E2A340' } },
  categorias: [{ id: 'c1', nome: 'Lanches' }],
  produtos: Array.from({ length: n }, (_, i) => ({
    id: `p${i}`,
    categoriaId: 'c1',
    nome: `X Burguer ${i + 1}`,
    descricao: 'Pão, carne 150 g, queijo e molho da casa',
    precoVenda: 20 + i,
  })),
  ...extra,
});

const folhaCom = (n: number) => folhaDoMenu(menuCom(n), 'https://app.dmsregem.com/c/abc');

describe('cardápio em imagem — os textos', () => {
  it('textoDaFolha: junta os espaços, tira o emoji e o que o atlas não tem, mantém o acento que ele tem', () => {
    expect(textoDaFolha('  Pão  de  queijo  ')).toBe('Pão de queijo');
    expect(textoDaFolha('Combo 🍔 do dia 🔥')).toBe('Combo do dia');
    expect(textoDaFolha('Açaí com maçã')).toBe('Açaí com maçã');
    expect(textoDaFolha(null)).toBe('');
    expect(textoDaFolha('漢字')).toBe('');
  });

  it('brl: o "R$" com o espaço comum (o atlas não tem o espaço fixo)', () => {
    expect(brl(29)).toBe('R$ 29,00');
    expect(brl(1234.5)).toBe('R$ 1.234,50');
  });

  it('precoDoItem: a regra do cardápio digital', () => {
    expect(precoDoItem({ precoVenda: 29 })).toEqual({ preco: 'R$ 29,00', de: null });
    // A promoção: o "de" só quando é maior que o de agora.
    expect(precoDoItem({ precoVenda: 25, precoDe: 30 })).toEqual({ preco: 'R$ 25,00', de: 'R$ 30,00' });
    expect(precoDoItem({ precoVenda: 25, precoDe: 20 })).toEqual({ preco: 'R$ 25,00', de: null });
    // Com variação: o menor, "a partir de" quando os preços variam, sem o "de".
    expect(precoDoItem({ precoVenda: 99, precoDe: 120, variacoes: [{ precoVenda: 32 }, { precoVenda: 28 }] })).toEqual({ preco: 'a partir de R$ 28,00', de: null });
    expect(precoDoItem({ variacoes: [{ precoVenda: 30 }, { precoVenda: 30 }] })).toEqual({ preco: 'R$ 30,00', de: null });
    // Preço zero que se monta pelas escolhas obrigatórias: a soma das mais baratas (a informativa não conta).
    const montado = {
      precoVenda: 0,
      grupos: [
        { min: 1, opcoes: [{ precoDelta: 18 }, { precoDelta: 15 }, { precoDelta: 0, informativa: true }] },
        { obrigatorio: true, opcoes: [{ precoDelta: 6 }, { precoDelta: 4 }] },
        { min: 0, opcoes: [{ precoDelta: 2 }] },
      ],
    };
    expect(precoDoItem(montado)).toEqual({ preco: 'a partir de R$ 19,00', de: null });
    expect(precoDoItem({ precoVenda: 0, grupos: [{ min: 0, opcoes: [{ precoDelta: 3 }] }] })).toEqual({ preco: 'Monte o seu', de: null });
    expect(precoDoItem({ precoVenda: 0 })).toEqual({ preco: 'Consulte', de: null });
  });

  it('corLegivel: a cor clara escurece até ler sobre o branco; sem cor válida, o âmbar escuro', () => {
    const contraste = (hex: string) => {
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((s) => (s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4));
      return 1.05 / (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] + 0.05);
    };
    const dourado = corLegivel('#E2A340');
    expect(dourado).not.toBe('#E2A340');
    expect(contraste(dourado)).toBeGreaterThanOrEqual(4.5);
    expect(corLegivel('0F2230')).toBe('#0F2230'); // já escura: fica
    expect(corLegivel('vermelho')).toBe('#B45309');
    expect(corLegivel(undefined)).toBe('#B45309');
  });
});

describe('cardápio em imagem — a folha do cardápio público', () => {
  it('as categorias na ordem do cardápio, a vazia sai, o produto sem categoria conhecida vai para "Outros" no fim', () => {
    const f = folhaDoMenu(
      {
        loja: { nome: 'Loja 🍕', subtitulo: '' },
        categorias: [{ id: 'b', nome: 'Bebidas' }, { id: 'v', nome: 'Vazia' }, { id: 'l', nome: 'Lanches' }],
        produtos: [
          { categoriaId: 'l', nome: 'X Salada', precoVenda: 22 },
          { categoriaId: 'b', nome: 'Coca 350', precoVenda: 6 },
          { categoriaId: 'zz', nome: '', precoVenda: 3 },
        ],
      },
      'https://app.dmsregem.com/c/tok',
    );
    expect(f.loja).toBe('Loja');
    expect(f.link).toBe('app.dmsregem.com/c/tok');
    expect(f.categorias.map((c) => c.nome)).toEqual(['Bebidas', 'Lanches', 'Outros']);
    expect(f.categorias[2].itens[0].nome).toBe('Item');
    expect(folhaDoMenu({}, '').loja).toBe('Cardápio');
  });

  it('a impressão digital: o mesmo conteúdo dá a mesma; mudou um preço, muda', () => {
    const a = impressaoDaFolha(folhaCom(10));
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(impressaoDaFolha(folhaCom(10))).toBe(a);
    const outro = menuCom(10);
    outro.produtos[3].precoVenda = 99;
    expect(impressaoDaFolha(folhaDoMenu(outro, 'https://app.dmsregem.com/c/abc'))).not.toBe(a);
  });
});

describe('cardápio em imagem — o prato cru ou mal passado (SA-9)', () => {
  const LINK = 'https://app.dmsregem.com/c/abc';
  const marcado = (cru: boolean | null) => {
    const m: any = menuCom(10);
    for (const p of m.produtos) p.avisos = avisosParaOCardapio(avisosDoPrato({ folhas: [], ajuste: null, respostasDoAlcool: [], alcool: null, cru: p.id === 'p3' ? cru : null }));
    return folhaDoMenu(m, LINK);
  };

  it('só ele ganha a marca; sem nenhum, a folha e as imagens guardadas são as de sempre', () => {
    expect(marcado(true).categorias[0].itens.map((i) => i.cru === true)).toEqual(Array.from({ length: 10 }, (_, i) => i === 3));
    expect(marcado(null)).toEqual(folhaCom(10));
    expect(impressaoDaFolha(marcado(false))).toBe(impressaoDaFolha(folhaCom(10)));
    expect(impressaoDaFolha(marcado(true))).not.toBe(impressaoDaFolha(folhaCom(10)));
  });

  it('a folha sabe escrever o asterisco, também depois de um nome que não cabe', async () => {
    expect(textoDaFolha('Hambúrguer ao ponto *')).toBe('Hambúrguer ao ponto *');
    const comNome = (cru: boolean) => {
      const f = marcado(cru);
      f.categorias[0].itens[3].nome = 'Hambúrguer artesanal ao ponto da casa com queijo, cebola caramelizada, bacon e molho especial';
      return f;
    };
    const [a, b] = [(await desenharCardapio(comNome(true))).pngs[0], (await desenharCardapio(comNome(false))).pngs[0]];
    expect(a.equals(b)).toBe(false);
  }, 30_000);

  it('a frase da regra cabe na legenda do WhatsApp (até 1.024 letras) com tudo o que ela já leva', () => {
    expect(ASTERISCO.length).toBeLessThan(500);
  });
});

describe('cardápio em imagem — o plano das folhas (PC-2)', () => {
  it('pequeno: uma folha; médio: duas com a descrição; maior: três com ela; depois três sem ela', () => {
    expect(planoDasFolhas(folhaCom(30))).toMatchObject({ folhas: 1, comDescricao: true, itens: 30, fora: 0 });
    expect(planoDasFolhas(folhaCom(70))).toMatchObject({ folhas: 2, comDescricao: true, itens: 70, fora: 0 });
    expect(planoDasFolhas(folhaCom(110))).toMatchObject({ folhas: 3, comDescricao: true, itens: 110, fora: 0 });
    expect(planoDasFolhas(folhaCom(170))).toMatchObject({ folhas: 3, comDescricao: false, itens: 170, fora: 0 });
  });

  it('enorme: três folhas sem a descrição até onde couber, e o resto conta como de fora', () => {
    const p = planoDasFolhas(folhaCom(300));
    expect(p.folhas).toBe(3);
    expect(p.comDescricao).toBe(false);
    expect(p.fora).toBeGreaterThan(0);
    expect(p.itens + p.fora).toBe(300);
  });

  it('desenha as folhas do plano: PNG de 1240 × 1754, uma por folha', async () => {
    const f = folhaCom(70);
    const r = await desenharCardapio(f);
    expect(r).toMatchObject({ comDescricao: true, itens: 70, fora: 0 });
    expect(r.pngs).toHaveLength(2);
    for (const png of r.pngs) {
      expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      expect(png.readUInt32BE(16)).toBe(1240);
      expect(png.readUInt32BE(20)).toBe(1754);
      // "pouca internet": cada folha fica bem abaixo de 1 MB.
      expect(png.length).toBeLessThan(600 * 1024);
    }
  }, 30_000);

  it('o enorme também desenha (a última folha com o "e mais N itens")', async () => {
    const r = await desenharCardapio(folhaCom(300));
    expect(r.pngs).toHaveLength(3);
    expect(r.fora).toBeGreaterThan(0);
  }, 30_000);
});
