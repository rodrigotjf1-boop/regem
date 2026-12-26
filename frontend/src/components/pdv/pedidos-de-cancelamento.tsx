'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { toast } from '@/lib/toast';
import { nomeDaVenda, usePedidosDeCancelamento } from '@/lib/pedidos-de-cancelamento';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

const brl = (n: unknown) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const quando = (d: string) => new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

/** Os pedidos em aberto no alto de Cupons: quem libera abre e responde; quem pediu vê que ainda espera. */
export function PedidosDeCancelamento({ responde, aoAbrir }: { responde: boolean; aoAbrir: (vendaId: string) => void }) {
  const { pedidos, erro, reler } = usePedidosDeCancelamento(true);
  if (!pedidos?.length && !erro) return null;
  return (
    <Card className="border-warn/50 p-4">
      <section aria-labelledby="pedidos-de-cancelamento" className="space-y-2">
        <h2 id="pedidos-de-cancelamento" className="font-display text-sm font-bold">
          Pedidos de cancelamento{pedidos?.length ? ` (${pedidos.length})` : ''}
        </h2>
        {erro && (
          <p className="flex flex-wrap items-center gap-2 text-sm text-destructive" role="alert">
            <span className="min-w-0 break-words">Não consegui ler os pedidos de cancelamento agora.</span>
            <Button type="button" variant="outline" size="sm" onClick={reler}>Tentar de novo</Button>
          </p>
        )}
        <ul className="space-y-2">
          {pedidos?.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border p-3 text-sm">
              <div className="min-w-0 flex-1 basis-60">
                <p className="font-medium">
                  {nomeDaVenda(p)} · <span className="font-mono">{brl(p.total)}</span>
                </p>
                <p className="break-words">{p.motivo ?? '—'}</p>
                <p className="text-xs text-muted-foreground">
                  {p.porNome ?? 'Alguém da equipe'} pediu · {quando(p.pedidoEm)}
                </p>
              </div>
              <Button type="button" size="sm" variant={responde ? 'default' : 'outline'} onClick={() => aoAbrir(p.id)}>
                {responde ? 'Ver e responder' : 'Esperando · ver'}
              </Button>
            </li>
          ))}
        </ul>
      </section>
    </Card>
  );
}

/**
 * No topo do app, para quem libera: quantos cancelamentos esperam resposta, e o aviso quando chega um novo. Sem isso, o pedido só
 * apareceria para quem abrisse Cupons.
 */
export function ChipDeCancelamentosPedidos() {
  const { pedidos } = usePedidosDeCancelamento(true, 60_000);
  const vistos = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!pedidos) return;
    const novos = vistos.current ? pedidos.filter((p) => !vistos.current!.has(p.id)) : [];
    vistos.current = new Set(pedidos.map((p) => p.id));
    if (novos.length === 1) toast.info(`${novos[0].porNome ?? 'Alguém da equipe'} pediu um cancelamento: ${nomeDaVenda(novos[0])}, ${brl(novos[0].total)}.`, 8000);
    else if (novos.length) toast.info(`${novos.length} cancelamentos de venda esperando a sua resposta.`, 8000);
  }, [pedidos]);
  const n = pedidos?.length ?? 0;
  if (!n) return null;
  return (
    <Link
      href="/cupons"
      aria-label={`${n} ${n === 1 ? 'cancelamento de venda pedido' : 'cancelamentos de venda pedidos'}: abrir Cupons`}
      className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-destructive/50 bg-destructive/10 px-3 text-sm font-semibold text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="font-mono">{n}</span> {n === 1 ? 'cancelamento pedido' : 'cancelamentos pedidos'}
    </Link>
  );
}
