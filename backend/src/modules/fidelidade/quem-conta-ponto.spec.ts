import { alvosDoPlano, contaNoPlano, contasDeFora, motivoDeFora, osDaquiJaContaram, produtosDosItens, regraDoPonto } from './quem-conta-ponto';

// A régua do plano da fidelidade e o motivo de um pedido ter ficado de fora (24/12/2026): o fechamento e a rotina pontuam por ela, e
// o atendente explica por ela ("cadê os meus pontos?").
const COMBO = '11111111-1111-4111-8111-111111111111';
const COCA = '22222222-2222-4222-8222-222222222222';
const COMBOS = 'cat-combos';
const BEBIDAS = 'cat-bebidas';
const pedidoCom = (produtos: string[], categorias: string[]) => ({ produtos: new Set(produtos), categorias: new Set(categorias) });

describe('quem conta ponto — a régua do plano', () => {
  it('qualquer pedido, a categoria (uma ou várias, com o campo antigo de reserva) e o produto', () => {
    const combo = pedidoCom([COMBO], [COMBOS]);
    const coca = pedidoCom([COCA], [BEBIDAS]);
    expect(contaNoPlano({ qualificadorTipo: 'qualquer' }, pedidoCom([], []))).toBe(true);
    const porCategoria = { qualificadorTipo: 'categoria', qualificadorIds: ['cat-trios', COMBOS], qualificadorId: 'cat-trios' };
    expect(contaNoPlano(porCategoria, combo)).toBe(true);
    expect(contaNoPlano(porCategoria, coca)).toBe(false);
    // O plano antigo, de um só.
    expect(contaNoPlano({ qualificadorTipo: 'categoria', qualificadorIds: [], qualificadorId: BEBIDAS }, coca)).toBe(true);
    expect(contaNoPlano({ qualificadorTipo: 'produto', qualificadorIds: [COMBO] }, combo)).toBe(true);
    expect(contaNoPlano({ qualificadorTipo: 'produto', qualificadorIds: [COMBO] }, coca)).toBe(false);
    // O plano por categoria sem nenhuma marcada não conta nada (nunca "tudo").
    expect(alvosDoPlano({ qualificadorTipo: 'categoria' })).toEqual([]);
    expect(contaNoPlano({ qualificadorTipo: 'categoria' }, combo)).toBe(false);
  });

  it('os produtos dos itens do pedido: sem repetir, e só o que é id de produto', () => {
    expect(produtosDosItens([{ produtoId: COMBO }, { produtoId: COMBO }, { produtoId: COCA }, { nome: 'Taxa' }, { produtoId: 'x-1' }, null])).toEqual([COMBO, COCA]);
    for (const nada of [null, undefined, 'x', {}, []]) expect(produtosDosItens(nada)).toEqual([]);
  });
});

describe('quem conta ponto — por que o pedido ficou de fora', () => {
  const inicio = new Date('2026-11-18T12:00:00-03:00');
  const plano = { qualificadorTipo: 'categoria', qualificadorIds: [COMBOS], criadoEm: inicio };
  const base = { canal: 'cardapio', status: 'entregue', criadoEm: new Date('2026-12-23T22:00:00-03:00'), pontoPerto: false };
  const combo = pedidoCom([COMBO], [COMBOS]);

  it('na ordem do fechamento: o canal, o cancelado, a data do plano, o item, o intervalo — e o que sobra não tem motivo', () => {
    expect(motivoDeFora({ ...base, canal: 'anotaai' }, [plano], combo)).toBe('outro_canal');
    expect(motivoDeFora({ ...base, status: 'cancelado' }, [plano], combo)).toBe('cancelado');
    expect(motivoDeFora({ ...base, criadoEm: new Date('2026-11-18T11:59:00-03:00') }, [plano], combo)).toBe('antes_do_plano');
    expect(motivoDeFora(base, [plano], pedidoCom([COCA], [BEBIDAS]))).toBe('sem_item');
    expect(motivoDeFora({ ...base, pontoPerto: true }, [plano], combo)).toBe('intervalo');
    expect(motivoDeFora(base, [plano], combo)).toBe('sem_motivo');
  });

  it('com dois planos, vale o que já existia no dia do pedido', () => {
    const novo = { qualificadorTipo: 'qualquer', criadoEm: new Date('2026-12-24T00:00:00-03:00') };
    // O plano "qualquer pedido" é de amanhã: hoje, a Coca sozinha não contava.
    expect(motivoDeFora(base, [plano, novo], pedidoCom([COCA], [BEBIDAS]))).toBe('sem_item');
  });

  it('em palavras, somado por motivo: o canal de fora pelo nome dele, e o intervalo com as horas da loja', () => {
    const lista = [
      { motivo: 'outro_canal' as const, canal: 'anotaai' },
      { motivo: 'outro_canal' as const, canal: 'anotaai' },
      { motivo: 'outro_canal' as const, canal: 'manual' },
      { motivo: 'outro_canal' as const, canal: 'totem' },
      { motivo: 'outro_canal' as const, canal: 'gogem' },
      { motivo: 'cancelado' as const, canal: 'cardapio' },
      { motivo: 'sem_item' as const, canal: 'cardapio' },
      { motivo: 'antes_do_plano' as const, canal: 'cardapio' },
      { motivo: 'intervalo' as const, canal: 'cardapio' },
      { motivo: 'sem_motivo' as const, canal: 'cardapio' },
    ];
    expect(contasDeFora(lista, 3)).toEqual({
      'feitos pelo Anota Aí (outro app)': 2,
      'lançados pela loja (telefone ou balcão)': 1,
      'feitos no totem da loja': 2,
      cancelados: 1,
      'sem item do plano': 1,
      'feitos antes de o plano começar': 1,
      'a menos de 3 h de outro que contou': 1,
      'sem motivo que o sistema conheça (passe à equipe)': 1,
    });
    expect(contasDeFora([], 3)).toEqual({});
  });

  it('só pedido de outro app ficou de fora: diz que os feitos aqui já contaram; com um daqui na lista, ou com ela cortada, não', () => {
    const deFora = [{ canal: 'anotaai' }, { canal: 'manual' }];
    expect(osDaquiJaContaram(deFora)).toContain('não há pedido feito aqui');
    expect(osDaquiJaContaram([...deFora, { canal: 'cardapio' }])).toBeNull();
    expect(osDaquiJaContaram(deFora, true)).toBeNull();
  });

  it('a regra em uma frase, com e sem os itens e o intervalo', () => {
    expect(regraDoPonto(['Combos', 'Trios'], 3)).toBe(
      'Conta o pedido feito neste cardápio ou aqui pelo WhatsApp, com item de Combos ou Trios, que não foi cancelado, com pelo menos 3 h entre um que conta e o outro.',
    );
    expect(regraDoPonto(null, 0)).toBe('Conta o pedido feito neste cardápio ou aqui pelo WhatsApp, que não foi cancelado.');
  });
});
