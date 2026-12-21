'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { api } from '@/lib/api';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { esperandoVoce } from '@/lib/para-voce';

// PAINEL — o número do Mister (CP-1 do protótipo `mockups/regem-mister-para-voce.html`: "o Painel ganha só o número, que leva para lá"). Só
// para presidente e gerente, só na nuvem e só com o módulo ligado. Zero, módulo desligado ou leitura que falhou: nada aparece — o Painel
// não afirma "nada espera por você" sem ter lido.

export function EsperaPorVoce({ categoria }: { categoria: string }) {
  const [n, setN] = useState(0);
  const podeVer = !NO_SERVIDOR_DA_LOJA && (categoria === 'presidente' || categoria === 'gerente');
  useEffect(() => {
    if (!podeVer) return;
    let vivo = true;
    void (async () => {
      try {
        const m = (await api.modulosMeus()) as Record<string, boolean> | null;
        if (m?.mister !== true) return;
        const c = (await api.get('/mister/para-voce/contagem')) as { espera?: number } | null;
        if (vivo) setN(Number(c?.espera) || 0);
      } catch {
        /* sem leitura, sem número */
      }
    })();
    return () => {
      vivo = false;
    };
  }, [podeVer]);
  if (!podeVer || n <= 0) return null;
  return (
    <Link
      href="/mister?parte=para-voce"
      className="mb-4 flex min-h-11 w-fit max-w-full flex-wrap items-center gap-x-2 rounded-lg border border-primary/50 bg-primary/10 px-4 py-2 text-sm font-semibold hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Sparkles className="h-4 w-4 flex-none" aria-hidden="true" />
      <span>Mister</span>
      <span className="font-mono">{esperandoVoce(n)}</span>
    </Link>
  );
}
