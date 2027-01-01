// CLIENTE DO CARTÃO "ASSISTENTES DE IA" (`backend/src/modules/assistentes-de-ia`; mig 655). Só na nuvem. Os corpos levam só os campos que a porta
// lê, e o `npm run check:assistentes` compara.
import { api } from './api';
import { semFraseInterna } from './api-lucro';
import type { CartaoDosAssistentes, ItemDaVitrine } from './assistentes-de-ia';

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
};
