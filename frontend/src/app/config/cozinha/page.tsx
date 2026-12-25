'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Shell } from '@/components/app-shell/shell';
import { AjustesDaCozinha } from '@/components/cozinha/ajustes-da-cozinha';
import { EmptyState } from '@/components/ui/empty-state';
import { getCategoria, getToken } from '@/lib/api';

// Configurações › Cozinha e alimentos (protótipo `mockups/regem-seguranca-dos-alimentos.html`), do gerente da loja e do presidente. Quem
// confere é o servidor: a página só não abre um formulário que a pessoa não poderia salvar.
export default function CozinhaEAlimentosPage() {
  const router = useRouter();
  const [quem, setQuem] = useState<{ pode: boolean; loja: string } | null>(null);
  useEffect(() => {
    if (!getToken()) return router.replace('/entrar');
    const categoria = getCategoria();
    // "Ajustes", na aba Cozinha, traz a loja que estava aberta lá.
    setQuem({ pode: categoria === 'presidente' || categoria === 'gerente', loja: new URLSearchParams(window.location.search).get('loja') ?? '' });
  }, [router]);
  return (
    <Shell eyebrow="Configurações" title="Cozinha e alimentos">
      {quem && !quem.pode && <EmptyState title="Estes ajustes são do gerente da loja e do presidente" description="As medidas ficam em Checklist & registros › Cozinha." />}
      {quem?.pode && <AjustesDaCozinha lojaInicial={quem.loja} />}
    </Shell>
  );
}
