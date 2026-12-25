import type { Mudanca } from '@/lib/conferencia-fiscal';

/** "CFOP 5102 → 5405", uma linha por código. */
export function DePara({ mudancas }: { mudancas: readonly Pick<Mudanca, 'campo' | 'curto' | 'deTexto' | 'paraTexto'>[] }) {
  return (
    <span className="block" data-de-para>
      {mudancas.map((m) => (
        <span key={m.campo} className="block break-words">
          <span className="font-semibold">{m.curto}</span> <span className="font-mono">{m.deTexto}</span>{' '}
          <span aria-hidden="true">→</span>
          <span className="sr-only">para</span> <b className="font-mono">{m.paraTexto}</b>
        </span>
      ))}
    </span>
  );
}
