'use client';

import { horaDe } from '@/lib/agendado-aguarda';
import type { RecadoNaLoja } from '@/lib/recado-da-entrega';

// O RECADO DO CLIENTE À ENTREGA (F2b da Q9 — `mockups/regem-chat-ponte-como-whatsapp.html`, vista "Na loja"): o bloco no pedido
// do Painel do Delivery, com o "Visto", e o mesmo bloco sem botão no "Quem leva?". O texto quebra a linha (nunca alarga a
// tabela — V45); a hora no fuso da operação.
export function RecadoDaEntrega({
  recado,
  numero,
  aoVisto,
  marcando = false,
}: {
  recado: RecadoNaLoja;
  /** O número do pedido já escrito ("#4821"), quando o bloco aparece fora da linha dele (o "Quem leva?" com vários pedidos). */
  numero?: string | null;
  /** Sem ele, o bloco só mostra (o "Quem leva?"). */
  aoVisto?: (id: string) => void;
  marcando?: boolean;
}) {
  const hora = recado.criadoEm ? horaDe(recado.criadoEm) : '';
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border-[1.5px] border-primary/50 bg-primary/10 px-3 py-2"
      data-recado-da-entrega={recado.id}
    >
      <p className="m-0 min-w-0 flex-[1_1_200px] break-words text-[13px] leading-snug text-foreground [overflow-wrap:anywhere]">
        <span aria-hidden="true">📝 </span>
        <b>
          Recado do cliente{numero ? ` · ${numero}` : ''}
          {hora ? ` (${hora})` : ''}:
        </b>{' '}
        {recado.texto}
      </p>
      {aoVisto && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            aoVisto(recado.id);
          }}
          onKeyDown={(e) => e.stopPropagation()}
          disabled={marcando}
          aria-label={`Visto: recado do cliente${hora ? ` das ${hora}` : ''}`}
          className="h-8 flex-none rounded-md border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        >
          {marcando ? 'Marcando…' : 'Visto'}
        </button>
      )}
    </div>
  );
}
