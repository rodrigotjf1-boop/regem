'use client';

import { useCallback, useRef, useState } from 'react';

// Uma ação de cada vez nos diálogos e nas gavetas do entregador: o nome da que está em curso (o botão escreve "Salvando…" e os
// outros esperam) e a recusa do servidor à vista. O segundo clique, antes de a tela desligar o botão, não faz nada.
export function useAcao<Q extends string>() {
  const [ocupado, setOcupado] = useState<Q | null>(null);
  const [erro, setErro] = useState('');
  const emCurso = useRef(false);

  /** Devolve `true` quando a ação deu certo. `aoRecusar` trata uma recusa conhecida e devolve `true` se já a mostrou. */
  const fazer = useCallback(async (qual: Q, acao: () => Promise<void>, padrao: string, aoRecusar?: (e: unknown) => boolean): Promise<boolean> => {
    if (emCurso.current) return false;
    emCurso.current = true;
    setOcupado(qual);
    setErro('');
    try {
      await acao();
      return true;
    } catch (e) {
      if (!aoRecusar?.(e)) setErro(e instanceof Error && e.message ? e.message : padrao);
      return false;
    } finally {
      emCurso.current = false;
      setOcupado(null);
    }
  }, []);

  return { ocupado, erro, setErro, fazer };
}
