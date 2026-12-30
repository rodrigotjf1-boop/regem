// O que o pacote do contador grava na Auditoria, com o texto de cada ação. Aquela lista também é lida pelo gerente com a permissão "Auditoria": ela diz o que foi mexido e o
// mês, nunca quem recebeu, o contato nem os valores (`pacote.comum.ts`, `auditar`).
const ACOES: Record<string, string> = {
  pessoa: 'Mudou quem recebe o pacote do contador',
  contato: 'Contato de quem recebe o pacote do contador',
  ajustes: 'Mudou os ajustes do pacote do contador',
  envio: 'Mandou o pacote do contador',
  correcao: 'Mandou a correção do pacote do contador',
  link: 'Link do pacote do contador',
  cobranca: 'Cobrou o recibo do pacote do contador',
  recibo: 'O escritório confirmou o pacote do contador',
  pergunta: 'Pergunta do escritório sobre o pacote do contador',
  pedido: 'Pediu à gerência o que falta no pacote do contador',
  volta: 'Guias e contracheques do escritório, pela página do pacote do contador',
  papel: 'Papel mandado ao escritório, fora do pacote do mês',
  pin_errado: 'Errou o PIN no pacote do contador',
};

export const ACOES_DO_PACOTE: Record<string, string> = Object.fromEntries(Object.entries(ACOES).map(([acao, texto]) => [`pacote_contador_${acao}`, texto]));
