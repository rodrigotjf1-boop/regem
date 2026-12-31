'use client';

import { Suspense, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';

type Props = { /** Estável entre os renders. */ aoPedir: (casoId: string) => void };

function Ler({ aoPedir }: Props) {
  const id = useSearchParams().get('caso');
  useEffect(() => {
    if (!id) return;
    aoPedir(id);
    // Atendido, sai do endereço: tocar de novo no mesmo caso no sino volta a abri-lo.
    window.history.replaceState(null, '', window.location.pathname);
  }, [id, aoPedir]);
  return null;
}

/** `?caso=…`: o caso que o sino pediu, também quando esta tela já estava aberta (o link não a monta de novo). */
export function CasoDoEndereco(props: Props) {
  return (
    <Suspense fallback={null}>
      <Ler {...props} />
    </Suspense>
  );
}
