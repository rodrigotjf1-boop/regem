import { BadRequestException } from '@nestjs/common';
import { lerItensDaPerda } from './itens-da-perda';

// A lista da perda como a tela manda (perda parcial no cancelamento, dono, 28/10/2026). A conferência contra a venda
// (o item é dela? a quantidade cabe?) está em `kds-delivery-cancelamentos.spec.ts`, contra o Postgres.
describe('lerItensDaPerda', () => {
  const ID = '0b6f1d1e-2b7a-4c55-9d2a-7a3c9b1e0f11';

  it('ausente = a tela antiga (o servidor faz o de sempre); lista vazia = nada se perdeu', () => {
    expect(lerItensDaPerda(undefined)).toBeNull();
    expect(lerItensDaPerda(null)).toBeNull();
    expect(lerItensDaPerda([])).toEqual([]);
  });

  it('item e quantidade; sem quantidade, o item inteiro', () => {
    expect(lerItensDaPerda([{ comandaItemId: ID, quantidade: 2 }, { comandaItemId: ID.replace('0b', '1c') }])).toEqual([
      { comandaItemId: ID, quantidade: 2 },
      { comandaItemId: ID.replace('0b', '1c'), quantidade: null },
    ]);
  });

  it('formato errado = 400, com o motivo', () => {
    expect(() => lerItensDaPerda('tudo')).toThrow(BadRequestException);
    expect(() => lerItensDaPerda([{ comandaItemId: 'x' }])).toThrow(/sem identificação/);
    expect(() => lerItensDaPerda([{ comandaItemId: ID, quantidade: 0 }])).toThrow(/quantidade perdida/);
    expect(() => lerItensDaPerda([{ comandaItemId: ID, quantidade: 'muito' }])).toThrow(/quantidade perdida/);
    expect(() => lerItensDaPerda(Array.from({ length: 201 }, () => ({ comandaItemId: ID })))).toThrow(/grande demais/);
  });

  // As PARTES de um item (pedido do dono, 06/12/2026: "o trio: tem momentos que a perda é somente a batata").
  describe('as partes de um item', () => {
    const COMP = 'comp:7d2c4b8e-1f3a-4e9b-8c5d-2a6f0e1b3c4d';
    const COMBO = 'combo:5e1a2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b';

    it('as três formas da chave, com e sem quantidade; a chave chega em minúsculas', () => {
      expect(
        lerItensDaPerda([{ comandaItemId: ID, partes: [{ chave: 'base' }, { chave: COMP.toUpperCase().replace('COMP', 'comp'), quantidade: 1 }, { chave: COMBO }] }]),
      ).toEqual([
        {
          comandaItemId: ID,
          quantidade: null,
          partes: [
            { chave: 'base', quantidade: null },
            { chave: COMP, quantidade: 1 },
            { chave: COMBO, quantidade: null },
          ],
        },
      ]);
    });

    it('sem `partes`, o formato de antes (nada a mais no item)', () => {
      expect(lerItensDaPerda([{ comandaItemId: ID }])).toEqual([{ comandaItemId: ID, quantidade: null }]);
    });

    it('formato errado = 400, com o motivo', () => {
      const com = (partes: unknown, extra: Record<string, unknown> = {}) => () => lerItensDaPerda([{ comandaItemId: ID, partes, ...extra }]);
      expect(com([])).toThrow(/partes perdidas de um item vieram/);
      expect(com('base')).toThrow(/partes perdidas de um item vieram/);
      expect(com([{ chave: 'lanche' }])).toThrow(/parte da lista da perda veio sem identificação/);
      expect(com([{ chave: 'comp:x' }])).toThrow(/sem identificação/);
      expect(com([{ chave: 'base' }, { chave: 'BASE' }])).toThrow(/duas vezes/);
      expect(com([{ chave: 'base', quantidade: 0 }])).toThrow(/quantidade perdida de uma parte/);
      expect(com([{ chave: 'base', preco: 10 }])).toThrow(/campo que não existe: preco/);
      expect(com(['base'])).toThrow(/formato inválido/);
      expect(com([{ chave: 'base' }], { quantidade: 1 })).toThrow(/a quantidade e as partes/);
      expect(com(Array.from({ length: 51 }, () => ({ chave: 'base' })))).toThrow(/grande demais/);
    });
  });
});
