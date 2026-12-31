import type { DragEvent, ReactNode } from 'react';

/** A caixa da conversa: na tela limpa ocupa a altura do painel, sem título nem borda (o cabeçalho do caso já diz quem é); fora dela, o bloco de antes. */
export function MolduraDaConversa({
  cheia,
  id,
  nome,
  aoLado,
  onDragOver,
  onDrop,
  children,
}: {
  cheia?: boolean;
  id: string;
  /** "Conversa no WhatsApp", "Chat do iFood com …": o título, ou só o nome da região quando ele não aparece. */
  nome: string;
  aoLado?: ReactNode;
  onDragOver?: (e: DragEvent) => void;
  onDrop?: (e: DragEvent) => void;
  children: ReactNode;
}) {
  if (cheia) {
    return (
      <section aria-label={nome} onDragOver={onDragOver} onDrop={onDrop} className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
        {children}
      </section>
    );
  }
  return (
    <section aria-labelledby={id} onDragOver={onDragOver} onDrop={onDrop} className="min-w-0 rounded-lg border border-border bg-card p-1 text-sm">
      <h4 id={id} className="flex flex-wrap items-baseline justify-between gap-x-3 px-2 pb-2 pt-2 font-display text-sm font-bold">
        <span className="min-w-0 break-words">{nome}</span>
        {aoLado && <span className="font-body text-xs font-semibold text-secondary-foreground">{aoLado}</span>}
      </h4>
      {children}
    </section>
  );
}
