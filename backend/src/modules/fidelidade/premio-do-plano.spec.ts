import { contaDoPremio, descricaoDoPremio, ehProdutoDeGraca, premioNestePedido, produtosDoPremio, tipoDoPremio, type LinhaDoPremio, type PremioDoPlano } from './premio-do-plano';

// O PRÊMIO DO PLANO DE FIDELIDADE (ERR-1977, 25/12/2026): o que ele dá, em palavras e em dinheiro. O caso do dono: 100% de desconto
// num dos trios marcados — o cliente lia "100% OFF em produtos selecionados" e a conta zerava TODOS os trios do pedido, com os
// adicionais. A mesma conta da tela do cardápio se confere em `npm run check:premio-do-plano` (frontend).

const trios: PremioDoPlano = { recompensaTipo: 'percentual_produtos', recompensaValor: '100', recompensaProdutos: ['t1', 't2', 't3'] };
const linha = (produtoId: string, precoUnitario: number, quantidade = 1, precoSemExtras?: number): LinhaDoPremio => ({ produtoId, precoUnitario, quantidade, precoSemExtras });

describe('o prêmio em palavras', () => {
  it('100% em produtos marcados: "1 trio à sua escolha, por nossa conta" — nunca "100% OFF em produtos selecionados"', () => {
    const nomes = ['TRIO 01', 'TRIO 02 BACON', 'Trio 10 — da casa'];
    expect(descricaoDoPremio(trios, nomes)).toBe('1 trio à sua escolha, por nossa conta');
    expect(descricaoDoPremio(trios, nomes, 'loja')).toBe('1 trio à escolha do cliente, por conta da loja');
  });

  it('um produto só: o nome dele; nomes sem a mesma palavra no começo: "produto"', () => {
    expect(descricaoDoPremio(trios, ['Trio X-Bacon'])).toBe('1 Trio X-Bacon, por nossa conta');
    expect(descricaoDoPremio(trios, ['X-Bacon', 'Trio X-Bacon'])).toBe('1 produto à sua escolha, por nossa conta');
    expect(descricaoDoPremio(trios, [])).toBe('1 produto à sua escolha, por nossa conta');
  });

  it('a palavra comum: com e sem acento, com número colado; fora da lista de tipos, "produto"', () => {
    expect(tipoDoPremio(['PORCAO de batata', 'Porção de aipim'])).toBe('porção');
    expect(tipoDoPremio(['Trio01', 'trio-02'])).toBe('trio');
    expect(tipoDoPremio(['Nova York', 'Nova Orleans'])).toBe('produto');
    expect(tipoDoPremio(['', 'Trio'])).toBe('produto');
  });

  it('abaixo de 100% é desconto: diz os produtos até três, senão "produtos selecionados"', () => {
    const metade = { ...trios, recompensaValor: 50 };
    expect(descricaoDoPremio(metade, ['Batata', 'Refri'])).toBe('50% de desconto em Batata e Refri');
    expect(descricaoDoPremio(metade, ['A', 'B', 'C', 'D'])).toBe('50% de desconto em produtos selecionados');
  });

  it('desconto no próximo pedido, em % e em reais (com vírgula); na hora de usar, sem o "no próximo pedido"', () => {
    const pct = descricaoDoPremio({ recompensaTipo: 'percentual_proximo', recompensaValor: '12.5' });
    const fixo = descricaoDoPremio({ recompensaTipo: 'valor_fixo', recompensaValor: '5' });
    expect([pct, fixo]).toEqual(['12,5% de desconto no próximo pedido', 'R$ 5,00 de desconto no próximo pedido']);
    expect([premioNestePedido(pct), premioNestePedido(fixo)]).toEqual(['12,5% de desconto', 'R$ 5,00 de desconto']);
    expect(premioNestePedido('1 trio à sua escolha, por nossa conta')).toBe('1 trio à sua escolha, por nossa conta');
  });
});

