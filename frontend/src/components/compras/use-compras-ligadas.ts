'use client';

import { useEffect, useState } from 'react';
import { getCategoria } from '@/lib/api';
import { lerComprasDisponiveis } from '@/lib/api-compras-prontas';
import { veAsCompras } from '@/lib/compras-prontas';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

/**
 * As compras prontas (pedido pronto, preços, "Quando entrega") existem aqui? Só na nuvem, só para os perfis da porta, e só depois de o
 * servidor dizer que a chave está ligada: enquanto não disse, ou se a leitura falhou, a tela é a de sempre. O perfil vem do token, que
 * só existe no navegador, então a pergunta sai depois de montar.
 */
export function useComprasLigadas(): boolean {
  const [ligadas, setLigadas] = useState(false);
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA || !veAsCompras(getCategoria())) return;
    let viva = true;
    void lerComprasDisponiveis().then((d) => {
      if (viva) setLigadas(d);
    });
    return () => {
      viva = false;
    };
  }, []);
  return ligadas;
}
