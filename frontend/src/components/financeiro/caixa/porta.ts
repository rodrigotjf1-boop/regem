'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCaixa } from '@/lib/api-caixa-90-dias';
import { caixaLigado, type Caixa90Dias } from '@/lib/caixa-90-dias';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

/**
 * `desligada`: Contas a pagar fica como sempre foi, com o fluxo de 30 dias. `gerente`: está ligado, e é só do presidente. No `erro`, o quadro
 * aparece e diz que não leu: a página não espera por ele.
 */
export type PortaDoCaixa = { tipo: 'lendo' } | { tipo: 'desligada' } | { tipo: 'gerente' } | { tipo: 'erro'; msg: string } | { tipo: 'ligada'; primeira: Caixa90Dias };

export const NAO_LEU_O_CAIXA = 'Não consegui ler as contas agora. Nada mudou.';
/** Ligado, o servidor diz ao gerente que o caixa é só do presidente. */
const soDoPresidente = (e: unknown): boolean => e instanceof ApiError && e.code === 'SO_PRESIDENTE';
/** A rota só existe na nuvem; o 409 é o caixa desligado enquanto a página estava aberta; e quem nem chega ao caixa fica com a tela de sempre. */
const semPorta = (e: unknown): boolean => e instanceof ApiError && [403, 404, 409].includes(e.status);

/** Pergunta uma vez se o caixa dos próximos dias está ligado, e já traz a primeira leitura dele. */
export function usePortaDoCaixa(perguntar: boolean): { porta: PortaDoCaixa; tentar: () => void } {
  const [porta, setPorta] = useState<PortaDoCaixa>(NO_SERVIDOR_DA_LOJA ? { tipo: 'desligada' } : { tipo: 'lendo' });
  const ler = useRef(soAMaisNova()).current;
  const tentar = useCallback(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    setPorta({ tipo: 'lendo' });
    void ler(
      () => apiCaixa.ler(),
      (r) => setPorta(caixaLigado(r) ? { tipo: 'ligada', primeira: r } : { tipo: 'desligada' }),
      (e) =>
        setPorta(
          soDoPresidente(e) ? { tipo: 'gerente' } : semPorta(e) ? { tipo: 'desligada' } : { tipo: 'erro', msg: handleApiError(e, NAO_LEU_O_CAIXA) },
        ),
    );
  }, [ler]);
  useEffect(() => {
    if (perguntar) tentar();
    return () => ler.invalidar();
  }, [perguntar, tentar, ler]);
  return { porta, tentar };
}
