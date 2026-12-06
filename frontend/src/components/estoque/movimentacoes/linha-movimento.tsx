'use client';

import { ArrowDownToLine, ClipboardList, Pencil, Receipt, SlidersHorizontal, Undo2 } from 'lucide-react';
import { comSinal, diaBR, especieDaLinha, numero, quandoBR, reais, tituloDaLinha, type LinhaDoMovimento } from '@/lib/movimentacoes';

const botao =
  'inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-md border border-input bg-card px-2.5 text-sm font-semibold hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

function Icone({ l }: { l: LinhaDoMovimento }) {
  const cls = 'h-4 w-4';
  if (l.tipo === 'vendas') return <Receipt className={cls} aria-hidden="true" />;
  if (l.tipo === 'entrada') return <ArrowDownToLine className={cls} aria-hidden="true" />;
  const e = especieDaLinha(l);
  if (e === 'contagem' || e === 'contado') return <ClipboardList className={cls} aria-hidden="true" />;
  return <SlidersHorizontal className={cls} aria-hidden="true" />;
}

/**
 * Uma linha da gaveta Movimentações: o que foi, quando e de onde; a quantidade com sinal, o custo, o saldo e o custo médio
 * DEPOIS dela; a correção dobrada (MV-2: o certo com o antes riscado, quem liberou e o motivo); e o que a linha permite —
 * a régua é a do servidor (`acoes`): a venda aponta o cancelamento, a contagem posterior trava (MV-6).
 */
export function LinhaMovimento({
  linha: l,
  unidade,
  verValores,
  podeCorrigir,
  aoCorrigir,
  aoCorrigirContado,
  aoDesfazer,
}: {
  linha: LinhaDoMovimento;
  unidade: string;
  verValores: boolean;
  podeCorrigir: boolean;
  aoCorrigir: () => void;
  aoCorrigirContado: () => void;
  aoDesfazer: () => void;
}) {
  const desfeita = l.correcao?.estado === 'desfeita';
  const corrigida = l.correcao?.estado === 'corrigida';
  const especie = especieDaLinha(l);
  const porContado = especie === 'contagem' || especie === 'contado';
  // A quantidade com sinal: a saída e a venda tiram; o ajuste já vem com sinal.
  const sinal = (n: number) => (l.tipo === 'saida' ? -Math.abs(n) : n);
  const qMostra = desfeita ? sinal(Number(l.correcao?.antes.quantidade ?? 0)) : sinal(Number(l.quantidade));
  const ninguem = !l.acoes.corrigir && !l.acoes.desfazer;
  return (
    <li
      className={`grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 border-b border-border py-3 last:border-b-0 sm:grid-cols-[auto_minmax(0,1fr)_auto] ${desfeita ? 'opacity-75' : ''}`}
    >
      <span className="mt-0.5 grid h-8 w-8 place-items-center rounded-full bg-secondary text-secondary-foreground">
        <Icone l={l} />
      </span>
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <b className="font-display">{tituloDaLinha(l)}</b>
          <span className="text-xs text-secondary-foreground">{diaBR(l.data)}</span>
          {corrigida && <span className="rounded-full bg-ok/15 px-2 py-0.5 text-xs font-semibold">Corrigida</span>}
          {desfeita && <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold">Desfeita</span>}
          {l.custoForaDaFaixa && !desfeita && (
            <span className="rounded-full bg-warn/20 px-2 py-0.5 text-xs font-semibold">Entrada fora do custo</span>
          )}
        </div>
        {l.tipo === 'vendas' ? (
          <p className="text-sm text-secondary-foreground">
            {l.vendas === 1 ? '1 venda' : `${l.vendas ?? 0} vendas`}
            {l.estornos ? ` · ${l.estornos === 1 ? '1 devolução' : `${l.estornos} devoluções`}` : ''}
          </p>
        ) : (
          <p className="break-words text-sm text-secondary-foreground">
            {l.documento ?? (l.motivo ? `Motivo: ${l.motivo}` : 'Lançado à mão')}
            {porContado && l.contado != null ? ` · contou ${numero(l.contado)} ${unidade}` : ''}
          </p>
        )}
        {l.custoForaDaFaixa && !desfeita && (
          <p className="text-sm">O custo saiu da faixa da entrada anterior (menos da metade ou mais do dobro): confira a embalagem da nota.</p>
        )}
        {l.correcao && (
          <div className="mt-1 space-y-0.5 rounded-md border-l-4 border-border bg-secondary/60 px-3 py-1.5 text-sm">
            <span className="block">
              <b>{desfeita ? 'Desfeita' : l.correcao.vezes > 1 ? `Corrigida ${l.correcao.vezes} vezes` : 'Corrigida'}</b>
              {l.correcao.em ? ` em ${quandoBR(l.correcao.em)}` : ''}
              {l.correcao.liberadoPor ? ` · autorizada por ${l.correcao.liberadoPor}` : ''}
            </span>
            {!desfeita && (
              <span className="block font-mono">
                <s className="text-secondary-foreground">
                  {numero(l.correcao.antes.quantidade)} {unidade}
                  {verValores && l.correcao.antes.custoUnitario != null ? ` × ${reais(l.correcao.antes.custoUnitario)}` : ''}
                </s>{' '}
                → {numero(l.quantidade)} {unidade}
                {verValores && l.custoUnitario != null ? ` × ${reais(l.custoUnitario)}` : ''}
              </span>
            )}
            {l.correcao.motivo && <span className="block text-secondary-foreground">Motivo: {l.correcao.motivo}</span>}
          </div>
        )}
      </div>
      <div className="col-start-2 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-sm sm:col-start-3 sm:row-start-1 sm:flex-col sm:items-end sm:gap-0">
        <span className={`font-bold ${desfeita ? 'line-through' : ''} ${qMostra < 0 ? 'text-destructive' : ''}`}>
          {comSinal(qMostra)} {unidade}
        </span>
        {verValores && l.custoUnitario != null && !desfeita && <span>× {reais(l.custoUnitario)}</span>}
        <span className="text-secondary-foreground">saldo {numero(l.saldoDepois)} {unidade}</span>
        {verValores && l.custoMedioDepois !== undefined && (
          <span className="text-secondary-foreground">custo médio {l.custoMedioDepois == null ? '—' : reais(l.custoMedioDepois)}</span>
        )}
      </div>
      {(l.tipo !== 'vendas' || l.acoes.bloqueio) && (
        <div className="col-span-full flex flex-wrap items-center gap-2 sm:col-start-2 sm:col-end-4">
          {podeCorrigir && l.acoes.corrigir && (
            <button type="button" className={botao} onClick={porContado ? aoCorrigirContado : aoCorrigir}>
              <Pencil className="h-4 w-4" aria-hidden="true" />
              {porContado ? 'Corrigir o contado' : corrigida ? 'Corrigir de novo' : l.acoes.soCusto && !l.acoes.desfazer ? 'Corrigir o custo' : 'Corrigir'}
            </button>
          )}
          {podeCorrigir && l.acoes.desfazer && (
            <button type="button" className={`${botao} text-destructive hover:bg-destructive/10`} onClick={aoDesfazer}>
              <Undo2 className="h-4 w-4" aria-hidden="true" />
              {porContado ? 'Desfazer o ajuste' : 'Desfazer'}
            </button>
          )}
          {l.acoes.bloqueio && (ninguem || l.acoes.soCusto) && !desfeita && (
            <span className="text-sm text-secondary-foreground">{l.acoes.bloqueio}</span>
          )}
        </div>
      )}
    </li>
  );
}
