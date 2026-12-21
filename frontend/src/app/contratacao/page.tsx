'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Shell } from '@/components/app-shell/shell';
import { Admissoes } from '@/components/admissao/admissoes';
import { AjustesDaContratacaoTela } from '@/components/contratacao/ajustes-da-contratacao';
import { ContasDoDia } from '@/components/conta-do-dia/contas-do-dia';
import { ValeDoMes } from '@/components/conta-do-dia/vale-do-mes';
import { Convocacoes } from '@/components/convocacao/convocacoes';
import { AjustesDoEsocial } from '@/components/esocial/ajustes-do-esocial';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { api, ApiError, getCategoria, getPermissoes } from '@/lib/api';
import { apiContratacao, type AjustesDaContratacao } from '@/lib/api-contratacao';
import { soAMaisNova } from '@/lib/leitura-mais-nova';

// Pessoas › Contratação (frentes 1 a 3 da contratação, migs 580 a 585 e 589 a 591; protótipo `mockups/regem-contratacao-intermitente.html`).
// As partes: **Admissões** (a lista de quem está em admissão — permissão "Admissões" e o módulo "Contratação" ligado),
// **Convocações** (frente 3: as convocações do período, o desmarcar e a mesma pessoa nos mesmos dias — a mesma régua das
// Admissões), **Contas do dia** (frente 3: a conta de cada turno trabalhado, o pagamento lançado e o recibo), **Vale-transporte**
// (mig 600: o vale do mês de quem é CLT — o crédito, o desconto e a parte da loja) e **Ajustes** (a
// pré-entrevista no WhatsApp, o piso da função, a convenção ou o acordo coletivo e o registro no eSocial — permissão
// "Candidatos"). As partes das frentes seguintes (Pagamentos, Fechamento do mês) só aparecem quando existirem. Só nuvem;
// presidente e gerente — o servidor confere tudo de novo, a tela só esconde. O
// `?parte=convocacoes` abre direto na parte (o link da gaveta "Convocar" da Escala); o `?parte=contas&conta=<convocação>`, na
// conta aberta.

type Parte = 'admissoes' | 'convocacoes' | 'contas' | 'vale' | 'ajustes';
const PARTES_DO_ENDERECO: Parte[] = ['admissoes', 'convocacoes', 'contas', 'vale', 'ajustes'];

/** As frases que mudam com a parte (a permissão, o módulo e o erro são os mesmos nas três). */
const FRASES: Record<Exclude<Parte, 'ajustes'>, { erro: string; desligada: string }> = {
  admissoes: { erro: 'Não deu para ler as admissões.', desligada: 'A admissão pelo Regem está desligada nesta empresa.' },
  convocacoes: { erro: 'Não deu para ler as convocações.', desligada: 'A convocação pelo Regem está desligada nesta empresa.' },
  contas: { erro: 'Não deu para ler as contas do dia.', desligada: 'A conta do dia pelo Regem está desligada nesta empresa.' },
  vale: { erro: 'Não deu para ler o vale-transporte do mês.', desligada: 'O vale-transporte pelo Regem está desligado nesta empresa.' },
};

type EstadoDosAjustes =
  | { tipo: 'carregando' }
  | { tipo: 'pronto'; dados: AjustesDaContratacao }
  | { tipo: 'aviso'; texto: string }
  | { tipo: 'erro'; motivo: string };

function AjustesDaPagina() {
  const [estado, setEstado] = useState<EstadoDosAjustes>({ tipo: 'carregando' });
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setEstado({ tipo: 'carregando' });
    ler(
      () => apiContratacao.ajustes(),
      (dados) => setEstado({ tipo: 'pronto', dados }),
      (e) => {
        // A loja a escolher (presidente em "Todas as lojas") e a falta de acesso não são falha de leitura: a tela diz o porquê.
        if (e instanceof ApiError && (e.status === 400 || e.status === 403 || e.status === 404)) setEstado({ tipo: 'aviso', texto: e.message });
        else setEstado({ tipo: 'erro', motivo: e instanceof Error ? e.message : '' });
      },
    );
  }, [ler]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  return (
    <div className="space-y-4">
      {estado.tipo === 'carregando' && <SkeletonList rows={4} />}
      {estado.tipo === 'aviso' && (
        <Card className="p-6 text-sm">
          <p>{estado.texto}</p>
        </Card>
      )}
      {estado.tipo === 'erro' && (
        <Card className="space-y-3 border-l-4 border-l-destructive p-5 text-sm">
          <p role="alert">
            Não deu para ler os ajustes da contratação agora. Nada se perdeu.
            {estado.motivo ? <span className={`block ${texto2}`}>{estado.motivo}</span> : null}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={carregar}>
            Tentar de novo
          </Button>
        </Card>
      )}
      {estado.tipo === 'pronto' && <AjustesDaContratacaoTela dados={estado.dados} aoSalvo={(dados) => setEstado({ tipo: 'pronto', dados })} />}
      {/* O registro no eSocial (frente 2): o grupo de ajustes vem da tela do eSocial, que lê os dele. */}
      <AjustesDoEsocial />
    </div>
  );
}

