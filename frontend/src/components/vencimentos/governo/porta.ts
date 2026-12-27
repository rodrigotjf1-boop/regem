'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, getCategoria } from '@/lib/api';
import { apiGoverno } from '@/lib/api-governo';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

// AS CERTIDÕES, AS CAIXAS E O DIÁRIO ESTÃO LIGADOS? Quem diz é o SERVIDOR (`CERTIDOES_E_CAIXAS`), uma vez quando a tela abre, ao lado da
// lista dos papéis, que não espera por esta resposta. Só o "sim" dele acrescenta alguma coisa em Vencimentos: desligada, sem a rota (o
// servidor da loja), sem a permissão ou uma resposta de outro formato, a tela é a de sempre. A falha de passagem não é resposta: vira uma
// linha com "Tentar de novo", para ninguém achar que a lista está inteira.

export type Porta = { tipo: 'lendo' } | { tipo: 'desligada' } | { tipo: 'erro'; presidente: boolean } | { tipo: 'ligada'; presidente: boolean };

/** O "não" do servidor: sem a rota, sem a permissão, ou desligada. */
const semPorta = (e: unknown) => e instanceof ApiError && [403, 404, 409].includes(e.status);
/** O suporte da DMS vê os papéis, e nada do que é do governo com a empresa. */
const perguntaPara = (categoria: string | null) => !NO_SERVIDOR_DA_LOJA && (categoria === 'presidente' || categoria === 'gerente');

export function usePortaDoGoverno(): { porta: Porta; tentar: () => void } {
  // A tela só é montada depois de saber quem entrou (`app/vencimentos/page.tsx`).
  const categoria = useRef(getCategoria()).current;
  const [porta, setPorta] = useState<Porta>(perguntaPara(categoria) ? { tipo: 'lendo' } : { tipo: 'desligada' });
  const ler = useRef(soAMaisNova()).current;
  const tentar = useCallback(() => {
    if (!perguntaPara(categoria)) return;
    const presidente = categoria === 'presidente';
    void ler(
      () => apiGoverno.disponivel(),
      (r) => setPorta(r?.disponivel === true ? { tipo: 'ligada', presidente } : { tipo: 'desligada' }),
      (e) => setPorta(semPorta(e) ? { tipo: 'desligada' } : { tipo: 'erro', presidente }),
    );
  }, [ler, categoria]);
  useEffect(() => {
    tentar();
    return () => ler.invalidar();
  }, [tentar, ler]);
  return { porta, tentar };
}
