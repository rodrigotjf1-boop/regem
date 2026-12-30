'use client';

import { useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import type { GravadoNoCaixa } from '@/lib/api-caixa-90-dias';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';

/** O que a tela mostrava já não é o que está gravado: ela lê de novo, e a pessoa decide com o de agora. */
const PEDE_RELER: ReadonlySet<string> = new Set([
  'CAIXA_MUDOU', 'CHAVE_USADA', 'RETIRADA_MUDOU', 'RETIRADA_NAO_ENCONTRADA', 'NAO_ENCONTRADO', 'VAI_PELO_GOVERNO', 'CAIXA_DESLIGADO',
]);

/**
 * Uma ação do caixa, em diálogo. `chave`: nasce com o diálogo, e o "Tentar de novo" depois de a resposta se perder leva a mesma; o servidor
 * devolve o que já foi feito, sem gravar outra vez (V149). `aoMudar`: a tela lê de novo.
 */
export function useEnvio({ aoMudar, aoFechar }: { aoMudar: () => void; aoFechar: () => void }) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const chave = useRef(uuid()).current;
  async function mandar(chamar: () => Promise<GravadoNoCaixa>, feito: string) {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    try {
      await chamar();
      toast.success(feito);
      aoMudar();
      aoFechar();
    } catch (e) {
      if (e instanceof ApiError && e.code && PEDE_RELER.has(e.code)) {
        toast.error(handleApiError(e, 'Isto mudou enquanto você olhava. Confira de novo.'), 9000);
        aoMudar();
        aoFechar();
        return;
      }
      setErro(handleApiError(e, 'Não consegui falar com o Regem. Confira a internet e tente de novo: não grava duas vezes.'));
    } finally {
      setEnviando(false);
    }
  }
  return { envio: { enviando, erro }, chave, mandar };
}