/** A parte "Admissões", "Convocações" ou "Contas do dia": a permissão, o módulo e a lista. */
function ParteComModulo({
  podeAdmissoes,
  modulo,
  aoTentarDeNovo,
  parte,
  children,
}: {
  podeAdmissoes: boolean;
  modulo: 'lendo' | 'ligado' | 'desligado' | 'erro';
  aoTentarDeNovo: () => void;
  parte: Exclude<Parte, 'ajustes'>;
  children: React.ReactNode;
}) {
  if (!podeAdmissoes)
    return (
      <Card className="space-y-2 p-6 text-sm">
        <p className="m-0 font-semibold">Esta área é só do presidente e do gerente</p>
        <p className={`m-0 ${texto2}`}>
          Os dados da admissão (CPF, documentos, exame, chave Pix) ficam só na nuvem, e o servidor nem os manda a outros perfis: a regra vale no servidor, não só na tela. A
          supervisão e a execução não veem o dossiê. Na Escala, a supervisão vê só a marca &quot;Menor de 18&quot;, sem a data de nascimento.
        </p>
      </Card>
    );
  if (modulo === 'lendo') return <SkeletonList rows={3} />;
  if (modulo === 'erro')
    return (
      <Card className="flex flex-wrap items-center gap-3 border-l-4 border-l-destructive p-4 text-sm" role="alert">
        <span className="min-w-0 flex-1 basis-60">
          {FRASES[parte].erro} Confira a internet e tente de novo.
        </span>
        <Button type="button" variant="outline" size="sm" onClick={aoTentarDeNovo}>
          Tentar de novo
        </Button>
      </Card>
    );
  if (modulo === 'desligado')
    return (
      <Card className="space-y-2 p-6 text-sm">
        <p className="m-0 font-semibold">{FRASES[parte].desligada}</p>
        <p className={`m-0 ${texto2}`}>
          Ela faz parte do módulo &quot;Contratação&quot;. O presidente liga em{' '}
          <Link href="/diretoria" className="font-semibold underline underline-offset-2">
            Visão C&amp;O › Módulos do produto
          </Link>
          . Enquanto ele estiver desligado, o &quot;Contratar&quot; dos candidatos cria o colaborador como sempre.
        </p>
      </Card>
    );
  return <>{children}</>;
}

export default function ContratacaoPage() {
  const [pronto, setPronto] = useState(false);
  const [cat, setCat] = useState<string | null>(null);
  const [perms, setPerms] = useState<Record<string, unknown>>({});
  const [modulo, setModulo] = useState<'lendo' | 'ligado' | 'desligado' | 'erro'>('lendo');
  const [parte, setParte] = useState<Parte>('admissoes');
  const [conta, setConta] = useState<string | null>(null);
  const lerModulos = useRef(soAMaisNova()).current;

  const conferirModulo = useCallback(() => {
    setModulo('lendo');
    void lerModulos(
      () => api.modulosMeus() as Promise<Record<string, boolean> | null>,
      (m) => setModulo(m?.contratacao === true ? 'ligado' : 'desligado'),
      () => setModulo('erro'),
    );
  }, [lerModulos]);

  // O perfil sai do token e a parte do endereço (no navegador, fora do primeiro desenho — V35).
  useEffect(() => {
    setCat(getCategoria());
    setPerms(getPermissoes() ?? {});
    const endereco = new URLSearchParams(window.location.search);
    const doEndereco = endereco.get('parte');
    if (doEndereco && (PARTES_DO_ENDERECO as string[]).includes(doEndereco)) setParte(doEndereco as Parte);
    if (doEndereco === 'contas') setConta(endereco.get('conta'));
    setPronto(true);
    if (!NO_SERVIDOR_DA_LOJA) conferirModulo();
  }, [conferirModulo]);

  const presidente = cat === 'presidente';
  const podeAdmissoes = presidente || !!perms.admissoes;
  const podeAjustes = presidente || !!perms.candidatos;
  const partes: { key: Parte; label: string }[] = [
    { key: 'admissoes', label: 'Admissões' },
    { key: 'convocacoes', label: 'Convocações' },
    { key: 'contas', label: 'Contas do dia' },
    { key: 'vale', label: 'Vale-transporte' },
    ...(podeAjustes ? [{ key: 'ajustes' as Parte, label: 'Ajustes' }] : []),
  ];
  const aberta: Parte = partes.some((p) => p.key === parte) ? parte : 'admissoes';
  const escolher = (p: Parte) => {
    setConta(null);
    setParte(p);
  };
  const verConta = (convocacaoId: string) => {
    setConta(convocacaoId);
    setParte('contas');
  };

  return (
    <Shell eyebrow="Pessoas" title="Contratação">
      <div className="mx-auto w-full max-w-5xl space-y-4">
        {NO_SERVIDOR_DA_LOJA ? (
          <Card className="p-6 text-sm">
            <p>A contratação fica no Regem na nuvem. Abra esta mesma tela por lá.</p>
          </Card>
        ) : !pronto ? (
          <SkeletonList rows={3} />
        ) : (
          <>
            {partes.length > 1 && <Partes partes={partes} ativa={aberta} aoEscolher={escolher} rotulo="Partes da Contratação" />}
            {aberta === 'ajustes' ? (
              <AjustesDaPagina />
            ) : (
              <ParteComModulo podeAdmissoes={podeAdmissoes} modulo={modulo} aoTentarDeNovo={conferirModulo} parte={aberta}>
                {aberta === 'contas' ? <ContasDoDia contaInicial={conta} /> : aberta === 'vale' ? <ValeDoMes /> : aberta === 'convocacoes' ? <Convocacoes aoVerConta={verConta} /> : <Admissoes />}
              </ParteComModulo>
            )}
          </>
        )}
      </div>
    </Shell>
  );
}
