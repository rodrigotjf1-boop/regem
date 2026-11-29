// O QUE O REGEM DIZ AO CARDÁPIO WEB EM CADA ETAPA DO PEDIDO (INT-R1-13, auditoria de Integrações, 28/11/2026).
//
// O vocabulário é o da documentação oficial (docs.cardapioweb.com › Pedidos):
//   ready     — "Pedido preparado": a cozinha terminou; o pedido NÃO está liberado para retirada nem saiu (confirmed → ready);
//   dispatch  — "Despachar pedido": libera a retirada (waiting_to_catch) ou a saída para entrega (released);
//   delivered — "Pedido entregue": só o delivery que já está released;
//   finalize  — "Finalizar pedido": estado final.
// Antes o Regem mandava `ready` no despacho (o pedido nunca chegava a "saiu para entrega" no Cardápio Web) e mandava
// `ready` na retirada pronta (o cliente não via "pronto para retirar"); o `delivered` de um pedido que lá ainda não estava
// released era recusado. A sequência sai daqui, numa função só, e o DeliveryService manda NA ORDEM.

export type AcaoCardapioWeb = 'confirm' | 'ready' | 'dispatch' | 'delivered' | 'finalize' | 'cancel';

/**
 * As ações a mandar, na ordem, quando o pedido do Cardápio Web sai de `anterior` e chega a `novo` no Regem.
 * `tipo` = 'retirada' (inclui consumo no local) ou entrega. Etapa que o Regem pulou (despacho direto de um pedido ainda
 * em produção) leva as ações que faltaram antes, porque o Cardápio Web só aceita a transição do estado vizinho.
 */
export function acoesDoCardapioWeb(tipo: string | null | undefined, anterior: string | null | undefined, novo: string): AcaoCardapioWeb[] {
  const retirada = tipo === 'retirada';
  const jaPronto = anterior === 'pronto';
  const jaSaiu = anterior === 'despachado' || anterior === 'entregue';
  if (retirada) {
    // Pronto na retirada = o cliente já pode buscar: preparado E liberado.
    if (novo === 'pronto') return ['ready', 'dispatch'];
    if (novo === 'concluido') return ['finalize'];
    return [];
  }
  if (novo === 'pronto') return ['ready'];
  if (novo === 'despachado') return jaPronto ? ['dispatch'] : ['ready', 'dispatch'];
  if (novo === 'concluido') {
    if (jaSaiu) return ['delivered'];
    return jaPronto ? ['dispatch', 'delivered'] : ['ready', 'dispatch', 'delivered'];
  }
  return [];
}
