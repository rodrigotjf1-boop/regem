// AS ÁREAS DA LOJA (o quadro das 17 áreas do plano do ecossistema de agentes; protótipo `regem-mister-para-voce.html`). Servem
// para dizer de que assunto é cada cartão da tela "Para você", para "Tudo de Estoque" no "não me mande isso", para o quadro (pasta
// quadro) e para o que cada pessoa disse que quer (pasta perfil).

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

/** As áreas que o gerente não recebe, com qualquer permissão. */
export const SO_DO_PRESIDENTE: readonly Area[] = ['Financeiro', 'Marketing', 'Contabilidade', 'Fiscal', 'Jurídico', 'Custos e taxas'];
/** As áreas desta pessoa: as 17 do presidente, as 11 do gerente. */
export const areasDe = (nivel: 'presidente' | 'gerente'): Area[] => AREAS.filter((a) => nivel === 'presidente' || !SO_DO_PRESIDENTE.includes(a));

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
  // Saúde e segurança (SS1 e SS3).
  saude_lembrete: 'Pessoas',
  saude_acidente: 'Pessoas',
  // Prazos das pessoas e gorjeta do mês (D5).
  prazo_da_equipe: 'Pessoas',
  prazo_dia_seguro: 'Pessoas',
  gorjeta_do_mes: 'Pessoas',
  // Pacote do contador (P5). O que falta da loja é o ponto e a equipe: quem lê é a gerência.
  pacote_do_mes: 'Contabilidade',
  pacote_escritorio: 'Contabilidade',
  pacote_da_loja: 'Pessoas',
  // A loja certa em todos os aplicativos (AP5).
  aplicativo_loja_fechada: 'Delivery e aplicativos',
  aplicativo_produto: 'Delivery e aplicativos',
  aplicativo_diferenca: 'Delivery e aplicativos',
  aplicativo_contestar: 'Delivery e aplicativos',
  bebida_pela_internet: 'Vendas e cardápio',
  // Avaliações e quem teve problema (RC5).
  avaliacao_nova: 'Reputação e clientes',
  avaliacao_motivo: 'Reputação e clientes',
  cliente_desculpa: 'Reputação e clientes',
  desculpa_limite: 'Reputação e clientes',
  avaliacao_semana: 'Reputação e clientes',
  // Vencimentos (V1): o último dia seguro de um papel da loja.
  vencimento_da_lei: 'Licenças e vistorias',
  vencimento_dia_seguro: 'Licenças e vistorias',
  // Leitor de documentos (LD3 e LD4): o consumo é do gerente também, que não vê a área das contas; o que olhar é o aparelho e o vazamento.
  papel_mandado: 'Licenças e vistorias',
  consumo_fora_do_normal: 'Manutenção',
  manutencao_na_hora: 'Manutenção',
  // Segurança dos alimentos (S5).
  cozinha_medida: 'Segurança dos alimentos',
  cozinha_recolhido: 'Segurança dos alimentos',
  cozinha_passou_mal: 'Segurança dos alimentos',
  cozinha_regra_nova: 'Segurança dos alimentos',
  cozinha_cadastro: 'Segurança dos alimentos',
  manutencao_luz: 'Manutenção',
  manutencao_orcamento: 'Manutenção',
  manutencao_conta: 'Manutenção',
  // Dados pessoais da loja (CD1): a gerência faz a parte dela e não vê a área Jurídico.
  dados_parte_da_loja: 'Tecnologia e dados',
  dados_pedido_pronto: 'Tecnologia e dados',
  dados_caso: 'Tecnologia e dados',
  dados_cameras: 'Tecnologia e dados',
  dados_folha: 'Tecnologia e dados',
  // Quando o fiscal chega (QF1 e QF2).
  fiscal_na_loja: 'Licenças e vistorias',
  papel_do_fiscal: 'Licenças e vistorias',
  conta_aviso_de_corte: 'Financeiro',
  conta_fornecedor_mudou: 'Financeiro',
  conta_segurada: 'Financeiro',
  conta_fornecedor_pediu: 'Financeiro',
  conta_nao_chegou: 'Financeiro',
  conta_no_extrato: 'Financeiro',
  conta_golpe_do_pix: 'Financeiro',
  // Conciliação (CN5).
  conciliacao_nao_caiu: 'Financeiro',
  conciliacao_taxa: 'Financeiro',
  conciliacao_golpe: 'Financeiro',
  conciliacao_retido: 'Financeiro',
  conciliacao_mes: 'Financeiro',
  conciliacao_lembrete: 'Financeiro',
  // Agenda de impostos e obrigações (O3): o caixa e o 13º são dinheiro; o resto se resolve com o contador.
  obrigacao_dia_seguro: 'Contabilidade',
  obrigacao_sem_guia: 'Contabilidade',
  obrigacao_vence: 'Contabilidade',
  obrigacao_declaracao: 'Contabilidade',
  obrigacao_janela: 'Contabilidade',
  obrigacao_pedido: 'Contabilidade',
  obrigacao_caixa: 'Financeiro',
  caixa_dias: 'Financeiro',
  // Contratos da loja (CX5): o do gerente fica com os papéis da loja, que ele vê.
  aluguel_prazo: 'Jurídico',
  contrato_data: 'Licenças e vistorias',
  campanhas_teto: 'Marketing',
  obrigacao_decimo: 'Financeiro',
  // Certidões e caixas do governo (G3): a caixa da Justiça e o Diário são do jurídico; o resto, da contabilidade.
  governo_certidao: 'Contabilidade',
  governo_caixa: 'Contabilidade',
  governo_justica: 'Jurídico',
  // Notas de compra (N3): o que chega ao gerente fica em Compras (ele não vê a área Fiscal); responder à SEFAZ é Fiscal.
  nota_compra_prontas: 'Fiscal',
  nota_compra_desconhecido: 'Fiscal',
  nota_compra_diferenca: 'Compras',
  nota_compra_faltou: 'Compras',
  nota_compra_dia_seguro: 'Compras',
  // Compras e fornecedores (F5).
  compra_pedido: 'Compras',
  compra_preco: 'Compras',
  compra_diferenca: 'Compras',
  compra_resposta: 'Compras',
  compra_atraso: 'Compras',
  // Lucro de cada prato (LP-7): o prato que a nota apertou pede preço novo.
  prato_custo: 'Vendas e cardápio',
  // As taxas, o vale e as contas de consumo (LP5). As fotos do relógio são da loja: quem as faz é a gerência.
  taxa_a_mais: 'Custos e taxas',
  consumo_subiu: 'Custos e taxas',
  relogio_agua: 'Manutenção',
  // Uma voz só (PV2c): os casos da Central de Atendimento.
  caso_decisao: 'Delivery e aplicativos',
  caso_sem_dono: 'Delivery e aplicativos',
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
  caso_decidir: 'Delivery e aplicativos',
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
  conta_lancar: 'Financeiro',
  conta_liberar: 'Financeiro',
  conta_baixa: 'Financeiro',
  lancar_guia: 'Contabilidade',
  confirmar_notas: 'Fiscal',
  nao_conheco_nota: 'Fiscal',
  aceitar_diferenca: 'Financeiro',
  fechar_conciliacao: 'Financeiro',
  anotar_retirada: 'Financeiro',
  caixa_olhada: 'Contabilidade',
  guardar_lista_do_bc: 'Contabilidade',
  guardar_certidao: 'Contabilidade',
  certidao_nao_saiu: 'Contabilidade',
  publicacao_da_empresa: 'Jurídico',
  publicacao_nao_e: 'Jurídico',
  abrir_pedido_de_dados: 'Tecnologia e dados',
  abrir_caso_de_vazamento: 'Tecnologia e dados',
  // Prazos das pessoas e gorjeta do mês (D5).
  prazo_anotar: 'Pessoas',
  prazo_decidir: 'Pessoas',
  prazo_ferias: 'Pessoas',
  prazo_licenca: 'Pessoas',
  rescisao_paga: 'Pessoas',
  prazo_recado: 'Pessoas',
  gorjeta_fechar: 'Pessoas',
  // Pacote do contador (P5).
  pacote_mandar: 'Contabilidade',
  pacote_corrigir: 'Contabilidade',
  pacote_responder: 'Contabilidade',
  pacote_cobrar: 'Contabilidade',
  pacote_avisar: 'Contabilidade',
  afastamento_anotar: 'Pessoas',
  // A loja certa em todos os aplicativos (AP5).
  aplicativo_arrumar: 'Delivery e aplicativos',
  aplicativo_acertar: 'Delivery e aplicativos',
  cancelamento_anotar: 'Delivery e aplicativos',
  // As avaliações e quem teve problema (RC5).
  resposta_publicar: 'Reputação e clientes',
  desculpa_com_brinde: 'Reputação e clientes',
  desculpa_sem_brinde: 'Reputação e clientes',
  motivo_decidir: 'Reputação e clientes',
  // Saúde e segurança do trabalho (SS4).
  acidente_abrir: 'Pessoas',
  acidente_anotar: 'Pessoas',
  passar_tarefa_da_maquina: 'Pessoas',
  // Quando o fiscal chega (QF4).
  visita_do_fiscal_abrir: 'Licenças e vistorias',
  visita_do_fiscal_anotar: 'Licenças e vistorias',
  visita_do_fiscal_orientou: 'Licenças e vistorias',
  papel_do_fiscal_tarefa: 'Licenças e vistorias',
  papel_do_fiscal_feito: 'Licenças e vistorias',
  papel_do_fiscal_pergunta: 'Licenças e vistorias',
  // Contratos da loja (CX5): moram em Vencimentos, ao lado dos papéis.
  mandar_recado_do_contrato: 'Licenças e vistorias',
  // A mensagem à clínica, que a pessoa confere antes de mandar.
  marcar_exame_na_clinica: 'Pessoas',
  // Compras (F5): a mensagem que a pessoa confere antes de mandar.
  mandar_ao_fornecedor: 'Compras',
  // A pergunta sobre o vale (LP5), que a pessoa também confere antes.
  mandar_pergunta_a_operadora: 'Custos e taxas',
  // Segurança dos alimentos (S5).
  anotar_medida: 'Segurança dos alimentos',
  comida_da_medida: 'Segurança dos alimentos',
  mudar_prazo_da_etiqueta: 'Segurança dos alimentos',
  pedir_conferencia_do_lote: 'Segurança dos alimentos',
  tirar_de_venda: 'Segurança dos alimentos',
  mandar_curso: 'Segurança dos alimentos',
  // Manutenção preventiva (M4).
  manutencao_feita: 'Manutenção',
  mudar_prazo_da_manutencao: 'Manutenção',
  abrir_conserto: 'Manutenção',
  queda_de_luz: 'Manutenção',
  anotar_no_caso_da_luz: 'Manutenção',
  guardar_fotos_do_caso: 'Manutenção',
  cadastrar_aparelho: 'Manutenção',
  mandar_orcamento_da_manutencao: 'Manutenção',
};
export const areaDoProcedimento = (procedimento: unknown): Area | null => DO_PROCEDIMENTO[String(procedimento)] ?? null;
