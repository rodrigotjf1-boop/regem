'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import type { EstadoDaConversa } from '@/lib/conversa-da-escala';

/** O estado da conversa nesta loja: ligada, com IA na empresa, quem liga e quanto resta hoje. A falha não trava o formulário. */
export function useEstadoDaConversa(ativa = true) {
  const [estado, setEstado] = useState<EstadoDaConversa | null>(null);
  const [falha, setFalha] = useState(false);
  const leitura = useRef(soAMaisNova()).current;
  const ler = useCallback(() => {
    void leitura(
      () => api.escalaConversa(),
      (r) => {
        setEstado(r);
        setFalha(false);
      },
      () => setFalha(true),
    );
  }, [leitura]);
  useEffect(() => {
    if (!ativa) return;
    ler();
    return () => leitura.invalidar();
  }, [ativa, ler, leitura]);
  const aoRestar = useCallback((restam: number) => setEstado((e) => (e ? { ...e, restam } : e)), []);
  return {
    estado,
    falha,
    ler,
    setEstado,
    aoRestar,
    /** Já respondeu (ou falhou): dá para desenhar a tela. */
    pronta: !!estado || falha,
    /** A conversa funciona agora. */
    ligada: !!estado?.ligada && estado.temIa,
  };
}
