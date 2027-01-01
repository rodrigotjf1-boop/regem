'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { getToken, getCategoria } from '@/lib/api';
import { Shell } from '@/components/app-shell/shell';
import { Partes } from '@/components/ui/partes';
import { RelatorioPedidos } from '@/components/delivery/relatorio-pedidos';
import { PERFIS_DE_ENTREGA, RelatorioPorEntregador } from '@/components/delivery/relatorio-por-entregador';
import { QuantoCustaDeFora } from '@/components/entregador-de-fora/quanto-custa';
import { useDeForaLigado } from '@/components/entregador-de-fora/use-de-fora-ligado';

// DELIVERY › RELATÓRIOS DE ENTREGA (AE-15, protótipo `regem-acerto-entregador.html`): entra no menu e tem duas partes —
// "Pedidos" (os pedidos do dia e do turno, com os filtros, a soma por forma e a reimpressão) e "Por entregador" (as entregas,
// o tempo e os ganhos de cada entregador, a de antes). Quem vê é quem já via: a permissão `delivery` das duas rotas. As duas
// partes somam a loja em uso (o presidente com mais de uma loja pode somar todas) e só mostram R$ com "Ver valores em R$"
// (V48, a auditoria de Relatórios R1 e ERR-1622/1623). "De fora" (mig 656) só aparece com o entregador de fora ligado: quanto custa a
// entrega dele ao lado da do da casa.

type Parte = 'pedidos' | 'entregador' | 'defora';
const PARTES: { key: Parte; label: string }[] = [
  { key: 'pedidos', label: 'Pedidos' },
  { key: 'entregador', label: 'Por entregador' },
];
const COM_O_DE_FORA: typeof PARTES = [...PARTES, { key: 'defora', label: 'De fora' }];

export default function RelatoriosEntregaPage() {
  const router = useRouter();
  const [parte, setParte] = useState<Parte>('pedidos');
  const deFora = useDeForaLigado() === true;
  useEffect(() => {
    if (deFora && new URLSearchParams(window.location.search).get('parte') === 'defora') setParte('defora');
  }, [deFora]);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/entrar');
      return;
    }
    if (!PERFIS_DE_ENTREGA.includes(getCategoria() ?? '')) router.replace('/painel');
  }, [router]);

  return (
    <Shell title="Relatórios de entrega" eyebrow="Delivery">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <Partes partes={deFora ? COM_O_DE_FORA : PARTES} ativa={parte} aoEscolher={setParte} rotulo="Partes do relatório" />

        {parte === 'defora' ? <QuantoCustaDeFora /> : parte === 'pedidos' ? <RelatorioPedidos /> : <RelatorioPorEntregador />}

        <div>
          <Link href="/delivery" className="text-sm font-semibold text-primary hover:underline">
            ← Voltar ao painel de delivery
          </Link>
        </div>
      </div>
    </Shell>
  );
}
