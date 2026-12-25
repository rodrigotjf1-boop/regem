'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiContas } from '@/lib/api-contas-a-pagar';
import { estaLigada, type ListaDeContas } from '@/lib/contas-a-pagar';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

// QUE TELA MOSTRAR em Financeiro › Contas a pagar: a das contas conferidas, ou a de sempre. Quem diz é o SERVIDOR, uma vez a cada vez que
// a página abre: só o "ligada" dele abre a tela nova. Desligada, sem a rota (o servidor da loja), sem a permissão ou uma resposta de
// outro formato: fica a tela de sempre, inteira. A falha de passagem não é resposta: mostra o erro com "Tentar de novo", para ninguém
// lançar pela tela antiga uma conta que a nova conferiria.

export type Porta = { tipo: 'lendo' } | { tipo: 'desligada' } | { tipo: 'erro'; msg: string } | { tipo: 'ligada'; primeira: ListaDeContas };

/** O "não" do servidor: sem a rota, sem a permissão, ou desligada. */
const semPorta = (e: unknown) => e instanceof ApiError && [403, 404, 409].includes(e.status);

export function usePortaDasContas(perguntar: boolean): { porta: Porta; tentar: () => void } {
  const [porta, setPorta] = useState<Porta>(NO_SERVIDOR_DA_LOJA ? { tipo: 'desligada' } : { tipo: 'lendo' });
  const ler = useRef(soAMaisNova()).current;
  const tentar = useCallback(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    setPorta({ tipo: 'lendo' });
    void ler(
      () => apiContas.listar(),
      (r) => setPorta(estaLigada(r) ? { tipo: 'ligada', primeira: r } : { tipo: 'desligada' }),
      (e) => setPorta(semPorta(e) ? { tipo: 'desligada' } : { tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir as contas agora.') }),
    );
  }, [ler]);
  useEffect(() => {
    if (perguntar) tentar();
    return () => ler.invalidar();
  }, [perguntar, tentar, ler]);
  return { porta, tentar };
}
