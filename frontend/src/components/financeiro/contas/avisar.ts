'use client';

import { useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import type { RespostaDoPedido } from '@/lib/contas-a-pagar';
import { toast } from '@/lib/toast';

// "AVISAR O PRESIDENTE" (CB-3 e CB-7): o gerente não libera a conta segurada nem muda como um fornecedor recebe; ele pede que o presidente
// olhe. É um toque, sem diálogo. Se o presidente não recebe este aviso pelo Mister, o servidor diz, e a tela não promete.
export function useAvisarOPresidente(aoTerminar?: () => void) {
  const [avisando, setAvisando] = useState(false);
  const emCurso = useRef(false);
  const avisar = async (chamar: () => Promise<RespostaDoPedido>) => {
    if (emCurso.current) return;
    emCurso.current = true;
    setAvisando(true);
    try {
      const r = await chamar();
      if (r.avisado) toast.success(r.frase, 9000);
      else toast.info(r.frase, 12000);
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui avisar o presidente agora. Tente de novo, ou conte a ele você mesmo.'), 9000);
    } finally {
      emCurso.current = false;
      setAvisando(false);
      aoTerminar?.();
    }
  };
  return { avisando, avisar };
}
