'use client';

import { useEffect, useState } from 'react';
import { getCategoria } from '@/lib/api';
import { lerLucroDisponivel } from '@/lib/api-lucro';
import { VEEM_O_LUCRO } from '@/lib/lucro-do-prato';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

/**
 * O lucro de cada prato está ligado para esta pessoa? `null` = ainda não se sabe. Desligado de fábrica, no servidor da loja e para quem o
 * servidor recusa: aí a tela é a de sempre, e nem se pergunta. `perguntar`: em que porta; a das contas de consumo não pede acesso à loja.
 */
export function useLucroLigado(perguntar: () => Promise<boolean> = lerLucroDisponivel): boolean | null {
  const [ligado, setLigado] = useState<boolean | null>(null);
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA || !VEEM_O_LUCRO.includes(getCategoria() ?? '')) return setLigado(false);
    let viva = true;
    void perguntar().then((d) => {
      if (viva) setLigado(d);
    });
    return () => {
      viva = false;
    };
  }, [perguntar]);
  return ligado;
}
