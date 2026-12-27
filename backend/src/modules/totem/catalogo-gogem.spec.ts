import { catalogoParaGogem } from './catalogo-gogem';

// R3 — o tradutor é o contrato entre os dois produtos. Os casos abaixo são os que
// quebrariam a loja de verdade: item sem de-para (venda recusada no lançamento),
// dinheiro em float, esgotado sumindo do cardápio e categoria órfã.
const base = {
  categorias: [
    { id: 'c1', nome: 'Lanches', ordem: 2, ativo: true, imagemRef: 'https://s/c1.png' },
    { id: 'c2', nome: 'Bebidas', ordem: 1, ativo: true, imagemRef: null },
    { id: 'c3', nome: 'Inativa', ordem: 0, ativo: false, imagemRef: null },
  ],
  produtos: [
    {
      id: 'p1',
      codigo: '101',
      nome: 'X-Burger',
      descricao: 'pão, carne',
      imagem: 'https://s/p1.png',
      precoVenda: '29.90',
      categoriaId: 'c1',
      disponivelBalcao: true,
      disponivelCardapio: true,
      canaisPausados: [],
      pausadoEstoque: false,
      ativo: true,
      grupos: [
        {
          id: 'g1',
          nome: 'Adicionais',
          tipo: 'adicionar',
          min: 0,
          max: null,
          obrigatorio: false,
          ordem: 0,
          opcoes: [
            { id: 'o1', nome: 'Bacon', precoDelta: '4.50', codigoPdv: '9001', ordem: 0 },
            { id: 'o2', nome: 'Ovo', precoDelta: '0', codigoPdv: null, ordem: 1 },
          ],
        },
      ],
    },
    {
      id: 'p2',
      codigo: '202',
      nome: 'Refri',
      descricao: '',
      imagem: null,
      precoVenda: '7.00',
      categoriaId: 'c2',
      disponivelBalcao: true,
      canaisPausados: ['gogem'],
      pausadoEstoque: false,
      ativo: true,
      grupos: [],
    },
  ],
};

