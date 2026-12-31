'use client';

import { useEffect } from 'react';
import type { SituacaoDoEntregador } from '@/components/atendimento/avisar-o-entregador';

/** Até quando a pessoa já viu o que o entregador respondeu, por caso. Só na memória desta aba: é um sinal, não um registro. */
const vistoAte = new Map<string, string>();

/** A hora da última coisa que o entregador fez com um aviso deste pedido; '' = nada ainda. */
const ultimaResposta = (dados: SituacaoDoEntregador | null) =>
  (dados?.avisos ?? []).reduce((maior, a) => (a.respondidoEm && a.respondidoEm > maior ? a.respondidoEm : maior), '');

/** O entregador respondeu depois da última vez que a pessoa abriu a conversa com ele? Com a gaveta aberta, o que chega já está à vista. */
export function useRespostaDoEntregador(casoId: string, dados: SituacaoDoEntregador | null, gavetaAberta: boolean): boolean {
  const ultima = ultimaResposta(dados);
  useEffect(() => {
    if (gavetaAberta && ultima) vistoAte.set(casoId, ultima);
  }, [casoId, gavetaAberta, ultima]);
  return !gavetaAberta && !!ultima && ultima > (vistoAte.get(casoId) ?? '');
}
