'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiPacote } from '@/lib/api-pacote-contador';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { pacoteLigado } from '@/lib/pacote-contador';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

/** `desligada`: Financeiro fica como sempre foi, sem a aba. No `erro`, a aba aparece e diz que não abriu: a página não espera por ela. */
export type PortaDoPacote = { tipo: 'lendo' } | { tipo: 'desligada' } | { tipo: 'erro'; msg: string } | { tipo: 'ligada' };

/** A rota só existe na nuvem, e a peça é do presidente e do gerente. */
const semPorta = (e: unknown): boolean => e instanceof ApiError && [403, 404, 409].includes(e.status);

/** A chave que liga o pacote do contador, perguntada uma vez ao abrir o Financeiro. */
export function usePortaDoPacote(perguntar: boolean): { porta: PortaDoPacote; tentar: () => void } {
  const [porta, setPorta] = useState<PortaDoPacote>(NO_SERVIDOR_DA_LOJA ? { tipo: 'desligada' } : { tipo: 'lendo' });
  const ler = useRef(soAMaisNova()).current;
  const tentar = useCallback(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    setPorta({ tipo: 'lendo' });
    void ler(
      apiPacote.disponivel,
      (r) => setPorta({ tipo: pacoteLigado(r) ? 'ligada' : 'desligada' }),
      (e) => setPorta(semPorta(e) ? { tipo: 'desligada' } : { tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir o pacote do contador agora.') }),
    );
  }, [ler]);
  useEffect(() => {
    if (perguntar) tentar();
    return () => ler.invalidar();
  }, [perguntar, tentar, ler]);
  return { porta, tentar };
}
