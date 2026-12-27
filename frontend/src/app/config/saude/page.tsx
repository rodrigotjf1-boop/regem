'use client';

import { useEffect, useState } from 'react';
import { getCategoria, getToken } from '@/lib/api';
import { ONDE_FICA } from '@/lib/saude-trabalho';
import { Shell } from '@/components/app-shell/shell';
import { LinkDoRegem } from '@/components/prazos-pessoas/pecas';
import { AjustesDaSaude } from '@/components/saude-trabalho/ajustes-da-saude';
import { EmptyState } from '@/components/ui/empty-state';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

// CONFIGURAÇÕES › SAÚDE E SEGURANÇA (protótipo `mockups/regem-saude-e-seguranca.html`; mig 632), só do presidente e só na nuvem. Quem confere
// é o servidor: a página só não abre um formulário que a pessoa não poderia salvar.
export default function AjustesDaSaudePage() {
  const [cat, setCat] = useState<string | null>(null);
  useEffect(() => {
    if (getToken()) setCat(getCategoria() ?? '');
  }, []);

  let corpo: React.ReactNode;
  if (NO_SERVIDOR_DA_LOJA)
    corpo = <EmptyState icon="☁️" title="Estes ajustes ficam na nuvem" description="Esta tela precisa de internet. Abra o Regem na nuvem, menu Configurações › Saúde e segurança." />;
  else if (cat === null) corpo = <SkeletonList rows={3} />;
  else if (cat !== 'presidente')
    corpo = (
      <EmptyState
        icon="🔒"
        title="Estes ajustes são do presidente"
        description={
          <>
            Você vê as datas e os treinos da sua loja em <LinkDoRegem onde={ONDE_FICA.equipe} />.
          </>
        }
      />
    );
  else corpo = <AjustesDaSaude />;

  return (
    <Shell eyebrow="Configurações" title="Saúde e segurança">
      <div className="mx-auto w-full max-w-5xl space-y-4">{corpo}</div>
    </Shell>
  );
}
