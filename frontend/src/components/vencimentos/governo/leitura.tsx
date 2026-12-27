'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';

// A LEITURA DE UMA LISTA COM FILTROS. A lista na tela fica até a nova chegar, com os filtros DELA guardados junto: o texto do vazio e o
// título falam da lista que se vê, e não do que acabou de ser escolhido (V64). A releitura que falha guarda o que está na tela, com o aviso
// (V37); a busca nova que falha é erro, porque o que está na tela responde a outra pergunta.

export type Lista<T, F> = { tipo: 'lendo' } | { tipo: 'erro' } | { tipo: 'ok'; v: T; filtros: F; velha: boolean };

/** Sem permissão ou desligada no meio do caminho: o que estava na tela não vale mais. */
const recusou = (e: unknown) => e instanceof ApiError && [401, 403, 404, 409].includes(e.status);

/** `vez`: muda para ler de novo. `ligada`: nada é pedido enquanto for `false`. */
export function useLista<T, F extends object>(buscar: (f: F) => Promise<T>, filtros: F, vez: number, ligada = true) {
  const [l, setL] = useState<Lista<T, F>>({ tipo: 'lendo' });
  const ler = useRef(soAMaisNova()).current;
  const como = useRef(buscar);
  como.current = buscar;
  const chave = JSON.stringify(filtros);
  const carregar = useCallback(() => {
    const f = JSON.parse(chave) as F;
    setL((antes) => (antes.tipo === 'erro' ? { tipo: 'lendo' } : antes));
    void ler(
      () => como.current(f),
      (v) => setL({ tipo: 'ok', v, filtros: f, velha: false }),
      (e) => setL((antes) => (antes.tipo === 'ok' && !recusou(e) && JSON.stringify(antes.filtros) === chave ? { ...antes, velha: true } : { tipo: 'erro' })),
    );
  }, [ler, chave]);
  useEffect(() => {
    if (!ligada) return;
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler, ligada, vez]);
  return { l, carregar };
}

/** O texto da busca, que espera a pessoa parar de digitar: uma leitura, e não uma por letra. */
export function useBusca() {
  const [busca, setBusca] = useState('');
  const [aplicada, setAplicada] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setAplicada(busca.trim()), 300);
    return () => clearTimeout(t);
  }, [busca]);
  const limpar = () => {
    setBusca('');
    setAplicada('');
  };
  return { busca, setBusca, aplicada, limpar };
}

export function Carregando({ oQue }: { oQue: string }) {
  return (
    <div aria-busy="true">
      <p className="sr-only" role="status">
        {oQue}
      </p>
      <SkeletonList rows={3} />
    </div>
  );
}

export function NaoAbriu({ children, tentar }: { children: React.ReactNode; tentar: () => void }) {
  return (
    <Card className="flex flex-wrap items-center gap-3 p-4 text-sm" role="alert">
      <span className="min-w-0 flex-1 basis-60">{children}</span>
      <Button type="button" variant="outline" size="sm" onClick={tentar}>
        Tentar de novo
      </Button>
    </Card>
  );
}

/** A lista que está na tela é de antes: a releitura não veio. */
export const DeAntes = ({ tentar }: { tentar: () => void }) => <NaoAbriu tentar={tentar}>Não consegui atualizar agora. O que está na tela é da leitura anterior.</NaoAbriu>;
