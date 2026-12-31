'use client';

import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Um aviso do alto da tela numa linha só: o que está acontecendo à vista, e o que fazer a um toque. */
export function AvisoEmLinha({ children, detalhe, marca }: { children: React.ReactNode; detalhe?: React.ReactNode; marca: string }) {
  const [aberto, setAberto] = useState(false);
  const id = useId();
  return (
    <div role="alert" data-ponte={marca} className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-1 text-sm">
      <div className="flex flex-wrap items-center gap-x-3">
        <p className="min-w-0 flex-1 basis-56 break-words py-1">{children}</p>
        {detalhe && (
          <button
            type="button"
            aria-expanded={aberto}
            aria-controls={id}
            onClick={() => setAberto((a) => !a)}
            className="inline-flex min-h-11 flex-none items-center gap-1 rounded-md px-1 font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-8"
          >
            O que fazer
            <ChevronDown aria-hidden="true" className={cn('h-4 w-4 transition-transform motion-reduce:transition-none', aberto && 'rotate-180')} />
          </button>
        )}
      </div>
      {detalhe && (
        <p id={id} hidden={!aberto} className="break-words pb-1.5">
          {detalhe}
        </p>
      )}
    </div>
  );
}
