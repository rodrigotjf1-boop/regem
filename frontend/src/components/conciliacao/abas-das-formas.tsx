'use client';

import { useEffect, useState } from 'react';
import { getCategoria } from '@/lib/api';
import { lerConciliacaoDisponivel } from '@/lib/api-conciliacao';
import { enderecoDasFormas, lerEnderecoDasFormas, type AbaDasFormas, type LugarNasFormas } from '@/lib/conciliacao';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { TaxasDoMesSecao } from './taxas-do-mes';

// AS PARTES DE FORMAS DE PAGAMENTO (CN-1): "Formas", que é a tela de sempre, e "Taxas do mês". Com a conciliação desligada, no servidor da
// loja e para quem não é presidente nem gerente, não há faixa nenhuma. A tela de sempre fica montada por trás: o que a pessoa já leu e
// mexeu nela continua lá quando volta.

const PARTES: { key: AbaDasFormas; label: string }[] = [
  { key: 'formas', label: 'Formas' },
  { key: 'taxas', label: 'Taxas do mês' },
];

export function AbasDasFormas({ children }: { children: React.ReactNode }) {
  /** Nulo: ainda não se sabe se a conciliação existe aqui. */
  const [disponivel, setDisponivel] = useState<boolean | null>(null);
  const [lugar, setLugar] = useState<LugarNasFormas>({ aba: 'formas', mes: null, recebivel: null });
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA || !['presidente', 'gerente'].includes(getCategoria() ?? '')) {
      setDisponivel(false);
      return;
    }
    setLugar(lerEnderecoDasFormas(window.location.search));
    let vale = true;
    void lerConciliacaoDisponivel().then((d) => {
      if (vale) setDisponivel(d);
    });
    return () => {
      vale = false;
    };
  }, []);
  const escolher = (aba: AbaDasFormas) => {
    setLugar({ aba, mes: null, recebivel: null });
    window.history.replaceState(null, '', enderecoDasFormas(aba));
  };

  const nasTaxas = lugar.aba === 'taxas' && disponivel !== false;
  return (
    <div className="space-y-4">
      {disponivel && <Partes partes={PARTES} ativa={lugar.aba} aoEscolher={escolher} rotulo="Partes de Formas de pagamento" />}
      <div key="formas" hidden={nasTaxas}>
        {children}
      </div>
      {nasTaxas && (disponivel ? <TaxasDoMesSecao key="taxas" inicial={lugar} /> : <SkeletonList key="esperando" rows={4} />)}
    </div>
  );
}
