'use client';

import { ChevronLeft } from 'lucide-react';
import { ConversaDoRobo } from '@/components/atendimento/conversa-do-robo';
import { idDaConversa, tituloDaConversa, type ConversaAgora } from '@/lib/atendimento';
import { cn } from '@/lib/utils';

/** "Conversas agora" na região da direita: a conversa que ainda não virou caso, só leitura, e "Assumir a conversa". */
export function ConversaSemCaso({
  conversa,
  roboResponde,
  podeAssumir,
  escondida,
  aoAssumir,
  aoMexer,
  aoVoltar,
}: {
  conversa: ConversaAgora;
  roboResponde: boolean;
  podeAssumir: boolean;
  escondida: boolean;
  aoAssumir: (casoId: string | null) => Promise<void>;
  aoMexer: () => void;
  /** Só com uma região por vez. */
  aoVoltar?: () => void;
}) {
  return (
    <section
      data-conversa-sem-caso
      aria-label={tituloDaConversa(conversa)}
      tabIndex={-1}
      hidden={escondida}
      onPointerDownCapture={aoMexer}
      onFocusCapture={aoMexer}
      className={cn('flex min-h-0 min-w-0 flex-1 flex-col bg-card outline-none', escondida && 'hidden')}
    >
      {aoVoltar && (
        <button
          type="button"
          onClick={aoVoltar}
          className="flex min-h-11 flex-none items-center gap-1 border-b border-border px-3 text-left text-sm font-semibold hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <ChevronLeft aria-hidden="true" className="h-5 w-5 flex-none" />
          Voltar à fila
        </button>
      )}
      <div data-rola className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <ConversaDoRobo key={idDaConversa(conversa)} conversa={conversa} roboResponde={roboResponde} podeAssumir={podeAssumir} aoAssumir={aoAssumir} />
      </div>
    </section>
  );
}
