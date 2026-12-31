'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { api } from '@/lib/api';
import { apiProblemas } from '@/lib/api-problemas';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { SEM_FILTRO } from '@/lib/problemas';

const RELE_A_CADA_MS = 5 * 60_000;

/** O botão do topo do Atendimento, com quantas pessoas esperam a loja. Com a peça desligada ele não aparece; sem conseguir ler, diz, e não mostra zero. */
export function BotaoDeQuemTeveProblema() {
  const [ligada, setLigada] = useState(false);
  /** Nulo: não consegui ler. */
  const [esperam, setEsperam] = useState<number | null>(0);
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    let viva = true;
    void api
      .modulosMeus()
      .then((m: { avaliacoes_com_resposta?: boolean } | null) => viva && setLigada(m?.avaliacoes_com_resposta === true))
      .catch(() => undefined);
    return () => {
      viva = false;
    };
  }, []);
  useEffect(() => {
    if (!ligada) return;
    let viva = true;
    const ler = () =>
      void apiProblemas.tela(SEM_FILTRO, 1).then(
        (t) => viva && setEsperam((t.contagem?.mandar ?? 0) + (t.contagem?.conferir ?? 0)),
        () => viva && setEsperam(null),
      );
    ler();
    const parar = lerComAbaVisivel(ler, RELE_A_CADA_MS);
    return () => {
      viva = false;
      parar();
    };
  }, [ligada]);
  if (!ligada) return null;
  const situacao = esperam === null ? 'não consegui ler agora' : esperam === 0 ? '' : esperam === 1 ? '1 pessoa espera a loja' : `${esperam} pessoas esperam a loja`;
  return (
    <Link
      href="/atendimento/problemas"
      aria-label={`Quem teve problema${situacao ? `: ${situacao}` : ''}`}
      className="inline-flex min-h-10 items-center gap-2 rounded-md border border-input bg-card px-3 text-sm font-semibold hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      Quem teve problema
      {esperam !== 0 && (
        <span aria-hidden="true" title={esperam === null ? 'Não consegui ler agora' : undefined} className="grid h-5 min-w-5 place-items-center rounded-full bg-warn/20 px-1.5 text-xs font-bold" data-conta-problemas>
          {esperam ?? '!'}
        </span>
      )}
    </Link>
  );
}
