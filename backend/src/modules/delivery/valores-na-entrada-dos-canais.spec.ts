/* eslint-disable @typescript-eslint/no-explicit-any */
import { adaptarCardapioWeb, adaptarIfood, adaptarAnotaAi } from './adapters';

// Auditoria de Integrações, rodada 1 (28/11/2026): o que o canal cobrou tem de ser o que entra no pedido, na comanda e no caixa.
// A comanda e o caixa somam quantidade × unitário de cada linha (`venderExterno`), então o teste confere essa soma em centavos.
const centavosDaVenda = (itens: { quantidade: number; precoUnitario: number }[]) =>
  itens.reduce((s, i) => s + Math.round((Number(i.quantidade) || 1) * Number(i.precoUnitario) * 100), 0);

describe('INT-R1-01 — Cardápio Web: a linha com os adicionais entra inteira', () => {
  it('dois hambúrgueres de R$ 12,90 com adicionais (linha R$ 103,80) entram por R$ 103,80, não pelo preço-base', () => {
    const r = adaptarCardapioWeb({
      id: 1, order_type: 'delivery', total: 103.8,
      items: [{ item_id: 9, name: 'Hamburguer', quantity: 2, unit_price: 12.9, total_price: 103.8, options: [{ item_id: 5, name: 'Bacon', quantity: 2, unit_price: 6 }] }],
    });
    expect(centavosDaVenda(r.itens)).toBe(10380);
  });

  it('o exemplo oficial da API fecha: Hamburguer 28,90 + combo 137,90 = 166,80 nos itens', () => {
    const r = adaptarCardapioWeb({
      id: 7637461, order_type: 'delivery', total: 181.3,
      items: [
        { item_id: 208907, name: 'Hamburguer', quantity: 1, unit_price: 12.9, total_price: 28.9, kind: 'regular_item', options: [] },
        { item_id: 208909, name: 'Hamburguer + Pizza', quantity: 1, unit_price: 0, total_price: 137.9, kind: 'combo', options: [] },
      ],
    });
    expect(centavosDaVenda(r.itens)).toBe(16680);
    expect(centavosDaVenda(r.itens)).toBe(Math.round(r.valorBruto! * 100));
  });

  it('linha que não divide pela quantidade não perde o centavo (R$ 100,00 em 3 unidades)', () => {
    const r = adaptarCardapioWeb({ id: 2, items: [{ name: 'Marmita', quantity: 3, unit_price: 30, total_price: 100 }], total: 100 });
    expect(centavosDaVenda(r.itens)).toBe(10000);
  });

  it('os outros canais que dividem a linha também guardam o resto', () => {
    const ifood = adaptarIfood({ id: 'o', items: [{ name: 'X', quantity: 3, unitPrice: 30, totalPrice: 100 }], total: { orderAmount: 100 } });
    const anota = adaptarAnotaAi({ info: { _id: 'a', items: [{ name: 'X', quantity: 3, price: 30, total: 100 }], total: 100 } });
    expect([centavosDaVenda(ifood.itens), centavosDaVenda(anota.itens)]).toEqual([10000, 10000]);
  });

  it('controle: sem o total da linha, vale o preço-base (como antes)', () => {
    const r = adaptarCardapioWeb({ id: 3, items: [{ name: 'Refri', quantity: 2, unit_price: 6.5 }], total: 13 });
    expect(r.itens[0].precoUnitario).toBe(6.5);
  });
});
