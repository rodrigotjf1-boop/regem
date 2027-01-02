'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { getToken } from '@/lib/api';
import { Shell } from '@/components/app-shell/shell';
import { RelatorioPedidos } from '@/components/delivery/relatorio-pedidos';

// DELIVERY › CUPONS (pedido do dono, 02/01/2027: "no delivery podíamos adicionar uma opção de cupons somente com os cupons do delivery
// para consultas e cancelamentos quando necessário"): os pedidos de ENTREGA do turno, de hoje ou de outro dia, com a busca, a
// reimpressão e o cancelamento na gaveta. Os do balcão e da retirada ficam em PDV · Balcão › Cupons. Quem vê é quem tem a permissão
// `delivery` (a da rota); cancelar pede a senha de quem libera.

export default function CuponsDoDeliveryPage() {
  const router = useRouter();
  useEffect(() => {
    if (!getToken()) router.replace('/entrar');
  }, [router]);

  return (
    <Shell title="Cupons" eyebrow="Delivery">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          Os pedidos de entrega, para consultar, reimprimir e cancelar. Os do balcão, da mesa, do totem e da retirada ficam em{' '}
          <Link href="/cupons" className="font-semibold text-primary hover:underline">
            PDV · Balcão › Cupons
          </Link>
          .
        </p>
        <RelatorioPedidos cupons />
      </div>
    </Shell>
  );
}
