import type { Tom } from '@/lib/conciliacao';
import { Selo, texto2 } from '@/components/ui/lista';

/** "O que cada situação quer dizer", no pé da lista dos recebíveis e da das taxas: fechado até a pessoa pedir. */
export function OQueQuerDizer({ itens }: { itens: readonly { nome: string; texto: string; tom: Tom }[] }) {
  return (
    <details className="rounded-lg border border-border bg-card p-3 text-sm">
      <summary className="min-h-6 cursor-pointer font-semibold">O que cada situação quer dizer</summary>
      <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[auto_minmax(0,1fr)]">
        {itens.map((x) => (
          <div key={x.nome} className="contents">
            <dt>
              <Selo tom={x.tom} quebrar>
                {x.nome}
              </Selo>
            </dt>
            <dd className={`min-w-0 break-words pb-1 sm:pb-0 ${texto2}`}>{x.texto}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
