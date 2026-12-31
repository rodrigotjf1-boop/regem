'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import type { HistoricoDoCliente } from './tipos';

const NAO_LI = 'Não foi possível ler o histórico agora.';

/** O servidor da loja que ainda não foi atualizado não conhece a rota. */
function fraseDaFalha(e: unknown): string {
  if (e instanceof ApiError && e.status === 404 && !/caso/i.test(e.message)) {
    return 'O servidor ainda não mostra o histórico nesta tela: ele precisa ser atualizado. Enquanto isso, veja em Delivery › Clientes.';
  }
  return e instanceof Error && e.message ? e.message : NAO_LI;
}

export type LeituraDoHistorico = { dados: HistoricoDoCliente | null; lendo: boolean; erro: string | null; reler: () => void };

/** Os outros pedidos e as reclamações de quem está no caso: lê ao abrir o caso, e de novo quando a pessoa abre a gaveta. */
export function useHistoricoDoCliente(casoId: string): LeituraDoHistorico {
  const [lido, setLido] = useState<{ casoId: string; dados: HistoricoDoCliente } | null>(null);
  const [falha, setFalha] = useState<{ casoId: string; texto: string } | null>(null);
  const [lendo, setLendo] = useState(false);
  const naVez = useRef(soAMaisNova()).current;

  const reler = useCallback(() => {
    setLendo(true);
    void naVez(
      () => api.atendimentoHistoricoDoCliente(casoId) as Promise<HistoricoDoCliente>,
      (dados) => {
        // O histórico é apoio: a resposta fora do formato vale como leitura que falhou, e não derruba o atendimento.
        if (!dados?.pedidos || !dados.reclamacoes) return setFalha({ casoId, texto: NAO_LI });
        setLido({ casoId, dados });
        setFalha(null);
      },
      (e) => setFalha({ casoId, texto: fraseDaFalha(e) }),
      () => setLendo(false),
    );
  }, [casoId, naVez]);

  useEffect(() => {
    reler();
    return () => naVez.invalidar();
  }, [reler, naVez]);

  const dados = lido?.casoId === casoId ? lido.dados : null;
  const erro = falha?.casoId === casoId ? falha.texto : null;
  return { dados, lendo: lendo || (!dados && !erro), erro, reler };
}
