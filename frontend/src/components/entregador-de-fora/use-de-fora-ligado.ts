'use client';

import { useEffect, useState } from 'react';
import { getCategoria, podePerm } from '@/lib/api';
import { lerDeForaDisponivel } from '@/lib/api-entregador-de-fora';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

/**
 * O entregador de fora está ligado para esta pessoa? `null` = ainda não se sabe. Desligado de fábrica, no servidor da loja e para quem não é
 * presidente nem gerente: aí as telas do Delivery são as de sempre, e nem se pergunta. Quem confere é o servidor.
 */
export function useDeForaLigado(): boolean | null {
  const [ligado, setLigado] = useState<boolean | null>(null);
  useEffect(() => {
    const cat = getCategoria();
    if (NO_SERVIDOR_DA_LOJA || !(cat === 'presidente' || (cat === 'gerente' && podePerm('delivery')))) return setLigado(false);
    let viva = true;
    void lerDeForaDisponivel().then((d) => {
      if (viva) setLigado(d.ligado);
    });
    return () => {
      viva = false;
    };
  }, []);
  return ligado;
}
