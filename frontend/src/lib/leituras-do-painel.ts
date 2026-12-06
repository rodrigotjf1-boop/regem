/* eslint-disable @typescript-eslint/no-explicit-any */
// AS LEITURAS DO PAINEL DO DELIVERY (auditoria de Desempenho R1, DES-R1-10 e DES-R1-12).
//
//  • DES-R1-10 — o caso novo do Atendimento (`atendimento:novo`, aberto pelo robô) relia as OITO leituras do painel
//    (pedidos, ajustes, caixa, entregadores, atendimentos, cardápio, ajuste do entregador e fila): 20 casos = 160 chamadas.
//    O evento só muda a fila de atendimento — agora relê só ela. A reconciliação completa continua ao abrir o painel, a cada
//    15 s, no botão de atualizar e depois de cada ação.
//  • DES-R1-12 — o ajuste do entregador (o "lote por entregador" do topo) era lido a cada 15 s por TODOS, e o servidor recusa
//    quem não é presidente nem gerente (`entregador.controller.ts`, GET e POST `pagamento/config`: `@Roles('presidente',
//    'gerente')`): no caixa, 240 recusas por hora. Agora a tela e a leitura usam a MESMA regra (`veLoteDoEntregador`).
//
// Sem React: a página chama `lerPainel(api, leiturasDoPainel(categoria), …)`; o `check:desempenho-delivery` conta as
// chamadas com uma API falsa.

export type LeituraDoPainel =
  | 'pedidos'
  | 'config'
  | 'caixa'
  | 'entregadores'
  | 'atendimentos'
  | 'cardapio'
  | 'configEntregador'
  | 'fila';

/** As leituras na ordem de sempre. */
export const TODAS_AS_LEITURAS: readonly LeituraDoPainel[] = [
  'pedidos',
  'config',
  'caixa',
  'entregadores',
  'atendimentos',
  'cardapio',
  'configEntregador',
  'fila',
];

/**
 * O "lote por entregador" do topo do painel (o ajuste de pagamento do entregador): só presidente e gerente — os mesmos que o
 * servidor deixa ler e gravar. Para os outros a leitura era sempre recusada e o controle nunca aparecia (o painel só o mostra
 * com a leitura feita); a supervisão também era recusada. A tela e a leitura periódica usam esta regra.
 */
export function veLoteDoEntregador(categoria: string | null | undefined): boolean {
  return categoria === 'presidente' || categoria === 'gerente';
}

/** A reconciliação completa do painel: tudo o que esta pessoa usa. */
export function leiturasDoPainel(categoria: string | null | undefined): LeituraDoPainel[] {
  return TODAS_AS_LEITURAS.filter((l) => l !== 'configEntregador' || veLoteDoEntregador(categoria));
}

/** O que cada evento do tempo real pode mudar no painel. */
export const LEITURAS_DO_EVENTO: Readonly<Record<'atendimento:novo', readonly LeituraDoPainel[]>> = {
  // O caso aberto pelo robô: só a fila de atendimento (o 🔔 com a contagem e os urgentes).
  'atendimento:novo': ['atendimentos'],
};

/** O que o painel usa da API (o `api` de `lib/api.ts` cumpre). */
export type ApiDoPainel = {
  deliveryPedidos: () => Promise<any>;
  deliveryConfig: () => Promise<any>;
  caixaAberta: (tipo: string) => Promise<any>;
  entregadoresDelivery: () => Promise<any>;
  atendimentos: () => Promise<any>;
  cardapioConfig: () => Promise<any>;
  entregadorPagamentoConfig: () => Promise<any>;
  filaEntregadores: () => Promise<any>;
};

export type ResultadoDoPainel = Partial<Record<LeituraDoPainel, any>>;

/**
 * Faz as leituras pedidas ao mesmo tempo, com as MESMAS reservas de antes: a falha de uma não derruba as outras (o ajuste
 * fica o da tela, o caixa e o cardápio ficam vazios, as listas vazias), menos a dos pedidos — essa derruba a leitura inteira e
 * o painel mostra o erro. Só as pedidas aparecem no resultado.
 */
export async function lerPainel(
  api: ApiDoPainel,
  leituras: readonly LeituraDoPainel[],
  configAnterior: any,
): Promise<ResultadoDoPainel> {
  const ler: Record<LeituraDoPainel, () => Promise<any>> = {
    pedidos: () => api.deliveryPedidos(),
    config: () => api.deliveryConfig().catch(() => configAnterior),
    caixa: () => api.caixaAberta('delivery').catch(() => null),
    entregadores: () => api.entregadoresDelivery().catch(() => []),
    atendimentos: () => api.atendimentos().catch(() => []),
    cardapio: () => api.cardapioConfig().catch(() => null),
    configEntregador: () => api.entregadorPagamentoConfig().catch(() => null),
    fila: () => api.filaEntregadores().catch(() => null),
  };
  const pedidas = TODAS_AS_LEITURAS.filter((l) => leituras.includes(l));
  const valores = await Promise.all(pedidas.map((l) => ler[l]()));
  const r: ResultadoDoPainel = {};
  pedidas.forEach((l, i) => {
    r[l] = valores[i];
  });
  return r;
}
