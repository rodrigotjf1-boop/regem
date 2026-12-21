'use client';

import { useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import { relerAgentesParados, textoDoAtendenteParado, textoDoMisterParado, useAgentesParados } from '@/lib/agentes-parados';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';

// AS FAIXAS DOS AGENTES PARADOS (protótipo `prototipos/agentes.html` do hub da DMS, "O que a loja lê", aprovado em 21/12/2026):
//  • no alto de toda tela, o Mister parado — para o presidente e o gerente;
//  • em Atendimento, o atendente virtual parado — para todos que abrem a tela.
// Somem sozinhas quando ele volta. Nada trava: a loja segue trabalhando.

const LER_A_CADA_MS = 60_000;

/** A leitura das duas faixas, uma por aba: ao abrir e a cada minuto, só com a aba à vista (V102). Montada pelo Shell. */
export function LeitorDosAgentesParados({ ativo }: { ativo: boolean }) {
  useEffect(() => {
    if (!ativo) return;
    void relerAgentesParados();
    return lerComAbaVisivel(() => void relerAgentesParados(), LER_A_CADA_MS);
  }, [ativo]);
  return null;
}

function Faixa({ nome, className = '', children }: { nome: string; className?: string; children: ReactNode }) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-faixa={nome}
      className={`flex items-start gap-x-2 rounded-lg border border-l-[5px] border-amber-500/40 border-l-amber-600 bg-card px-3 py-2.5 ${className}`}
    >
      <span aria-hidden>⏸</span>
      <p className="min-w-0 flex-1 break-words font-semibold">{children}</p>
    </div>
  );
}

/** No alto da tela, abaixo do topo. */
export function FaixaDoMisterParado() {
  const { mister } = useAgentesParados();
  if (!mister?.parado) return null;
  return (
    <Faixa nome="mister-parado" className="mx-5 mt-3">
      {textoDoMisterParado(mister)}
      <Link href="/mister?parte=para-voce" className="underline underline-offset-2">
        Mister › Para você
      </Link>
      .
    </Faixa>
  );
}

/** Em Atendimento, antes da fila. */
export function FaixaDoAtendenteParado() {
  const { atendente } = useAgentesParados();
  return atendente?.parado ? (
    <Faixa nome="atendente-parado">{textoDoAtendenteParado(atendente)}</Faixa>
  ) : null;
}
