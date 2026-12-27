// O que a saúde e segurança do trabalho grava na Auditoria, com o texto de cada ação. A trilha guarda que algo mudou e o dia, nunca o que o
// papel do médico disse.
const ACOES: Record<string, string> = {
  exame: 'Anotou um exame',
  mudanca: 'Anotou uma mudança de função',
  treino: 'Registrou um treino',
  extintor: 'Mandou o texto do extintor',
  entrega: 'Entregou equipamento',
  trocar: 'Marcou se um equipamento precisa de troca',
  papel: 'Guardou a foto do papel assinado',
  desfez: 'Desfez uma anotação da saúde e segurança',
  datas: 'Preencheu as datas dos exames',
  pedir: 'Pediu a confirmação no celular',
  confirmou: 'Confirmou o treino ou o que recebeu',
  marcar: 'Escreveu à clínica para marcar exame',
  funcoes: 'Disse o grupo das funções',
  grupo: 'Mudou o que um grupo pede',
  clinica: 'Mudou a clínica dos exames',
  ajustes: 'Mudou os ajustes da saúde e segurança',
  expurgo: 'Apagou as datas de quem saiu há mais tempo que o ajuste',
};

export const ACOES_DA_SAUDE: Record<string, string> = Object.fromEntries(Object.entries(ACOES).map(([acao, texto]) => [`saude_trabalho_${acao}`, texto]));
