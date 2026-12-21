'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { Shell } from '@/components/app-shell/shell';
import { RegrasDaEscalaDaLoja } from '@/components/escala/regras/regras-da-escala';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { getCategoria } from '@/lib/api';
import { podeMontarEscala } from '@/lib/pode-montar-escala';

// Escalas › Regras da escala (fase E1 da escala montada pela conversa, mig 604; protótipo
// `mockups/regem-escala-pela-conversa.html`). Presidente e gerente, só na nuvem: a tela só esconde, quem decide é o servidor.

export default function RegrasDaEscalaPage() {
  // Lida depois da montagem: no servidor não há sessão, e o HTML não bateria.
  const [cat, setCat] = useState<string | null>(null);
  useEffect(() => setCat(getCategoria() ?? ''), []);
  const gestor = cat === 'presidente' || cat === 'gerente';

  return (
    <Shell eyebrow="Gestão de pessoas · escala" title="Regras da escala">
      <div className="space-y-4">
        <Link href="/escala" className="inline-flex min-h-9 items-center gap-1 text-sm font-medium underline-offset-4 hover:underline">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Escala da semana
        </Link>
        {NO_SERVIDOR_DA_LOJA ? (
          <p role="note" className="rounded-md bg-muted px-3 py-2 text-sm">
            As regras da escala ficam na nuvem: abra o Regem na nuvem para ver, mudar e conferir. A escala publicada aparece aqui normalmente.
          </p>
        ) : cat === null ? (
          <SkeletonList rows={4} />
        ) : gestor ? (
          <RegrasDaEscalaDaLoja gerente={cat === 'gerente'} podeMontar={podeMontarEscala()} />
        ) : (
          <p role="note" className="rounded-md bg-muted px-3 py-2 text-sm">
            As regras da escala são do presidente e do gerente da loja.
          </p>
        )}
      </div>
    </Shell>
  );
}
