'use client';

import { useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { uuid } from '@/lib/uuid';
import type { PinAberto } from '@/components/financeiro/contas/pin';

// MANDAR UMA GRAVAÇÃO: uma por vez, com a chave do toque (`pedido`). Sem resposta não se sabe se gravou: a nova tentativa do MESMO conteúdo
// leva a mesma chave, e o servidor devolve o que já fez em vez de fazer de novo. Mudou o conteúdo, ou o servidor respondeu, a chave é outra.
// O PIN se apaga depois de cada envio.

const SEM_RESPOSTA = 'A resposta não chegou. Toque de novo: se já tinha gravado, não grava duas vezes.';

const semResposta = (e: unknown): boolean => !(e instanceof ApiError) || e.status === 0 || e.status >= 500;

/** O que o servidor mandou junto do erro (o estado de agora), quando mandou. */
export const doErro = <T,>(e: unknown): Partial<T> => (e instanceof ApiError && e.details && typeof e.details === 'object' ? (e.details as Partial<T>) : {});

export function useEnvio(p?: PinAberto) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const pendente = useRef<{ chave: string; oQue: string } | null>(null);
  const ocupado = useRef(false);

  /**
   * `oQue`: o que identifica este toque (sem o PIN). `feito`: com a resposta. `mudou`: o erro que traz o estado de agora; `true` = tratou, e
   * a mensagem não fica no diálogo.
   */
  async function mandar<T>(oQue: unknown, chamar: (pedido: string) => Promise<T>, feito: (r: T) => void, mudou?: (e: ApiError) => boolean): Promise<void> {
    if (ocupado.current) return;
    ocupado.current = true;
    setEnviando(true);
    setErro('');
    p?.setAviso('');
    const texto = JSON.stringify(oQue);
    if (pendente.current?.oQue !== texto) pendente.current = { chave: uuid(), oQue: texto };
    try {
      const r = await chamar(pendente.current.chave);
      pendente.current = null;
      feito(r);
    } catch (e) {
      if (!semResposta(e)) pendente.current = null;
      if (p?.tratarErro(e)) return;
      if (e instanceof ApiError && mudou?.(e)) return;
      setErro(semResposta(e) ? SEM_RESPOSTA : handleApiError(e, 'Não deu para gravar agora. Tente de novo.'));
    } finally {
      p?.setPin('');
      ocupado.current = false;
      setEnviando(false);
    }
  }
  return { enviando, erro, setErro, mandar };
}
export type Envio = ReturnType<typeof useEnvio>;
