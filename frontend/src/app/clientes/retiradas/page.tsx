'use client';

import { Shell } from '@/components/app-shell/shell';
import { RetiradasNaoBuscadas } from '@/components/clientes/retiradas-nao-buscadas';

// Delivery › Clientes › Retiradas não buscadas (mig 629). O servidor confere o papel (presidente, gerente e supervisão leem;
// presidente e gerente decidem) e a permissão de delivery. Funciona também no servidor da loja: a conta sincroniza.
export default function RetiradasNaoBuscadasPage() {
  return (
    <Shell eyebrow="Delivery › Clientes" title="Retiradas não buscadas">
      <RetiradasNaoBuscadas />
    </Shell>
  );
}
