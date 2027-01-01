'use client';

import Link from 'next/link';
import { PEDE_RELER, type Topo } from '@/lib/entregador-de-fora';
import { useEnvio as useEnvioComum, type DoDialogo } from '@/components/dados-da-loja/pecas';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { Falhou } from '@/components/financeiro/contas/leitura';
import type { PinAberto } from '@/components/financeiro/contas/pin';
import { buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

// AS PEÇAS DO ENTREGADOR DE FORA (protótipo `mockups/regem-entregador-de-fora.html`): o quadro da página, a faixa do topo das gavetas, o
// endereço de outra tela com cara de botão, o que está carregando e o envio dos diálogos.

export function Painel({ id, titulo, children, data }: { id: string; titulo: string; children: React.ReactNode; data?: string }) {
  return (
    <Card className="min-w-0 p-4" data-quadro={data}>
      <section aria-labelledby={id} className="space-y-3">
        <h2 id={id} className="break-words font-display text-base font-bold">
          {titulo}
        </h2>
        {children}
      </section>
    </Card>
  );
}

export const FaixaDoTopo = ({ topo }: { topo: Topo }) => (
  <Faixa tom={topo.tom} titulo={topo.titulo}>
    {topo.texto}
  </Faixa>
);

export const Ir = ({ para, principal = false, noPe = false, children }: { para: string; principal?: boolean; noPe?: boolean; children: React.ReactNode }) => (
  <Link href={para} className={cn(buttonVariants({ variant: principal ? 'default' : 'outline', size: noPe ? 'default' : 'sm' }), noPe && BOTAO_DO_PE)}>
    {children}
  </Link>
);

export const Lendo = ({ oQue, linhas = 5 }: { oQue: string; linhas?: number }) => (
  <div aria-busy="true">
    <p className="sr-only" role="status">
      {oQue}
    </p>
    <SkeletonList rows={linhas} />
  </div>
);
export const NaoLeu = ({ msg, tentar }: { msg: string; tentar: () => void }) => (
  <Card className="p-4">
    <Falhou msg={msg} tentar={tentar} />
  </Card>
);

/** O envio dos diálogos daqui: a recusa de quem viu a tela velha relê e fecha. Tentar de novo nunca repete o que já foi feito. */
export const useEnvio = (d: DoDialogo, p?: PinAberto) => useEnvioComum(d, p, PEDE_RELER);
export type { DoDialogo };
