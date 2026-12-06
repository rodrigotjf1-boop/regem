'use client';

import type { EstadoDaPrevia } from '@/lib/correcao-do-estoque';
import { comSinal, numero, reais } from '@/lib/movimentacoes';

/** Uma linha do "O que muda": o rótulo e o de → para (igual = só o valor, marcado). */
export function LinhaDaPrevia({ rotulo, antes, depois, obs, alerta }: { rotulo: string; antes: string; depois: string; obs?: string; alerta?: boolean }) {
  const igual = antes === depois;
  return (
    <div className="grid grid-cols-1 gap-x-3 gap-y-0.5 text-sm sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
      <span className="text-secondary-foreground">{rotulo}</span>
      <span className="min-w-0 break-words font-mono">
        {igual ? (
          <>
            {depois} <span className="font-sans text-xs text-secondary-foreground">(igual)</span>
          </>
        ) : (
          <>
            <s className="text-secondary-foreground">{antes}</s> → <b>{depois}</b>
          </>
        )}
      </span>
      {obs && <span className={`text-xs sm:col-start-2 ${alerta ? 'font-semibold text-foreground' : 'text-secondary-foreground'}`}>{obs}</span>}
    </div>
  );
}

/**
 * "O que muda" de uma correção, com a conta FEITA PELO SERVIDOR (a prévia refaz o saldo, o custo médio e o lote como a correção
 * faria e desfaz no fim): esta linha, o saldo de hoje, o custo médio (só com "Ver valores em R$"), o lote e os avisos (conta a
 * pagar, saldo negativo).
 */
export function PreviaDaCorrecao({
  estado,
  unidade,
  rotuloDaLinha,
  verValores,
  vazio,
  desfazer = false,
  porContado = false,
}: {
  estado: EstadoDaPrevia;
  unidade: string;
  rotuloDaLinha: string;
  verValores: boolean;
  /** O texto antes de haver o que calcular ("Informe a quantidade…", "Nada mudou ainda…"). */
  vazio: string;
  desfazer?: boolean;
  /** A correção pelo contado: a linha mostra o ajuste com sinal e o contado. */
  porContado?: boolean;
}) {
  const r = estado.resultado;
  const q = (n: number) => `${porContado ? comSinal(n) : numero(n)} ${unidade}`;
  return (
    <section aria-live="polite" aria-label="O que muda" className="space-y-2 rounded-md border border-border bg-secondary/60 p-3">
      <h3 className="font-display text-sm font-bold">O que muda</h3>
      {estado.carregando && <p className="text-sm text-secondary-foreground">Calculando o que muda…</p>}
      {!estado.carregando && estado.erro && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {estado.erro}
        </p>
      )}
      {!estado.carregando && !estado.erro && !r && <p className="text-sm text-secondary-foreground">{vazio}</p>}
      {!estado.carregando && !estado.erro && r && r.antes && r.saldo && (
        <>
          <LinhaDaPrevia rotulo={rotuloDaLinha} antes={q(r.antes.quantidade)} depois={r.agora ? q(r.agora.quantidade) : desfazer ? 'sai do estoque' : q(0)} />
          {r.antes.contado != null && r.agora?.contado != null && (
            <LinhaDaPrevia rotulo="Contado" antes={`${numero(r.antes.contado)} ${unidade}`} depois={`${numero(r.agora.contado)} ${unidade}`} />
          )}
          {verValores && r.antes.custoUnitario != null && r.agora && r.agora.custoUnitario != null && (
            <LinhaDaPrevia rotulo={`Custo por ${unidade}`} antes={reais(r.antes.custoUnitario)} depois={reais(r.agora.custoUnitario)} />
          )}
          <LinhaDaPrevia
            rotulo="Saldo de hoje"
            antes={`${numero(r.saldo.antes)} ${unidade}`}
            depois={`${numero(r.saldo.depois)} ${unidade}`}
          />
          {verValores && r.custoMedio && r.custoMedio.depois != null && (
            <LinhaDaPrevia
              rotulo="Custo médio"
              antes={reais(r.custoMedio.antes)}
              depois={reais(r.custoMedio.depois)}
              obs={porContado ? 'O ajuste da contagem não tem custo: o custo médio não muda por ele.' : undefined}
            />
          )}
          {r.lote && (
            <LinhaDaPrevia
              rotulo={`Lote${r.lote.validade ? ` (vence ${r.lote.validade.split('-').reverse().join('/')})` : ''}`}
              antes="como entrou"
              depois={`${comSinal(r.lote.diferenca)} ${unidade}`}
            />
          )}
          {(r.avisos ?? []).map((a) => (
            <p key={a} className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm">
              {a}
            </p>
          ))}
        </>
      )}
    </section>
  );
}
