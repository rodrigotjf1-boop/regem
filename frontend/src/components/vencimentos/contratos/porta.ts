'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, getCategoria } from '@/lib/api';
import { apiContratos } from '@/lib/api-contratos-da-loja';
import { contratosLigados } from '@/lib/contratos-da-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

// OS CONTRATOS ESTÃO LIGADOS? Quem diz é o SERVIDOR (`CONTRATOS_DA_LOJA`), uma vez quando Vencimentos abre, ao lado da lista dos papéis, que não espera por esta resposta.
// Só o "sim" dele acrescenta a parte: desligada, sem a rota (o servidor da loja), sem a permissão ou numa resposta de outro formato, Vencimentos é o de sempre. A falha de
// passagem não é resposta: vira uma linha com "Tentar de novo", para ninguém achar que não há contrato guardado.

export type PortaDosContratos = { tipo: 'lendo' } | { tipo: 'desligada' } | { tipo: 'erro' } | { tipo: 'ligada'; presidente: boolean };

/** O "não" do servidor: sem a rota, sem a permissão, ou desligada. */
const semPorta = (e: unknown) => e instanceof ApiError && [403, 404, 409].includes(e.status);
/** O contrato é da loja: o suporte da DMS nem pergunta. */
const perguntaPara = (categoria: string | null) => !NO_SERVIDOR_DA_LOJA && (categoria === 'presidente' || categoria === 'gerente');

export function usePortaDosContratos(): { porta: PortaDosContratos; tentar: () => void } {
  // A tela só é montada depois de saber quem entrou (`app/vencimentos/page.tsx`).
  const categoria = useRef(getCategoria()).current;
  const [porta, setPorta] = useState<PortaDosContratos>(perguntaPara(categoria) ? { tipo: 'lendo' } : { tipo: 'desligada' });
  const ler = useRef(soAMaisNova()).current;
  const tentar = useCallback(() => {
    if (!perguntaPara(categoria)) return;
    void ler(
      () => apiContratos.listar(),
      (r) => setPorta(contratosLigados(r) ? { tipo: 'ligada', presidente: r.presidente } : { tipo: 'desligada' }),
      (e) => setPorta(semPorta(e) ? { tipo: 'desligada' } : { tipo: 'erro' }),
    );
  }, [ler, categoria]);
  useEffect(() => {
    tentar();
    return () => ler.invalidar();
  }, [tentar, ler]);
  return { porta, tentar };
}
