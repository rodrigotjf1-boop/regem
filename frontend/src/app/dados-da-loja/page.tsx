'use client';

import { useEffect, useState } from 'react';
import { getCategoria, getToken } from '@/lib/api';
import { Shell } from '@/components/app-shell/shell';
import { DadosDaLoja } from '@/components/dados-da-loja/dados-da-loja';
import { EmptyState } from '@/components/ui/empty-state';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

// DADOS E CÂMERAS (fase CD1; protótipo `mockups/regem-dados-da-loja.html`, CD-1 a CD-14; mig 624). Só presidente (e C&O) e gerente, e só na nuvem. Aqui a
// tela só explica: quem barra é o servidor, que manda à gerência só a parte dela, sem o que a loja tem de cada pessoa.
export default function DadosDaLojaPage() {
  const [cat, setCat] = useState<string | null>(null);
  useEffect(() => {
    if (getToken()) setCat(getCategoria() ?? '');
  }, []);

  let corpo: React.ReactNode;
  if (NO_SERVIDOR_DA_LOJA)
    corpo = (
      <EmptyState
        icon="☁️"
        title="Os pedidos de dados ficam na nuvem."
        description="Esta tela precisa de internet. Abra o Regem na nuvem (app.dmsregem.com), menu Configurações › Dados e câmeras. O aviso do dia seguro continua saindo pelo Mister."
      />
    );
  else if (cat === null) corpo = <SkeletonList rows={3} />;
  else if (cat === 'suporte') corpo = <EmptyState icon="🔒" title="Os pedidos de dados são da loja." description="Quem atende, apaga ou entrega é o presidente da empresa." />;
  else if (cat !== 'presidente' && cat !== 'gerente')
    corpo = <EmptyState icon="🔒" title="Só o presidente e o gerente veem os pedidos de dados." description="Se alguém pediu os dados a você, avise um dos dois." />;
  else corpo = <DadosDaLoja presidente={cat === 'presidente'} />;

  return (
    <Shell eyebrow="Configurações" title="Dados e câmeras">
      {corpo}
    </Shell>
  );
}
