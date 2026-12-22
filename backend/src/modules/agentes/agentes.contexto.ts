import { AsyncLocalStorage } from 'node:async_hooks';

// QUEM ESTÁ PEDINDO À PORTA DE OUTRO PRODUTO (fase 3 dos agentes): o cliente de cada porta (o DMS Graph, o Orzuni) atende o
// agente e também a pessoa na tela e as rotinas do Regem. A recusa só é do agente quando o pedido nasceu dentro de uma ação
// dele — e isso só quem abriu a ação sabe. Ele abre o contexto aqui, e o `fetch` da porta avisa quem estiver com ele aberto.
// O contexto é do FLUXO que o abriu (AsyncLocalStorage): dois pedidos ao mesmo tempo não se enxergam. Fora dele, nada conta.
//
// Fase 4 (quem pediu a quem): o contexto também diz QUAL agente age e para que loja, para o pedido a outro produto levar o
// ator e o rastro e ser contado ao hub (`AgentesService.pedirAOutro`).

/** A porta respondeu, e a resposta foi NÃO: sem permissão, conflito ou pedido que não vale. (Fora do ar e limite são outra coisa.) */
export const STATUS_DE_RECUSA: ReadonlySet<number> = new Set([403, 409, 422]);

/** Quem age agora: o agente, a empresa e a loja. */
export type AgenteAgindo = { agente: string; tenantId: string; unidadeId: string | null };

type Contexto = { aoRecusar: () => void; quem?: AgenteAgindo };

const agindo = new AsyncLocalStorage<Contexto>();

/**
 * Roda `fazer` como ação de um agente: cada recusa de outra porta, lá dentro, chama `aoRecusar` (que não pode lançar).
 * `quem`: o agente e a loja (fase 4), para o pedido a outro produto saber de quem é.
 */
export function comoAgente<T>(aoRecusar: () => void, fazer: () => Promise<T>, quem?: AgenteAgindo): Promise<T> {
  return agindo.run(quem ? { aoRecusar, quem } : { aoRecusar }, fazer);
}

/** O agente que está agindo neste fluxo, ou nulo (a pessoa na tela, uma rotina). */
export function agenteAgindo(): AgenteAgindo | null {
  return agindo.getStore()?.quem ?? null;
}

/** O `fetch` da porta de outro produto, avisando o agente que estiver agindo. A resposta passa intacta. */
export function contandoRecusas(buscar: typeof fetch): typeof fetch {
  return async (...pedido: Parameters<typeof fetch>) => {
    const r = await buscar(...pedido);
    if (STATUS_DE_RECUSA.has(r.status)) agindo.getStore()?.aoRecusar();
    return r;
  };
}
