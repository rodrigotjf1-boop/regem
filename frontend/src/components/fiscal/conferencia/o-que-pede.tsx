import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import type { Conferencia, Filtros } from '@/lib/conferencia-fiscal';

/** "O que pede você", na ordem de fazer: cada linha leva à lista já filtrada. O texto e a ordem são do servidor. */
export function OQuePede({ resumo, aoFiltrar }: { resumo: Conferencia['resumo']; aoFiltrar: (f: Filtros) => void }) {
  return (
    <Card className="min-w-0 space-y-3 p-4 text-sm">
      <h3 className="font-display text-base font-bold">{resumo.titulo}</h3>
      <p>{resumo.texto}</p>
      {resumo.itens.length > 0 && (
        <ol className="space-y-3">
          {resumo.itens.map((i, n) => (
            <li key={i.tipo} className="flex items-start gap-3">
              <span aria-hidden="true" className={`flex-none font-mono font-semibold ${texto2}`}>
                {n + 1}.
              </span>
              <span className="min-w-0">
                <b className="block break-words">{i.titulo}</b>
                {i.texto && <span className="block break-words">{i.texto}</span>}
                <Button type="button" variant="outline" size="sm" className="mt-1" onClick={() => aoFiltrar({ situacao: i.situacao, campo: '', busca: '' })}>
                  {i.botao}
                </Button>
              </span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
