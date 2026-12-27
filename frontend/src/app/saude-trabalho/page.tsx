'use client';

import { useEffect, useState } from 'react';
import { getCategoria, getToken } from '@/lib/api';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { Shell } from '@/components/app-shell/shell';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { EquipeDaSaude } from '@/components/saude-trabalho/equipe';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

// PESSOAS › SAÚDE E SEGURANÇA (protótipo `mockups/regem-saude-e-seguranca.html`; mig 632): o exame, os treinos e o equipamento de cada pessoa.
// Só na nuvem, com a frente ligada; presidente e gerente (este, a equipe da loja dele). A tela só esconde: quem decide o que cada um recebe é
// o servidor. Por enquanto só existe a parte "Equipe"; "Loja" e "Acidentes" entram numa barra de partes aqui em cima quando existirem.

function DaGestao({ presidente }: { presidente: boolean }) {
  const acesso = useLeitura(apiSaude.disponivel, 0, 'Não consegui abrir esta tela agora.');
  if (acesso.l.tipo === 'lendo') return <SkeletonList rows={3} />;
  if (acesso.l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={acesso.l.msg} tentar={acesso.carregar} />
      </Card>
    );
  if (!acesso.l.v.disponivel)
    return (
      <EmptyState
        icon="🔒"
        title="Esta tela não está aberta para você"
        description={presidente ? 'A saúde e segurança ainda não está disponível na sua empresa.' : 'Fale com o presidente da empresa se você precisa ver as datas da sua loja.'}
      />
    );
  return <EquipeDaSaude />;
}

export default function SaudeESegurancaPage() {
  const [cat, setCat] = useState<string | null>(null);
  useEffect(() => {
    if (getToken()) setCat(getCategoria() ?? '');
  }, []);

  let corpo: React.ReactNode;
  if (NO_SERVIDOR_DA_LOJA)
    corpo = <EmptyState icon="☁️" title="A saúde e segurança fica na nuvem" description="Esta tela precisa de internet. Abra o Regem na nuvem, menu Pessoas › Saúde e segurança." />;
  else if (cat === null) corpo = <SkeletonList rows={3} />;
  else if (cat !== 'presidente' && cat !== 'gerente' && cat !== 'suporte')
    corpo = <EmptyState icon="🔒" title="Só o presidente e o gerente veem estas datas" description="O exame, os treinos e o equipamento de cada pessoa ficam com a gestão." />;
  else corpo = <DaGestao presidente={cat === 'presidente'} />;

  return (
    <Shell eyebrow="Pessoas" title="Saúde e segurança">
      <div className="mx-auto w-full max-w-5xl space-y-4">{corpo}</div>
    </Shell>
  );
}
