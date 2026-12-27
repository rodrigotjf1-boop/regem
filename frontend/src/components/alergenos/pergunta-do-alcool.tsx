'use client';

import { useId } from 'react';
import type { SimNao } from '@/lib/alergenos';
import { SimNaoGrupo } from './marcar-alergenos';

/** "Contém álcool?" (mig 628), no insumo e no prato que responde por si. Em branco é "ninguém respondeu", e nunca "não". */
export function PerguntaDoAlcool({ valor, aoMudar }: { valor: SimNao | null; aoMudar: (v: SimNao | null) => void }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <SimNaoGrupo rotulo="Contém álcool?" valor={valor} aoMudar={aoMudar} sim="Sim, contém" nao="Não contém" idBase={`${id}-alcool`} />
      <p className="text-xs text-secondary-foreground">Vinho, cerveja, licor e essência com álcool contam. Em branco, fica &quot;não informado&quot;.</p>
    </div>
  );
}
