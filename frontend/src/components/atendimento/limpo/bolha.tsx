'use client';

import type { ReactNode } from 'react';
import { Forward } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * A mensagem na conversa do caso: o cliente à esquerda, no branco; a loja (a equipe, o robô e o aviso automático) à direita, no azul-marinho, com
 * quem falou escrito pequeno. A que não saiu volta ao branco com a borda vermelha: sobre o azul, o vermelho não se lê.
 */
export function Bolha({
  daLoja,
  quem,
  hora,
  situacao,
  falhou = false,
  doRobo = false,
  acao,
  aoEncaminhar,
  children,
}: {
  daLoja: boolean;
  quem?: string | null;
  hora: string;
  /** "✓ enviada", "✕ não saiu: …" — só nas da loja. */
  situacao?: ReactNode;
  falhou?: boolean;
  doRobo?: boolean;
  /** "Corrigir" nas falas do atendente virtual. */
  acao?: ReactNode;
  /** Só na mensagem do cliente com texto, com o entregador na rua. */
  aoEncaminhar?: () => void;
  children: ReactNode;
}) {
  return (
    <div className={cn('flex min-w-0', daLoja ? 'justify-end' : 'justify-start')} data-do-robo={doRobo ? '' : undefined}>
      <div className="flex min-w-0 max-w-[85%] flex-col items-start sm:max-w-[min(77%,36rem)]">
        <div
          className={cn(
            'min-w-0 max-w-full rounded-lg border px-3 pb-1.5 pt-2 text-base leading-[1.45] sm:px-3.5 sm:pb-2 sm:pt-2.5',
            !daLoja && 'rounded-tl-sm border-border bg-card text-foreground',
            daLoja && 'self-end rounded-tr-sm',
            daLoja && (falhou ? 'border-destructive bg-card text-foreground' : 'border-[#19374a] bg-[#19374a] text-white'),
          )}
        >
          {children}
          <span
            className={cn(
              'mt-1 flex min-w-0 flex-wrap items-center justify-end gap-x-1.5 text-xs leading-snug',
              daLoja && !falhou ? 'text-[#c2d8e6]' : 'text-secondary-foreground',
            )}
          >
            {quem && <span className="min-w-0 break-words">{quem}</span>}
            <span className="font-mono">{hora}</span>
            {situacao && <span className={cn('min-w-0 break-words font-semibold', falhou && 'text-destructive')}>{situacao}</span>}
          </span>
          {acao}
        </div>
        {aoEncaminhar && (
          <button
            type="button"
            onClick={aoEncaminhar}
            title="Encaminhar ao entregador"
            className="flex min-h-11 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-secondary-foreground hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-8"
          >
            <Forward className="h-4 w-4 flex-none" aria-hidden="true" />
            Encaminhar
          </button>
        )}
      </div>
    </div>
  );
}
