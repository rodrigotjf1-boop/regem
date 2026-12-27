'use client';

import { Pencil, Trash2, Undo2 } from 'lucide-react';
import { comSinal, numero, reais, type ItemDoDocumento, type TipoDoDocumento } from '@/lib/movimentacoes';
import { cn } from '@/lib/utils';

const botao =
  'inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-md border border-input bg-card px-2.5 text-sm font-semibold hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';
const icone =
  'inline-grid h-10 w-10 place-items-center rounded-md border bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45';

const DIVERGENCIA: Record<string, string> = {
  parcial: 'veio a menos', nao_veio: 'não veio', danificado: 'danificado', excedente: 'veio a mais', validade_curta: 'validade curta', item_trocado: 'veio outro produto',
};

/**
 * Um item da gaveta do documento (M3 — "Pela nota e pela contagem" do protótipo). No pedido e na nota: o que entrou (com o custo
 * e o selo "Entrada fora do custo"), a correção com o antes riscado, "Corrigir" e "Desfazer este item". Na contagem: o que o
 * sistema tinha, o ajuste e o contado, com o lápis (corrigir o contado) e a lixeira (desfazer o ajuste), como no Alô Chefia.
 * A régua é a do servidor (`acoes`); o motivo do bloqueio aparece escrito.
 */
