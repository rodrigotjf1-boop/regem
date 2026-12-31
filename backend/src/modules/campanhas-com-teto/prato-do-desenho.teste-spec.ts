import { randomUUID } from 'node:crypto';
import type { PratoDoQuadro } from '../lucro-do-prato/quadro-do-lucro';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type DoPrato = {
  produtoId?: string; nome?: string; cheio?: number; preco?: number; ingredientes?: number; embalagem?: number; impostoETaxa?: number; vendeu?: number; semCusto?: boolean; linha?: Record<string, unknown>;
};

/** Um prato como o quadro do lucro o entrega, só com o que a proposta olha. O imposto e a taxa são 8% do preço, como no desenho. */
export function prato(o: DoPrato = {}): PratoDoQuadro {
  const { produtoId = randomUUID(), nome = 'Praça Duplo', cheio = 3480, preco = cheio, ingredientes = 1410, embalagem = 190, impostoETaxa = Math.round(preco * 0.08), vendeu = 300 } = o;
  const conta = { preco, custo: ingredientes, entrega: embalagem, taxa: impostoETaxa - 100, imposto: 100, sobra: preco - ingredientes - embalagem - impostoETaxa };
  return {
    id: produtoId, linha: { id: produtoId, produtoId, nome, ativo: true, noCardapio: true, lojaId: null, promocao: preco < cheio ? preco / 100 : null, ...o.linha }, campos: { balcao: cheio, cardapio: null, ifood: null, '99food': null },
    vendeu, onde: [{ lugar: 'balcao', preco: cheio, vendeu: 0 }, { lugar: 'cardapio', preco, vendeu }], lugares: o.semCusto ? [] : [{ lugar: 'cardapio', conta, vendeu, sobrou: conta.sobra * vendeu, partes: [] }],
  } as any;
}
