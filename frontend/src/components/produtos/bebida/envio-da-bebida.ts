'use client';

import { useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { PEDE_RELER, type QuadroDaBebida } from '@/lib/bebida-pela-internet';
import { toast } from '@/lib/toast';
import type { PinAberto } from '@/components/financeiro/contas/pin';

const semResposta = (e: unknown): boolean => !(e instanceof ApiError) || e.status === 0 || e.status >= 500;

/**
 * O envio de cada diálogo da bebida: a recusa aparece nele; o que mudou no meio fecha e lê de novo. O PIN se apaga depois de cada tentativa. Sem
 * resposta, a tela lê de novo: a gravação pode ter acontecido.
 */
export function useEnvioDaBebida({ p, aoFeito, reler }: { p?: PinAberto; aoFeito: (q: QuadroDaBebida) => void; reler: () => void }) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const emCurso = useRef(false);
  /** `true`: acabou, com ou sem gravar, e o diálogo pode fechar. */
  const mandar = async (chamar: () => Promise<QuadroDaBebida>, frase: (q: QuadroDaBebida) => string): Promise<boolean> => {
    if (emCurso.current) return false;
    emCurso.current = true;
    setEnviando(true);
    setErro('');
    p?.setAviso('');
    try {
      const q = await chamar();
      toast.success(frase(q), 6000);
      aoFeito(q);
      return true;
    } catch (e) {
      if (p?.tratarErro(e)) return false;
      if (e instanceof ApiError && e.code && PEDE_RELER.has(e.code)) {
        toast.error(handleApiError(e, 'Mudou enquanto você olhava. Confira de novo.'), 9000);
        reler();
        return true;
      }
      if (semResposta(e)) reler();
      setErro(semResposta(e) ? `Não consegui falar com o Regem. ${p ? 'Digite o PIN e toque' : 'Toque'} de novo: o que já foi guardado não se repete.` : handleApiError(e, 'Não deu certo agora. Tente de novo.'));
      return false;
    } finally {
      p?.setPin('');
      emCurso.current = false;
      setEnviando(false);
    }
  };
  return { enviando, erro, mandar };
}
