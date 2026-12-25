'use client';

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { getCategoria, podePerm } from '@/lib/api';
import { lerConciliacaoDisponivel } from '@/lib/api-conciliacao';
import { ABAS_DO_BANCO, enderecoDasFormas, enderecoDoBanco, lerEnderecoDoBanco, ROTULO_DA_ABA, type AbaDoBanco, type LugarNoBanco } from '@/lib/conciliacao';
import { toast } from '@/lib/toast';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { AjustesDaConciliacao } from './ajustes-da-conciliacao';
import { ConciliacaoSecao } from './conciliacao-secao';

// AS PARTES DE BANCO E REPASSES (CN-1): "Conciliação", a primeira; "Extrato", que é a tela de sempre, lançamento por lançamento; e
// "Ajustes". Com a conciliação desligada neste ambiente não há faixa nenhuma: a tela é a de sempre (`children`), sem mudar nada nela.

export function AbasDoBanco({ children }: { children: React.ReactNode }) {
  /** Nulo: ainda não se sabe se a conciliação existe aqui. */
  const [disponivel, setDisponivel] = useState<boolean | null>(null);
  const [lugar, setLugar] = useState<LugarNoBanco>({ aba: 'conciliacao', mes: null, recebivel: null });
  useEffect(() => {
    setLugar(lerEnderecoDoBanco(window.location.search));
    let vale = true;
    void lerConciliacaoDisponivel().then((d) => {
      if (vale) setDisponivel(d);
    });
    return () => {
      vale = false;
    };
  }, []);

  // Sair dos ajustes com alteração por salvar perderia a barra de vista, e o que foi mexido: avisa e fica.
  const pendentes = useRef(0);
  const anotarPendentes = useCallback((n: number) => {
    pendentes.current = n;
  }, []);
  const escolher = (aba: AbaDoBanco) => {
    if (aba !== lugar.aba && pendentes.current > 0) {
      toast.error('Salve ou descarte as alterações antes de trocar de parte.');
      return;
    }
    setLugar({ aba, mes: null, recebivel: null });
    window.history.replaceState(null, '', enderecoDoBanco(aba));
  };

  if (disponivel === null) return <SkeletonList rows={3} />;
  if (!disponivel) return <>{children}</>;
  return (
    <div className="space-y-4">
      <Partes partes={ABAS_DO_BANCO.map((a) => ({ key: a, label: ROTULO_DA_ABA[a] }))} ativa={lugar.aba} aoEscolher={escolher} rotulo="Partes de Banco e repasses" />
      {lugar.aba === 'extrato' && <Fragment key="extrato">{children}</Fragment>}
      {lugar.aba === 'ajustes' && <AjustesDaConciliacao key="ajustes" aoMudarPendentes={anotarPendentes} />}
      {lugar.aba === 'conciliacao' && <ConciliacaoSecao key="conciliacao" inicial={lugar} aoAbrirAjustes={() => escolher('ajustes')} />}
    </div>
  );
}

/**
 * Quem não é presidente não vê o banco (CN-13). Com a conciliação ligada, o gerente que vê Formas de pagamento fica sabendo onde estão as
 * taxas da loja dele; nos outros casos, a frase de sempre (`children`).
 */
export function BancoEDoPresidente({ children }: { children: React.ReactNode }) {
  const [verTaxas, setVerTaxas] = useState(false);
  useEffect(() => {
    if (getCategoria() !== 'gerente' || !podePerm('formas_pagamento')) return;
    let vale = true;
    void lerConciliacaoDisponivel().then((d) => {
      if (vale) setVerTaxas(d);
    });
    return () => {
      vale = false;
    };
  }, []);
  if (!verTaxas) return <>{children}</>;
  return (
    <EmptyState
      icon="🔒"
      title="Banco e repasses fica com o presidente"
      description="As taxas do mês da sua loja ficam em Financeiro › Formas de pagamento › Taxas do mês."
      action={
        <Link href={enderecoDasFormas('taxas')} className={buttonVariants({ variant: 'outline' })}>
          Ver as taxas do mês
        </Link>
      }
    />
  );
}
