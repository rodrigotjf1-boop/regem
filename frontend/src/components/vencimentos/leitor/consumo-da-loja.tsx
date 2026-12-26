'use client';

import { useId } from 'react';
import { Parte } from '@/components/relatorios/bloco';
import { useLeitura } from '@/components/relatorios/leitura';
import { Card } from '@/components/ui/card';
import { Selo, texto2 } from '@/components/ui/lista';
import { apiLeitor, type SerieDeConsumo } from '@/lib/api-leitor';

// LEITOR DE DOCUMENTOS — o consumo da loja, mês a mês (LD-8; protótipo `mockups/regem-leitor-de-documentos.html`, "Depois de guardado"):
// cada conta de luz, água ou gás guardada entra aqui, por dia de leitura. A conta e a frase vêm prontas do servidor.

type Lido = Awaited<ReturnType<typeof apiLeitor.consumo>>;

export function ConsumoDaLoja({
  unidadeId,
  variasLojas,
  recarga,
  aoVer,
}: {
  /** A loja do filtro da lista; `null` = todas. */
  unidadeId: string | null;
  variasLojas: boolean;
  /** Muda quando a lista lê de novo: a conta que acabou de entrar aparece aqui. */
  recarga: number;
  aoVer: (papelId: string) => void;
}) {
  const id = useId();
  const leitura = useLeitura<Lido>(() => apiLeitor.consumo(), 'consumo', true, recarga);
  const series = (leitura.dados?.series ?? []).filter((s) => !unidadeId || s.unidadeId === unidadeId);
  // Sem nenhuma conta lida, e enquanto lê pela primeira vez, a parte não aparece.
  if (!series.length && !leitura.erro) return null;
  return (
    <section className="space-y-3" aria-labelledby={id}>
      <div>
        <h2 id={id} className="font-display text-xl font-bold">
          O consumo da loja, mês a mês
        </h2>
        <p className={`text-sm ${texto2}`}>Cada conta de luz, água ou gás guardada entra aqui. A comparação é por dia, porque os meses de leitura têm tamanhos diferentes.</p>
      </div>
      <Parte leitura={leitura} oQue="o consumo da loja">
        {() => (
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            {series.map((s) => (
              <Serie key={`${s.unidadeId}-${s.tipo}`} s={s} comALoja={variasLojas} aoVer={aoVer} />
            ))}
          </div>
        )}
      </Parte>
    </section>
  );
}

function Serie({ s, comALoja, aoVer }: { s: SerieDeConsumo; comALoja: boolean; aoVer: (papelId: string) => void }) {
  const id = useId();
  const maior = Math.max(...s.meses.map((m) => m.porDia), 0) || 1;
  return (
    <Card className="min-w-0 space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="font-display text-base font-bold">
          {s.nome}
          {comALoja ? ` · ${s.loja}` : ''}, por dia de leitura
        </h3>
        {s.acimaDoNormal && <Selo tom="aviso">Acima do normal</Selo>}
      </div>
      <ul aria-labelledby={id} className="space-y-2">
        {s.meses.map((m, i) => (
          <li key={m.mes} className="space-y-1">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
              {m.papelId ? (
                <button
                  type="button"
                  aria-label={`Abrir a conta: ${m.nome}`}
                  className="min-h-10 rounded-sm text-left font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => aoVer(m.papelId!)}
                >
                  {m.nome}
                </button>
              ) : (
                <span className="font-semibold">{m.nome}</span>
              )}
              <span className="min-w-0">
                <b className="font-mono">{m.porDiaEmTexto}</b>
                <span className={texto2}>
                  {' '}
                  · {m.consumoEmTexto} em {m.dias} {m.dias === 1 ? 'dia' : 'dias'}
                </span>
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <div className={`h-full rounded-full ${i === s.meses.length - 1 ? 'bg-primary' : 'bg-foreground/50'}`} style={{ width: `${Math.max(2, (m.porDia / maior) * 100)}%` }} />
            </div>
          </li>
        ))}
      </ul>
      {s.frase && <p className="text-sm">{s.frase}</p>}
    </Card>
  );
}
