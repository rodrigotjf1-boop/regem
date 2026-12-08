'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { getToken, getCategoria } from '@/lib/api';
import { Shell } from '@/components/app-shell/shell';
import { Partes } from '@/components/ui/partes';
import { RelatorioPedidos } from '@/components/delivery/relatorio-pedidos';
import { RelatorioPorEntregador } from '@/components/delivery/relatorio-por-entregador';

// DELIVERY › RELATÓRIOS DE ENTREGA (AE-15, protótipo `regem-acerto-entregador.html`): entra no menu e tem duas partes —
// "Pedidos" (os pedidos do dia e do turno, com os filtros, a soma por forma e a reimpressão) e "Por entregador" (as entregas,
// o tempo e os ganhos de cada entregador, a de antes). Quem vê é quem já via: a permissão `delivery` das duas rotas.

type Parte = 'pedidos' | 'entregador';
const PARTES: { key: Parte; label: string }[] = [
  { key: 'pedidos', label: 'Pedidos' },
  { key: 'entregador', label: 'Por entregador' },
];

export default function RelatoriosEntregaPage() {
  const router = useRouter();
  const [parte, setParte] = useState<Parte>('pedidos');

  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    const cat = getCategoria();
    if (!['presidente', 'gerente', 'supervisao', 'execucao'].includes(cat ?? '')) {
      router.replace('/painel');
    }
  }, [router]);

  return (
    <Shell title="Relatórios de entrega" eyebrow="Delivery">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <Partes partes={PARTES} ativa={parte} aoEscolher={setParte} rotulo="Partes do relatório" />

        {parte === 'pedidos' ? <RelatorioPedidos /> : <RelatorioPorEntregador />}

        <div>
          <Link href="/delivery" className="text-sm font-semibold text-primary hover:underline">
            ← Voltar ao painel de delivery
          </Link>
        </div>
      </div>
    </Shell>
  );
}
