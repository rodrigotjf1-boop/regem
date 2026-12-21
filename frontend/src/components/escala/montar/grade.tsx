'use client';

import { useModoDaLista, texto2 } from '@/components/ui/lista';
import { cn } from '@/lib/utils';
import { dataCurta } from '@/lib/regras-da-escala';
import { diaCurto, textoDaCelula, type Celula, type Indice, type PreviaDaMontagem } from '@/lib/escala-montagem';

// A GRADE DE UMA SEMANA da prévia (protótipo, "Prévia e publicar"): pessoa × 7 dias quando a tabela cabe no espaço da peça; senão,
// um cartão por pessoa com os dias escritos (V45: nunca rolagem para o lado). O que muda e o que falta vêm escritos, não só na cor.

const COR: Record<Celula['tipo'], string> = {
  trabalha: 'bg-secondary font-semibold',
  folga: texto2,
  ferias: 'bg-info/10',
  afastada: 'bg-info/10',
  fechado: `${texto2} italic`,
};
const pausaDa = (c: Celula) => {
  const p = c.tipo === 'trabalha' ? c.turnos.filter((t) => t.pi && t.fixo !== 'outra_loja').map((t) => t.pi) : [];
  return p.length ? `pausa ${p.join(' e ')}` : null;
};

function SeloDoQueMuda() {
  return <span className="rounded-full bg-primary/25 px-1.5 text-[0.6875rem] font-bold text-foreground">muda</span>;
}

export function GradeDaSemana({ previa, indice, semana, rotulo }: { previa: PreviaDaMontagem; indice: Indice; semana: (string | null)[]; rotulo: string }) {
  const { caixa, modo } = useModoDaLista(`${rotulo}|${previa.pessoas.length}`);
  const dentro = semana.filter((d): d is string => d !== null);
  const faltas = new Map(dentro.map((d) => [d, indice.semGente(d)]));
  const haFalta = dentro.some((d) => faltas.get(d)?.length);
  return (
    <div ref={caixa} className="min-w-0">
      {modo < 2 ? (
        <table className="w-full border-separate border-spacing-0 text-sm">
          <caption className="sr-only">Escala da semana de {rotulo}, por pessoa</caption>
          <thead>
            <tr>
              <th scope="col" className="border-b border-border px-2 py-2 text-left font-display text-xs font-bold">
                Pessoa
              </th>
              {semana.map((d, i) => (
                <th key={d ?? `fora-${i}`} scope="col" className="whitespace-nowrap border-b border-border px-1.5 py-2 text-left font-mono text-xs font-semibold">
                  {d ? diaCurto(d) : <span className="sr-only">fora do período</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {previa.pessoas.map((q) => (
              <tr key={q.id}>
                <th scope="row" className="min-w-32 max-w-48 border-b border-border px-2 py-2 text-left align-top font-semibold">
                  <span className="block break-words">{q.nome}</span>
                  <span className={`block break-words text-xs font-normal ${texto2}`}>
                    {q.funcao}
                    {q.naMontagem ? '' : ' · fora da montagem'}
                  </span>
                </th>
                {semana.map((d, i) => {
                  if (!d) return <td key={`fora-${i}`} className="border-b border-border bg-muted/40" />;
                  const c = indice.celula(q.id, d);
                  return (
                    <td key={d} className="border-b border-border px-1 py-1.5 align-top">
                      <div className={cn('rounded-md px-1.5 py-1 text-xs', COR[c.tipo], c.muda && 'ring-2 ring-primary')}>
                        <span className={cn('block whitespace-nowrap', c.tipo === 'trabalha' && 'font-mono')}>{textoDaCelula(c)}</span>
                        {pausaDa(c) && <span className={`block whitespace-nowrap font-normal ${texto2}`}>{pausaDa(c)}</span>}
                        {c.muda && <SeloDoQueMuda />}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
            {haFalta && (
              <tr>
                <th scope="row" className="px-2 py-2 text-left align-top font-semibold">
                  Sem gente
                </th>
                {semana.map((d, i) => (
                  <td key={d ?? `fora-${i}`} className="px-1 py-1.5 align-top">
                    {d &&
                      faltas.get(d)?.map((f) => (
                        <span key={f.nome} className="mb-1 block break-words rounded-md bg-warn/20 px-1.5 py-1 text-xs font-semibold">
                          falta {f.falta} · {f.nome}
                        </span>
                      ))}
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {haFalta && (
            <li className="rounded-lg border border-warn bg-warn/10 p-3 text-sm sm:col-span-2">
              <p className="font-semibold">Turnos sem gente</p>
              <ul className="mt-1 space-y-0.5">
                {dentro.flatMap((d) =>
                  (faltas.get(d) ?? []).map((f) => (
                    <li key={`${d}-${f.nome}`} className="break-words">
                      {diaCurto(d)}: falta {f.falta} · {f.nome}
                    </li>
                  )),
                )}
              </ul>
            </li>
          )}
          {previa.pessoas.map((q) => (
            <li key={q.id} className="min-w-0 rounded-lg border border-border p-3 text-sm">
              <p className="break-words font-semibold">{q.nome}</p>
              <p className={`break-words text-xs ${texto2}`}>
                {q.funcao}
                {q.naMontagem ? '' : ' · fora da montagem'}
              </p>
              <ul className="mt-2 space-y-1">
                {dentro.map((d) => {
                  const c = indice.celula(q.id, d);
                  return (
                    <li key={d} className={cn('flex flex-wrap items-center gap-x-2 rounded-md px-2 py-1', COR[c.tipo], c.muda && 'ring-2 ring-primary')}>
                      <span className="w-20 flex-none font-mono text-xs">{diaCurto(d)}</span>
                      <span className="min-w-0 break-words">{textoDaCelula(c)}</span>
                      {pausaDa(c) && <span className={`text-xs font-normal ${texto2}`}>{pausaDa(c)}</span>}
                      {c.muda && <SeloDoQueMuda />}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <p className={`mt-2 text-xs ${texto2}`}>
        {previa.haviaEscala ? '"muda" = diferente do que está na escala hoje. ' : ''}
        Semana de {dataCurta(dentro[0])} a {dataCurta(dentro[dentro.length - 1])}.
      </p>
    </div>
  );
}
