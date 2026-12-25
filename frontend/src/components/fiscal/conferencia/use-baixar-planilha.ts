'use client';

import { useRef, useState } from 'react';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { handleApiError } from '@/lib/api';
import type { Planilha } from '@/lib/api-conferencia-fiscal';

/** "Baixar a planilha": uma por vez, com o erro para quem pediu mostrar. */
export function useBaixarPlanilha(ler: () => Promise<Planilha>) {
  const [baixando, setBaixando] = useState(false);
  const [erro, setErro] = useState('');
  const emCurso = useRef(false);
  const baixar = () => {
    if (emCurso.current) return;
    emCurso.current = true;
    setBaixando(true);
    setErro('');
    ler()
      .then(({ blob, nome }) => baixarAnexo(blob, nome))
      .catch((e) => setErro(handleApiError(e, 'Não consegui baixar a planilha agora.')))
      .finally(() => {
        emCurso.current = false;
        setBaixando(false);
      });
  };
  return { baixando, erro, baixar };
}
export type BaixarPlanilha = ReturnType<typeof useBaixarPlanilha>;
