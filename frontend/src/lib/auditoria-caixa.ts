// O que o caixa dos próximos dias e o custo do dinheiro gravam na Auditoria, com o texto de cada ação. Só o presidente recebe estas linhas: o
// servidor não as manda à gerência, e por isso todas têm o mesmo começo no nome. Nenhuma leva valor em reais.
const DO_CAIXA: Record<string, string> = {
  saldo_dito: 'Disse o saldo de hoje no caixa dos próximos dias',
  data_combinada: 'Mudou uma data no caixa dos próximos dias',
  data_desfeita: 'Voltou uma data no caixa dos próximos dias',
  proposta_posta: 'Pôs uma proposta de crédito na comparação',
  proposta_tirada: 'Tirou uma proposta de crédito da comparação',
  retirada_dita: 'Disse o que foi uma retirada de sócio',
  registrato_olhado: 'Anotou que olhou o Registrato',
  protege_ligado: 'Anotou que ligou o BC Protege+',
  ajustes: 'Mudou os ajustes do caixa dos próximos dias',
};
export const ACOES_DO_CAIXA: Record<string, string> = Object.fromEntries(Object.entries(DO_CAIXA).map(([acao, texto]) => [`so_presidente_caixa_${acao}`, texto]));
