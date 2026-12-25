'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button } from '@/components/ui/button';

// A LEITURA DE CADA QUADRO E DE CADA AJUSTE DAS CONTAS: cada um lê por si, e a falha de um não esconde os outros nem a lista. A releitura
// que falha guarda o que já estava na tela, com o aviso (V37); só a resposta da leitura mais nova vale (V64).

export type Leitura<T> = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'ok'; v: T; velha?: string };

/** Lê ao abrir e de novo quando `vez` muda. `trocar`: o que uma gravação já devolveu, sem ler outra vez. */
export function useLeitura<T>(buscar: () => Promise<T>, vez: number, falha: string) {
  const [l, setL] = useState<Leitura<T>>({ tipo: 'lendo' });
  const ler = useRef(soAMaisNova()).current;
  const como = useRef(buscar);
  como.current = buscar;
  const carregar = useCallback(
    () =>
      void ler(
        () => como.current(),
        (v) => setL({ tipo: 'ok', v }),
        (e) => setL((antes) => (antes.tipo === 'ok' ? { ...antes, velha: handleApiError(e, falha) } : { tipo: 'erro', msg: handleApiError(e, falha) })),
      ),
    [ler, falha],
  );
  const trocar = useCallback(
    (v: T) => {
      ler.invalidar();
      setL({ tipo: 'ok', v });
    },
    [ler],
  );
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler, vez]);
  return { l, carregar, trocar };
}

export function Falhou({ msg, tentar }: { msg: string; tentar: () => void }) {
  return (
    <div role="alert" className="space-y-2 text-sm">
      <p className="break-words">{msg}</p>
      <Button type="button" size="sm" variant="outline" onClick={tentar}>
        Tentar de novo
      </Button>
    </div>
  );
}
