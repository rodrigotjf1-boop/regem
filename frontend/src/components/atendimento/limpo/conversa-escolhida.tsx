'use client';

import { ChatDaPlataforma } from '@/components/atendimento/chat-da-plataforma';
import { ComentarioDoCaso } from '@/components/atendimento/comentario-do-caso';
import { ConversaDoCaso } from '@/components/atendimento/conversa-do-caso';
import { ConversaDoInstagram } from '@/components/atendimento/conversa-do-instagram';
import { ConversaDoMessenger } from '@/components/atendimento/conversa-do-messenger';
import type { CasoDaFila } from '@/lib/atendimento';
import type { RegrasDoCaso } from './regras-do-caso';
import type { ConversaNaTela } from './tipos';

/** A conversa do canal do caso, ocupando a altura. CHAVE ÚNICA por peça (ERR-514): a mesma chave em duas deixava a antiga na tela, lendo. */
export function ConversaEscolhida({
  caso: c,
  regras: r,
  podeResponder,
  rascunho,
  ...naTela
}: {
  caso: CasoDaFila;
  regras: RegrasDoCaso;
  podeResponder: boolean;
  /** O texto que um bloco do caso leva ao campo; `n` novo = aplicar de novo. */
  rascunho: { texto: string; n: number } | null;
} & ConversaNaTela) {
  const comuns = { caso: c, cheia: true, ...naTela };
  switch (r.conversa) {
    // O chat do iFood e da 99 pela ponte: a resposta é a ponte que digita no chat.
    case 'chat':
      return <ChatDaPlataforma key={`chat-${c.id}`} {...comuns} aberto={r.aberto} podeResponder={podeResponder} rascunho={rascunho} />;
    // Direct (mig 377) e Messenger (mig 386): pela conta e pela página da loja, dentro da janela de 24 h.
    case 'instagram':
      return <ConversaDoInstagram key={`instagram-${c.id}`} {...comuns} aberto={r.aberto} podeResponder={podeResponder} />;
    case 'messenger':
      return <ConversaDoMessenger key={`messenger-${c.id}`} {...comuns} aberto={r.aberto} podeResponder={podeResponder} />;
    // O comentário no post (mig 384): responder no post, no Direct, esconder.
    case 'comentario':
      return <ComentarioDoCaso key={`comentario-${c.id}`} caso={c} cheia />;
    case 'whatsapp':
      return <ConversaDoCaso key={`whatsapp-${c.id}`} {...comuns} rascunho={rascunho} />;
    default:
      return null;
  }
}
