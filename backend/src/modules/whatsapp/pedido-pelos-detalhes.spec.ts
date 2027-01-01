import { comoResponderPelosDetalhes, comoSeguirSemAchar, escolherPelosDetalhes, lerPistas, produtoConfere, produtosDitos, telefoneDito, valorConfere, valorDito } from './pedido-pelos-detalhes';

// O PEDIDO QUE O CLIENTE NÃO ACHA PELO NÚMERO (pedido do dono, 31/12/2026). A busca contra o Postgres está em `pedidos-do-robo-pg.spec.ts`.

describe('o que o cliente disse', () => {
  it('o valor, do jeito que ele escreve', () => {
    const lido = (v: unknown) => {
      const r = valorDito(v);
      return r && [r.centavos, r.comCentavos];
    };
    expect(lido('54,90')).toEqual([5490, true]);
    expect(lido('R$ 54.90')).toEqual([5490, true]);
    expect(lido('deu 54,9')).toEqual([5490, true]);
    expect(lido('uns 50 reais')).toEqual([5000, false]);
    expect(lido('1.234,50')).toEqual([123450, true]);
    expect(lido('1.234')).toEqual([123400, false]);
    for (const v of ['', null, undefined, 'não lembro', '0', '0,00']) expect(lido(v)).toBeNull();
  });

  it('os produtos, só com as palavras que dizem qual é', () => {
    expect(produtosDitos('um x-tudo e uma coca')).toEqual([['x', 'tudo'], ['coca']]);
    expect(produtosDitos('2x X-Bacon, batata média')).toEqual([['x', 'bacon'], ['batata', 'media']]);
    for (const v of ['', 'um lanche', 'o meu pedido', 'não lembro', null]) expect(produtosDitos(v)).toEqual(v === 'não lembro' ? [] : []);
  });

  it('o telefone que ele pôs: sem o DDD vale o da conversa; o próprio telefone da conversa não é novidade', () => {
    expect(telefoneDito('(21) 98765-0112', '21987650111')).toBe('21987650112');
    expect(telefoneDito('98765-0112', '21987650111')).toBe('21987650112');
    expect(telefoneDito('+55 21 98765-0111', '21987650111')).toBeNull();
    for (const v of ['', '1234', 'não lembro', null]) expect(telefoneDito(v, '21987650111')).toBeNull();
  });
});

describe('o que bate com o pedido', () => {
  it('o produto em qualquer formato de canal, nas escolhas também; a observação não conta', () => {
    const confere = (dito: string, itens: unknown) => produtoConfere(produtosDitos(dito), itens);
    for (const dito of ['x-tudo', 'xtudo', 'X TUDO', 'pizza e x-tudo', 'trio', 'refri', 'batatas']) expect([dito, confere(dito, [{ descricao: 'TRIO X-Tudo (batata grande, refrigerante lata)' }])]).toEqual([dito, true]);
    expect(confere('granola', [{ descricao: 'Açaí', complementosItens: [{ descricao: 'Granola' }] }])).toBe(true);
    expect(confere('bacon', [{ nome: 'Hambúrguer', complementos: ['Bacon extra'] }])).toBe(true);
    expect(confere('x-tudo', [{ descricao: 'X-Bacon', observacao: 'tem x-tudo?' }])).toBe(false);
    expect(confere('', [{ descricao: 'X-Bacon' }])).toBe(false);
    for (const itens of [null, undefined, 'x', 3, {}]) expect(confere('x-tudo', itens)).toBe(false);
  });

  it('o valor: o total ou o total sem a taxa; quem disse os centavos leu, quem não disse arredondou', () => {
    const p = { total: '61.90', taxaEntrega: '7.00' };
    const confere = (v: string) => valorConfere(valorDito(v), p);
    expect(['61,90', '54,90'].map(confere)).toEqual(['exato', 'exato']);
    expect(['62', '61', '55', '61,95'].map(confere)).toEqual(['perto', 'perto', 'perto', 'perto']);
    expect(['61,50', '63', '60', '7'].map(confere)).toEqual([null, null, null, null]);
    expect(valorConfere(null, p)).toBeNull();
  });
});

