// O SALÁRIO MÍNIMO NACIONAL PELA DATA (função pura; a fonte única do valor). Muda todo 1º de janeiro, e a conta de dezembro
// continua valendo o de dezembro: por isso é uma lista com a data, como a tabela do INSS (`inss-do-mes.ts`), e nunca um número
// solto. Quem usa passa a data da conta: o dia da vaga, da contratação, do turno, ou a competência do pagamento.
//
// O valor novo entra aqui quando o decreto sai (fim de dezembro). Até lá vale o último, com `doAno` falso, e a tela diz que o
// do ano fica a confirmar — até 31/12/2026 o valor era fixo, e em 01/01/2027 o Regem seguia, calado, com o de 2026.

export interface SalarioMinimo {
  desde: string; // AAAA-MM-DD
  centavos: number;
  fonte: string;
}

export const SALARIOS_MINIMOS: readonly SalarioMinimo[] = [
  { desde: '2026-01-01', centavos: 162_100, fonte: 'Decreto 12.797/2025' },
  // R$ 1.743,00 por mês; R$ 58,10 por dia; R$ 8,30 a hora (÷210) e R$ 8,72 (÷200) a partir de 16/12/2027.
  { desde: '2027-01-01', centavos: 174_300, fonte: 'Decreto 13.219/2026' },
];

/**
 * O salário mínimo que vale na data (AAAA-MM-DD). Antes da primeira linha, a primeira. `doAno` falso = o valor do ano da data
 * ainda não está no Regem, e este é o último que existe.
 */
export function salarioMinimoNaData(data: string): SalarioMinimo & { doAno: boolean } {
  const dia = String(data).slice(0, 10);
  let vale = SALARIOS_MINIMOS[0];
  for (const s of SALARIOS_MINIMOS) if (s.desde <= dia && s.desde >= vale.desde) vale = s;
  return { ...vale, doAno: vale.desde.slice(0, 4) >= dia.slice(0, 4) };
}
