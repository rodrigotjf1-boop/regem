'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import type { PedidoDoCaso } from './tipos';

/** O servidor da loja que ainda não foi atualizado não conhece a rota: o "Cannot GET /…" dele não diz nada a quem atende. */
function fraseDaFalha(e: unknown): string {
  if (e instanceof ApiError && e.status === 404 && !/caso/i.test(e.message)) {
    return 'O servidor ainda não mostra o pedido nesta tela: ele precisa ser atualizado. Enquanto isso, veja em Delivery.';
  }
  return e instanceof Error && e.message ? e.message : 'Não foi possível ler o pedido agora.';
}

/**
 * O pedido ligado ao caso, para a faixa de contexto e a gaveta. Lê ao abrir o caso e quando a situação do pedido muda na fila (`situacao`); só
 * tem relógio enquanto a leitura falha (tenta de novo a cada 30 s, com a aba à vista). Só a leitura mais nova vale (V64), e a que falha guarda o que já estava do MESMO caso (V37).
 */
export function usePedidoDoCaso(casoId: string, temPedido: boolean, situacao?: string | null): { pedido: PedidoDoCaso | null; lendo: boolean; erro: string | null; reler: () => void } {
  const [lido, setLido] = useState<{ casoId: string; pedido: PedidoDoCaso | null } | null>(null);
  const [falha, setFalha] = useState<{ casoId: string; texto: string } | null>(null);
  const [lendo, setLendo] = useState(false);
  const naVez = useRef(soAMaisNova()).current;

  const reler = useCallback(() => {
    if (!temPedido) return;
    setLendo(true);
    void naVez(
      () => api.atendimentoPedidoDoCaso(casoId) as Promise<{ pedido: PedidoDoCaso | null }>,
      (r) => {
        setLido({ casoId, pedido: r?.pedido ?? null });
        setFalha(null);
      },
      (e) => setFalha({ casoId, texto: fraseDaFalha(e) }),
      () => setLendo(false),
    );
  }, [casoId, temPedido, naVez]);

  useEffect(() => {
    reler();
    return () => naVez.invalidar();
  }, [reler, situacao, naVez]);

  // A leitura que falhou não espera alguém abrir a gaveta: sem ela, a faixa diria menos do que sabe.
  const falhou = falha?.casoId === casoId;
  useEffect(() => {
    if (!temPedido || !falhou) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') reler();
    }, 30_000);
    return () => clearInterval(t);
  }, [temPedido, falhou, reler]);

  if (!temPedido) return { pedido: null, lendo: false, erro: null, reler };
  const doCaso = lido?.casoId === casoId ? lido : null;
  const erro = falha?.casoId === casoId ? falha.texto : null;
  // Antes de o efeito rodar, o caso recém-aberto já está "lendo": sem isto, piscaria "pedido não encontrado".
  return { pedido: doCaso?.pedido ?? null, lendo: lendo || (!doCaso && !erro), erro, reler };
}
