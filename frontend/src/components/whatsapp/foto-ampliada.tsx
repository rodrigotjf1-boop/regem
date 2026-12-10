'use client';

import { Download } from 'lucide-react';
import { Dialogo } from '@/components/ui/sobreposto';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

// A foto da conversa do WhatsApp em tamanho grande (Delivery › WhatsApp e a conversa do caso em Atendimento): o
// cliente manda a foto do pedido que chegou errado e a equipe precisa ver o detalhe. O diálogo é o de sempre (o Esc
// fecha só ele, o foco volta à miniatura), a foto cabe na tela sem rolar de lado e "Baixar a foto" guarda a prova.

const EXTENSAO: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

/** Nome do arquivo ao baixar: a extensão pelo tipo que o servidor devolveu (data:image/png;base64,… → png). */
export function nomeDoArquivo(dataUrl: string, id: string): string {
  const tipo = /^data:([^;,]+)/.exec(dataUrl)?.[1]?.toLowerCase() ?? '';
  const pedaco = String(id ?? '').replace(/[^A-Za-z0-9]/g, '').slice(-12) || 'foto';
  return `foto-whatsapp-${pedaco}.${EXTENSAO[tipo] ?? 'jpg'}`;
}

export function FotoAmpliada({
  src,
  legenda,
  daLoja,
  id,
  aoFechar,
}: {
  src: string;
  legenda: string;
  daLoja: boolean;
  id: string;
  aoFechar: () => void;
}) {
  const quem = daLoja ? 'Foto enviada pela loja' : 'Foto enviada pelo cliente';
  return (
    <Dialogo
      titulo={quem}
      aoFechar={aoFechar}
      largura="lg"
      rodape={
        <>
          <a href={src} download={nomeDoArquivo(src, id)} className={cn(buttonVariants({ variant: 'outline' }))}>
            <Download className="h-4 w-4" aria-hidden="true" />
            Baixar a foto
          </a>
          <button type="button" onClick={aoFechar} className={cn(buttonVariants())} data-foco-inicial>
            Fechar
          </button>
        </>
      }
    >
      <figure className="m-0 flex min-w-0 flex-col items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={legenda || quem} className="h-auto max-h-[65dvh] w-auto max-w-full rounded-md object-contain" />
        {legenda && <figcaption className="w-full whitespace-pre-wrap break-words text-sm text-foreground">{legenda}</figcaption>}
      </figure>
    </Dialogo>
  );
}
