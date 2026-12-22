import { AsyncLocalStorage } from 'node:async_hooks';

// QUEM ESTÁ PEDINDO À PORTA DE OUTRO PRODUTO (fase 3 dos agentes): o cliente de cada porta (o DMS Graph, o Orzuni) atende o
// agente e também a pessoa na tela e as rotinas do Regem. A recusa só é do agente quando o pedido nasceu dentro de uma ação
// dele — e isso só quem abriu a ação sabe. Ele abre o contexto aqui, e o `fetch` da porta avisa quem estiver com ele aberto.
// O contexto é do FLUXO que o abriu (AsyncLocalStorage): dois pedidos ao mesmo tempo não se enxergam. Fora dele, nada conta.

/** A porta respondeu, e a resposta foi NÃO: sem permissão, conflito ou pedido que não vale. (Fora do ar e limite são outra coisa.) */
export const STATUS_DE_RECUSA: ReadonlySet<number> = new Set([403, 409, 422]);

const agindo = new AsyncLocalStorage<() => void>();

/** Roda `fazer` como ação de um agente: cada recusa de outra porta, lá dentro, chama `aoRecusar` (que não pode lançar). */
export function comoAgente<T>(aoRecusar: () => void, fazer: () => Promise<T>): Promise<T> {
  return agindo.run(aoRecusar, fazer);
}

/** O `fetch` da porta de outro produto, avisando o agente que estiver agindo. A resposta passa intacta. */
export function contandoRecusas(buscar: typeof fetch): typeof fetch {
  return async (...pedido: Parameters<typeof fetch>) => {
    const r = await buscar(...pedido);
    if (STATUS_DE_RECUSA.has(r.status)) agindo.getStore()?.();
    return r;
  };
}
