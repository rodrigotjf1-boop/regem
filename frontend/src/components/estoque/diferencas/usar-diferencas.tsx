'use client';

import { useState } from 'react';
import { apiCompras } from '@/lib/api-compras-prontas';
import type { DiferencaNaLista } from '@/lib/diferencas-da-entrega';
import { useLeitura } from '@/components/relatorios/leitura';
import { GavetaDaDiferenca } from './gaveta-da-diferenca';

const NENHUMA: readonly DiferencaNaLista[] = [];

/**
 * As diferenças das lojas à vista e a gaveta de uma delas. A parte "Diferenças", a linha recebida em Recebimento e o pedido recebido em Pedidos
 * abrem a mesma gaveta, ali onde a pessoa está. `ligada` falsa: nada é lido.
 */
export function useDiferencas({ ligada, versao = 0, fornecedores, voltarPara }: {
  ligada: boolean;
  /** Muda quando um recebimento mexeu no que chegou: a leitura é feita de novo. */
  versao?: number;
  fornecedores: readonly { id: string; nome: string }[];
  /** Para onde vai o foco quando a linha que abriu saiu da tela. */
  voltarPara: string;
}) {
  const leitura = useLeitura(apiCompras.diferencas, 'diferencas', ligada, versao);
  const [aberta, setAberta] = useState<string | null>(null);
  const itens = (ligada && leitura.dados?.itens) || NENHUMA;
  const gaveta = ligada && aberta && (
    <GavetaDaDiferenca key={aberta} id={aberta} itens={itens} fornecedores={fornecedores} voltarPara={voltarPara} aoTrocar={setAberta} aoFechar={() => setAberta(null)} aoMudar={leitura.recarregar} />
  );
  return { leitura, itens, abrir: setAberta, gaveta };
}
