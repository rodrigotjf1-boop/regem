'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { lerCancelamentosDisponivel } from '@/lib/api-cancelamentos';
import type { Disponivel } from '@/lib/cancelamentos-para-contestar';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

const RELE_A_CADA_MS = 5 * 60_000;

/** O botão do topo do Atendimento, com quantos pedem alguém. Desligada, a parte não aparece; sem conseguir ler, ele diz, e não mostra zero. */
export function BotaoDosCancelamentos() {
  const [d, setD] = useState<Disponivel | null>(null);
  const [naoLeu, setNaoLeu] = useState(false);
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    let viva = true;
    const ler = () =>
      void lerCancelamentosDisponivel().then(
        (r) => {
          if (!viva) return;
          setD(r);
          setNaoLeu(false);
        },
        () => viva && setNaoLeu(true),
      );
    ler();
    const parar = lerComAbaVisivel(ler, RELE_A_CADA_MS);
    return () => {
      viva = false;
      parar();
    };
  }, []);
  // Já leu que está desligada: a falha de agora não a faz aparecer.
  if (d ? !d.ligado : !naoLeu) return null;
  const pedem = d?.pedem ?? 0;
  const situacao = naoLeu ? 'não consegui ler agora' : pedem === 0 ? '' : pedem === 1 ? '1 pede você' : `${pedem} pedem você`;
  return (
    <Link
      href="/atendimento/cancelamentos"
      aria-label={`Cancelamentos para contestar${situacao ? `: ${situacao}` : ''}`}
      className="inline-flex min-h-10 items-center gap-2 rounded-md border border-input bg-card px-3 text-sm font-semibold hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      Cancelamentos para contestar
      {(naoLeu || pedem > 0) && (
        <span aria-hidden="true" title={naoLeu ? 'Não consegui ler agora' : undefined} className="grid h-5 min-w-5 place-items-center rounded-full bg-warn/20 px-1.5 text-xs font-bold" data-conta-cancelamentos>
          {naoLeu ? '!' : pedem}
        </span>
      )}
    </Link>
  );
}
