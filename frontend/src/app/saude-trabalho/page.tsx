'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Settings } from 'lucide-react';
import { getCategoria, getToken } from '@/lib/api';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { ONDE_FICA } from '@/lib/saude-trabalho';
import { cn } from '@/lib/utils';
import { Shell } from '@/components/app-shell/shell';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { ParteAcidentes } from '@/components/saude-trabalho/acidentes/parte-acidentes';
import { EquipeDaSaude } from '@/components/saude-trabalho/equipe';
import { ParteLoja } from '@/components/saude-trabalho/loja/parte-loja';
import { buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

// PESSOAS › SAÚDE E SEGURANÇA (protótipo `mockups/regem-saude-e-seguranca.html`; migs 632 e 642): o exame, os treinos e o equipamento de cada
// pessoa, o que a loja precisa ter e os acidentes de trabalho. Só na nuvem, com a frente ligada; presidente e gerente (este, só a loja dele, e
// os acidentes se o presidente deixa). A tela só esconde: quem decide o que cada um recebe é o servidor.
//
// `?parte=loja` (com `&loja=<id>`) e `?parte=acidentes` (com `&caso=<id>`) abrem direto na parte. Sem a parte, ou com `?pessoa=<id>`, a Equipe.

type Parte = 'equipe' | 'loja' | 'acidentes';
/** `loja` e `caso`: com o que a parte abre. */
interface Onde { parte: Parte; loja: string | null; caso: string | null }
const PARTES: { key: Parte; label: string }[] = [
  { key: 'equipe', label: 'Equipe' },
  { key: 'loja', label: 'Loja' },
  { key: 'acidentes', label: 'Acidentes' },
];
const ROTULO_DAS_PARTES = 'Partes de Saúde e segurança';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function doEndereco(): Onde {
  const q = new URLSearchParams(window.location.search);
  const id = (nome: string): string | null => {
    const v = q.get(nome);
    return v && UUID.test(v) ? v.toLowerCase() : null;
  };
  const parte = q.get('parte');
  return parte === 'loja' ? { parte, loja: id('loja'), caso: null } : parte === 'acidentes' ? { parte, loja: null, caso: id('caso') } : { parte: 'equipe', loja: null, caso: null };
}
function enderecoDe({ parte, loja, caso }: Onde): string {
  if (parte === 'equipe') return window.location.pathname;
  return `${window.location.pathname}?${new URLSearchParams({ parte, ...(loja ? { loja } : {}), ...(caso ? { caso } : {}) })}`;
}

/** Só monta no navegador, depois de o perfil ser conhecido: por isso já nasce com a parte do endereço. */
function DaGestao({ presidente }: { presidente: boolean }) {
  const acesso = useLeitura(apiSaude.disponivel, 0, 'Não consegui abrir esta tela agora.');
  const [onde, setOnde] = useState<Onde>(doEndereco);
  /** A equipe, uma vez aberta, fica montada: o filtro e o que a pessoa digitou esperam por ela enquanto olha a loja. */
  const [abriuEquipe, setAbriuEquipe] = useState(onde.parte === 'equipe');
  const { parte } = onde;

  const ir = (para: Partial<Onde> & Pick<Onde, 'parte'>) => {
    const novo: Onde = { loja: null, caso: null, ...para };
    setOnde(novo);
    if (novo.parte === 'equipe') setAbriuEquipe(true);
    window.history.replaceState(null, '', enderecoDe(novo));
  };
  /** O botão que leva a outra parte some com a parte dele: o cursor vai ao nome da que abriu. */
  const irComOCursor = (para: Partial<Onde> & Pick<Onde, 'parte'>) => {
    ir(para);
    setTimeout(() => document.querySelector<HTMLElement>(`[aria-label="${ROTULO_DAS_PARTES}"] [aria-pressed="true"]`)?.focus(), 0);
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
        description={presidente ? 'A saúde e segurança ainda não está disponível na sua empresa.' : 'Fale com o presidente da empresa se você precisa ver as datas da sua loja.'}
      />
    );
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Partes partes={PARTES} ativa={parte} aoEscolher={(p) => ir({ parte: p })} rotulo={ROTULO_DAS_PARTES} />
        {presidente && (
          <Link href={ONDE_FICA.ajustes.rota} className={cn(buttonVariants({ variant: 'outline' }), 'min-h-11')}>
            <Settings className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Ajustes
          </Link>
        )}
      </div>
      {abriuEquipe && (
        <div hidden={parte !== 'equipe'}>
          <EquipeDaSaude visivel={parte === 'equipe'} aoVerCaso={(caso) => ir({ parte: 'acidentes', caso })} />
        </div>
      )}
      {parte === 'loja' && <ParteLoja inicial={onde.loja} />}
      {parte === 'acidentes' && (
        <ParteAcidentes
          caso={onde.caso}
          aoAbrir={(caso) => ir({ parte: 'acidentes', caso })}
          aoVerLoja={(loja) => irComOCursor({ parte: 'loja', loja })}
        />
      )}
    </>
  );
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
