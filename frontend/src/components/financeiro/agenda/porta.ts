'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiAgenda } from '@/lib/api-agenda-obrigacoes';
import { agendaLigada, type ListaDaAgenda } from '@/lib/agenda-obrigacoes';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

/** `desligada`: Financeiro fica como sempre foi, sem a aba. No `erro`, a aba aparece e diz que não abriu: a página não espera por ela. */
export type PortaDaAgenda = { tipo: 'lendo' } | { tipo: 'desligada' } | { tipo: 'erro'; msg: string } | { tipo: 'ligada'; primeira: ListaDaAgenda };

export const NAO_ABRIU_A_AGENDA = 'Não consegui abrir a agenda de impostos agora.';
/** A rota só existe na nuvem e com a chave ligada (AO-16), e quem não vê o Financeiro também não vê a agenda. */
const semPorta = (e: unknown): boolean => e instanceof ApiError && [403, 404, 409].includes(e.status);

/** A chave que liga a agenda, perguntada uma vez, junto com a das contas a pagar. `primeira`: a lista da resposta, entregue uma vez só. */
export function usePortaDaAgenda(perguntar: boolean): { porta: PortaDaAgenda; primeira: () => ListaDaAgenda | null; tentar: () => void } {
  const [porta, setPorta] = useState<PortaDaAgenda>(NO_SERVIDOR_DA_LOJA ? { tipo: 'desligada' } : { tipo: 'lendo' });
  const ler = useRef(soAMaisNova()).current;
  const usada = useRef<ListaDaAgenda | null>(null);
  const primeira = () => {
    if (porta.tipo !== 'ligada' || usada.current === porta.primeira) return null;
    usada.current = porta.primeira;
    return porta.primeira;
  };
  const tentar = useCallback(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    setPorta({ tipo: 'lendo' });
    void ler(
      () => apiAgenda.listar(),
      (r) => setPorta(agendaLigada(r) ? { tipo: 'ligada', primeira: r } : { tipo: 'desligada' }),
      (e) => setPorta(semPorta(e) ? { tipo: 'desligada' } : { tipo: 'erro', msg: handleApiError(e, NAO_ABRIU_A_AGENDA) }),
    );
  }, [ler]);
  useEffect(() => {
    if (perguntar) tentar();
    return () => ler.invalidar();
  }, [perguntar, tentar, ler]);
  return { porta, primeira, tentar };
}
