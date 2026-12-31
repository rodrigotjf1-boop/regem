'use client';

import { useEffect, useRef } from 'react';
import { ArrowDownWideNarrow, ChevronDown, Search, SlidersHorizontal } from 'lucide-react';
import type { OrdemDaFila } from '@/lib/atendimento';
import { cn } from '@/lib/utils';
import type { AbaDaFila, VistaDaFila } from './filtros';
import { Menu, type ItemDoMenu } from './menu';

export const NOME_DA_VISTA: Record<VistaDaFila, string> = {
  fila: 'Fila de atendimento',
  conversas: 'Conversas agora',
  abertura: 'Para a abertura',
  responsavel: 'Recados',
  resolvidos: 'Resolvidos hoje',
};

const ORDENS: { v: OrdemDaFila; nome: string; curto: string }[] = [
  { v: 'prioridade', nome: 'Prioridade e espera', curto: 'Prioridade' },
  { v: 'espera', nome: 'Maior espera', curto: 'Maior espera' },
  { v: 'recentes', nome: 'Mais recentes', curto: 'Recentes' },
];
const ABAS: { v: AbaDaFila; nome: string }[] = [
  { v: 'abertos', nome: 'Abertos' },
  { v: 'comigo', nome: 'Comigo' },
  { v: 'aguardando', nome: 'Aguardando' },
];

/** O título da fila: um botão que troca o que a região mostra. "Conversas agora", "Para a abertura" e "Recados" só entram quando existem. */
export function TituloDaFila({ vista, vistas, aoIr }: { vista: VistaDaFila; vistas: { v: VistaDaFila; contagem: number | '…' }[]; aoIr: (v: VistaDaFila) => void }) {
  const itens: ItemDoMenu[] = vistas.map(({ v, contagem }) => ({
    chave: v,
    rotulo: NOME_DA_VISTA[v],
    contagem,
    marcado: vista === v,
    marcas: { 'data-vista': v },
    aoTocar: () => aoIr(v),
  }));
  return (
    <h2 className="min-w-0 flex-1 basis-40 font-display text-lg font-bold">
      <Menu rotulo="O que mostrar" itens={itens} alinhar="esquerda" className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-md text-left">
        <span id="titulo-fila" className="min-w-0 break-words">
          {NOME_DA_VISTA[vista]}
        </span>
        <ChevronDown aria-hidden="true" className="h-4 w-4 flex-none" />
      </Menu>
    </h2>
  );
}

export function OrdemDaLista({ ordem, aoMudar }: { ordem: OrdemDaFila; aoMudar: (o: OrdemDaFila) => void }) {
  const atual = ORDENS.find((o) => o.v === ordem)!;
  return (
    <Menu
      rotulo="Ordem da fila"
      nomeDoBotao={`Ordem da fila: ${atual.nome}`}
      itens={ORDENS.map((o) => ({ chave: o.v, rotulo: o.nome, marcado: ordem === o.v, aoTocar: () => aoMudar(o.v) }))}
      className="inline-flex min-h-11 flex-none items-center gap-1.5 whitespace-nowrap rounded-md px-1 text-sm font-medium text-secondary-foreground hover:text-foreground"
    >
      <ArrowDownWideNarrow aria-hidden="true" className="h-4 w-4" />
      {atual.curto}
    </Menu>
  );
}

/** Uma busca só para tudo o que se sabe do cliente. Ctrl+K (ou ⌘K) leva a ela de qualquer lugar da tela. */
export function BuscaDaFila({ valor, aoMudar, aoFiltrar, filtrando }: { valor: string; aoMudar: (v: string) => void; aoFiltrar: () => void; filtrando: number }) {
  const campo = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const atalho = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return;
      // Com um diálogo aberto, o foco é dele; com a fila escondida (o caso aberto no estreito), não há busca à vista.
      if (document.querySelector('[aria-modal="true"]') || !campo.current?.offsetParent) return;
      e.preventDefault();
      campo.current.focus();
      campo.current.select();
    };
    window.addEventListener('keydown', atalho);
    return () => window.removeEventListener('keydown', atalho);
  }, []);
  return (
    <div className="flex items-center gap-2">
      <div className="relative min-w-0 flex-1">
        <label htmlFor="busca-atendimento" className="sr-only">
          Buscar cliente, pedido ou telefone
        </label>
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-secondary-foreground" />
        <input
          ref={campo}
          id="busca-atendimento"
          type="search"
          value={valor}
          onChange={(e) => aoMudar(e.target.value)}
          placeholder="Buscar cliente, pedido ou telefone"
          autoComplete="off"
          className="h-11 w-full min-w-0 text-ellipsis rounded-md border border-input bg-secondary pl-9 pr-2 text-base text-foreground placeholder:text-secondary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
        />
      </div>
      <button
        type="button"
        id="bt-filtro-atendimento"
        aria-haspopup="dialog"
        aria-label={filtrando ? `Filtrar a fila: ${filtrando} ${filtrando === 1 ? 'filtro ligado' : 'filtros ligados'}` : 'Filtrar a fila'}
        onClick={aoFiltrar}
        className={cn(
          'grid h-11 w-11 flex-none place-items-center rounded-md border hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          filtrando ? 'border-primary bg-primary/10' : 'border-input bg-card',
        )}
      >
        <SlidersHorizontal aria-hidden="true" className="h-4 w-4" />
      </button>
    </div>
  );
}

export function AbasDaFila({ aba, contagens, aoMudar }: { aba: AbaDaFila; contagens: Record<AbaDaFila, number | '…'>; aoMudar: (a: AbaDaFila) => void }) {
  return (
    <div role="group" aria-label="Situação" className="flex justify-between gap-x-2 border-b border-border px-4 sm:px-5">
      {ABAS.map(({ v, nome }) => {
        const ligada = aba === v;
        return (
          <button
            key={v}
            type="button"
            data-aba={v}
            aria-pressed={ligada}
            onClick={() => aoMudar(v)}
            className={cn(
              '-mb-px inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap border-b-[3px] text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              ligada ? 'border-primary font-bold' : 'border-transparent text-secondary-foreground hover:text-foreground',
            )}
          >
            {nome}
            <span className={cn('rounded-md px-1.5 py-px font-mono text-xs font-semibold', ligada ? 'bg-[#FCEAC8] text-[#744A00]' : 'bg-[#EDF1F5] text-secondary-foreground')}>
              {contagens[v]}
            </span>
          </button>
        );
      })}
    </div>
  );
}
