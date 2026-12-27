'use client';

import { useEffect, useState } from 'react';
import { Settings } from 'lucide-react';
import { getCategoria, getToken } from '@/lib/api';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import { Shell } from '@/components/app-shell/shell';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { AjustesDosPrazos } from '@/components/prazos-pessoas/ajustes-dos-prazos';
import { PartePrazos } from '@/components/prazos-pessoas/parte-prazos';
import { ParteSindicato } from '@/components/prazos-pessoas/parte-sindicato';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

// PESSOAS › PRAZOS E SINDICATO (protótipo `mockups/regem-prazos-das-pessoas.html`; mig 625): os prazos de cada pessoa com as duas datas (a
// da lei e o último dia seguro) e a convenção que a loja segue. Só na nuvem, com a frente ligada; presidente e gerente (este, só as datas da
// loja dele, se o presidente deixa). A tela só esconde: quem decide o que cada um recebe é o servidor.

type Parte = 'prazos' | 'sindicato' | 'ajustes';
const PARTES: { key: 'prazos' | 'sindicato'; label: string }[] = [
  { key: 'prazos', label: 'Prazos' },
  { key: 'sindicato', label: 'Sindicato' },
];
const ABRIR_AJUSTES = 'prazos-abrir-ajustes';

function parteDoEndereco(): Parte {
  const p = new URLSearchParams(window.location.search).get('parte');
  return p === 'sindicato' || p === 'ajustes' ? p : 'prazos';
}

/** Só monta no navegador, depois de o perfil ser conhecido: por isso já nasce com a parte do endereço. */
function DaGestao({ presidente }: { presidente: boolean }) {
  const acesso = useLeitura(apiPrazos.disponivel, 0, 'Não consegui abrir esta tela agora.');
  const [parte, setParte] = useState<Parte>(parteDoEndereco);
  /** Os prazos, uma vez abertos, ficam montados: o filtro e o que a pessoa digitou esperam por ela enquanto olha o sindicato. */
  const [abriuPrazos, setAbriuPrazos] = useState(parte === 'prazos');

  const escolher = (p: Parte) => {
    setParte(p);
    if (p === 'prazos') setAbriuPrazos(true);
    window.history.replaceState(null, '', p === 'prazos' ? window.location.pathname : `${window.location.pathname}?parte=${p}`);
  };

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
        description={presidente ? 'Os prazos das pessoas ainda não estão disponíveis na sua empresa.' : 'Fale com o presidente da empresa se você precisa ver os prazos da sua loja.'}
      />
    );

  return (
    <>
      {parte !== 'ajustes' && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Partes partes={PARTES} ativa={parte} aoEscolher={escolher} rotulo="Partes de Prazos e sindicato" />
          {presidente && (
            <Button id={ABRIR_AJUSTES} type="button" variant="outline" className="min-h-11" onClick={() => escolher('ajustes')}>
              <Settings className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Ajustes
            </Button>
          )}
        </div>
      )}
      {abriuPrazos && (
        <div hidden={parte !== 'prazos'}>
          <PartePrazos visivel={parte === 'prazos'} aoVerSindicato={() => escolher('sindicato')} />
        </div>
      )}
      {parte === 'sindicato' && <ParteSindicato />}
      {parte === 'ajustes' && (
        <AjustesDosPrazos
          presidente={presidente}
          aoVoltar={() => {
            escolher('prazos');
            setTimeout(() => document.getElementById(ABRIR_AJUSTES)?.focus(), 0);
          }}
        />
      )}
    </>
  );
}

export default function PrazosDasPessoasPage() {
  const [cat, setCat] = useState<string | null>(null);
  useEffect(() => {
    if (getToken()) setCat(getCategoria() ?? '');
  }, []);

  let corpo: React.ReactNode;
  if (NO_SERVIDOR_DA_LOJA)
    corpo = <EmptyState icon="☁️" title="Os prazos das pessoas ficam na nuvem" description="Esta tela precisa de internet. Abra o Regem na nuvem, menu Pessoas › Prazos e sindicato." />;
  else if (cat === null) corpo = <SkeletonList rows={3} />;
  else if (cat !== 'presidente' && cat !== 'gerente' && cat !== 'suporte')
    corpo = <EmptyState icon="🔒" title="Só o presidente e o gerente veem os prazos" description="As datas de cada pessoa da equipe ficam com a gestão." />;
  else corpo = <DaGestao presidente={cat === 'presidente'} />;

  return (
    <Shell eyebrow="Pessoas" title="Prazos e sindicato">
      <div className="mx-auto w-full max-w-5xl space-y-4">{corpo}</div>
    </Shell>
  );
}
