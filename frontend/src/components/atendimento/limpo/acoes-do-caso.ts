'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { CASO_DA_PLATAFORMA, relerFila, type CasoDaFila } from '@/lib/atendimento';
import { toast } from '@/lib/toast';

/**
 * O que dá para fazer com o caso. As regras são as da tela de sempre: resolvido não tem ação; o pedido de cancelamento tem a decisão
 * própria; o da plataforma (disputa, pedido da 99, avaliação) se resolve pela resposta a ela — "aguardar" e "resolver" à mão o esconderiam.
 */
export function useAcoesDoCaso(
  c: CasoDaFila,
  { eu, aoMudar, abrirPassar, abrirResolver }: { eu: string | null; aoMudar: () => Promise<void>; abrirPassar: () => void; abrirResolver: () => void },
) {
  const [enviando, setEnviando] = useState(false);
  const comAcoes = c.situacao !== 'resolvido' && c.tipo !== 'cancelamento';
  const aMao = comAcoes && !CASO_DA_PLATAFORMA.has(c.tipo);

  async function fazer(fn: () => Promise<unknown>, ok: string) {
    if (enviando) return;
    setEnviando(true);
    try {
      await fn();
      toast.success(ok);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível concluir.');
    } finally {
      await aoMudar();
      setEnviando(false);
    }
  }

  // A fila leva um instante para dizer que o caso já é de quem respondeu: a segunda mensagem não assume de novo.
  const assumi = useRef(false);
  useEffect(() => {
    if (c.responsavelId) assumi.current = false; // a fila já sabe: se o caso voltar a ser de ninguém, a próxima resposta assume de novo
  }, [c.responsavelId]);
  /** Antes de mandar: o caso de ninguém passa a ser de quem responde. `false` = outra pessoa pegou no meio, e nada sai. */
  async function assumirAntesDeEnviar(): Promise<boolean> {
    if (!comAcoes || c.responsavelId || !eu || assumi.current) return true;
    try {
      await api.atendimentoPegar(c.id);
      assumi.current = true;
      void aoMudar();
      return true;
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 409)) return true; // assumir é ajuda: sem ela, a resposta ao cliente sai igual
      toast.error(e.message);
      void relerFila();
      return false;
    }
  }

  return {
    enviando,
    fazer,
    assumirAntesDeEnviar,
    pode: { assumirOuPassar: comAcoes, aguardar: aMao, resolver: aMao },
    assumir: () => void fazer(() => api.atendimentoPegar(c.id), 'O caso é seu.'),
    devolver: () => void fazer(() => api.atendimentoPassar(c.id, null), 'O caso voltou para a fila.'),
    aguardar: () => void fazer(() => api.atendimentoAguardar(c.id, true), 'Aguardando o cliente: o caso volta quando ele responder.'),
    pararDeAguardar: () => void fazer(() => api.atendimentoAguardar(c.id, false), 'O caso voltou para você.'),
    passar: abrirPassar,
    resolver: abrirResolver,
  };
}
export type AcoesDoCaso = ReturnType<typeof useAcoesDoCaso>;