describe('qual é o pedido', () => {
  const pedido = (id: string, extra: Record<string, unknown> = {}) => ({
    id, clienteNome: 'Rafael Souza', clienteTelefone: '21900000001', clienteTelefone2: null, itens: [{ descricao: 'X-Tudo' }], total: '30.00', taxaEntrega: '0', status: 'confirmado',
    criadoEm: new Date('2026-12-31T00:00:00Z'), ...extra,
  });
  const escolher = (lista: any[], dito: Record<string, unknown>) => {
    const r = escolherPelosDetalhes(lista, lerPistas(dito, '21911111111'));
    return 'pedido' in r ? r.pedido.id : r.motivo;
  };
  const DISSE = { produto: 'x-tudo', valorTotal: '30,00' };

  it('dois iguais: o nome do perfil, depois o que ainda está em andamento, depois o que não foi cancelado; senão, não escolhe', () => {
    const outro = (extra: Record<string, unknown>) => pedido('b', { clienteNome: 'Carla', clienteTelefone: '21900000002', ...extra });
    expect(escolher([pedido('a'), outro({})], DISSE)).toBe('mais_de_um');
    expect(escolher([pedido('a'), outro({})], { ...DISSE, nomeDoPerfil: 'Carla L.' })).toBe('b');
    expect(escolher([pedido('a', { status: 'concluido' }), outro({})], DISSE)).toBe('b');
    expect(escolher([pedido('a', { status: 'cancelado' }), outro({ status: 'entregue' })], DISSE)).toBe('b');
  });

  it('o exato vence o arredondado', () => {
    expect(escolher([pedido('perto', { total: '30.05' }), pedido('exato')], DISSE)).toBe('exato');
    expect(escolher([pedido('perto', { total: '30.05' })], DISSE)).toBe('perto');
  });

  it('do telefone que ele disse, o mais novo — seja qual for o nome no pedido', () => {
    const lista = [pedido('velho'), pedido('novo', { criadoEm: new Date('2026-12-31T01:00:00Z'), clienteNome: 'Mãe do Rafael' })];
    expect(escolher(lista, { telefoneDoPedido: '21 90000-0001', produto: 'x-tudo', nome: 'Rafael' })).toBe('novo');
    expect(escolher(lista, { telefoneDoPedido: '21 90000-0001', nome: 'Rafael' })).toBe('nenhum');
    expect(escolher([pedido('no segundo', { clienteTelefone: null, clienteTelefone2: '21900000001' })], { telefoneDoPedido: '21900000001', valorTotal: '30' })).toBe('no segundo');
  });
});

describe('como o atendente segue', () => {
  const seguir = (dito: Record<string, unknown>, motivo?: 'mais_de_um') => comoSeguirSemAchar('o pedido', lerPistas(dito, '21911111111'), motivo);

  it('pergunta só o que falta, numa mensagem só; com o produto e o valor na mão, é com a equipe', () => {
    expect(seguir({})).toContain('Pergunte, numa mensagem só, em nome de quem o pedido foi feito, um produto que ele pediu e o valor total do pedido, e consulte');
    expect(seguir({ nome: 'Ana', valorTotal: '30' })).toContain('Pergunte, numa mensagem só, um produto que ele pediu, e consulte');
    expect(seguir({ produto: 'x-tudo', valorTotal: '30' })).toContain('Não peça mais nada: chame a equipe agora');
    expect(seguir({ produto: 'x-tudo', valorTotal: '30' }, 'mais_de_um')).toContain('Pergunte, numa mensagem só, em nome de quem o pedido foi feito, e consulte');
    expect(seguir({ produto: 'x-tudo', valorTotal: '30', nome: 'Ana' }, 'mais_de_um')).toContain('chame a equipe agora');
  });

  // C26 da rodada da .f107 (31/12/2026) e a conversa real de 27/12: "procurei pelo seu nome e não apareceu nenhum pedido", sem ter procurado.
  it('só o nome, só o telefone ou um detalhe sozinho não procura em outro telefone: o atendente não diz que procurou', () => {
    const NAO_DIGA = 'não diga que procurou pelo nome, pelo telefone ou pelo que ele contou, nem que não há pedido nesse nome';
    for (const dito of [{ nome: 'Ana' }, { telefoneDoPedido: '21922222222' }, { nome: 'Ana', valorTotal: '30' }, { produto: 'x-tudo' }]) expect(seguir(dito)).toContain(NAO_DIGA);
    // Procurou de verdade (o telefone e um detalhe; o produto e o valor), ou ele não contou nada: sem a frase.
    for (const dito of [{}, { telefoneDoPedido: '21922222222', produto: 'x-tudo' }, { produto: 'x-tudo', valorTotal: '30' }]) expect(seguir(dito)).not.toContain('não diga que procurou');
    expect(seguir({ nome: 'Ana' })).toContain('Se ele não souber, ou já tiver dito que não sabe, chame a equipe');
  });

  it('nunca diz se há um pedido com aqueles dados, e o achado não mostra nada além da situação', () => {
    for (const t of [seguir({}), seguir({ produto: 'x-tudo', valorTotal: '30' }), seguir({ produto: 'x-tudo', valorTotal: '30' }, 'mais_de_um')])
      expect(t).toContain('Não diga se existe ou não um pedido com esses dados');
    const achou = comoResponderPelosDetalhes('Nº 301', '31/12 20:10');
    expect(achou).toContain('o Nº 301, de 31/12 20:10');
    expect(achou).toContain('Não mande link, itens, endereço, valores, nome, telefone nem o entregador');
    expect(achou).toContain('Não prometa nem ofereça avisar'); // ERR-2175
  });
});
