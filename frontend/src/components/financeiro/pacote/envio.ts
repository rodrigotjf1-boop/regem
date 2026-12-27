'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiPacote } from '@/lib/api-pacote-contador';
import { pedeReler } from '@/lib/pacote-contador';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { usePin, type PinAberto } from '../contas/pin';

// O QUE TODA DECISÃO DO PACOTE TEM EM COMUM: a chave do toque, o PIN e o envio, que trata cada resposta do servidor. Sem resposta, o diálogo fica como está: tocar de novo
// leva a mesma chave, e o servidor responde o que o primeiro toque fez, sem mandar duas vezes (V149).

/** Uma por diálogo aberto. */
export const useChave = (): string => useRef(uuid()).current;

const lerOPin = () => apiPacote.ajustes().then((a) => a.pin);
/** O PIN de aprovação. `primeiro`: ele é a primeira coisa que o diálogo pede, e o foco vai ao campo assim que ele chega; com um texto antes, o foco fica no texto (ERR-2028). */
export function usePinDoPacote(primeiro: boolean): PinAberto {
  const p = usePin(lerOPin);
  const { qual, campo } = p;
  useEffect(() => {
    if (primeiro && qual && qual.tipo !== 'criar') campo.current?.focus();
  }, [primeiro, qual, campo]);
  return p;
}

export function useEnvio<T extends { frase: string }>({ p, aoFeito, aoMudou, aoReler }: {
  p?: PinAberto;
  aoFeito: (r: T) => void;
  /** Mudou no meio, e o servidor mandou como está agora: a tela troca o que mostra e o diálogo continua aberto, para a pessoa conferir. `false`: não era para esta tela. */
  aoMudou?: (agora: unknown) => boolean;
  /** Fecha o diálogo e lê a tela de novo. */
  aoReler: () => void;
}) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const mandar = async (chamar: () => Promise<T>) => {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    p?.setAviso('');
    try {
      const r = await chamar();
      toast.success(r.frase, 6000);
      aoFeito(r);
    } catch (e) {
      if (p?.tratarErro(e)) return;
      const frase = handleApiError(e, 'O Regem não respondeu agora. Toque de novo: o mesmo pedido não sai duas vezes.');
      const recusa = e instanceof ApiError ? e : null;
      if (aoMudou?.((recusa?.details as { agora?: unknown } | undefined)?.agora)) setErro(frase);
      else if (pedeReler(recusa?.code)) {
        toast.error(frase, 9000);
        aoReler();
      } else setErro(frase);
    } finally {
      p?.setPin('');
      setEnviando(false);
    }
  };
  return { enviando, erro, mandar };
}
