'use client';

import { Minus, Pencil, Plus, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AvisoQueSeguiu } from '@/lib/aviso-da-conta';

const brl = (n: number) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export type ItemDoPedido = {
  key: string;
  produtoId: string;
  variacaoId?: string;
  complementos?: string[]; // ids das opções escolhidas (o id repetido conta)
  observacao?: string;
  nome: string;
  escolhas?: string[]; // "+ 2x Bacon", "sem Cebola"
  preco: number; // unitário, já com os adicionais
  qtd: number;
  aviso?: AvisoQueSeguiu; // quem lançou viu o aviso da regra e seguiu com este motivo: vai junto da venda
};

// Uma linha do pedido no balcão, em UMA faixa: quantidade (− n +), o item (tocar abre escolhas e
// observação — o lápis pequeno ao lado do nome avisa), o valor e o botão de tirar. Onde a coluna é
// estreita a faixa quebra sozinha em duas (o valor e o botão descem) — nada rola para o lado.
// Pedido do dono (22/12/2026: "os botões estão pequenos fazendo levar tempo no registro dos produtos"): os botões com
// 44 px, o nome com 16 px e as escolhas e a observação com 14 px no ink-2 (o cinza claro de antes quase não se lia).
export function LinhaDoPedido({
  item,
  destaque,
  onQtd,
  onEditar,
  onTirar,
}: {
  item: ItemDoPedido;
  destaque?: boolean; // acabou de entrar ou de mudar
  onQtd: (delta: number) => void;
  onEditar: () => void;
  onTirar: () => void;
}) {
  const botao = 'grid h-11 w-11 flex-none place-items-center rounded-md hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  return (
    <li
      data-linha={item.key}
      className={cn(
        'flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-dashed border-border px-1 py-1.5 transition-colors duration-700 last:border-b-0',
        destaque && 'bg-primary/15',
      )}
    >
      <div role="group" aria-label={`Quantidade de ${item.nome}`} className="flex flex-none items-center rounded-md border border-input bg-card">
        <button type="button" onClick={() => onQtd(-1)} disabled={item.qtd <= 1} aria-label={`Diminuir ${item.nome}`} className={cn(botao, 'disabled:opacity-30')}>
          <Minus className="h-5 w-5" aria-hidden="true" />
        </button>
        <span className="w-8 text-center font-mono text-lg font-bold">{item.qtd}</span>
        <button type="button" onClick={() => onQtd(1)} aria-label={`Aumentar ${item.nome}`} className={botao}>
          <Plus className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <button
        type="button"
        onClick={onEditar}
        title="Escolhas e observação"
        aria-label={`${item.nome}: escolhas e observação`}
        className="min-h-11 min-w-[8.5rem] flex-1 rounded-md px-1 py-0.5 text-left hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="block text-base font-bold leading-tight">
          {item.nome}
          <Pencil className="ml-1.5 inline h-3.5 w-3.5 align-baseline text-muted-foreground" aria-hidden="true" />
        </span>
        {!!item.escolhas?.length && <span className="block text-sm leading-snug text-secondary-foreground">{item.escolhas.join(' · ')}</span>}
        {item.observacao && <span className="block text-sm font-semibold leading-snug text-foreground">obs: {item.observacao}</span>}
      </button>
      <span className="ml-auto flex flex-none items-center gap-1">
        <b className="mr-1 whitespace-nowrap font-mono text-base">{brl(item.preco * item.qtd)}</b>
        <button type="button" onClick={onTirar} aria-label={`Tirar ${item.nome} do pedido`} className={cn(botao, 'border border-input text-destructive')}>
          <Trash2 className="h-5 w-5" aria-hidden="true" />
        </button>
      </span>
    </li>
  );
}
