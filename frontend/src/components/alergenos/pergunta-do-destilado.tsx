'use client';

import { useId } from 'react';
import type { SimNao } from '@/lib/alergenos';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { SimNaoGrupo } from './marcar-alergenos';

/**
 * "É bebida destilada?" (CF-12 de "Compras e fornecedores", mig 635), só na bebida que contém álcool. O nome no máximo propõe (`parece`): quem
 * responde é a pessoa, porque a marcada só entra no estoque com a nota.
 */
export function PerguntaDoDestilado({ valor, parece, aoMudar }: { valor: SimNao | null; parece: boolean; aoMudar: (v: SimNao | null) => void }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      {parece && !valor && <Faixa tom="info">O nome lembra bebida destilada, e ninguém respondeu. Responda abaixo.</Faixa>}
      <SimNaoGrupo rotulo="É bebida destilada?" valor={valor} aoMudar={aoMudar} sim="Sim, é destilada" nao="Não é" idBase={`${id}-destilado`} />
      <p className="text-xs text-secondary-foreground">
        Cachaça, gin, vodca, uísque, rum e licor. Com o &quot;sim&quot;, ela só entra no estoque com a chave da nota, a foto do lacre, a do rótulo com o lote e as duas pessoas que abriram a caixa.
      </p>
    </div>
  );
}
