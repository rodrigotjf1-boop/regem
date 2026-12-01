/* eslint-disable @typescript-eslint/no-explicit-any */

/** Os totais REAIS da fila (IMP-R4-12): o servidor manda o que pede ação inteiro e, das impressas e descartadas, só as últimas. */
export type TotaisDaFila = { naFila: number; falharam: number; descartadas: number; impressas: number };

/**
 * O resumo do título da Fila de impressão com os totais reais (IMP-R4-12, auditoria da Impressão, rodada 4, 30/11/2026): "1 falhou"
 * vem da contagem do SERVIDOR, não da lista carregada — antes 300 descartes mais recentes tiravam o cupom com erro da lista e o
 * título dizia "nenhuma falha". Sem os totais (servidor antigo), conta a lista, como antes.
 */
export function resumoDaFila(lista: any[], totais: TotaisDaFila | null): { total: number; extra: string } {
  const falharam = totais ? totais.falharam : lista.filter((j) => j.status === 'erro').length;
  const pedemAcao = lista.filter((j) => j.status !== 'impresso' && j.status !== 'descartado').length;
  const partes = [falharam ? `${falharam} ${falharam === 1 ? 'falhou' : 'falharam'}` : 'nenhuma falha'];
  if (totais && pedemAcao < totais.naFila + totais.falharam) partes.push(`mostrando ${pedemAcao} de ${totais.naFila + totais.falharam} que pedem ação`);
  partes.push(totais?.descartadas ? 'das impressas e descartadas, só as mais recentes' : 'das impressas, só as mais recentes');
  return {
    total: totais ? totais.naFila + totais.falharam + totais.descartadas + totais.impressas : lista.length,
    extra: partes.join(' · '),
  };
}
