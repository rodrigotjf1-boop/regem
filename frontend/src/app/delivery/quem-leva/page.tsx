'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { getToken } from '@/lib/api';
import { Shell } from '@/components/app-shell/shell';
import { Lendo } from '@/components/entregador-de-fora/pecas';
import { QuemLevaDeFora } from '@/components/entregador-de-fora/quem-leva';
import { useDeForaLigado } from '@/components/entregador-de-fora/use-de-fora-ligado';
import { Button } from '@/components/ui/button';

// DELIVERY › PAINEL › QUEM LEVA? Desligado de fábrica, e só do presidente e do gerente: para os outros, o endereço volta ao Painel.
export default function QuemLevaPage() {
  const router = useRouter();
  const ligado = useDeForaLigado();
  useEffect(() => {
    if (!getToken()) router.replace('/entrar');
    else if (ligado === false) router.replace('/delivery');
  }, [ligado, router]);
  return (
    <Shell
      eyebrow="Delivery"
      title="Quem leva?"
      actions={
        <Button size="sm" variant="outline" onClick={() => router.push('/delivery')}>
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Painel
        </Button>
      }
    >
      <div className="mx-auto w-full max-w-6xl">{ligado ? <QuemLevaDeFora /> : <Lendo oQue="Abrindo" linhas={6} />}</div>
    </Shell>
  );
}
