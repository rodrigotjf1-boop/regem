import { Fragment } from 'react';
import { texto2 } from '@/components/ui/lista';
import type { Fonte } from '@/lib/conferencia-fiscal';

/** De onde vem a regra: a norma, com o endereço oficial quando ele existe. */
export function Fontes({ fontes }: { fontes: readonly Fonte[] }) {
  if (!fontes.length) return null;
  return (
    <span className={`block break-words text-xs ${texto2}`}>
      {fontes.length === 1 ? 'Fonte: ' : 'Fontes: '}
      {fontes.map((f, i) => (
        <Fragment key={f.id}>
          {i > 0 && ' · '}
          {f.url ? (
            <a href={f.url} target="_blank" rel="noopener noreferrer" className="rounded underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {f.nome}
              <span className="sr-only"> (abre em outra aba)</span>
            </a>
          ) : (
            f.nome
          )}
        </Fragment>
      ))}
    </span>
  );
}