describe('o prêmio em dinheiro', () => {
  it('três trios no pedido: sai UM, o mais caro, uma unidade (antes, todos)', () => {
    const itens = [linha('t1', 30, 2), linha('x', 90), linha('t2', 35), linha('t3', 32)];
    expect(contaDoPremio(trios, itens, 217)).toEqual({ desconto: 35, linha: 2 });
  });

  it('os adicionais pagos continuam cobrados: o desconto é o preço do produto sem eles', () => {
    expect(contaDoPremio(trios, [linha('t1', 41.5, 1, 35)], 41.5)).toEqual({ desconto: 35, linha: 0 });
    // O mais caro pelo que o prêmio dá (sem os adicionais), não pelo total da linha.
    expect(contaDoPremio(trios, [linha('t1', 50, 1, 30), linha('t2', 35)], 85)).toEqual({ desconto: 35, linha: 1 });
    // A opção que BAIXA o preço ("sem batata, −R$ 3"): nunca desconta mais do que a linha custa.
    expect(contaDoPremio(trios, [linha('t1', 27, 1, 30)], 27)).toEqual({ desconto: 27, linha: 0 });
  });

  it('empate: o primeiro da lista; por peso, o que foi pedido quando é menos que uma unidade', () => {
    expect(contaDoPremio(trios, [linha('t1', 35), linha('t2', 35)], 70).linha).toBe(0);
    expect(contaDoPremio(trios, [linha('t1', 80, 0.5)], 40)).toEqual({ desconto: 40, linha: 0 });
    expect(contaDoPremio(trios, [linha('t1', 80, 1.5)], 120)).toEqual({ desconto: 80, linha: 0 });
  });

  it('nenhum marcado no pedido: nada a descontar', () => {
    expect(contaDoPremio(trios, [linha('x', 90)], 90)).toEqual({ desconto: 0, linha: null });
    expect(contaDoPremio(trios, [], 0)).toEqual({ desconto: 0, linha: null });
  });

  it('abaixo de 100% vale para todos os marcados, em todas as unidades, como antes', () => {
    const metade = { ...trios, recompensaValor: 50 };
    expect(contaDoPremio(metade, [linha('t1', 30, 2, 25), linha('t2', 35), linha('x', 90)], 185)).toEqual({ desconto: 47.5, linha: null });
  });

  it('PROMO-R1-39: a porcentagem em centavos, com um arredondamento só; o valor fixo nunca passa do pedido', () => {
    const pct = (v: number, base: number) => contaDoPremio({ recompensaTipo: 'percentual_proximo', recompensaValor: v }, [], base).desconto;
    expect([pct(10, 10.05), pct(10, 10.15), pct(0, 50), pct(150, 50)]).toEqual([1.01, 1.02, 0, 50]);
    const fixo = (v: number, base: number) => contaDoPremio({ recompensaTipo: 'valor_fixo', recompensaValor: v }, [], base).desconto;
    expect([fixo(5, 3.3), fixo(5, 30)]).toEqual([3.3, 5]);
  });

  it('o cadastro torto não derruba a conta: lista repetida, vazia ou que não é lista', () => {
    expect(produtosDoPremio({ ...trios, recompensaProdutos: ['t1', 't1', null, ''] })).toEqual(['t1']);
    expect(produtosDoPremio({ ...trios, recompensaProdutos: 'x' })).toEqual([]);
    expect(produtosDoPremio({ recompensaTipo: 'valor_fixo', recompensaProdutos: ['t1'] })).toEqual([]);
    expect(contaDoPremio({ ...trios, recompensaProdutos: null }, [linha('t1', 30)], 30)).toEqual({ desconto: 0, linha: null });
    expect([ehProdutoDeGraca(trios), ehProdutoDeGraca({ ...trios, recompensaValor: 99.9 }), ehProdutoDeGraca({ recompensaTipo: 'percentual_proximo', recompensaValor: 100 })]).toEqual([
      true,
      false,
      false,
    ]);
  });
});
