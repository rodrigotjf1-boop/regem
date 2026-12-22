'use client';

import { texto2 } from '@/components/ui/lista';
import type { RegraDaCidade } from '@/lib/api-vencimentos';
import { dataCheia } from './partes';

// VENCIMENTOS — a regra da cidade como a LOJA vê (fase V3; protótipo `mockups/regem-vencimentos.html`): o prazo, onde vale, a
// norma com o endereço oficial e quando a DMS conferiu. É só leitura e sugestão: a data que vale é a escrita no papel, e a
// folga que a loja escolheu não muda por causa da regra.

/** A norma, com o endereço oficial quando há. O endereço abre noutra aba (é um site do órgão, fora do Regem). */
export function NormaDaRegra({ regra }: { regra: RegraDaCidade }) {
  if (!regra.normaUrl) return <>{regra.norma}</>;
  return (
    <a href={regra.normaUrl} target="_blank" rel="noopener noreferrer" className="break-words font-bold underline underline-offset-2">
      {regra.norma}
      <span className="sr-only"> (abre o site oficial noutra aba)</span>
    </a>
  );
}

/** A regra em duas linhas: o prazo com o lugar e a conferência; e a norma. Para as listas e para o formulário. */
export function RegraEmDuasLinhas({ regra }: { regra: RegraDaCidade }) {
  return (
    <span className="block text-sm">
      <span className="block">
        {regra.prazo}
        <span className={texto2}>
          {' '}
          · {regra.onde} · conferida em <span className="font-mono">{dataCheia(regra.conferidaEm)}</span>
        </span>
      </span>
      <span className="block">
        <NormaDaRegra regra={regra} />
      </span>
    </span>
  );
}
