'use client';

import { useEffect, useState } from 'react';
import { quantasAbertas } from '@/lib/diferencas-da-entrega';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { useSabeDasCompras } from '@/components/compras/use-compras-ligadas';
import { DiferencasSecao, ID_DAS_DIFERENCAS } from './diferencas/diferencas-secao';
import { useDiferencas } from './diferencas/usar-diferencas';
import { ID_DO_RECEBIMENTO, RecebimentoSecao } from './recebimento-secao';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Parte = 'recebimento' | 'diferencas';

/**
 * ESTOQUE › RECEBIMENTO em duas partes, com as compras prontas ligadas: a lista de sempre e "Diferenças", o que chegou diferente. Desligadas (ou no
 * servidor da loja), a aba é só a lista de sempre. `?parte=diferencas` e `?diferenca=<id>` abrem direto na segunda: quem chega por um endereço
 * espera o servidor dizer que a parte existe.
 */
export function RecebimentoEmPartes({ itens, fornecedores, aoMudarEstoque }: { itens: any[]; fornecedores: any[]; aoMudarEstoque: () => void }) {
  const sabe = useSabeDasCompras();
  const ligadas = sabe === true;
  const [parte, setParte] = useState<Parte>('recebimento');
  // Cada recebimento pode criar ou desfazer uma diferença.
  const [versao, setVersao] = useState(0);
  const nasDiferencas = parte === 'diferencas' && sabe !== false;
  const { leitura, itens: diferencas, abrir, gaveta } = useDiferencas({ ligada: ligadas, versao, fornecedores, voltarPara: nasDiferencas ? ID_DAS_DIFERENCAS : ID_DO_RECEBIMENTO });

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const pedida = q.get('diferenca');
    if (!pedida && q.get('parte') !== 'diferencas') return;
    setParte('diferencas');
    if (pedida) abrir(pedida);
    // O endereço já foi atendido: recarregar a página não abre a gaveta de novo.
    window.history.replaceState(null, '', `${window.location.pathname}?aba=recebimento`);
  }, [abrir]);

  return (
    <div className="space-y-4">
      {ligadas && (
        <Partes<Parte> rotulo="Partes do Recebimento" ativa={parte} aoEscolher={setParte}
          partes={[{ key: 'recebimento', label: 'Recebimento' }, { key: 'diferencas', label: 'Diferenças', conta: leitura.dados ? quantasAbertas(diferencas) : null }]} />
      )}
      {!nasDiferencas ? (
        <RecebimentoSecao itens={itens} fornecedores={fornecedores} diferencas={diferencas} aoVerDiferenca={ligadas ? abrir : undefined}
          aoMudarEstoque={() => {
            aoMudarEstoque();
            setVersao((v) => v + 1);
          }} />
      ) : ligadas ? (
        <DiferencasSecao leitura={leitura} aoAbrir={abrir} />
      ) : (
        <SkeletonList rows={5} />
      )}
      {gaveta}
    </div>
  );
}
