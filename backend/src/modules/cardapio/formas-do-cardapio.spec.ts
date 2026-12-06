import { cardapioTemPix, ehNomeDoPixMarcado, formasDoCardapio } from './formas-do-cardapio';

// A regra única das formas do cardápio (ERR-1468): a forma cadastrada do TIPO Pix é o Pix online na loja que cobra online.
describe('formasDoCardapio (ERR-1468)', () => {
  const daLojaReal = [
    { nome: 'Cartão de crédito', tipo: 'credito' },
    { nome: 'Cartão de débito', tipo: 'debito' },
    { nome: 'Dinheiro', tipo: 'dinheiro' },
    { nome: 'Pix', tipo: 'pix' },
    { nome: 'Voucher', tipo: 'vr' },
  ];

  it('a loja real (as 5 formas marcadas em 03/12) com gateway: o Pix do cadastro vira a chave do Pix online, no lugar dele', () => {
    expect(formasDoCardapio(daLojaReal, ['pix', 'entrega', 'vr', 'cartao'], true)).toEqual([
      'Cartão de crédito',
      'Cartão de débito',
      'Dinheiro',
      'pix',
      'Voucher',
    ]);
  });

  it('sem gateway, o Pix do cadastro fica com o nome (pagar na entrega, como era)', () => {
    expect(formasDoCardapio(daLojaReal, [], false)).toEqual(['Cartão de crédito', 'Cartão de débito', 'Dinheiro', 'Pix', 'Voucher']);
  });

  it('o tipo vale sem olhar maiúscula e espaço; duas formas do tipo Pix viram uma chave só', () => {
    expect(formasDoCardapio([{ nome: 'PIX', tipo: ' Pix ' }, { nome: 'Pix da maquininha', tipo: 'pix' }, { nome: 'Dinheiro', tipo: 'dinheiro' }], [], true)).toEqual([
      'pix',
      'Dinheiro',
    ]);
  });

  it('sem nenhuma marcada, a lista antiga: o Pix online só com gateway e o cartão online nunca (ERR-581, CAR-B-06)', () => {
    expect(formasDoCardapio([], ['pix', 'cartao', 'entrega'], true)).toEqual(['pix', 'entrega']);
    expect(formasDoCardapio([], ['pix', 'cartao', 'entrega'], false)).toEqual(['entrega']);
    expect(formasDoCardapio([], null, true)).toEqual([]);
    expect(formasDoCardapio([], ['pix', 7, 'entrega'], true)).toEqual(['pix', 'entrega']);
  });

  it('a marcada com o nome igual à chave segue a regra da chave (sem gateway, sai)', () => {
    expect(formasDoCardapio([{ nome: 'pix', tipo: 'outro' }, { nome: 'Dinheiro', tipo: 'dinheiro' }], [], false)).toEqual(['Dinheiro']);
  });

  it('cardapioTemPix: só lê os gateways quando a lista tem um Pix', () => {
    expect(cardapioTemPix(daLojaReal, [])).toBe(true);
    expect(cardapioTemPix([{ nome: 'Dinheiro', tipo: 'dinheiro' }], ['pix'])).toBe(false); // a marcada vence a lista antiga
    expect(cardapioTemPix([], ['entrega', 'pix'])).toBe(true);
    expect(cardapioTemPix([], ['entrega'])).toBe(false);
    expect(cardapioTemPix([], undefined)).toBe(false);
  });

  it('ehNomeDoPixMarcado: o nome do Pix do cadastro (a página aberta antes); a chave e as outras formas não', () => {
    expect(ehNomeDoPixMarcado('Pix', daLojaReal)).toBe(true);
    expect(ehNomeDoPixMarcado(' pix ', [{ nome: 'PIX', tipo: 'pix' }])).toBe(false); // " pix " já é a chave
    expect(ehNomeDoPixMarcado('PIX', daLojaReal)).toBe(true);
    expect(ehNomeDoPixMarcado('pix', daLojaReal)).toBe(false);
    expect(ehNomeDoPixMarcado('Dinheiro', daLojaReal)).toBe(false);
    expect(ehNomeDoPixMarcado('Pix', [{ nome: 'Pix', tipo: 'outro' }])).toBe(false);
    expect(ehNomeDoPixMarcado(undefined, daLojaReal)).toBe(false);
  });
});
