'use client';

import { Clock3 } from 'lucide-react';
import {
  ROTULO_DO_ASSUNTO,
  hora,
  nomeDaOrigem,
  nomeDoCliente,
  nomeDoProblema,
  numeroDeOrigem,
  origemDoCaso,
  recadoDe,
  responsavelDe,
  telefoneAoLadoDoNome,
  tempoDaFila,
  type CasoDaFila,
} from '@/lib/atendimento';
import { nivelDoCaso } from '@/lib/triagem';
import { cn } from '@/lib/utils';
import { LogoDaOrigem } from '../logo-da-origem';
import { NivelEscrito } from './nivel-escrito';

const SEM_NINGUEM = 'Sem responsável';

/** Com quem está, numa palavra. "Rascunho" vem antes: é o que a pessoa começou e não mandou. */
function comQuem(c: CasoDaFila, eu: string | null, rascunho: boolean): string {
  if (rascunho && c.situacao !== 'resolvido') return 'Rascunho';
  if (c.situacao === 'resolvido') return c.resolvidoPorNome ? `por ${c.resolvidoPorNome.trim().split(/\s+/)[0]}` : '';
  if (c.situacao === 'abertura') return `Recado das ${hora(recadoDe(c)?.em ?? c.criadoEm)}`;
  if (c.situacao === 'responsavel') return 'Recado';
  if (c.situacao === 'aguardando') return 'Aguardando';
  if (!c.responsavelId) return SEM_NINGUEM;
  return c.responsavelId === eu ? 'Comigo' : c.responsavelNome ?? 'Com alguém';
}

/** Um caso na fila, em três linhas: quem é (com o telefone), de onde veio o pedido e o número, e o problema. O resto está em "Detalhes do atendimento". */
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
  const telefone = telefoneAoLadoDoNome(c);
  const numero = numeroDeOrigem(c);
  const quem = comQuem(c, eu, rascunho);
  const ninguem = quem === SEM_NINGUEM;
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
        <LogoDaOrigem origem={origemDoCaso(c)} className="mt-0.5" />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 truncate font-bold">{nomeDoCliente(c)}</span>
            {telefone && <span className="flex-none whitespace-nowrap text-xs text-secondary-foreground">{telefone}</span>}
          </span>
          <span className="mt-0.5 flex items-baseline justify-between gap-2">
            <span data-origem className="min-w-0 truncate text-sm">
              {nomeDaOrigem(origemDoCaso(c))}
              {(numero || !c.pedidoId) && <span aria-hidden="true"> · </span>}
              {numero ? <span className="font-bold">#{numero}</span> : !c.pedidoId && <span className="text-secondary-foreground">sem pedido</span>}
            </span>
            {tempo && (
              <span data-tempo className={cn('flex flex-none items-center gap-1 whitespace-nowrap font-mono text-xs', tempo.urgente ? 'font-bold text-destructive' : 'text-secondary-foreground')}>
                <Clock3 aria-hidden="true" className="h-3.5 w-3.5" />
                <span aria-hidden="true">{tempo.texto}</span>
                <span className="sr-only">{tempo.leitura}</span>
              </span>
            )}
          </span>
          <span className="mt-1 flex min-w-0 items-center gap-2 text-xs text-secondary-foreground">
            <span className="flex-none">{vivo ? <NivelEscrito nivel={nivelDoCaso(c)} /> : <span className="font-semibold">Resolvido</span>}</span>
            <span data-responsavel={recado ? '' : undefined} className="min-w-0 flex-1 truncate">
              {recado ? ROTULO_DO_ASSUNTO[recado.assunto] ?? 'Recado' : nomeDoProblema(c)}
            </span>
            {/* Ninguém ainda é o comum na fila: escrito em toda linha, só enchia a tela. Quem ouve a tela continua sabendo. */}
            {quem && (
              <span data-recado={c.situacao === 'abertura' ? '' : undefined} className={cn('flex-none', ninguem ? 'sr-only' : 'max-w-[45%] truncate', rascunho && 'font-semibold text-foreground')}>
                {quem}
              </span>
            )}
          </span>
        </span>
      </button>
    </li>
  );
}
