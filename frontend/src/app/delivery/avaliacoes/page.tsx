'use client';

import { Shell } from '@/components/app-shell/shell';
import { EscolhaDaTela } from '@/components/delivery/avaliacoes/escolha-da-tela';

// Delivery › Avaliações (mig 453): as notas que os clientes deram aos pedidos do Regem. A permissão é a do Delivery; o
// servidor confere (RBAC no servidor) e devolve só a loja em uso do gerente. Com a peça da mig 647 ligada, também as do
// iFood e do Google, com a resposta.
export default function AvaliacoesPage() {
  return (
    <Shell eyebrow="Delivery" title="Avaliações">
      <EscolhaDaTela />
    </Shell>
  );
}
