'use client';

import Link from 'next/link';

/**
 * A venda é de um pedido de canal ainda em andamento: ela se cancela onde o pedido está — a retirada no balcão, a entrega no Painel do
 * Delivery —, que avisa o canal e devolve o cashback e os pontos do cliente. Aparece no lugar do "Cancelar venda" (o servidor recusa
 * por aqui).
 */
export function AvisoPedidoDelivery({ pedido }: { pedido: { rotulo: string; tipo?: string } }) {
  const retirada = pedido.tipo === 'retirada';
  return (
    <div role="note" className="space-y-2 rounded-lg border border-warn/60 bg-warn/10 p-3 text-sm text-foreground">
      <p>
        <b>Venda do pedido de {retirada ? 'retirada' : 'delivery'} {pedido.rotulo}</b>, que ainda está em andamento.
      </p>
      <p>
        Para cancelar, use <b>{retirada ? 'PDV · Balcão › Retirada / Encomendas' : 'Delivery › Painel'}</b> (botão{' '}
        <b>{retirada ? 'Cancelar' : 'CANCELAR'}</b>): lá o cancelamento avisa o canal e devolve o cashback e os pontos do cliente.
      </p>
      <Link
        href={retirada ? '/pdv/retirada' : '/delivery'}
        className="inline-flex min-h-9 items-center rounded-md border border-border bg-card px-3 text-sm font-semibold hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {retirada ? 'Abrir a Retirada' : 'Abrir o painel do delivery'}
      </Link>
    </div>
  );
}
