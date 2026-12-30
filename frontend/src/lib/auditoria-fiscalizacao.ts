// O que a fiscalização grava na Auditoria, com o texto de cada ação. O que fala do papel do fiscal e da visita só o presidente lê: o servidor já não manda essas linhas
// à gerência, e elas têm outro começo no nome. Com a peça ligada, o que se faz num auto de infração em Vencimentos também leva esse começo.
const DO_PAPEL: Record<string, string> = {
  papel_mandado: 'Mandou o papel que o fiscal deixou',
  conferiu: 'Conferiu o papel do fiscal',
  mudou: 'Corrigiu o papel do fiscal',
  entregou: 'Anotou a entrega ao órgão',
  decidiu: 'Anotou a decisão do órgão',
  desfez: 'Desfez um passo do papel do fiscal',
  ponto_novo: 'Pôs na lista da loja o que o fiscal apontou',
  visita_comecou: 'Avisou que o fiscal está na loja',
  visita_mudou: 'Corrigiu de que órgão é o fiscal',
  fiscal_anotado: 'Anotou quem é o fiscal',
  foto: 'Fotografou o que o fiscal olhou',
  pergunta: 'Anotou uma pergunta do fiscal',
  saiu: 'Anotou que o fiscal foi embora',
  orientou: 'Anotou que o fiscal não deixou papel',
  engano: 'Marcou a visita como engano',
  ajustes: 'Mudou os ajustes da fiscalização',
  pasta_mudou: 'Mudou a pasta de um papel do fiscal',
  pasta_cliente: 'Liberou dado de cliente para um papel do fiscal',
  pasta_mandou: 'Mandou a pasta a quem responde ao fiscal',
  pasta_baixou: 'Baixou a pasta de um papel do fiscal',
  pin_errado: 'Errou o PIN na pasta do fiscal',
};
const DA_LOJA: Record<string, string> = {
  ponto_feito: 'Arrumou o que o fiscal apontou',
  ponto_desfeito: 'Voltou a abrir o que o fiscal apontou',
  ponto_tirado: 'Tirou da lista o que o fiscal apontou',
  foto: 'Pôs a foto de como ficou',
};
const DO_AUTO_EM_VENCIMENTOS: Record<string, string> = {
  guardar: 'Guardou o papel do fiscal',
  editar: 'Mudou o papel do fiscal',
  resolvendo: 'Marcou que está resolvendo o papel do fiscal',
  renovar: 'Trocou o papel do fiscal por um novo',
  apagar: 'Apagou o papel do fiscal',
  precisa: 'Mudou se a loja precisa do papel',
  ficha: 'Leu o papel do fiscal',
  conferi: 'Conferiu uma linha do papel do fiscal',
  encerrou: 'Marcou o papel do fiscal como entregue',
  reabriu: 'Reabriu o papel do fiscal',
  mandar: 'Mandou o papel que o fiscal deixou',
  'mandado.abrir': 'Abriu o papel do fiscal que mandaram',
  'mandado.descartar': 'Descartou o papel do fiscal que mandaram',
};
const com = (comeco: string, acoes: Record<string, string>): [string, string][] => Object.entries(acoes).map(([acao, texto]) => [`${comeco}${acao}`, texto]);

export const ACOES_DA_FISCALIZACAO: Record<string, string> = Object.fromEntries([
  ...com('so_presidente_fiscalizacao_', DO_PAPEL),
  ...com('fiscalizacao_', DA_LOJA),
  ...com('so_presidente_vencimento.', DO_AUTO_EM_VENCIMENTOS),
]);
