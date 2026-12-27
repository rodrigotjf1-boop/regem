'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Shell } from '@/components/app-shell/shell';
import { AjustesDaManutencao } from '@/components/manutencao/ajustes-da-manutencao';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { getCategoria, getToken } from '@/lib/api';

// Configurações › Manutenção (protótipo `mockups/regem-manutencao-preventiva.html`), só do presidente. Quem confere é o servidor: a página só
// não abre um formulário que a pessoa não poderia salvar.
export default function ManutencaoAjustesPage() {
  const router = useRouter();
  const [quem, setQuem] = useState<'presidente' | 'outro' | null>(null);
  useEffect(() => {
    if (!getToken()) return router.replace('/entrar');
    setQuem(getCategoria() === 'presidente' ? 'presidente' : 'outro');
  }, [router]);
  return (
    <Shell eyebrow="Configurações" title="Manutenção">
      {quem === 'outro' && (
        <EmptyState
          title="Estes ajustes são do presidente"
          description="Você vê a agenda, os aparelhos e os pedidos da sua loja em Tarefas › Manutenção."
          action={
            <Link href="/manutencao" className={buttonVariants({ variant: 'outline' })}>
              Abrir Manutenção
            </Link>
          }
        />
      )}
      {quem === 'presidente' && <AjustesDaManutencao />}
    </Shell>
  );
}
