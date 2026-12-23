/**
 * O "Finalizar" com pedidos MARCADOS no Painel do Delivery (ERR-1886, 22/12/2026 — o gerente, no servidor da loja, não
 * conseguia finalizar o pedido em rota sem o código do cliente: com o pedido marcado na caixinha, o botão vira
 * "FINALIZAR (1)" e o lote só avisava "finalize um a um", sem abrir o diálogo do código; só o presidente conseguia).
 *
 * A regra do lote:
 *  - em rota com o código pedido (`pedeOCodigo`) e quem finaliza não é o presidente → NÃO entra no lote: sai um a um pelo
 *    diálogo do código (o código do cliente, ou a senha de um gerente — o servidor confere, `entregue-sem-codigo`);
 *  - o resto entra no lote (o pago conclui; o a receber abre a conferência, um por vez);
 *  - o diálogo do código do PRIMEIRO abre já, quando nada do lote abre a conferência (dois diálogos ao mesmo tempo, não); os
 *    outros que pedem o código continuam marcados, e o próximo "Finalizar" abre o seguinte.
 */

export type PedidoDoFinalizar = { id: string; status: string; pago?: boolean };

export type PlanoDoFinalizar<P extends PedidoDoFinalizar> = {
  /** Finalizam no lote: os pagos concluem; os a receber abrem a conferência. */
  noLote: P[];
  /** Em rota e pedem o código do cliente: um a um, pelo diálogo do código. Continuam marcados até sair. */
  pedemCodigo: P[];
  /** O diálogo do código que abre agora (o primeiro dos que pedem), ou nenhum. */
  abrirCodigo: P | null;
};

/** O que o "Finalizar" faz com os pedidos marcados. Só os em rota ou entregues contam (os outros nem finalizam). */
export function planoDoFinalizar<P extends PedidoDoFinalizar>(
  marcados: P[],
  nivel: string | null,
  pedeOCodigo: (p: P) => boolean,
): PlanoDoFinalizar<P> {
  const finalizaveis = marcados.filter((p) => p.status === 'despachado' || p.status === 'entregue');
  // Só o presidente finaliza o pedido em rota sem o código (07/12/2026); o servidor confere de novo.
  const pedemCodigo = nivel === 'presidente' ? [] : finalizaveis.filter((p) => p.status === 'despachado' && pedeOCodigo(p));
  const noLote = finalizaveis.filter((p) => !pedemCodigo.includes(p));
  const abreConferencia = noLote.some((p) => !p.pago);
  return { noLote, pedemCodigo, abrirCodigo: pedemCodigo.length && !abreConferencia ? pedemCodigo[0] : null };
}

/** O aviso do lote sobre os que pedem o código (vazio = nada a dizer). */
export function avisoDosQuePedemCodigo(plano: PlanoDoFinalizar<PedidoDoFinalizar & { displayId?: string | null }>): string {
  const n = plano.pedemCodigo.length;
  if (!n) return '';
  if (plano.abrirCodigo) {
    if (n === 1) return '';
    const num = String(plano.abrirCodigo.displayId ?? '').trim();
    return `Abri o código do pedido${num ? ` ${num}` : ''}. Os outros ${n - 1} pedido(s) em rota que pedem o código continuam marcados: toque em Finalizar para o próximo.`;
  }
  return `${n} pedido(s) em rota pedem o código do cliente e continuam marcados: depois da conferência, toque em Finalizar para abrir o código de cada um.`;
}

/** A seleção sem estes pedidos (o mesmo conjunto quando nenhum estava marcado). */
export function semOsMarcados(marcados: Set<string>, ids: string[]): Set<string> {
  if (!ids.some((id) => marcados.has(id))) return marcados;
  const n = new Set(marcados);
  for (const id of ids) n.delete(id);
  return n;
}
