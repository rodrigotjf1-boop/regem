'use client';

import { useEffect, useState } from 'react';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { api } from '@/lib/api';
import { apiProblemas } from '@/lib/api-problemas';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { SEM_FILTRO } from '@/lib/problemas';

const RELE_A_CADA_MS = 5 * 60_000;

/** Quantas pessoas esperam a loja. `naoLeu`: a tela diz que não conseguiu ler, e nunca mostra zero. */
export type ProblemasNoMenu = { esperam: number; naoLeu: boolean };

/** O item "Quem teve problema" do "Mais". `null` = a parte está desligada, ou ainda não sei: o item não aparece. */
export function useQuemTeveProblema(): ProblemasNoMenu | null {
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
  return { esperam: esperam ?? 0, naoLeu: esperam === null };
}
