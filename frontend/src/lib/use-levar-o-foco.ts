'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Leva o foco a um elemento, pelo id, DEPOIS que a tela mostra a mudança pedida junto: o recado ou o campo que acabou de nascer. No
 * quadro seguinte (`requestAnimationFrame`) ele ainda pode não existir: com o aparelho ocupado, o foco se perderia (ERR-1993).
 */
export function useLevarOFoco(): (id: string) => void {
  const [alvo, setAlvo] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (alvo) document.getElementById(alvo.id)?.focus();
  }, [alvo]);
  return useCallback((id: string) => setAlvo({ id }), []);
}
