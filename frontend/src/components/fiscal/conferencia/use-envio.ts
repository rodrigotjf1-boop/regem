'use client';

import { useEffect, useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { FALA_SEM_RESPOSTA, codigoDaRecusa, semResposta } from '@/lib/api-conferencia-fiscal';
import { mudouPorBaixo } from '@/lib/conferencia-fiscal';
import { toast } from '@/lib/toast';

type Opcoes<T> = {
  /** Só com o diálogo ainda aberto: ele mostra o resultado ou se fecha. */
  aoDarCerto: (r: T) => void;
  /** O aviso de que deu certo. Sai mesmo com o diálogo já fechado: o que a pessoa pediu foi feito. */
  avisar: (r: T) => void;
  /** A recusa que tem lugar próprio no diálogo (o PIN). `true` = já está à vista. */
  tratar?: (e: unknown) => boolean;
  aoFim?: () => void;
};

/**
 * O envio de um diálogo da conferência: um por vez; deu certo, a tela lê tudo de novo. O que mudou por baixo (V141) fecha o diálogo com a
 * frase do servidor, porque a lista que a pessoa conferiu já não é aquela. Sem resposta, ele continua aberto com a MESMA chave (V149).
 */
export function useEnvio(aoMudar: () => void, aoFechar: () => void) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const emCurso = useRef(false);
  const aberto = useRef(true);
  useEffect(() => {
    aberto.current = true;
    return () => {
      aberto.current = false;
    };
  }, []);

  const enviar = async <T,>(fazer: () => Promise<T>, o: Opcoes<T>): Promise<void> => {
    if (emCurso.current) return;
    emCurso.current = true;
    setEnviando(true);
    setErro('');
    try {
      const r = await fazer();
      o.avisar(r);
      aoMudar();
      if (aberto.current) o.aoDarCerto(r);
    } catch (e) {
      const sumiu = !aberto.current;
      if (semResposta(e)) {
        // Pode ter sido feito: a tela lê de novo, e o diálogo guarda a chave para repetir.
        aoMudar();
        if (sumiu) toast.error('Não consegui confirmar se deu certo. A tela foi lida de novo: confira nela.', 9000);
        else setErro(FALA_SEM_RESPOSTA);
      } else if (mudouPorBaixo(codigoDaRecusa(e))) {
        toast.error(handleApiError(e), 9000);
        aoMudar();
        if (!sumiu) aoFechar();
      } else if (sumiu) toast.error(handleApiError(e), 9000);
      else if (!o.tratar?.(e)) setErro(handleApiError(e));
    } finally {
      emCurso.current = false;
      setEnviando(false);
      o.aoFim?.();
    }
  };

  return { enviando, erro, enviar };
}
