'use client';

import { useCallback, useRef, useState } from 'react';

/**
 * O que a pessoa começou a escrever em cada caso, só na memória da tela: trocar de caso e voltar não perde o texto, e um nunca recebe
 * o do outro. A lista só sabe QUEM tem rascunho, para não se refazer a cada letra.
 */
export function useRascunhos() {
  const textos = useRef(new Map<string, string>());
  const [comRascunho, setComRascunho] = useState<ReadonlySet<string>>(new Set());

  const guardar = useCallback((casoId: string, texto: string) => {
    const tem = texto.trim() !== '';
    if (tem) textos.current.set(casoId, texto);
    else textos.current.delete(casoId);
    setComRascunho((antes) => {
      if (antes.has(casoId) === tem) return antes;
      const agora = new Set(antes);
      if (tem) agora.add(casoId);
      else agora.delete(casoId);
      return agora;
    });
  }, []);
  const textoDe = useCallback((casoId: string) => textos.current.get(casoId), []);

  return { comRascunho, guardar, textoDe };
}
