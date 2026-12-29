// O que a segurança dos alimentos grava na Auditoria (fases S3 e S4), com o texto de cada ação. A trilha guarda que alguém saiu da comida por
// um dia, nunca o motivo; e que um passo do caso foi anotado, nunca o que o cliente sentiu.
const ACOES: Record<string, string> = {
  curso: 'Anotou o curso de uma pessoa',
  curso_desfeito: 'Desfez a anotação de um curso',
  curso_mandado: 'Mandou o curso para a equipe',
  fora_da_comida: 'Tirou alguém da comida por um dia',
  voltou_para_a_comida: 'Voltou alguém para a comida',
  procedimento_respondido: 'Contou como a loja faz um procedimento',
  procedimento_texto: 'Mudou o texto de um procedimento',
  procedimento_texto_pronto: 'Voltou ao texto pronto de um procedimento',
  procedimento_assinado: 'Assinou um procedimento',
  procedimento_mandado: 'Mandou um procedimento para a equipe ler',
  procedimento_lido: 'Leu um procedimento da cozinha',
  pia: 'Incluiu uma pia',
  pia_mudada: 'Mudou o nome de uma pia',
  pia_foto: 'Guardou a foto do cartaz na pia',
  pia_tirada: 'Tirou uma pia da lista',
  pasta_montada: 'Abriu a pasta do fiscal',
  funcoes: 'Disse que funções mexem com a comida',
  ajustes: 'Mudou os ajustes da equipe da cozinha',
  lote_conferido: 'Conferiu o lote de um produto recolhido',
  tirou_de_venda: 'Tirou um prato de venda',
  voltou_a_vender: 'Voltou a vender um prato',
  caso_anotou: 'Anotou um passo do caso no Atendimento',
  caso_desfez: 'Desfez um passo do caso no Atendimento',
  pin_errado: 'Errou o PIN na segurança dos alimentos',
  expurgo: 'Apagou o que era de quem saiu há mais tempo que o prazo',
};

export const ACOES_DOS_ALIMENTOS: Record<string, string> = Object.fromEntries(Object.entries(ACOES).map(([acao, texto]) => [`alimentos_${acao}`, texto]));
