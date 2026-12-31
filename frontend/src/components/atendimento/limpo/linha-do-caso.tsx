'use client';

import { Clock3 } from 'lucide-react';
import {
  ROTULO_DO_ASSUNTO,
  hora,
  nomeDoCliente,
  nomeDoProblema,
  numeroDoPedidoDoCaso,
  recadoDe,
  responsavelDe,
  tempoDaFila,
  type CasoDaFila,
} from '@/lib/atendimento';
import { nivelDoCaso } from '@/lib/triagem';
import { cn } from '@/lib/utils';
import { Iniciais } from './iniciais';
import { NivelEscrito } from './nivel-escrito';

/** Com quem está, numa palavra. "Rascunho" vem antes: é o que a pessoa começou e não mandou. */
function comQuem(c: CasoDaFila, eu: string | null, rascunho: boolean): string {
  if (rascunho && c.situacao !== 'resolvido') return 'Rascunho';
  if (c.situacao === 'resolvido') return c.resolvidoPorNome ? `por ${c.resolvidoPorNome}` : '';
  if (c.situacao === 'abertura') return `Recado das ${hora(recadoDe(c)?.em ?? c.criadoEm)}`;
  if (c.situacao === 'responsavel') return 'Recado';
  if (c.situacao === 'aguardando') return 'Aguardando';
  if (!c.responsavelId) return 'Sem responsável';
  return c.responsavelId === eu ? 'Comigo' : c.responsavelNome ?? 'Com alguém';
}

/** Um caso na fila: três linhas e nada mais. O resto (por quê, resumo, selos) está em "Detalhes do atendimento". */
export function LinhaDoCaso({
  caso: c,
  agora,
  eu,
  aberto,
  rascunho,
  aoAbrir,
}: {
  caso: CasoDaFila;
  agora: number | null;
  eu: string | null;
  aberto: boolean;
  rascunho: boolean;
  aoAbrir: (id: string) => void;
}) {
  const nome = nomeDoCliente(c);
  const tempo = tempoDaFila(c, agora);
  const recado = responsavelDe(c);
  const vivo = c.situacao !== 'resolvido';
  return (
    <li>
      <button
        type="button"
        data-caso-da-fila={c.id}
        aria-current={aberto ? 'true' : undefined}
        onClick={() => aoAbrir(c.id)}
        className={cn(
          'relative flex w-full items-start gap-3 border-b border-border py-3 pl-4 pr-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:pl-5 sm:pr-4',
          aberto ? 'bg-[var(--linha-escolhida)] shadow-[inset_4px_0_0_hsl(var(--primary))]' : 'hover:bg-secondary',
        )}
      >
        <Iniciais nome={nome} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate font-bold">{nome}</span>
            {tempo && (
              <span data-tempo className={cn('flex flex-none items-center gap-1 whitespace-nowrap font-mono text-xs', tempo.urgente ? 'font-bold text-destructive' : 'text-secondary-foreground')}>
                <Clock3 aria-hidden="true" className="h-3.5 w-3.5" />
                <span aria-hidden="true">{tempo.texto}</span>
                <span className="sr-only">{tempo.leitura}</span>
              </span>
            )}
          </span>
          <span className="mt-0.5 block truncate text-sm text-secondary-foreground">
            {numeroDoPedidoDoCaso(c) ?? 'Sem pedido'}
            <span aria-hidden="true"> · </span>
            <span data-responsavel={recado ? '' : undefined}>{recado ? ROTULO_DO_ASSUNTO[recado.assunto] ?? 'Recado' : nomeDoProblema(c)}</span>
          </span>
          <span className="mt-1 flex items-center justify-between gap-2 text-xs">
            {vivo ? <NivelEscrito nivel={nivelDoCaso(c)} /> : <span className="font-semibold text-secondary-foreground">Resolvido</span>}
            <span data-recado={c.situacao === 'abertura' ? '' : undefined} className={cn('min-w-0 truncate text-secondary-foreground', rascunho && 'font-semibold text-foreground')}>
              {comQuem(c, eu, rascunho)}
            </span>
          </span>
        </span>
      </button>
    </li>
  );
}
