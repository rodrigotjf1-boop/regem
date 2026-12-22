'use client';

import { useEffect, useState } from 'react';
import { api, getCategoria, getPermissoes, getToken } from '@/lib/api';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

/**
 * Quem oferece o turno e convoca o intermitente (frente 3 da contratação): o presidente e o gerente com "Admissões", com o módulo
 * "Contratação" ligado nesta loja e na nuvem. A tela só esconde o botão; o servidor confere tudo de novo.
 */
export function usePodeConvocar(): boolean {
  const [pode, setPode] = useState(false);
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA || !getToken()) return;
    const cat = getCategoria();
    if (cat !== 'presidente' && !(cat === 'gerente' && (getPermissoes() ?? {}).admissoes)) return;
    let vivo = true;
    (api.modulosMeus() as Promise<Record<string, boolean> | null>)
      .then((m) => {
        if (vivo) setPode(m?.contratacao === true);
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, []);
  return pode;
}
