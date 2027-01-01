'use client';

import { useEffect, useState } from 'react';
import { api, getCategoria, getToken } from '@/lib/api';
import { CHAVE_DO_CAIXA } from '@/lib/caixa-conferido';

const COM_A_PARTE = '/vendas/remocoes?parte=caixa';

/**
 * A parte "Caixa e câmera" existe para esta pessoa? Quem diz é o servidor, e só o presidente pergunta: para os outros não sai nem a pergunta. Sem a
 * resposta, a tela fica como sempre foi, menos para o presidente que veio pelo endereço dela: aí a própria parte tenta, e o servidor decide.
 */
export function useParteDoCaixa(): { existe: boolean; aberta: boolean; abrir: (sim: boolean) => void } {
  const [existe, setExiste] = useState(false);
  const [aberta, setAberta] = useState(false);
  useEffect(() => {
    if (!getToken() || getCategoria() !== 'presidente') return;
    const pediu = new URLSearchParams(window.location.search).get('parte') === 'caixa';
    let vivo = true;
    const mostrar = (tem: boolean) => {
      if (!vivo) return;
      setExiste(tem);
      setAberta(tem && pediu);
    };
    void (api.modulosMeus() as Promise<Record<string, boolean> | null>).then((m) => mostrar(m?.[CHAVE_DO_CAIXA] === true), () => mostrar(pediu));
    return () => {
      vivo = false;
    };
  }, []);
  const abrir = (sim: boolean) => {
    setAberta(sim);
    window.history.replaceState(null, '', sim ? COM_A_PARTE : '/vendas/remocoes');
  };
  return { existe, aberta: existe && aberta, abrir };
}
