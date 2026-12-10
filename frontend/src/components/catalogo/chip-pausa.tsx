'use client';

import { cn } from '@/lib/utils';

// O "No ar / Pausado" de um canal (Gestão do catálogo › Produtos e preços). Um botão de liga/desliga (`aria-pressed` =
// pausado); a bolinha dá a cor, o texto fica em tinta (contraste nos dois estados). `desligado` = o motivo de não poder
// mudar agora (o "Em falta" do complemento, o servidor da loja desatualizado): o botão fica desligado e o motivo vai no
// título e no leitor de tela. `rotulos` troca as palavras (a TV: "À venda na TV / Esgotado na TV", TT-4).
export function ChipPausa({
  pausado,
  onde,
  nome,
  ocupado = false,
  desligado,
  rotulos,
  aoMudar,
}: {
  pausado: boolean;
  /** "no Regem" / "no iFood": entra no rótulo do leitor de tela. */
  onde: string;
  nome: string;
  ocupado?: boolean;
  desligado?: string | null;
  /** As palavras do chip e do leitor de tela, quando não são "No ar / Pausado". */
  rotulos?: { noAr: string; pausado: string; leitor: string };
  aoMudar: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={pausado}
      aria-label={`${rotulos ? rotulos.leitor : `Pausado ${onde}`}: ${nome}${desligado ? ` (${desligado})` : ''}`}
      title={desligado ?? undefined}
      disabled={ocupado || !!desligado}
      onClick={aoMudar}
      className={cn(
        'inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60',
        pausado ? 'border-warn bg-warn/15 text-foreground' : 'border-input bg-card text-foreground hover:bg-secondary',
      )}
    >
      <span className={cn('h-2 w-2 flex-none rounded-full', pausado ? 'bg-warn' : 'bg-ok')} aria-hidden="true" />
      {ocupado ? 'Salvando…' : pausado ? (rotulos?.pausado ?? 'Pausado') : (rotulos?.noAr ?? 'No ar')}
    </button>
  );
}
