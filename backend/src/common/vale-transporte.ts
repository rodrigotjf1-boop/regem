// A CONTA DO VALE-TRANSPORTE (contratação, mig 600; pedido do dono de 21/12/2026: "adicione o cálculo de vale transporte logo").
// Funções PURAS e UMA só para a conta do dia do intermitente e para o mês do CLT, na tela, na gravação e no recibo (V74).
//
// A regra, pela letra do Decreto 10.854/2021 (planalto.gov.br/ccivil_03/_ato2019-2022/2021/decreto/d10854.htm):
//  * art. 114, I e II — quem usa o vale paga a parte equivalente a 6% do salário básico; a empresa paga o que passar disso;
//  * art. 117, I — a base é o salário básico, "excluídos quaisquer adicionais ou vantagens" (no turno: só as horas pela hora do
//    contrato; fora o adicional noturno, a hora extra, a periculosidade, o DSR, as férias, o 1/3 e o 13º);
//  * art. 114, parágrafo único — a lei AUTORIZA o desconto, não obriga: a loja pode descontar menos (o percentual nos ajustes,
//    de 0 a 6), e deve quando a convenção ou o acordo coletivo manda;
//  * art. 115 — o desconto é proporcional aos vales concedidos para o período a que o salário se refere (a ressalva da convenção
//    ali é sobre esse jeito de descontar, não sobre os 6%);
//  * art. 116 — se o vale custa menos que os 6%, o desconto é o valor do vale (nunca mais do que foi concedido).
// No intermitente o período é a convocação: o pagamento sai no fim de cada período de trabalho (CLT, art. 452-A §6º), então o
// desconto vai na conta do dia de cada turno. Somar por turno nunca desconta mais que somar pelo mês (a soma dos menores é menor
// ou igual ao menor das somas). No CLT o período é o mês.

/** O teto da lei: 6% do salário básico (art. 114, I). */
export const PERCENTUAL_DO_VALE_DA_LEI = 6;

/** O mês comercial da folha do mensalista: o salário do dia é o do mês dividido por 30 (CLT, art. 64). */
export const DIAS_DO_MES_COMERCIAL = 30;

/** O percentual que vale: inteiro de 0 a 6 (o que vier fora disso cai no limite). */
export function percentualDoVale(p: unknown): number {
  const n = typeof p === 'number' && Number.isFinite(p) ? Math.trunc(p) : PERCENTUAL_DO_VALE_DA_LEI;
  return Math.min(PERCENTUAL_DO_VALE_DA_LEI, Math.max(0, n));
}

/**
 * O desconto do vale: o menor entre o percentual da base e o vale concedido. Arredonda para BAIXO — nunca passa do percentual.
 * Sem vale, sem base ou com o percentual zero: nenhum desconto.
 */
export function descontoDoVale(p: { baseCentavos: number | null; valeCentavos: number | null; percentual: number }): number {
  const vale = Math.max(0, Math.trunc(p.valeCentavos ?? 0));
  const base = Math.max(0, Math.trunc(p.baseCentavos ?? 0));
  const pct = percentualDoVale(p.percentual);
  if (!vale || !base || !pct) return 0;
  return Math.min(Math.floor((base * pct) / 100), vale);
}

/** Os dias do contrato dentro do mês, para o salário proporcional: do 1º dia de trabalho ao fim do mês, no máximo 30. */
export function diasDeContratoNoMes(mes: string, dataInicio: string | null): number {
  const [a, m] = mes.split('-').map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  if (!dataInicio || dataInicio < `${mes}-01`) return DIAS_DO_MES_COMERCIAL;
  if (dataInicio.slice(0, 7) !== mes) return 0;
  const dia = Number(dataInicio.slice(8, 10));
  // Começou no dia 1: o mês inteiro (30), também nos meses de 31 e de 28 dias.
  if (dia === 1) return DIAS_DO_MES_COMERCIAL;
  return Math.min(DIAS_DO_MES_COMERCIAL, ultimo - dia + 1);
}

export interface ValeDoMes {
  /** Os turnos da pessoa na Escala do mês (cada turno, uma ida e uma volta). */
  diasEscalados: number;
  /** As faltas marcadas na Escala no mês anterior: o vale daqueles dias ficou no cartão. */
  faltasAntes: number;
  /** Os dias a creditar: os escalados menos as faltas do mês anterior, nunca menos que zero. */
  diasACreditar: number;
  valorDiaCentavos: number | null;
  /** O crédito no cartão de transporte no mês. Nulo = falta o valor do dia. */
  creditoCentavos: number | null;
  /** O salário básico do mês, proporcional quando a pessoa começou no meio dele. */
  baseCentavos: number;
  percentual: number;
  /** O desconto na folha do mês (art. 114, I, e 115). Nulo = sem o crédito não há conta. */
  descontoCentavos: number | null;
  /** A parte da loja: o crédito menos o desconto. */
  lojaCentavos: number | null;
}

/** O vale do mês de quem é CLT (12x36 ou 5x2). */
export function valeDoMes(p: {
  salarioMesCentavos: number;
  valorDiaCentavos: number | null;
  diasEscalados: number;
  faltasAntes: number;
  diasDeContrato: number;
  percentual: number;
}): ValeDoMes {
  const diasEscalados = Math.max(0, Math.trunc(p.diasEscalados));
  const faltasAntes = Math.max(0, Math.trunc(p.faltasAntes));
  const diasACreditar = Math.max(0, diasEscalados - faltasAntes);
  const valorDia = p.valorDiaCentavos !== null && p.valorDiaCentavos > 0 ? Math.trunc(p.valorDiaCentavos) : null;
  const dias = Math.min(DIAS_DO_MES_COMERCIAL, Math.max(0, Math.trunc(p.diasDeContrato)));
  const salario = Math.max(0, Math.trunc(p.salarioMesCentavos));
  const baseCentavos = dias >= DIAS_DO_MES_COMERCIAL ? salario : Math.floor((salario * dias) / DIAS_DO_MES_COMERCIAL);
  const percentual = percentualDoVale(p.percentual);
  const creditoCentavos = valorDia === null ? null : diasACreditar * valorDia;
  const descontoCentavos = creditoCentavos === null ? null : descontoDoVale({ baseCentavos, valeCentavos: creditoCentavos, percentual });
  return {
    diasEscalados,
    faltasAntes,
    diasACreditar,
    valorDiaCentavos: valorDia,
    creditoCentavos,
    baseCentavos,
    percentual,
    descontoCentavos,
    lojaCentavos: creditoCentavos === null || descontoCentavos === null ? null : creditoCentavos - descontoCentavos,
  };
}
