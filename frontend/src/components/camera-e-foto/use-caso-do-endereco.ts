'use client';

import { useEffect, useRef, useState } from 'react';
import type { CasoNaLista } from '@/lib/caixa-conferido';

/**
 * O turno que veio no endereço ("Ver o recorte", na conversa com o Mister) abre uma vez, na primeira leitura. Depois o endereço volta a ser o da parte:
 * recarregar a tela não o abre de novo. Devolve `true` quando ele não está nesta lista, para a tela dizer.
 */
export function useCasoDoEndereco(casos: readonly CasoNaLista[] | null, abrir: (c: CasoNaLista) => void): boolean {
  const [falta, setFalta] = useState(false);
  const jaLeu = useRef(false);
  useEffect(() => {
    if (!casos || jaLeu.current) return;
    jaLeu.current = true;
    const id = new URLSearchParams(window.location.search).get('caso');
    if (!id) return;
    window.history.replaceState(null, '', '/vendas/remocoes?parte=caixa');
    const caso = casos.find((c) => c.id === id);
    if (caso) abrir(caso);
    else setFalta(true);
  }, [casos, abrir]);
  return falta;
}
