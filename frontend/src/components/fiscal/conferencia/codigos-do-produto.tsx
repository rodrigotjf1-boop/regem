import { texto2 } from '@/components/ui/lista';
import type { ProdutoAberto } from '@/lib/conferencia-fiscal';
import { cn } from '@/lib/utils';

/** "Hoje e proposto" (ou "Antes e depois"): os quatro códigos, um por linha, com o que muda em destaque. */
export function CodigosDoProduto({ codigos, cabecalhos }: Pick<ProdutoAberto, 'codigos' | 'cabecalhos'>) {
  return (
    <section className="space-y-2">
      <h3 className="font-display text-base font-semibold">
        {cabecalhos.antes} e {cabecalhos.depois.toLowerCase()}
      </h3>
      <ul className="divide-y divide-border rounded-md border border-border" data-codigos>
        {codigos.map((c) => (
          <li key={c.campo} className="grid grid-cols-2 gap-x-3 gap-y-1 px-3 py-2 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.4fr)]">
            <span className="col-span-2 min-w-0 sm:col-span-1">
              <b className="block break-words">{c.rotulo}</b>
              <span className={`block break-words text-xs ${texto2}`}>{c.oQueE}</span>
            </span>
            <Valor rotulo={cabecalhos.antes} texto={c.antesTexto} apoio={c.antes ? null : c.naNota} />
            <Valor rotulo={cabecalhos.depois} texto={c.depoisTexto} destaque={c.muda} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Valor({ rotulo, texto, apoio = null, destaque = false }: { rotulo: string; texto: string; apoio?: string | null; destaque?: boolean }) {
  return (
    <span className="min-w-0">
      <span className={`block text-xs ${texto2}`}>{rotulo}</span>
      <span className={cn('block break-words font-mono', destaque ? 'font-bold' : texto2)}>{texto}</span>
      {apoio && <span className={`block break-words text-xs ${texto2}`}>{apoio}</span>}
    </span>
  );
}
