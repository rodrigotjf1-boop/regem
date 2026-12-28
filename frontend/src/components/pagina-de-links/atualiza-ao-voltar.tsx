'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

// Quem volta à página depois de um tempo (a aba do Instagram fica aberta) vê a situação de agora, não a de antes. Sem relógio:
// a página parada não fica perguntando.
const DEPOIS_DE_MS = 60_000;

export function AtualizaAoVoltar() {
  const router = useRouter();
  useEffect(() => {
    let lida = Date.now();
    const aoVoltar = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lida < DEPOIS_DE_MS) return;
      lida = Date.now();
      router.refresh();
    };
    document.addEventListener('visibilitychange', aoVoltar);
    return () => document.removeEventListener('visibilitychange', aoVoltar);
  }, [router]);
  return null;
}
