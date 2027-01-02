import { bebidasDoItem, ehBebidaNaVia, levaBebidaNoNome } from './bebida-na-via';

describe('a bebida em negrito na via do delivery', () => {
  it.each([
    'SPRITE - LATA 350ML', '+ 2x Coca Cola - Lata', 'coca lata', 'Coca zero', 'Guaraná Antarctica - Lata 350ml', 'Guaraná Natural - Copo', 'Guaraviton Ginseng - 500ml',
    'Guaravita', 'Fanta Uva - Lata 350ml', 'Milk Shake 500ml OvoMaltine', 'Sucos de 500ml', 'Vitaminas 700ml', 'Água com gás', 'Água de coco', 'H2OH limão', 'Chá mate gelado',
    'Café expresso', 'Red Bull 250ml', 'Cerveja long neck', 'Caipirinha de limão', 'Refri Lata', 'Bebida', 'Suco de laranja com morango', 'Limonada suíça',
  ])('%s é bebida', (nome) => expect(ehBebidaNaVia(nome)).toBe(true));

  it.each([
    'Batata Frita - Grande', 'blend 150gr', 'Molho de maracujá', 'Frango na cerveja', 'Costela ao molho de coca cola', 'Bolo de café', 'Picanha', 'TRIO 01 + Batata + Refri Lata',
    'Numero 11', 'X-Salada', 'Maionese de alho', 'Chapado', 'Chaminé doce', 'Cacau', 'Pudim', '', null, undefined,
  ])('%s não é', (nome) => expect(ehBebidaNaVia(nome)).toBe(false));

  it('o lanche com a bebida no nome só quando ela vem junto, e nunca a do molho', () => {
    expect(levaBebidaNoNome('Dois Mr 02 (Duplo Cheddar) + Batata + Molho + 2 Refri Lata')).toBe(true);
    expect(levaBebidaNoNome('X-Burger com coca lata')).toBe(true);
    expect(levaBebidaNoNome('Costela com molho de coca cola')).toBe(false);
    expect(levaBebidaNoNome('Trio 01')).toBe(false);
  });

  it('no combo, só a linha da bebida; sem linha nenhuma, o nome', () => {
    expect(bebidasDoItem('Trio 01 + Batata + Refri Lata', [], ['+ SPRITE - LATA 350ML', '+ BATATA FRITA - GRANDE'])).toEqual({ nome: false, combo: [], escolhas: [true, false] });
    expect(bebidasDoItem('Trio 01 + Batata + Refri Lata', [], [])).toEqual({ nome: true, combo: [], escolhas: [] });
    expect(bebidasDoItem('Trio kids', ['1x Batata', '1x Guaravita'], ['sem gelo'])).toEqual({ nome: false, combo: [false, true], escolhas: [false] });
  });

  it('o sabor vai com a bebida, e o que se tira não', () => {
    expect(bebidasDoItem('Sucos de 500ml', [], ['+ Maracuja', 'sem açúcar'])).toEqual({ nome: true, combo: [], escolhas: [true, false] });
    expect(bebidasDoItem('X-Salada', [], ['+ Bacon', 'sem suco'])).toEqual({ nome: false, combo: [], escolhas: [false, false] });
  });
});
