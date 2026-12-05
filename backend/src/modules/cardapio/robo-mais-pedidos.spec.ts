import { comMaisPedidos, maisPedidosDoMenu, MAIS_PEDIDOS_MINIMO } from './robo-mais-pedidos';

// Os mais pedidos da loja para o atendente (o dono, 03/12/2026 — a 11ª rodada da avaliação, B4: "o mais pedido da casa" sem fonte).
describe('os mais pedidos para o atendente', () => {
  const menu = {
    produtos: [
      { id: 'a', nome: 'X-Bacon' },
      { id: 'b', nome: 'Trio X-Bacon' },
      { id: 'c', nome: 'X-Salada', esgotado: true },
      { id: 'd', nome: 'Batata frita' },
      { id: 'e', nome: 'Coca-Cola' },
    ],
  };

  it('os três que mais saíram, do primeiro ao terceiro, pelos nomes do cardápio de agora', () => {
    const vendidos = [
      { produtoId: 'd', qtd: 12 },
      { produtoId: 'a', qtd: 40 },
      { produtoId: 'e', qtd: 9 },
      { produtoId: 'b', qtd: 25 },
    ];
    expect(maisPedidosDoMenu(menu, vendidos)).toEqual(['X-Bacon', 'Trio X-Bacon', 'Batata frita']);
  });

  it('o esgotado e o que saiu do cardápio ficam de fora (o próximo entra no lugar)', () => {
    const vendidos = [
      { produtoId: 'c', qtd: 50 }, // esgotado
      { produtoId: 'zz', qtd: 45 }, // não está mais no cardápio
      { produtoId: 'a', qtd: 30 },
      { produtoId: 'e', qtd: 20 },
    ];
    expect(maisPedidosDoMenu(menu, vendidos)).toEqual(['X-Bacon', 'Coca-Cola']);
  });

  it(`com menos de ${MAIS_PEDIDOS_MINIMO} vendidos no período, não entra — loja sem venda = lista vazia`, () => {
    expect(maisPedidosDoMenu(menu, [{ produtoId: 'a', qtd: MAIS_PEDIDOS_MINIMO }, { produtoId: 'b', qtd: MAIS_PEDIDOS_MINIMO - 1 }])).toEqual(['X-Bacon']);
    expect(maisPedidosDoMenu(menu, [])).toEqual([]);
    expect(maisPedidosDoMenu(null, [{ produtoId: 'a', qtd: 99 }])).toEqual([]);
    expect(maisPedidosDoMenu(menu, null as any)).toEqual([]);
  });

  it('o campo só vai na resposta da busca quando há o dado', () => {
    expect(comMaisPedidos({ busca: 'x' }, [])).toEqual({ busca: 'x' });
    expect(comMaisPedidos({ busca: 'x' }, ['X-Bacon'])).toEqual({ busca: 'x', maisPedidos: { periodo: 'últimos 30 dias', produtos: ['X-Bacon'] } });
  });
});
