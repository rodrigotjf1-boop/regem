'use client';

import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Uma escolha entre poucas opções, em botões grandes lado a lado (como os botões do ⚙ do KDS). Por baixo é um grupo de
 * rádios de verdade (`fieldset` + `legend`, cada opção um `label` com o `input`): o leitor de tela diz o nome do grupo e a
 * opção marcada, e as setas do teclado trocam. Os botões quebram a linha — nunca empurram a gaveta para o lado.
 */
export function EscolhaEmBotoes<V extends string>({
  nome,
  rotulo,
  ajuda,
  opcoes,
  valor,
  aoMudar,
  className,
  focoInicial = false,
}: {
  nome: string;
  rotulo: string;
  ajuda?: string;
  opcoes: { v: V; rotulo: string }[];
  valor: V | undefined;
  aoMudar: (v: V) => void;
  className?: string;
  focoInicial?: boolean;
}) {
  return (
    <fieldset className={cn('min-w-0 space-y-2', className)}>
      <legend className="font-display text-sm font-bold">{rotulo}</legend>
      {ajuda && <p className="text-sm text-secondary-foreground">{ajuda}</p>}
      <div className="flex flex-wrap gap-2">
        {opcoes.map((o, i) => {
          const marcada = valor === o.v;
          return (
            <label
              key={o.v}
              className={cn(
                'relative inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3.5 py-2 text-sm font-semibold transition-colors',
                'focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-1 motion-reduce:transition-none',
                marcada ? 'border-primary bg-primary/15 text-foreground' : 'border-border bg-card hover:bg-secondary',
              )}
            >
              <input
                type="radio"
                className="sr-only"
                name={nome}
                value={o.v}
                checked={marcada}
                onChange={() => aoMudar(o.v)}
                data-foco-inicial={focoInicial && (marcada || (valor === undefined && i === 0)) ? '' : undefined}
              />
              <Check className={cn('h-4 w-4 flex-none', marcada ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
              <span>{o.rotulo}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
