import { adaptarIfood, textoComplementos } from './adapters';

/* eslint-disable @typescript-eslint/no-explicit-any */

// INT-R1-74 (auditoria de Integrações d8e23ffe, 09/12/2026): o 3º nível do item do iFood — o combo → a opção "Hambúrguer" → as
// personalizações "Bem passado" e "2x Queijo extra" (com código PDV). O adaptador lia só `items[].options`: as personalizações
// sumiam do item gravado, do cartão da cozinha e da venda. Doc oficial: developer.ifood.com.br › Pedidos › Detalhes do pedido
// (o exemplo escreve `options[].customizations`; a tabela dos campos escreve `customization`).
const combo = (personalizacoes: Record<string, unknown>) => ({
  id: 'pedido-1',
  orderType: 'DELIVERY',
  items: [
    {
      id: 'item-1',
      externalCode: 'CB1',
      name: 'Combo da casa',
      quantity: 1,
      unitPrice: 25,
      optionsPrice: 7,
      totalPrice: 32,
      options: [
        {
          id: 'op-1',
          externalCode: 'HB1',
          name: 'Hambúrguer',
          groupName: 'Lanche',
          quantity: 1,
          unitPrice: 0,
          price: 0,
          ...personalizacoes,
        },
        { id: 'op-2', externalCode: 'BT1', name: 'Batata', groupName: 'Acompanhamento', quantity: 1, unitPrice: 0, price: 0 },
      ],
    },
  ],
  total: { subTotal: 32, deliveryFee: 0, orderAmount: 32 },
});
const personalizacoes = [
  { id: 'cu-1', name: 'Bem passado', groupName: 'Ponto da carne', type: 'CUSTOMIZATION', quantity: 1, unitPrice: 0, addition: 0, price: 0 },
  { id: 'cu-2', externalCode: 'QJ1', name: 'Queijo extra', groupName: 'Adicionais', type: 'CUSTOMIZATION', quantity: 2, unitPrice: 3.5, addition: 0, price: 7 },
];

describe('adaptarIfood — as personalizações dentro da opção (INT-R1-74)', () => {
  it.each([
    ['customizations (lista, o exemplo da doc)', { customizations: personalizacoes }],
    ['customization (lista, a tabela da doc)', { customization: personalizacoes }],
  ])('%s: entram no item, com o código, a quantidade e a opção de dentro', (_rotulo, campo) => {
    const [item] = adaptarIfood(combo(campo)).itens;
    expect(item.complementosItens).toEqual([
      { nome: 'Hambúrguer', codigo: 'HB1', quantidade: 1 },
      // Sem `externalCode`: informativo (mig 126), sem código — o `id` do iFood não é o código PDV.
      { nome: 'Bem passado', codigo: undefined, quantidade: 1, dentroDe: 'Hambúrguer' },
      { nome: 'Queijo extra', codigo: 'QJ1', quantidade: 2, dentroDe: 'Hambúrguer' },
      { nome: 'Batata', codigo: 'BT1', quantidade: 1 },
    ]);
    // A cozinha lê a qual opção cada uma pertence.
    expect(item.complementos).toBe('Hambúrguer (Bem passado, 2x Queijo extra) · Batata');
    // O preço da linha não soma duas vezes: é o `totalPrice` (R$ 32), como antes.
    expect(item.precoUnitario).toBe(32);
    expect(item.quantidade).toBe(1);
  });

  it('a personalização única como objeto (não lista) também entra', () => {
    const [item] = adaptarIfood(combo({ customization: personalizacoes[1] })).itens;
    expect(item.complementosItens?.map((c) => [c.nome, c.codigo, c.quantidade, c.dentroDe])).toEqual([
      ['Hambúrguer', 'HB1', 1, undefined],
      ['Queijo extra', 'QJ1', 2, 'Hambúrguer'],
      ['Batata', 'BT1', 1, undefined],
    ]);
  });

  it('sem personalização: o item é o de sempre', () => {
    const [item] = adaptarIfood(combo({})).itens;
    expect(item.complementosItens).toEqual([
      { nome: 'Hambúrguer', codigo: 'HB1', quantidade: 1 },
      { nome: 'Batata', codigo: 'BT1', quantidade: 1 },
    ]);
    expect(item.complementos).toBe('Hambúrguer · Batata');
    expect(item.precoUnitario).toBe(32);
  });

  it('personalização sem nome não entra (como a opção sem nome)', () => {
    const [item] = adaptarIfood(combo({ customizations: [{ id: 'x', quantity: 1 }] })).itens;
    expect(item.complementos).toBe('Hambúrguer · Batata');
  });
});

describe('textoComplementos — a escolha de dentro', () => {
  it('sem `dentroDe` (os outros canais): o texto de sempre', () => {
    expect(textoComplementos([{ nome: 'Batata', quantidade: 1 }, { nome: 'Bacon', quantidade: 2 }])).toBe('Batata · 2x Bacon');
    expect(textoComplementos([])).toBeUndefined();
  });
  it('a de dentro sem a opção logo antes: mostra a opção junto', () => {
    expect(textoComplementos([{ nome: 'Batata', quantidade: 1 }, { nome: 'Bem passado', quantidade: 1, dentroDe: 'Hambúrguer' }])).toBe(
      'Batata · Hambúrguer (Bem passado)',
    );
  });
  it('a opção repetida: cada uma com as suas', () => {
    expect(
      textoComplementos([
        { nome: 'Hambúrguer', quantidade: 1 },
        { nome: 'Bem passado', quantidade: 1, dentroDe: 'Hambúrguer' },
        { nome: 'Hambúrguer', quantidade: 1 },
        { nome: 'Mal passado', quantidade: 1, dentroDe: 'Hambúrguer' },
      ]),
    ).toBe('Hambúrguer (Bem passado) · Hambúrguer (Mal passado)');
  });
});
