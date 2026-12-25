'use client';

import { useEffect } from 'react';

/**
 * A medida que ficou guardada neste aparelho sobe de qualquer tela do Regem: quem mediu sem conexão já foi para outra. Não desenha nada, e
 * o código só é baixado depois da tela.
 */
export function MedidasSobemSozinhas() {
  useEffect(() => {
    let saiu = false;
    let parar: (() => void) | null = null;
    import('@/lib/api-cozinha').then(
      (m) => {
        if (!saiu) parar = m.ligarAFila();
      },
      () => undefined, // Sem conexão nem para baixar o código: a próxima tela tenta.
    );
    return () => {
      saiu = true;
      parar?.();
    };
  }, []);
  return null;
}
