'use client';

import { EllipsisVertical } from 'lucide-react';
import { Menu, type ItemDoMenu } from './menu';

/** O "⋮ Mais" da barra do topo: o que não serve a cada mensagem. O ponto diz que algo ali dentro espera a pessoa. */
export function MenuMais({ itens }: { itens: ItemDoMenu[] }) {
  if (!itens.length) return null;
  const pede = itens.some((i) => i.alerta);
  return (
    <Menu
      rotulo="Mais ações do atendimento"
      nomeDoBotao={pede ? 'Mais ações, com algo esperando você' : 'Mais ações'}
      itens={itens}
      id="bt-mais-atendimento"
      className="relative inline-flex min-h-11 flex-none items-center gap-1.5 whitespace-nowrap rounded-md border border-input bg-card px-3 text-sm font-semibold hover:bg-secondary"
    >
      <EllipsisVertical aria-hidden="true" className="h-4 w-4" />
      Mais
      {pede && <span aria-hidden="true" data-pede-a-pessoa className="absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-card bg-destructive" />}
    </Menu>
  );
}
