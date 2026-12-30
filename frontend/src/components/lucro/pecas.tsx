'use client';

import { cn } from '@/lib/utils';
import { buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';

// AS PEÇAS PEQUENAS do lucro de cada prato: a linha numerada dos quadros, o número que não parte ao meio e o link com cara de botão.

export const LINK_DE_BOTAO = cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-auto min-h-11 max-w-full whitespace-normal text-center');

/** Uma linha de "O que pede você": o que é, a frase e o botão que resolve. */
export function LinhaDoQuadro({ n, titulo, texto, children }: { n: number; titulo: string; texto: string; children?: React.ReactNode }) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 py-3 text-sm first:pt-0 last:pb-0">
      <span className={`font-mono font-bold ${texto2}`} aria-hidden="true">
        {n}
      </span>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <b className="block break-words">{titulo}</b>
          <span className="block break-words">{texto}</span>
        </div>
        {children}
      </div>
    </li>
  );
}

/** Um valor em reais: nunca parte entre o sinal e o número. */
export function Valor({ children, forte = false }: { children: React.ReactNode; forte?: boolean }) {
  return <span className={cn('whitespace-nowrap font-mono', forte && 'font-bold')}>{children}</span>;
}
