'use client';

import { useEffect, useState } from 'react';
import { Partes } from '@/components/ui/partes';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { api } from '@/lib/api';
import { Recolhidos } from './recolhidos';

// ESTOQUE › VALIDADES EM DUAS PARTES, com a peça ligada (`seguranca_alimentos`, em `/modulos/meus`, só para o presidente e o gerente): os lotes
// de sempre e os recolhidos. Desligada, no servidor da loja ou sem a resposta, a aba é a de sempre, sem a faixa das partes.

type Parte = 'lotes' | 'recolhidos';
const PARTES: { key: Parte; label: string }[] = [
  { key: 'lotes', label: 'Lotes' },
  { key: 'recolhidos', label: 'Recolhidos' },
];
const ENDERECO: Record<Parte, string> = { lotes: '/operacao?aba=validades', recolhidos: '/operacao?aba=validades&parte=recolhidos' };

export function ValidadesERecolhidos({ children }: { children: React.ReactNode }) {
  const [ligada, setLigada] = useState(false);
  const [parte, setParte] = useState<Parte>('lotes');
  /** O produto que o endereço de um aviso pediu. A loja dele a tela do Estoque já pôs em uso. */
  const [produto, setProduto] = useState('');
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    const q = new URLSearchParams(window.location.search);
    let aberta = true;
    (api.modulosMeus() as Promise<Record<string, boolean> | null>).then(
      (m) => {
        if (!aberta || m?.seguranca_alimentos !== true) return;
        setLigada(true);
        if (q.get('aba') !== 'validades' || q.get('parte') !== 'recolhidos') return;
        setProduto(q.get('produto') ?? '');
        setParte('recolhidos');
      },
      () => undefined,
    );
    return () => {
      aberta = false;
    };
  }, []);
  if (!ligada) return <>{children}</>;
  return (
    <div className="space-y-6">
      <Partes
        partes={PARTES}
        ativa={parte}
        aoEscolher={(p) => {
          setParte(p);
          setProduto('');
          window.history.replaceState(null, '', ENDERECO[p]);
        }}
        rotulo="Partes de Validades"
      />
      {parte === 'lotes' ? children : <Recolhidos abrir={produto} />}
    </div>
  );
}
