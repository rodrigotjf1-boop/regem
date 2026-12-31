'use client';

import { useEffect, useState } from 'react';
import { getCategoria, podePerm } from '@/lib/api';
import { lerPreparoDisponivel } from '@/lib/api-quanto-preparar';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

/** Quem muda o que é da loja: até que horas fica pronto e o dia que sai da conta. Aqui só se esconde o botão: quem confere é o servidor. */
export const ehGestao = (): boolean => ['presidente', 'gerente'].includes(getCategoria() ?? '');

/**
 * O "Quanto preparar" está ligado para esta pessoa? `null` = ainda não se sabe. Desligado de fábrica, no servidor da loja e para quem não vê
 * Pedidos de produção: aí a tela é a de sempre, e nem se pergunta.
 */
export function usePreparoLigado(): boolean | null {
  const [ligado, setLigado] = useState<boolean | null>(null);
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA || !(getCategoria() === 'presidente' || podePerm('producao_kds'))) return setLigado(false);
    let viva = true;
    void lerPreparoDisponivel().then((d) => {
      if (viva) setLigado(d);
    });
    return () => {
      viva = false;
    };
  }, []);
  return ligado;
}
