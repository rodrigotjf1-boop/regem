/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * OS CASOS DO PEDIDO SEM CUSTO (pedido do dono, 25/12/2026), numa tabela só: `valor-na-porta.spec.ts` passa cada um pela conta do
 * servidor e pela da tela, e `valor-na-porta-pg.spec.ts`, pela consulta. Mudou a regra num lado, os três acusam (V74).
 */
export interface CasoNaPorta {
  nome: string;
  pedido: any;
  /** Saiu de graça: total R$ 0,00 com um desconto que explica o zero. */
  semCusto: boolean;
  /** Nada a receber: conclui sem forma e sem caixa. */
  nadaAReceber: boolean;
  /** Finaliza sozinho 30 minutos depois de entregue (AE-14). */
  finalizaSozinho: boolean;
  /** Só na memória: a coluna do banco não guarda este valor (o total sem número, o pedido que não existe). */
  soNaMemoria?: true;
}

const premio = (valor: unknown = 42.9) => [{ origem: 'fidelidade', quemBanca: 'loja', rotulo: 'Desconto plano fidelidade', valor }];
const semForma = [{ rotulo: 'a_combinar', valor: 0, prepago: false }];

export const CASOS_NA_PORTA: CasoNaPorta[] = [
  // ── saiu de graça ─────────────────────────────────────────────────────────────────────────────
  {
    nome: 'o prêmio do plano cobriu a retirada inteira (nosso cardápio: a coluna e o detalhe)',
    pedido: { total: '0.00', desconto: '42.90', descontos: premio(), pago: false, statusPagamento: 'na_entrega', pagamentos: semForma },
    semCusto: true,
    nadaAReceber: true,
    finalizaSozinho: true,
  },
  {
    nome: 'a Anota AI, que só grava o detalhe (a coluna fica zerada e a parcela vem "Dinheiro" de R$ 0,00)',
    pedido: { total: '0.00', desconto: '0.00', descontos: premio(30), pago: false, statusPagamento: 'na_entrega', pagamentos: [{ codigo: 'money', rotulo: 'Dinheiro', valor: 0, prepago: false }] },
    semCusto: true,
    nadaAReceber: true,
    finalizaSozinho: true,
  },
  {
    nome: 'só a coluna do desconto (o cupom do pedido antigo, sem o detalhe)',
    pedido: { total: '0', desconto: '15.00', descontos: null, pago: false, statusPagamento: 'na_entrega', pagamentos: null },
    semCusto: true,
    nadaAReceber: true,
    finalizaSozinho: true,
  },
  {
    nome: 'o valor do detalhe em texto',
    pedido: { total: '0.00', desconto: '0', descontos: premio('42.90'), pago: false, statusPagamento: 'na_entrega', pagamentos: null },
    semCusto: true,
    nadaAReceber: true,
    finalizaSozinho: true,
  },
  {
    nome: 'menos de meio centavo é zero',
    pedido: { total: '0.004', desconto: '10', descontos: null, pago: false, statusPagamento: 'na_entrega', pagamentos: null },
    semCusto: true,
    nadaAReceber: true,
    finalizaSozinho: true,
  },
  {
    nome: 'de graça e já quitado (concluído)',
    pedido: { total: '0.00', desconto: '42.90', descontos: premio(), pago: true, statusPagamento: 'aprovado', pagamentos: semForma },
    semCusto: true,
    nadaAReceber: true,
    finalizaSozinho: true,
  },
  // ── o zero que ninguém explicou: segue a conferência de sempre ────────────────────────────────
  {
    nome: 'total zero SEM desconto nenhum (o canal que não mandou o valor)',
    pedido: { total: '0.00', desconto: '0.00', descontos: null, pago: false, statusPagamento: 'na_entrega', pagamentos: null },
    semCusto: false,
    nadaAReceber: false,
    finalizaSozinho: false,
  },
  {
    nome: 'total zero com a lista de descontos vazia',
    pedido: { total: '0', desconto: '0', descontos: [], pago: false, statusPagamento: 'na_entrega', pagamentos: semForma },
    semCusto: false,
    nadaAReceber: false,
    finalizaSozinho: false,
  },
  {
    nome: 'total zero com desconto de R$ 0,00, negativo ou que não é número',
    pedido: { total: '0', desconto: '0', descontos: [...premio(0), ...premio(-5), ...premio('abc'), ...premio(null)], pago: false, statusPagamento: 'na_entrega', pagamentos: null },
    semCusto: false,
    nadaAReceber: false,
    finalizaSozinho: false,
  },
  {
    nome: 'total zero com o detalhe num formato que não é lista',
    pedido: { total: '0', desconto: '0', descontos: { valor: 42.9 }, pago: false, statusPagamento: 'na_entrega', pagamentos: null },
    semCusto: false,
    nadaAReceber: false,
    finalizaSozinho: false,
  },
  // ── o cliente acrescentou alguma coisa: há o que receber ──────────────────────────────────────
  {
    nome: 'o prêmio e um refrigerante por fora: cobra os R$ 8,00',
    pedido: { total: '8.00', desconto: '42.90', descontos: premio(), pago: false, statusPagamento: 'na_entrega', pagamentos: semForma },
    semCusto: false,
    nadaAReceber: false,
    finalizaSozinho: false,
  },
  {
    nome: 'um centavo já é valor a receber',
    pedido: { total: '0.01', desconto: '42.90', descontos: premio(), pago: false, statusPagamento: 'na_entrega', pagamentos: semForma },
    semCusto: false,
    nadaAReceber: false,
    finalizaSozinho: false,
  },
  // ── já pago ───────────────────────────────────────────────────────────────────────────────────
  {
    nome: 'pago no Pix',
    pedido: { total: '40.00', desconto: '0', descontos: null, pago: true, statusPagamento: 'aprovado', pagamentos: [{ rotulo: 'pix', valor: 40, prepago: true }] },
    semCusto: false,
    nadaAReceber: true,
    finalizaSozinho: true,
  },
  {
    nome: 'pago, com o total zerado sem desconto',
    pedido: { total: '0', desconto: '0', descontos: null, pago: true, statusPagamento: 'aprovado', pagamentos: null },
    semCusto: false,
    nadaAReceber: true,
    finalizaSozinho: true,
  },
  // ── o Pix que ainda não caiu nunca conta ──────────────────────────────────────────────────────
  {
    nome: 'esperando o Pix, com a parcela já marcada como pré-paga (o Cardápio Web)',
    pedido: { total: '40.00', desconto: '0', descontos: null, pago: false, statusPagamento: 'aguardando', pagamentos: [{ rotulo: 'pix', valor: 40, prepago: true }] },
    semCusto: false,
    nadaAReceber: false,
    finalizaSozinho: false,
  },
  {
    nome: 'total zero esperando um pagamento',
    pedido: { total: '0.00', desconto: '42.90', descontos: premio(), pago: false, statusPagamento: 'aguardando', pagamentos: semForma },
    semCusto: true,
    nadaAReceber: false,
    finalizaSozinho: false,
  },
  {
    nome: 'total zero com o sinal pendente',
    pedido: { total: '0.00', desconto: '42.90', descontos: premio(), pago: false, statusPagamento: 'na_entrega', pagamentos: semForma, sinalValor: '10', sinalStatus: 'pendente' },
    semCusto: true,
    nadaAReceber: false,
    finalizaSozinho: false,
  },
  // ── a encomenda com sinal ─────────────────────────────────────────────────────────────────────
  {
    nome: 'sinal de 100% já pago: conclui sem forma, mas não finaliza sozinho (a conferência continua com a loja)',
    pedido: { total: '100.00', desconto: '0', descontos: null, pago: false, statusPagamento: 'na_entrega', pagamentos: [{ rotulo: 'pix', valor: 100, prepago: true, sinal: true }], sinalValor: '100', sinalStatus: 'pago' },
    semCusto: false,
    nadaAReceber: true,
    finalizaSozinho: false,
  },
  {
    nome: 'sinal de 30% pago: há o resto a receber',
    pedido: {
      total: '100.00',
      desconto: '0',
      descontos: null,
      pago: false,
      statusPagamento: 'na_entrega',
      pagamentos: [
        { rotulo: 'pix', valor: 30, prepago: true, sinal: true },
        { rotulo: 'dinheiro', valor: 70, prepago: false },
      ],
      sinalValor: '30',
      sinalStatus: 'pago',
    },
    semCusto: false,
    nadaAReceber: false,
    finalizaSozinho: false,
  },
  {
    nome: 'tudo pré-pago no canal, sem sinal: a conferência de sempre (R$ 0,00 a receber, com a loja)',
    pedido: { total: '50.00', desconto: '0', descontos: null, pago: false, statusPagamento: 'na_entrega', pagamentos: [{ rotulo: 'Pix', valor: 50, prepago: true }] },
    semCusto: false,
    nadaAReceber: false,
    finalizaSozinho: false,
  },
  // ── o que a coluna do banco não guarda ────────────────────────────────────────────────────────
  { nome: 'sem o total', pedido: { desconto: '42.90', descontos: premio(), pago: false }, semCusto: false, nadaAReceber: false, finalizaSozinho: false, soNaMemoria: true },
  { nome: 'total em branco', pedido: { total: '  ', desconto: '42.90', descontos: premio(), pago: false }, semCusto: false, nadaAReceber: false, finalizaSozinho: false, soNaMemoria: true },
  { nome: 'total que não é número', pedido: { total: 'abc', desconto: '42.90', descontos: premio(), pago: false }, semCusto: false, nadaAReceber: false, finalizaSozinho: false, soNaMemoria: true },
  { nome: 'o detalhe do desconto como texto JSON', pedido: { total: '0.00', desconto: '0', descontos: JSON.stringify(premio()), pago: false }, semCusto: true, nadaAReceber: true, finalizaSozinho: true, soNaMemoria: true },
  { nome: 'nenhum pedido', pedido: null, semCusto: false, nadaAReceber: false, finalizaSozinho: false, soNaMemoria: true },
];

/** O mesmo pedido como a linha crua do banco o devolve (`status_pagamento`, `sinal_status`…). */
export function comNomeDeColuna(p: any): any {
  if (!p) return p;
  const { statusPagamento, sinalValor, sinalStatus, ...resto } = p;
  return {
    ...resto,
    ...(statusPagamento !== undefined ? { status_pagamento: statusPagamento } : {}),
    ...(sinalValor !== undefined ? { sinal_valor: sinalValor } : {}),
    ...(sinalStatus !== undefined ? { sinal_status: sinalStatus } : {}),
  };
}
