'use client';

import { useEffect, useState } from 'react';
import { getCategoria, getToken } from '@/lib/api';
import { Shell } from '@/components/app-shell/shell';
import { EmptyState } from '@/components/ui/empty-state';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { Vencimentos } from '@/components/vencimentos/vencimentos-em-partes';

// VENCIMENTOS (fase V1; protótipo `mockups/regem-vencimentos.html`, aprovado em 21/12/2026 com VD-1 a VD-9; mig 602). Só
// presidente e gerente (VD-2) e só na nuvem (VD-8): aqui a tela só explica; quem barra de verdade é o servidor, que nem
// devolve ao gerente o contrato, o seguro, o auto de infração e o papel de sócio.
export default function VencimentosPage() {
  const [cat, setCat] = useState<string | null>(null);
  useEffect(() => {
    if (getToken()) setCat(getCategoria() ?? '');
  }, []);

  let corpo: React.ReactNode;
  if (NO_SERVIDOR_DA_LOJA)
    corpo = (
      <EmptyState
        icon="☁️"
        title="Os vencimentos ficam na nuvem."
        description="Esta tela precisa de internet. Abra o Regem na nuvem (app.dmsregem.com), menu Vencimentos. Os avisos do último dia seguro continuam saindo pelo Mister."
      />
    );
  else if (cat === null) corpo = <SkeletonList rows={3} />;
  else if (cat !== 'presidente' && cat !== 'gerente' && cat !== 'suporte')
    corpo = <EmptyState icon="🔒" title="Só o presidente e o gerente veem os vencimentos." description="Os papéis da loja e os prazos ficam com a gestão." />;
  else corpo = <Vencimentos />;

  return (
    <Shell eyebrow="Gestão" title="Vencimentos">
      {corpo}
    </Shell>
  );
}