export function ItemDoDocumentoLinha({
  tipo,
  item,
  verValores,
  podeCorrigir,
  aoCorrigir,
  aoDesfazer,
}: {
  tipo: TipoDoDocumento;
  item: ItemDoDocumento;
  verValores: boolean;
  podeCorrigir: boolean;
  aoCorrigir: () => void;
  aoDesfazer: () => void;
}) {
  const l = item.linha;
  const un = item.produto.unidade;
  const desfeita = l?.correcao?.estado === 'desfeita';
  const corrigida = l?.correcao?.estado === 'corrigida';
  const podeC = podeCorrigir && !!l?.acoes.corrigir;
  const podeD = podeCorrigir && !!l?.acoes.desfazer;
  const bloqueio = l?.acoes.bloqueio && !desfeita && (!l.acoes.corrigir || l.acoes.soCusto) ? l.acoes.bloqueio : null;

  if (tipo === 'contagem') {
    const ajuste = Number(l?.quantidade ?? 0);
    const contado = l?.contado ?? item.contado ?? null;
    const base = contado != null ? contado - ajuste : null;
    const contadoAntes = corrigida && base != null && l?.correcao ? base + Number(l.correcao.antes.quantidade) : null;
    return (
      <li className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 border-b border-border py-3 last:border-b-0 ${desfeita ? 'opacity-75' : ''}`}>
        <div className="min-w-0 space-y-0.5">
          <b className="block break-words font-display">{item.produto.nome}</b>
          {!l ? (
            <p className="text-sm text-secondary-foreground">Não contado nesta contagem.</p>
          ) : (
            <p className="text-sm text-secondary-foreground">
              o sistema tinha {numero(base)} {un} ·{' '}
              {l.semLancamento ? 'bateu, sem ajuste' : desfeita ? <><s>ajuste {comSinal(Number(l.correcao?.antes.quantidade ?? 0))} {un}</s> desfeito</> : `ajuste ${comSinal(ajuste)} ${un}`}
            </p>
          )}
          <div className="flex flex-wrap gap-1.5">
            {corrigida && <span className="rounded-full bg-ok/15 px-2 py-0.5 text-xs font-semibold">Corrigido</span>}
            {desfeita && <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold">Ajuste desfeito</span>}
            {l?.correcao?.liberadoPor && <span className="text-xs text-secondary-foreground">autorizado por {l.correcao.liberadoPor}</span>}
          </div>
        </div>
        <div className="text-right">
          <span className="block text-xs text-secondary-foreground">Contado</span>
          <span className="font-mono text-base font-bold">
            {contadoAntes != null && <s className="mr-1 font-normal text-secondary-foreground">{numero(contadoAntes)}</s>}
            {contado == null ? '—' : `${numero(contado)} ${un}`}
          </span>
        </div>
        {bloqueio && <p className="col-span-full rounded-md bg-warn/10 px-3 py-1.5 text-sm">{bloqueio}</p>}
        {l && podeCorrigir && (
          <div className="col-span-full flex gap-2">
            <button type="button" className={`${icone} border-input`} disabled={!podeC} onClick={aoCorrigir} aria-label={`Corrigir o contado de ${item.produto.nome}`}>
              <Pencil className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`${icone} border-destructive/40 text-destructive hover:bg-destructive/10`}
              disabled={!podeD}
              onClick={aoDesfazer}
              aria-label={`Desfazer o ajuste de ${item.produto.nome}`}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </li>
    );
  }

  // Pedido e nota.
  const div = item.divergencia && item.divergencia !== 'ok' ? DIVERGENCIA[item.divergencia] ?? item.divergencia : null;
  return (
    <li className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 border-b border-border py-3 last:border-b-0 ${desfeita ? 'opacity-75' : ''}`}>
      <div className="min-w-0 space-y-0.5">
        <b className="block break-words font-display">{item.produto.nome}</b>
        {!l ? (
          <p className="text-sm text-secondary-foreground">
            Não entrou no estoque{div ? ` (${div})` : ''} · pedido {numero(item.esperado)} {un}
          </p>
        ) : (
          <p className="break-words font-mono text-sm">
            {corrigida && l.correcao && (
              // Cada valor é um bloco: no estreito o atual desce inteiro para a linha de baixo, nunca partido ao meio.
              <s className="mr-1 inline-block max-w-full text-secondary-foreground">
                {numero(l.correcao.antes.quantidade)} {un}
                {verValores && l.correcao.antes.custoUnitario != null ? ` × ${reais(l.correcao.antes.custoUnitario)}` : ''}
              </s>
            )}
            <span className={cn('inline-block max-w-full', desfeita && 'line-through')}>
              {numero(desfeita ? l.correcao?.antes.quantidade : l.quantidade)} {un}
              {verValores && l.custoUnitario != null && !desfeita ? ` × ${reais(l.custoUnitario)}` : ''}
            </span>
            {div && <span className="ml-1 font-sans text-secondary-foreground">· {div}</span>}
          </p>
        )}
        <div className="flex flex-wrap gap-1.5">
          {corrigida && <span className="rounded-full bg-ok/15 px-2 py-0.5 text-xs font-semibold">Corrigido</span>}
          {desfeita && <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold">Desfeito</span>}
          {l?.custoForaDaFaixa && !desfeita && <span className="rounded-full bg-warn/20 px-2 py-0.5 text-xs font-semibold">Entrada fora do custo</span>}
          {l?.correcao?.liberadoPor && <span className="text-xs text-secondary-foreground">autorizado por {l.correcao.liberadoPor}</span>}
        </div>
      </div>
      <div className="text-right font-mono text-sm">
        {verValores && l && l.custoUnitario != null && !desfeita ? reais(Number(l.quantidade) * Number(l.custoUnitario)) : ''}
      </div>
      {l?.custoForaDaFaixa && !desfeita && (
        <p className="col-span-full rounded-md bg-warn/10 px-3 py-1.5 text-sm">
          O custo saiu da faixa da entrada anterior (menos da metade ou mais do dobro): confira a embalagem da nota.
        </p>
      )}
      {bloqueio && <p className="col-span-full text-sm text-secondary-foreground">{bloqueio}</p>}
      {l && podeCorrigir && (podeC || podeD) && (
        <div className="col-span-full flex flex-wrap gap-2">
          {podeC && (
            <button type="button" className={botao} onClick={aoCorrigir}>
              <Pencil className="h-4 w-4" aria-hidden="true" />
              {corrigida ? 'Corrigir de novo' : l.acoes.soCusto && !l.acoes.desfazer ? 'Corrigir o custo' : 'Corrigir'}
            </button>
          )}
          {podeD && (
            <button type="button" className={`${botao} text-destructive hover:bg-destructive/10`} onClick={aoDesfazer}>
              <Undo2 className="h-4 w-4" aria-hidden="true" />
              Desfazer este item
            </button>
          )}
        </div>
      )}
    </li>
  );
}
