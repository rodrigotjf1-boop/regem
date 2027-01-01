// CLIENTE DO CARTÃO "ASSISTENTES DE IA" (`backend/src/modules/assistentes-de-ia`; mig 655). Só na nuvem. Os corpos levam só os campos que a porta
// lê, e o `npm run check:assistentes` compara.
import { api } from './api';
import { semFraseInterna } from './api-lucro';
import type { CartaoDosAssistentes, CorrigidoNoGoogle, DeixadoNoGoogle, ItemDaVitrine, ItemDoGoogle, PreviaNoGoogle } from './assistentes-de-ia';

const BASE = '/assistentes-de-ia';

async function pedir<T>(chamada: Promise<unknown>): Promise<T> {
  try {
    return (await chamada) as T;
  } catch (e) {
    throw semFraseInterna(e); // sem texto do servidor, a tela diz o que não deu
  }
}
const no = (id: string) => encodeURIComponent(id);

export const apiAssistentes = {
  cartao: async () => {
    const c = await pedir<CartaoDosAssistentes | null>(api.get(BASE));
    // Peça de uma tela que é de todos: a resposta fora do formato não chega à tela.
    if (!c || !Array.isArray(c.fatos) || !Array.isArray(c.cardapios) || !Array.isArray(c.pedidos) || !Array.isArray(c.chegou?.por)) throw new Error('A resposta veio incompleta.');
    return c;
  },
  /** "Deixar os assistentes lerem o cardápio". Só o presidente. */
  mudar: (cardapioId: string, leem: boolean) => pedir<{ id: string; leem: boolean; mudou: boolean }>(api.patch(`${BASE}/cardapios/${no(cardapioId)}`, { leem })),
  /** O gerente pede que o presidente acerte um item da loja dele. */
  pedir: (item: ItemDaVitrine) => pedir<{ pedido: true; repetido: boolean }>(api.post(`${BASE}/pedidos`, { item })),
  responder: (id: string, situacao: 'feito' | 'agora_nao') => pedir<{ id: string; situacao: string }>(api.patch(`${BASE}/pedidos/${no(id)}`, { situacao })),
  /** O antes e o depois de uma correção no Google, lidos agora. Nada muda. */
  previa: (unidadeId: string, item: ItemDoGoogle) => pedir<PreviaNoGoogle>(api.post(`${BASE}/google/previa`, { unidadeId, item })),
  /** Uma correção, com o PIN. A mesma `chave`, mandada de novo, devolve o que a primeira fez. */
  corrigir: (c: { chave: string; unidadeId: string; item: ItemDoGoogle; marca: string; pin: string }) => pedir<CorrigidoNoGoogle>(api.post(`${BASE}/google/corrigir`, c)),
  /** A diferença que é de propósito sai da conta, enquanto os dois lados forem os desta `marca`. Nada muda no Google nem no cadastro. */
  deixarAssim: (unidadeId: string, item: ItemDoGoogle, marca: string) => pedir<DeixadoNoGoogle>(api.post(`${BASE}/google/deixar`, { unidadeId, item, deixar: true, marca })),
  voltarAComparar: (unidadeId: string, item: ItemDoGoogle) => pedir<DeixadoNoGoogle>(api.post(`${BASE}/google/deixar`, { unidadeId, item, deixar: false })),
};
