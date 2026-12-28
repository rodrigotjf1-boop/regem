'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, getCategoria, getToken, handleApiError } from '@/lib/api';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import type { ListaDeTipos } from '@/lib/sangrias';
import { Shell } from '@/components/app-shell/shell';
import { EmptyState } from '@/components/ui/empty-state';
import { texto2 } from '@/components/ui/lista';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { GastosPeloCaixa } from '@/components/financeiro/sangrias/gastos-pelo-caixa';
import { TiposDeSangria } from '@/components/financeiro/sangrias/tipos-de-sangria';

type Parte = 'gastos' | 'tipos';

// FINANCEIRO › SANGRIAS E GASTOS (pedido do dono, 27/12/2026; protótipo `mockups/regem-sangrias-e-gastos.html`, SG-1 a SG-10; mig 640): os
// tipos que o caixa oferece na sangria e o que saiu, agrupado. Presidente e gerente com a permissão Financeiro (o servidor confere); só na nuvem.
export default function SangriasEGastosPage() {
  const router = useRouter();
  const [entrou, setEntrou] = useState<boolean | null>(null);
  const [parte, setParte] = useState<Parte>('gastos');
  const [lista, setLista] = useState<ListaDeTipos | null>(null);
  const [erro, setErro] = useState('');
  const ler = useRef(soAMaisNova()).current;

  const lerTipos = () =>
    void ler(
      () => api.tiposDeSangria(),
      (l) => {
        setLista(l);
        setErro('');
      },
      (e) => setErro(handleApiError(e, 'Tente de novo em instantes.')),
    );

  useEffect(() => {
    if (!getToken()) return router.replace('/entrar');
    const pode = ['presidente', 'gerente'].includes(getCategoria() ?? '');
    setEntrou(pode);
    if (pode && !NO_SERVIDOR_DA_LOJA) lerTipos();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  let corpo: React.ReactNode;
  if (NO_SERVIDOR_DA_LOJA)
    corpo = <EmptyState icon="☁️" title="As sangrias e os gastos ficam na nuvem." description="Abra o Regem na nuvem (app.dmsregem.com), menu Financeiro, item Sangrias e gastos." />;
  else if (entrou === null) corpo = <SkeletonList rows={3} />;
  else if (!entrou) corpo = <EmptyState icon="🔒" title="Só o presidente e o gerente veem as sangrias." description="A sangria continua sendo feita no caixa, como sempre." />;
  else
    corpo = (
      <div className="space-y-4">
        <p className={`text-sm ${texto2}`}>O que saiu do caixa e para quê. O que é gasto entra no resultado do mês, no grupo dele.</p>
        <Partes<Parte>
          rotulo="Partes de Sangrias e gastos"
          partes={[
            { key: 'gastos', label: 'Gastos' },
            { key: 'tipos', label: 'Tipos de sangria', conta: lista ? lista.tipos.filter((t) => t.ativo).length : null },
          ]}
          ativa={parte}
          aoEscolher={setParte}
        />
        {parte === 'gastos' ? (
          <GastosPeloCaixa tipos={lista?.tipos ?? null} aoVerTipos={() => setParte('tipos')} />
        ) : (
          <TiposDeSangria
            lista={lista}
            erro={erro}
            aoTentar={lerTipos}
            aoTrocar={(l) => {
              ler.invalidar();
              setLista(l);
              setErro('');
            }}
          />
        )}
      </div>
    );

  return (
    <Shell eyebrow="Financeiro" title="Sangrias e gastos">
      {corpo}
    </Shell>
  );
}
