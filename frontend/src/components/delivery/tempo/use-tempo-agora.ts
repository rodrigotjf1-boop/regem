'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import type { TempoAgora } from '@/lib/tempo-estimado';

/**
 * O "tempo agora" do painel do Delivery (F2b do tempo estimado): lê ao abrir e a cada 30 s com a aba visível (a foto da loja é
 * refeita a cada 5 min; 30 s basta para a chuva e os episódios aparecerem logo). Só a leitura mais NOVA vale (V64): uma
 * leitura que saiu antes do "Está chovendo" e volta depois não desfaz o botão. `erro` separa "não li" de "nada a mostrar" (V37).
 */
export function useTempoAgora(ativo: boolean) {
  const [tempo, setTempo] = useState<TempoAgora | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const vez = useRef(0);

  const recarregar = useCallback(async () => {
    const minha = ++vez.current;
    try {
      const t = (await api.tempoAgora()) as TempoAgora;
      if (minha === vez.current) {
        setTempo(t);
        setErro(null);
      }
    } catch (e) {
      if (minha === vez.current) setErro(e instanceof Error ? e.message : 'Não deu para ler o tempo agora.');
    }
  }, []);

  /** A resposta do "Está chovendo" (o tempo de depois): é a mais nova — as leituras que ainda estão voltando são descartadas. */
  const receber = useCallback((t: TempoAgora) => {
    vez.current += 1;
    setTempo(t);
    setErro(null);
  }, []);

  useEffect(() => {
    if (!ativo) return;
    void recarregar();
    return lerComAbaVisivel(() => void recarregar(), 30000);
  }, [ativo, recarregar]);

  return { tempo, erro, recarregar, receber };
}
