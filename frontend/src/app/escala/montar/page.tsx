'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { Shell } from '@/components/app-shell/shell';
import { MontarEscala } from '@/components/escala/montar/montar-escala';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { getCategoria, getPermissoes } from '@/lib/api';

// Escalas › Montar escala (fase E2 da escala montada pela conversa, mig 606; protótipo `mockups/regem-escala-pela-conversa.html`).
// Presidente e gerente que podem criar escala, só na nuvem: a tela só esconde, quem decide é o servidor.

export default function MontarEscalaPage() {
  // Lida depois da montagem: no servidor não há sessão, e o HTML não bateria.
  const [pode, setPode] = useState<boolean | null>(null);
  useEffect(() => {
    const cat = getCategoria();
    setPode(cat === 'presidente' || (cat === 'gerente' && !!getPermissoes()?.escalas?.criar));
  }, []);

  return (
    <Shell eyebrow="Gestão de pessoas · escala" title="Montar escala">
      <div className="space-y-4">
        <Link href="/escala" className="inline-flex min-h-9 items-center gap-1 text-sm font-medium underline-offset-4 hover:underline">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Escala da semana
        </Link>
        {NO_SERVIDOR_DA_LOJA ? (
          <p role="note" className="rounded-md bg-muted px-3 py-2 text-sm">
            A escala se monta pelo Regem na internet: abra o Regem na nuvem. A escala publicada aparece aqui normalmente.
          </p>
        ) : pode === null ? (
          <SkeletonList rows={4} />
        ) : pode ? (
          <MontarEscala />
        ) : (
          <p role="note" className="rounded-md bg-muted px-3 py-2 text-sm">
            Montar a escala é do presidente e do gerente que pode criar escala.
          </p>
        )}
      </div>
    </Shell>
  );
}
