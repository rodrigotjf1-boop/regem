'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError, api, handleApiError } from '@/lib/api';
import { semFraseInterna } from '@/lib/api-compras-prontas';
import { mudarAProva, provaDeInicio, type CamposDaProva, type EntradaDoDestilado } from '@/lib/destilado';

type Lida = { id: string; entrada: EntradaDoDestilado | null; provas: Record<string, CamposDaProva>; devolvidas: readonly string[]; falhou: string };
const VAZIA: Lida = { id: '', entrada: null, provas: {}, devolvidas: [], falhou: '' };
const SEM_LINHAS: EntradaDoDestilado['linhas'] = [];

/**
 * As bebidas destiladas de um recebimento aberto, e o que a pessoa já mostrou de cada uma. Sem produto marcado, `linhas` vem vazia e a tela é a de
 * sempre. O servidor da loja de uma versão antiga não conhece a porta (404): também é a de sempre. `ligada`: já se sabe que há uma; a nota avulsa,
 * que chega sem os itens, pergunta sempre.
 */
export function useEntradaDoDestilado(tipo: 'compra' | 'recebimento', id: string | null, ligada = true) {
  const [guardada, setGuardada] = useState<Lida>(VAZIA);
  // A recusa do servidor pede a leitura mesmo quando a tela não sabia da bebida: alguém marcou o produto com o recebimento aberto.
  const [pedida, setPedida] = useState({ id: '', vez: 0 });
  const vale = !!id && (ligada || pedida.id === id);

  useEffect(() => {
    if (!vale) return;
    let viva = true;
    // De outro recebimento, nada fica: nem a chave digitada, nem a que não se leu.
    const desta = (g: Lida): Lida => (g.id === id ? g : { ...VAZIA, id });
    api.destiladosDaEntrada(tipo, id)
      .then((entrada) => {
        if (!viva) return;
        setGuardada((antes) => {
          const g = desta(antes);
          return { ...g, entrada, falhou: '', provas: Object.fromEntries(entrada.linhas.map((l) => [l.linhaId, g.provas[l.linhaId] ?? provaDeInicio(l, entrada)])) };
        });
      })
      .catch((e: unknown) => {
        if (!viva || (e instanceof ApiError && e.status === 404 && e.code !== 'DOCUMENTO_NAO_ENCONTRADO')) return;
        setGuardada((antes) => ({ ...desta(antes), falhou: handleApiError(semFraseInterna(e), 'Não consegui abrir a conferência da bebida.') }));
      });
    return () => {
      viva = false;
    };
  }, [tipo, id, vale, pedida]);

  // Enquanto a leitura deste não chega, a de antes não aparece.
  const { entrada, provas, devolvidas, falhou } = guardada.id === id ? guardada : VAZIA;
  const reler = useCallback(() => id && setPedida((p) => ({ id, vez: p.vez + 1 })), [id]);

  return {
    entrada,
    linhas: entrada?.linhas ?? SEM_LINHAS,
    provas,
    devolvidas,
    falhou,
    reler,
    /** Alguém pediu esta leitura, ou uma recusa a pediu: a falha dela precisa aparecer. */
    foiPedida: pedida.id === id,
    /** `irmas`: as linhas do mesmo vendedor, que levam a mesma chave e as mesmas pessoas. */
    mudar: useCallback((linhaId: string, novo: Partial<CamposDaProva>, irmas: readonly string[]) => setGuardada((g) => ({ ...g, provas: mudarAProva(g.provas, linhaId, novo, irmas) })), []),
    /** Volta ao vendedor, ou desiste de devolver. */
    devolver: useCallback((linhaId: string, volta: boolean) => setGuardada((g) => ({ ...g, devolvidas: [...g.devolvidas.filter((x) => x !== linhaId), ...(volta ? [linhaId] : [])] })), []),
  };
}
export type EntradaAberta = ReturnType<typeof useEntradaDoDestilado>;

/** O servidor achou um destilado que a tela não mostrou: ela lê de novo, e o bloco aparece. */
export const faltaODestilado = (e: unknown): boolean => e instanceof ApiError && e.code === 'DESTILADO_SEM_NOTA';
