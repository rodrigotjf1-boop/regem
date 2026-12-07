import { texto2 } from '@/components/ui/lista';

/** Um número com o rótulo em cima e o apoio embaixo (os cartões do tempo estimado: a gaveta da causa e o modo sombra). */
export function Numero({ rotulo, valor, apoio }: { rotulo: string; valor: string; apoio?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-secondary px-3 py-2">
      <span className={`block text-xs ${texto2}`}>{rotulo}</span>
      <span className="block break-words font-mono text-lg font-bold">{valor}</span>
      {apoio && <span className={`block text-xs ${texto2}`}>{apoio}</span>}
    </div>
  );
}
