'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { ApiError } from '@/lib/api';
import { apiEntregadores, type ListaDeEntregadores } from '@/lib/api-entregadores';
import { soAMaisNova, type EstadoDaLeitura } from '@/lib/leitura-mais-nova';

// A leitura da lista de Delivery › Entregadores, uma só para a lista e para o ajuste "Documento vencido ou faltando" do cartão de
// configuração: as duas peças mostram o mesmo estado. Só a leitura mais nova pinta a tela (V64); a falha guarda a última lista e
// avisa (V37), e a recusa do servidor (perdeu o acesso) tira a lista da tela e mostra o motivo.

export type LeituraDosEntregadores = {
  estado: EstadoDaLeitura;
  dados: ListaDeEntregadores | null;
  /** O motivo da recusa ou da falha, como o servidor escreveu. */
  motivo: string;
  reler: () => void;
};

export function useEntregadores(): LeituraDosEntregadores {
  const [estado, setEstado] = useState<EstadoDaLeitura>('carregando');
  const [dados, setDados] = useState<ListaDeEntregadores | null>(null);
  const [motivo, setMotivo] = useState('');
  const ler = useRef(soAMaisNova()).current;

  const reler = useCallback(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    setEstado('carregando');
    void ler(
      () => apiEntregadores.lista(),
      (lista) => {
        setDados(lista);
        setMotivo('');
        setEstado('ok');
      },
      (e) => {
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429) setDados(null);
        setMotivo(e instanceof Error ? e.message : '');
        setEstado('erro');
      },
    );
  }, [ler]);

  useEffect(() => {
    reler();
    return () => ler.invalidar();
  }, [reler, ler]);

  return { estado, dados, motivo, reler };
}
