'use client';

import { useEffect, useState } from 'react';
import { lerCancelamentosDisponivel } from '@/lib/api-cancelamentos';
import type { Disponivel } from '@/lib/cancelamentos-para-contestar';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

const RELE_A_CADA_MS = 5 * 60_000;

/** Quantos cancelamentos para contestar pedem alguém. `naoLeu`: a tela diz que não conseguiu ler, e nunca mostra zero. */
export type CancelamentosNoMenu = { pedem: number; naoLeu: boolean };

/** O item "Cancelamentos para contestar" do "Mais". `null` = a parte está desligada, não é desta pessoa, ou ainda não li: o item não aparece. */
export function useCancelamentosParaContestar(): CancelamentosNoMenu | null {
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
  return { pedem: d?.pedem ?? 0, naoLeu };
}
