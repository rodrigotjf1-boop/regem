'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Leva o foco a um elemento, pelo id, DEPOIS que a tela mostra a mudança pedida junto: o recado ou o campo que acabou de nascer. No
 * quadro seguinte (`requestAnimationFrame`) ele ainda pode não existir: com o aparelho ocupado, o foco se perderia (ERR-1993).
 * `soSemDono`: só quando nada mais ficou com o foco, porque o botão tocado saiu da tela.
 */
export function useLevarOFoco(): (id: string, soSemDono?: boolean) => void {
  const [alvo, setAlvo] = useState<{ id: string; soSemDono: boolean } | null>(null);
  useEffect(() => {
    if (!alvo || (alvo.soSemDono && (document.activeElement ?? document.body) !== document.body)) return;
    document.getElementById(alvo.id)?.focus();
  }, [alvo]);
  return useCallback((id: string, soSemDono = false) => setAlvo({ id, soSemDono }), []);
}