describe('catalogoParaGogem (R3)', () => {
  it('monta o envelope que o totem lê', () => {
    const r = catalogoParaGogem(base as any, { corPrimaria: '#fff' }, 42);
    expect(r.versao).toBe(42);
    expect(r.aparencia).toEqual({ corPrimaria: '#fff' });
    expect(Object.keys(r.snapshot)).toEqual(['categorias', 'produtos']);
  });

  it('converte preço para CENTAVOS inteiros (sem float)', () => {
    const r = catalogoParaGogem(base as any, null, 1);
    expect(r.snapshot.produtos[0].precoCentavos).toBe(2990);
    expect(r.snapshot.produtos[0].grupos[0].opcoes[0].precoCentavosDelta).toBe(450);
  });

  it('leva o código PDV no externalRefs (é a chave da venda de volta)', () => {
    const r = catalogoParaGogem(base as any, null, 1);
    expect(r.snapshot.produtos[0].externalRefs).toEqual([
      { sistema: 'regem', codigo_pdv: '101' },
    ]);
    expect(r.snapshot.produtos[0].grupos[0].opcoes[0].externalRefs).toEqual([
      { sistema: 'regem', codigo_pdv: '9001' },
    ]);
    // Opção sem código PDV não inventa de-para.
    expect(r.snapshot.produtos[0].grupos[0].opcoes[1].externalRefs).toEqual([]);
  });

  it('produto SEM código PDV fica de fora (a venda seria recusada)', () => {
    const cat = {
      ...base,
      produtos: [...base.produtos, { ...base.produtos[0], id: 'p9', codigo: null }],
    };
    const r = catalogoParaGogem(cat as any, null, 1);
    expect(r.snapshot.produtos.map((p) => p.id)).not.toContain('p9');
  });

  it('inativo e fora do balcão ficam de fora', () => {
    const cat = {
      ...base,
      produtos: [
        { ...base.produtos[0], id: 'pi', ativo: false },
        { ...base.produtos[0], id: 'pb', disponivelBalcao: false },
      ],
    };
    const r = catalogoParaGogem(cat as any, null, 1);
    expect(r.snapshot.produtos).toHaveLength(0);
  });

  it('esgotado/canal pausado APARECE como indisponível (não some)', () => {
    const r = catalogoParaGogem(base as any, null, 1);
    const refri = r.snapshot.produtos.find((p) => p.id === 'p2');
    expect(refri).toBeDefined();
    expect(refri!.disponivel).toBe(false);
    expect(r.snapshot.produtos.find((p) => p.id === 'p1')!.disponivel).toBe(true);
  });

  it('max nulo vira o total de opções do grupo (o totem espera inteiro)', () => {
    const r = catalogoParaGogem(base as any, null, 1);
    expect(r.snapshot.produtos[0].grupos[0].max).toBe(2);
  });

  it('categoria inativa e categoria sem produto ficam de fora; ordem é respeitada', () => {
    const r = catalogoParaGogem(base as any, null, 1);
    expect(r.snapshot.categorias.map((c) => c.id)).toEqual(['c2', 'c1']);
  });

  // Pedido do dono (09/12/2026): as fotos dos adicionais e opções no totem, e a opção
  // pausada no Regem fora dele. O app do totem não lê a disponibilidade da opção — por
  // isso a opção fora de venda nem vai.
  it('a opção leva a foto do catálogo; sem foto, null', () => {
    const cat = {
      ...base,
      produtos: [
        {
          ...base.produtos[0],
          grupos: [
            {
              ...base.produtos[0].grupos[0],
              opcoes: [
                { ...base.produtos[0].grupos[0].opcoes[0], imagem: 'https://s/bacon.png', disponivel: true },
                { ...base.produtos[0].grupos[0].opcoes[1], imagem: null, disponivel: true },
              ],
            },
          ],
        },
      ],
    };
    const r = catalogoParaGogem(cat as any, null, 1);
    expect(r.snapshot.produtos[0].grupos[0].opcoes.map((o) => o.imagemUrl)).toEqual(['https://s/bacon.png', null]);
  });

  it('opção fora de venda fica de fora; grupo opcional que esvazia some; o produto segue à venda', () => {
    const cat = {
      ...base,
      produtos: [
        {
          ...base.produtos[0],
          grupos: [
            {
              ...base.produtos[0].grupos[0],
              opcoes: [
                { ...base.produtos[0].grupos[0].opcoes[0], disponivel: false },
                { ...base.produtos[0].grupos[0].opcoes[1], disponivel: true },
              ],
            },
            {
              id: 'g2', nome: 'Molhos', tipo: 'adicionar', min: 0, max: 2, obrigatorio: false, ordem: 1,
              opcoes: [{ id: 'o3', nome: 'Barbecue', precoDelta: '1', codigoPdv: '9003', ordem: 0, disponivel: false }],
            },
          ],
        },
      ],
    };
    const p = catalogoParaGogem(cat as any, null, 1).snapshot.produtos[0];
    expect(p.grupos.map((g) => g.id)).toEqual(['g1']);
    expect(p.grupos[0].opcoes.map((o) => o.id)).toEqual(['o2']);
    // `max` nulo conta só o que ficou à venda.
    expect(p.grupos[0].max).toBe(1);
    expect(p.disponivel).toBe(true);
  });

  it('etapa obrigatória sem opção à venda (ou abaixo do mínimo) deixa o produto indisponível', () => {
    const trio = (opcoes: any[], min = 0) => ({
      categorias: base.categorias,
      produtos: [
        {
          ...base.produtos[0],
          grupos: [{ id: 'gb', nome: 'Bebida do trio', tipo: 'escolha', min, max: 1, obrigatorio: true, ordem: 0, opcoes }],
        },
      ],
    });
    const coca = { id: 'oc', nome: 'Coca', precoDelta: '0', codigoPdv: '7001', ordem: 0 };
    const guarana = { id: 'og', nome: 'Guaraná', precoDelta: '0', codigoPdv: '7002', ordem: 1 };
    // Uma das duas pausada: ainda fecha.
    expect(catalogoParaGogem(trio([{ ...coca, disponivel: false }, guarana]) as any, null, 1).snapshot.produtos[0].disponivel).toBe(true);
    // As duas pausadas: não fecha.
    expect(
      catalogoParaGogem(trio([{ ...coca, disponivel: false }, { ...guarana, disponivel: false }]) as any, null, 1).snapshot.produtos[0]
        .disponivel,
    ).toBe(false);
    // Mínimo 2 com só uma à venda: não fecha.
    expect(catalogoParaGogem(trio([{ ...coca, disponivel: false }, guarana], 2) as any, null, 1).snapshot.produtos[0].disponivel).toBe(false);
  });

  // Pergunta do dono (26/12/2026): o combo de 4 sanduíches com 3 opções, que deixa repetir, saía "Esgotado" no totem.
  it('a etapa que deixa repetir: vai marcada, fecha com uma opção só e, sem máximo, usa o teto da venda', () => {
    const combo = (grupo: any) =>
      catalogoParaGogem(
        { categorias: base.categorias, produtos: [{ ...base.produtos[0], grupos: [{ id: 'gs', nome: 'Sanduíches', tipo: 'escolha', min: 4, max: 4, obrigatorio: true, ordem: 0, ...grupo }] }] } as any,
        null,
        1,
      ).snapshot.produtos[0];
    const tres = [1, 2, 3].map((n) => ({ id: `s${n}`, nome: `Sanduíche ${n}`, precoDelta: '0', codigoPdv: `80${n}`, ordem: n }));
    const comRepeticao = combo({ regra: 'varias_com_repeticao', opcoes: tres });
    expect(comRepeticao).toMatchObject({ disponivel: true, grupos: [{ permiteRepetir: true, min: 4, max: 4 }] });
    expect(combo({ regra: 'varias_com_repeticao', opcoes: tres.slice(0, 1) }).disponivel).toBe(true);
    // Sem repetição, 3 opções não fecham 4 escolhas; o catálogo antigo (sem a regra) vale como sem repetição.
    for (const regra of ['varias_sem_repeticao', undefined])
      expect(combo({ regra, opcoes: tres })).toMatchObject({ disponivel: false, grupos: [{ permiteRepetir: false }] });
    // Sem máximo: com repetição, o teto da venda; sem ela, o número de opções.
    expect(combo({ regra: 'varias_com_repeticao', max: null, opcoes: tres }).grupos[0].max).toBe(99);
    expect(combo({ regra: 'varias_sem_repeticao', min: 0, max: null, opcoes: tres }).grupos[0].max).toBe(3);
  });

  it('catálogo de versão anterior (sem `imagem` e `disponivel` na opção): tudo como antes', () => {
    const p = catalogoParaGogem(base as any, null, 1).snapshot.produtos[0];
    expect(p.grupos[0].opcoes.map((o) => [o.id, o.imagemUrl])).toEqual([
      ['o1', null],
      ['o2', null],
    ]);
    expect(p.disponivel).toBe(true);
  });

  it('aguenta catálogo vazio sem quebrar', () => {
    const r = catalogoParaGogem({ categorias: [], produtos: [] }, null, 0);
    expect(r.snapshot).toEqual({ categorias: [], produtos: [] });
  });
});
