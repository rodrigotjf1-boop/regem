'use client';

import { useEffect, useState } from 'react';
import { Bot } from 'lucide-react';
import { apiAssistentes } from '@/lib/api-assistentes';
import { seloDoCartao, type CartaoDosAssistentes } from '@/lib/assistentes-de-ia';
import { cartaoDoRecurso } from '@/lib/leitura-guardada';
import { cn } from '@/lib/utils';
import { GavetaDosAssistentes } from './assistentes-gaveta';
import { CartaoNaoLido } from './cartao-nao-lido';
import { useSituacaoGuardada } from './situacao-guardada';

// O CARTÃO "ASSISTENTES DE IA" na grade de Delivery › Configurações › Integrações (fase VI1, mig 655; `mockups/regem-ia-do-dono.html`): o que o
// ChatGPT, o Muse e os outros encontram da loja, o que falta preencher, quantos chegaram por um deles e a chave que tira o cardápio deles.
// Presidente e gerente, só na nuvem: para os outros o servidor recusa, e o cartão não aparece.

const COR = { ok: ['bg-ok/15', 'bg-ok'], atencao: ['bg-warn/15', 'bg-warn'], off: ['bg-secondary', 'bg-muted-foreground/40'] } as const;

const Logo = () => (
  <span aria-hidden="true" className="flex h-20 w-20 flex-none items-center justify-center rounded-lg bg-secondary text-foreground">
    <Bot className="h-10 w-10" />
  </span>
);

export function AssistentesDeIa({ aoAbrirHorarios }: { aoAbrirHorarios: () => void }) {
  const { s, falha, aConferir, reler, relerDepoisDeMudar } = useSituacaoGuardada<CartaoDosAssistentes>(apiAssistentes.cartao);
  const [aberto, setAberto] = useState(false);
  // Quem vem de outra tela já com o cartão aberto: `?aba=integracoes&ver=assistentes`. Lido depois do 1º desenho (V35).
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('ver') === 'assistentes') setAberto(true);
  }, []);
  const cartao = cartaoDoRecurso(s ? true : null, falha, aConferir);
  if (cartao.mostra === 'nao_lido') return <CartaoNaoLido nome="Assistentes de IA" logo={<Logo />} aoTentarDeNovo={reler} />;
  // Sem cardápio digital não há página para eles lerem: o cartão não aparece.
  if (cartao.mostra === 'nada' || !s || !s.cardapios.length) return null;
  const selo = cartao.aviso ? { tom: 'atencao' as const, texto: cartao.aviso === 'a_conferir' ? 'a conferir' : 'não atualizou' } : seloDoCartao(s);
  return (
    <>
      <button
        type="button"
        onClick={() => setAberto(true)}
        aria-label="Abrir Assistentes de IA"
        className="group flex w-[200px] max-w-full flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-card px-4 py-5 text-center transition hover:-translate-y-0.5 hover:border-primary hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold text-foreground', COR[selo.tom][0])}>
          <span className={cn('h-2 w-2 flex-none rounded-full', COR[selo.tom][1])} />
          {selo.texto}
        </span>
        <Logo />
        <span className="text-center text-base font-semibold leading-tight">Assistentes de IA</span>
        <small className="text-xs text-muted-foreground">O que o ChatGPT, o Muse e os outros encontram da loja</small>
      </button>
      {aberto && <GavetaDosAssistentes c={s} aviso={cartao.aviso} aoTentarDeNovo={reler} aoMudar={relerDepoisDeMudar} aoFechar={() => setAberto(false)} aoAbrirHorarios={aoAbrirHorarios} />}
    </>
  );
}
