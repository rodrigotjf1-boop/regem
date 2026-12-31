'use client';

import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { tempoAte } from '@/lib/atendimento';
import { cn } from '@/lib/utils';

/**
 * O que pede uma decisão, acima da conversa: recolhe para liberar espaço, e o relógio do prazo continua à vista no título. Com conversa
 * embaixo, no máximo 45% da região do caso (54% do que sobra do cabeçalho e da faixa) e a rolagem é dele. Quando a peça de dentro descobre que
 * não tem nada a dizer, o bloco some.
 */
export function BlocoDaDecisao({
  titulo,
  pede,
  prazoEm,
  agora,
  comConversa,
  children,
}: {
  titulo: string;
  /** Ainda espera a pessoa (o caso resolvido só mostra o que foi feito). */
  pede: boolean;
  prazoEm: string | null;
  agora: number | null;
  comConversa: boolean;
  children: ReactNode;
}) {
  const [aberto, setAberto] = useState(true);
  const corpo = useId();
  const prazo = prazoEm && agora ? tempoAte(prazoEm, agora) : '';
  const venceu = prazo === 'venceu';
  return (
    <section
      data-decisao
      aria-label={titulo}
      className={cn('flex min-w-0 flex-none flex-col border-b border-border bg-card has-[[data-corpo-da-decisao]:empty]:hidden', comConversa && 'max-h-[54%] [@media(max-height:640px)]:max-h-[45%]')}
    >
      <h3 className="flex-none">
        <button
          type="button"
          aria-expanded={aberto}
          aria-controls={corpo}
          onClick={() => setAberto((a) => !a)}
          className={cn(
            'flex min-h-11 w-full min-w-0 items-center gap-2 px-3 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:gap-3 sm:px-5',
            !pede ? 'bg-secondary/60' : venceu ? 'bg-destructive/10' : 'bg-warn/10',
          )}
        >
          <span className="min-w-0 flex-1 break-words font-display text-sm font-bold">{titulo}</span>
          {prazo && (
            <span className={cn('flex-none font-mono text-lg font-bold leading-none', venceu && 'text-destructive')}>
              <span className="sr-only">Prazo: </span>
              {prazo}
            </span>
          )}
          <span className="flex flex-none items-center gap-1 text-sm font-semibold">
            {aberto ? 'Recolher' : 'Abrir'}
            <ChevronDown aria-hidden="true" className={cn('h-4 w-4', aberto && 'rotate-180')} />
          </span>
        </button>
      </h3>
      <div id={corpo} data-corpo-da-decisao hidden={!aberto} className={cn('min-h-0 min-w-0 space-y-4 overflow-x-hidden px-3 py-3 sm:px-5', comConversa && 'overflow-y-auto overscroll-contain', !aberto && 'hidden')}>
        {children}
      </div>
    </section>
  );
}
