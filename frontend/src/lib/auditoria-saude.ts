// O que a saúde e segurança do trabalho grava na Auditoria, com o texto de cada ação. A trilha guarda que algo mudou e o dia, nunca o que o
// papel do médico disse. As linhas dos acidentes só o presidente lê (`auditoria.service.ts`), e nem para ele dizem quem foi.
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
  // O que é da loja.
  programa: 'Anotou a revisão do programa de riscos',
  programa_desfeito: 'Desfez a revisão do programa de riscos',
  acao: 'Anotou uma ação do programa de riscos',
  acao_feita: 'Anotou como feita uma ação do programa de riscos',
  acao_tirada: 'Tirou uma ação do programa de riscos',
  nomeacao: 'Nomeou a pessoa da prevenção',
  treino_da_prevencao: 'Anotou o treino da pessoa da prevenção',
  nomeacao_desfeita: 'Desfez a nomeação da pessoa da prevenção',
  pin_errado: 'Errou o PIN na saúde e segurança',
  foto_da_saida: 'Pediu a foto da saída livre',
  saida_todo_dia: 'Mudou o pedido diário da foto da saída livre',
  vistoria: 'Criou a tarefa de conferir o vestiário e a água',
  mural: 'Publicou o aviso da vacina e dos exames preventivos',
  mural_lembrete: 'Lembrou quem ainda não leu o aviso do mural',
  camara: 'Começou a contar o tempo na câmara fria',
  camara_saida: 'Anotou a saída da câmara fria',
  texto_decidido: 'Decidiu sobre um texto que promete pressa',
};
const DO_ACIDENTE: Record<string, string> = {
  acidente: 'Abriu um caso de acidente de trabalho',
  acidente_ficha: 'Respondeu à ficha de um acidente de trabalho',
  acidente_foto: 'Guardou a foto do lugar de um acidente',
  acidente_foto_tirada: 'Tirou a foto do lugar de um acidente',
  acidente_dias: 'Disse qual afastamento é de um acidente',
  acidente_mandado: 'Mandou ao contador o texto de um acidente',
  acidente_numero: 'Anotou o número da comunicação de um acidente',
  acidente_numero_tirado: 'Tirou o número da comunicação de um acidente',
  acidente_causa: 'Escreveu o que falhou em um acidente e o que muda',
  acidente_desfeito: 'Desfez um caso de acidente aberto por engano',
};

const com = (prefixo: string, acoes: Record<string, string>) => Object.entries(acoes).map(([acao, texto]) => [`${prefixo}${acao}`, texto]);
export const ACOES_DA_SAUDE: Record<string, string> = Object.fromEntries([...com('saude_trabalho_', ACOES), ...com('so_presidente_saude_trabalho_', DO_ACIDENTE)]);
