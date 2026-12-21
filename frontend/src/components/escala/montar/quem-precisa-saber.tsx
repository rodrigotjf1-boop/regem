'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { diaCurto, type QuemPrecisaSaber } from '@/lib/escala-montagem';

// O que muda, por pessoa, com cada dia de antes para depois (EC-9): na prévia, "O que muda"; depois de publicar, "Quem precisa saber".

const DIAS_A_VISTA = 7;

function Pessoa({ q }: { q: QuemPrecisaSaber }) {
  const [todos, setTodos] = useState(false);
  const dias = todos ? q.dias : q.dias.slice(0, DIAS_A_VISTA);
  return (
    <li className="min-w-0 rounded-lg border border-border p-3 text-sm">
      <p className="break-words font-semibold">
        {q.nome}{' '}
        <span className={`font-normal ${texto2}`}>
          · {q.dias.length} {q.dias.length === 1 ? 'dia' : 'dias'}
        </span>
      </p>
      <ul className="mt-1 space-y-0.5">
        {dias.map((x) => (
          <li key={x.d} className="break-words">
            <span className="font-mono text-xs">{diaCurto(x.d)}</span>: {x.antes ? `${x.antes} → ` : ''}
            <b>{x.depois ?? 'folga'}</b>
          </li>
        ))}
      </ul>
      {q.dias.length > DIAS_A_VISTA && (
        <Button type="button" size="sm" variant="outline" className="mt-2" aria-expanded={todos} onClick={() => setTodos((v) => !v)}>
          {todos ? 'Mostrar menos' : `Ver os outros ${q.dias.length - DIAS_A_VISTA}`}
        </Button>
      )}
    </li>
  );
}

export function ListaDeQuemPrecisaSaber({ lista }: { lista: QuemPrecisaSaber[] }) {
  return (
    <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {lista.map((q) => (
        <Pessoa key={q.p} q={q} />
      ))}
    </ul>
  );
}
