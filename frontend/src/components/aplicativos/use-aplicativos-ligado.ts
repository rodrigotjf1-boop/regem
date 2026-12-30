'use client';

import { useEffect, useState } from 'react';
import { getCategoria } from '@/lib/api';
import { lerAplicativosDisponivel } from '@/lib/api-aplicativos';
import { VEEM_OS_APLICATIVOS } from '@/lib/lojas-nos-aplicativos';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

/**
 * "Arrumar nos aplicativos" está ligado para esta pessoa? `null` = ainda não se sabe. Desligado de fábrica, no servidor da loja e para quem o
 * servidor recusa: aí a tela é a de sempre, e nem se pergunta.
 */
export function useAplicativosLigado(): boolean | null {
  const [ligado, setLigado] = useState<boolean | null>(null);
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA || !VEEM_OS_APLICATIVOS.includes(getCategoria() ?? '')) return setLigado(false);
    let viva = true;
    void lerAplicativosDisponivel().then((d) => {
      if (viva) setLigado(d);
    });
    return () => {
      viva = false;
    };
  }, []);
  return ligado;
}
