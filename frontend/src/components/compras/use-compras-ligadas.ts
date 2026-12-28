'use client';

import { useEffect, useState } from 'react';
import { getCategoria } from '@/lib/api';
import { lerComprasDisponiveis } from '@/lib/api-compras-prontas';
import { veAsCompras } from '@/lib/compras-prontas';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

/**
 * As compras prontas (pedido pronto, preços, "Quando entrega", diferenças) existem aqui? Só na nuvem, só para os perfis da porta, e só depois de o
 * servidor dizer que a chave está ligada; se a leitura falhou, não. Nulo: ainda não se sabe, para a tela que abre por um endereço esperar a
 * resposta. O perfil vem do token, que só existe no navegador, então a pergunta sai depois de montar.
 */
export function useSabeDasCompras(): boolean | null {
  const [ligadas, setLigadas] = useState<boolean | null>(null);
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA || !veAsCompras(getCategoria())) return setLigadas(false);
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

/** Enquanto o servidor não disse que sim, a tela é a de sempre. */
export const useComprasLigadas = (): boolean => useSabeDasCompras() === true;
