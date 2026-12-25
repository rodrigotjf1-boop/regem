import type { Mudanca } from '@/lib/conferencia-fiscal';
import { CodigoEscrito } from './codigo-escrito';

/** "CFOP 5102 → 5405", uma linha por código. O que não cabe na linha desce inteiro, com a seta. */
export function DePara({ mudancas }: { mudancas: readonly Pick<Mudanca, 'campo' | 'curto' | 'deTexto' | 'paraTexto'>[] }) {
  return (
    <span className="block" data-de-para>
      {mudancas.map((m) => (
        <span key={m.campo} className="block break-words">
          <span className="font-semibold">{m.curto}</span> <CodigoEscrito texto={m.deTexto} />{' '}
          <span className="inline-block max-w-full">
            <span aria-hidden="true">→</span>
            <span className="sr-only">para</span>{' '}
            <b>
              <CodigoEscrito texto={m.paraTexto} />
            </b>
          </span>
        </span>
      ))}
    </span>
  );
}
