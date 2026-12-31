// O que os contratos da loja gravam na Auditoria, com o texto de cada ação. Aluguel, seguro, marca e exclusividade só o presidente recebe: o servidor não manda essas linhas à
// gerência, e por isso o nome delas tem outro começo. O gerente vê as da internet, do serviço e do que é emprestado, da loja dele. Nenhuma leva valor em reais.
const DO_CONTRATO: Record<string, string> = {
  guardou: 'Guardou um contrato da loja',
  mudou: 'Mudou os dados de um contrato da loja',
  conferiu: 'Conferiu a data de um contrato com o papel',
  corrigiu_data: 'Corrigiu uma data de um contrato da loja',
  anotou_boleto: 'Conferiu o reajuste no boleto',
  desfez_boleto: 'Tirou a conta de um boleto',
  fez_conta: 'Fez a conta da exclusividade',
  anotou_queda: 'Anotou uma queda da internet',
  tirou_queda: 'Tirou uma queda da internet',
  certificado: 'Anotou o certificado do seguro',
  lembrete: 'Mudou o lembrete de um contrato da loja',
  encerrou: 'Disse que um contrato acabou para a loja',
  voltou: 'Disse que um contrato voltou a valer',
  mandou_recado: 'Mandou o recado de um contrato da loja',
  conferiu_recado: 'Disse se o recado de um contrato chegou',
  respondeu_recado: 'Anotou a resposta ao recado de um contrato',
  baixou_pasta: 'Baixou a pasta do advogado',
  mandou_pasta: 'Mandou a pasta ao advogado',
  lembrou_pasta: 'Lembrou o advogado da pasta',
  parou_pasta: 'Parou o link da pasta do advogado',
};
/** Só do presidente. */
const SO_DELE: Record<string, string> = {
  contrato_ajustes: 'Mudou os ajustes dos contratos da loja',
  contrato_pin_errado: 'Errou o PIN nos contratos da loja',
  // O recado que sai do caixa dos próximos dias, pela mesma porta.
  caixa_mandou_recado: 'Pediu ao fornecedor outra data de entrega',
  caixa_conferiu_recado: 'Disse se o pedido de outra data chegou ao fornecedor',
  caixa_respondeu_recado: 'Anotou a resposta do fornecedor sobre a outra data',
};
export const ACOES_DOS_CONTRATOS: Record<string, string> = Object.fromEntries([
  ...Object.entries(DO_CONTRATO).flatMap(([acao, texto]) => [`contrato_${acao}`, `so_presidente_contrato_${acao}`].map((nome) => [nome, texto])),
  ...Object.entries(SO_DELE).map(([acao, texto]) => [`so_presidente_${acao}`, texto]),
]);
