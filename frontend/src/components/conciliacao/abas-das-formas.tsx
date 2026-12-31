'use client';

import { useEffect, useState } from 'react';
import { getCategoria } from '@/lib/api';
import { lerConciliacaoDisponivel } from '@/lib/api-conciliacao';
import { enderecoDasFormas, lerEnderecoDasFormas, type AbaDasFormas, type LugarNasFormas } from '@/lib/conciliacao';
import { irParaALojaDoEndereco } from '@/lib/loja-do-endereco';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { PixTransferidoSecao } from '@/components/financeiro/pix-transferido-secao';
import { ValeEMaquininha } from '@/components/lucro/taxas/vale-e-maquininha';
import { useLucroLigado } from '@/components/lucro/use-lucro-ligado';
import { TaxasDoMesSecao } from './taxas-do-mes';

// AS PARTES DE FORMAS DE PAGAMENTO (CN-1): "Formas", que é a tela de sempre, "Taxas do mês" (com a conciliação ligada) e "Pix transferido"
// (o presidente, quando a forma existe — PX-4). Sem nenhuma das duas, no servidor da loja e para os outros perfis, não há faixa. A tela de sempre fica montada por trás: o que a pessoa já leu e
// mexeu nela continua lá quando volta. Com o lucro de cada prato ligado e a conciliação desligada, "Taxas do mês" abre para o presidente só com
// "Vale e maquininha", que diz o que falta ligar.

export function AbasDasFormas({ temPixTransferido, children }: { temPixTransferido: boolean; children: React.ReactNode }) {
  /** Nulo: ainda não se sabe se a conciliação existe aqui. */
  const [disponivel, setDisponivel] = useState<boolean | null>(null);
  const [lugar, setLugar] = useState<LugarNasFormas>({ aba: 'formas', mes: null, recebivel: null });
  /** Nulo: ainda não se sabe. */
  const lucro = useLucroLigado();
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA || !['presidente', 'gerente'].includes(getCategoria() ?? '')) {
      setDisponivel(false);
      return;
    }
    // O aviso do Mister que é de uma loja abre nela.
    if (irParaALojaDoEndereco()) return;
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

  // Só com o vale, a parte é do presidente: ao gerente ela não diria nada.
  const soOVale = disponivel === false && lucro === true && getCategoria() === 'presidente';
  const nasTaxas = lugar.aba === 'taxas' && (disponivel !== false || soOVale);
  // `disponivel` nulo é também o primeiro desenho, igual no servidor e no navegador: o perfil só se lê depois.
  const temPix = temPixTransferido && disponivel !== null && !NO_SERVIDOR_DA_LOJA && getCategoria() === 'presidente';
  const noPix = lugar.aba === 'pix' && temPix;
  const partes: { key: AbaDasFormas; label: string }[] = [
    { key: 'formas', label: 'Formas' },
    ...(disponivel || soOVale ? [{ key: 'taxas' as const, label: 'Taxas do mês' }] : []),
    ...(temPix ? [{ key: 'pix' as const, label: 'Pix transferido' }] : []),
  ];
  return (
    <div className="space-y-4">
      {partes.length > 1 && <Partes partes={partes} ativa={noPix || nasTaxas ? lugar.aba : 'formas'} aoEscolher={escolher} rotulo="Partes de Formas de pagamento" />}
      <div key="formas" hidden={nasTaxas || noPix}>
        {children}
      </div>
      {nasTaxas && disponivel === null && <SkeletonList key="esperando" rows={4} />}
      {nasTaxas && disponivel && <TaxasDoMesSecao key="taxas" inicial={lugar} />}
      {nasTaxas && soOVale && <ValeEMaquininha key="vale" mes={null} loja="" aoEscolherMes={() => undefined} />}
      {noPix && <PixTransferidoSecao key="pix" />}
    </div>
  );
}
