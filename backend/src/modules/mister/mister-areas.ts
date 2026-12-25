// AS ÁREAS DA LOJA (o quadro das 17 áreas do plano do ecossistema de agentes; protótipo `regem-mister-para-voce.html`). Hoje servem
// para dizer de que assunto é cada cartão da tela "Para você" e para "Tudo de Estoque" no "não me mande isso". O quadro em si
// chega nas fases seguintes; os nomes já são os dele.

export const AREAS = [
  'Estoque',
  'Compras',
  'Financeiro',
  'Vendas e cardápio',
  'Delivery e aplicativos',
  'Marketing',
  'Reputação e clientes',
  'Pessoas',
  'Contabilidade',
  'Fiscal',
  'Jurídico',
  'Licenças e vistorias',
  'Segurança dos alimentos',
  'Manutenção',
  'Custos e taxas',
  'Tecnologia e dados',
  'Salão e direitos do cliente',
] as const;
export type Area = (typeof AREAS)[number];
export const ehArea = (v: unknown): v is Area => (AREAS as readonly string[]).includes(String(v));

/** Área de cada tipo de aviso (e de sugestão, que usa o mesmo "não me mande isso"). Tipo novo sem linha aqui reprova no teste. */
const DO_AVISO: Record<string, Area> = {
  impressora: 'Tecnologia e dados',
  pedido_parado: 'Delivery e aplicativos',
  caixa_24h: 'Vendas e cardápio',
  // AG5 (#1822): vão também ao gerente, que não vê a área do Financeiro.
  caixa_repete: 'Vendas e cardápio',
  venda_abaixo: 'Vendas e cardápio',
  canal_desconectado: 'Delivery e aplicativos',
  servidor_sem_sinal: 'Tecnologia e dados',
  servidor_tecnico: 'Tecnologia e dados',
  nota_sem_resposta: 'Fiscal',
  certificado: 'Fiscal',
  fiscal_trava: 'Fiscal',
  fiscal_contador: 'Fiscal',
  fiscal_datas: 'Fiscal',
  chave_ia: 'Tecnologia e dados',
  boleto_vencendo: 'Financeiro',
  ponto_esquecido: 'Pessoas',
  ponto_do_mes: 'Pessoas',
  gasto_whatsapp: 'Financeiro',
  franquia_atendimento: 'Financeiro',
  validade_pendente: 'Estoque',
  pedido_atrasado: 'Compras',
  feriado_chegando: 'Vendas e cardápio',
  marketing_conta_desconectada: 'Marketing',
  marketing_publicacao_falhou: 'Marketing',
  marketing_aprovacao_vencendo: 'Marketing',
  marketing_plano_acabando: 'Marketing',
  marketing_liame_parou: 'Marketing',
  pre_entrevista_concluida: 'Pessoas',
  candidato_quer_pessoa: 'Pessoas',
  turno_em_aberto_repete: 'Pessoas',
  turno_sem_gente: 'Pessoas',
  det_semanal: 'Pessoas',
  consignado_do_mes: 'Pessoas',
  ponto_oficial_parou: 'Pessoas',
  // Vencimentos (V1): o último dia seguro de um papel da loja.
  vencimento_da_lei: 'Licenças e vistorias',
  vencimento_dia_seguro: 'Licenças e vistorias',
  // Notas de compra (N3): o que chega ao gerente fica em Compras (ele não vê a área Fiscal); responder à SEFAZ é Fiscal.
  nota_compra_prontas: 'Fiscal',
  nota_compra_desconhecido: 'Fiscal',
  nota_compra_diferenca: 'Compras',
  nota_compra_faltou: 'Compras',
  nota_compra_dia_seguro: 'Compras',
  telefone_ligado: 'Tecnologia e dados',
  acesso_encerrado: 'Tecnologia e dados',
  pin_de_aprovacao: 'Tecnologia e dados',
  // As sugestões (os padrões que o Mister percebe).
  impressora_antes_do_fechamento: 'Tecnologia e dados',
  avisos_sem_resposta: 'Delivery e aplicativos',
  atrasos_na_faixa: 'Delivery e aplicativos',
  descarte_no_dia_da_semana: 'Estoque',
};
export const areaDoAviso = (tipo: unknown): Area | null => DO_AVISO[String(tipo)] ?? null;

/** Área do que foi pedido para autorizar. O que não está aqui fica sem área (não entra em "Tudo de …"). */
const DO_PROCEDIMENTO: Record<string, Area> = {
  consultar_nota: 'Fiscal',
  corrigir_fiscal: 'Fiscal',
  corrigir_confirmados: 'Fiscal',
  mandar_ao_contador: 'Fiscal',
  imprimir_teste: 'Tecnologia e dados',
  reiniciar_impressao: 'Tecnologia e dados',
  cancelar_pedido: 'Delivery e aplicativos',
  mudar_preco: 'Vendas e cardápio',
  mudar_horario: 'Vendas e cardápio',
  promocao_do_produto: 'Vendas e cardápio',
  criar_cupom: 'Marketing',
  repetir_campanha: 'Marketing',
  pagar_conta: 'Financeiro',
  lancar_conta: 'Financeiro',
  classificar_banco: 'Financeiro',
  fechar_caixa: 'Vendas e cardápio',
  sangria: 'Vendas e cardápio',
  pagar_entregador: 'Delivery e aplicativos',
  incluir_marcacao: 'Pessoas',
  desconsiderar_marcacao: 'Pessoas',
  regras_da_escala: 'Pessoas',
  publicar_escala: 'Pessoas',
  confirmar_notas: 'Fiscal',
  nao_conheco_nota: 'Fiscal',
};
export const areaDoProcedimento = (procedimento: unknown): Area | null => DO_PROCEDIMENTO[String(procedimento)] ?? null;
