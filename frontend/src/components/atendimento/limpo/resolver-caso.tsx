'use client';

import { useState } from 'react';
import { OQueAconteceu, type MarcaDoCaso } from '@/components/atendimento/o-que-aconteceu';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import type { CasoDaFila } from '@/lib/atendimento';

/** O que acontece com a conversa depois de resolver: muda com o canal. */
function depoisDeResolver(c: CasoDaFila): string {
  if (c.canal === 'whatsapp') return 'A conversa volta para o robô. Se o cliente escrever de novo, o robô atende e abre outro caso quando precisar.';
  if (c.tipo === 'chat') return `O caso sai da fila. Se o cliente escrever de novo no chat ${c.canal === 'ifood' ? 'do iFood' : 'da 99'}, chega outro caso.`;
  if (c.tipo === 'instagram') return 'O caso sai da fila. Se o cliente escrever de novo no Direct, chega outro caso.';
  if (c.tipo === 'messenger') return 'O caso sai da fila. Se o cliente escrever de novo no Messenger, chega outro caso.';
  return 'O caso sai da fila.';
}

export function ResolverCaso({ caso: c, enviando, aoResolver, aoFechar }: { caso: CasoDaFila; enviando: boolean; aoResolver: (marca: MarcaDoCaso) => void; aoFechar: () => void }) {
  // "O que aconteceu?" (Números do atendimento): só vai junto se a pessoa mexeu.
  const [marca, setMarca] = useState<{ marca: MarcaDoCaso; mexeu: boolean }>({ marca: null, mexeu: false });
  return (
    <Dialogo
      titulo="Resolver o caso"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className="bg-ok text-foreground hover:bg-ok/90" disabled={enviando} onClick={() => aoResolver(marca.mexeu ? marca.marca : null)}>
            Resolver
          </Button>
        </>
      }
    >
      <p className="text-sm">{depoisDeResolver(c)}</p>
      <div className="mt-3">
        <OQueAconteceu casoId={c.id} aoMudar={setMarca} />
      </div>
    </Dialogo>
  );
}
