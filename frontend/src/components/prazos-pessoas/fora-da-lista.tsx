'use client';

import type { ForaDaLista } from '@/lib/prazos-pessoas';
import { Faixa, LinkDoRegem } from './pecas';

/** Quem está no cadastro e não tem prazo na lista: quem, por quê e onde se arruma, em vez de sumir sem explicação. */
export function ForaDaListaDosPrazos({ itens }: { itens: readonly ForaDaLista[] }) {
  if (!itens.length) return null;
  return (
    <div className="space-y-2">
      {itens.map((f) => (
        <Faixa key={f.motivo} tom="info">
          <p>
            {f.texto} <LinkDoRegem onde={f.onde} />
          </p>
          <p className="mt-1">{f.quem}</p>
        </Faixa>
      ))}
    </div>
  );
}
