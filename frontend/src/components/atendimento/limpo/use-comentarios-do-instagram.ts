'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { ehSemComentarios } from '@/components/atendimento/comentarios-do-instagram';
import type { ListaDeComentarios } from '@/lib/comentarios-do-instagram';

/**
 * Quantos comentários dos posts esperam resposta (F6) — gerente e presidente; o servidor confere. `null` = não há o que mostrar: sem o
 * Instagram, conectado antes da permissão (`permitido: false`) ou ainda não li. `reconectar` = a permissão caiu. Falha passageira não
 * esconde o que já estava. Lê ao abrir, ao fechar a gaveta (`ler`) e a cada 2 min com a aba à vista.
 */
export function useComentariosDoInstagram(ativo: boolean) {
  const [comentarios, setComentarios] = useState<{ semResposta: number } | 'reconectar' | null>(null);
  const ler = useCallback(async () => {
    try {
      const r = (await api.atendimentoComentarios('sem-resposta')) as ListaDeComentarios;
      setComentarios(r?.permitido === false ? null : { semResposta: Number(r?.contagem?.semResposta ?? 0) });
    } catch (e) {
      if (ehSemComentarios(e)) setComentarios('reconectar');
    }
  }, []);
  useEffect(() => {
    if (!ativo) return;
    void ler();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void ler();
    }, 120_000);
    return () => clearInterval(t);
  }, [ativo, ler]);
  const contar = useCallback((n: number) => setComentarios({ semResposta: n }), []);
  return { comentarios, ler, contar };
}
