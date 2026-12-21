// AUDITORIA DO KDS (pedido do dono, 02/10/2026) — o que fica na trilha imutável e aparece no
// "Histórico" da tela do KDS.
//
// Entram as ações de CONSEQUÊNCIA: limpar a fila inteira, cancelar pedido em produção, mudar as
// etapas/cores, o período da senha, os destinos de produção, e criar/editar/excluir/disparar
// alerta. O toque de avançar UM card NÃO entra aqui de propósito: são centenas por dia por loja
// — na trilha encadeada (um registro por vez por empresa, conferida inteira no "verificar")
// afogariam os eventos de governança.

/** Quem fez, para a auditoria (vem do usuário logado, no controller). */
export type AtorKds = { id: string; perfil: string };

/** As ações que o histórico do KDS mostra. */
export const ACOES_KDS = [
  'limpou_fila_kds',
  'cancelou_pedido_producao',
  'alterou_etapas_kds',
  'alterou_periodo_senha',
  'alterou_destinos_producao',
  'criou_alerta_kds',
  'editou_alerta_kds',
  'excluiu_alerta_kds',
  'disparou_alerta_kds',
  // Cozinha em estações: os produtos de cada KDS (entrega 1), o lugar no fluxo e o despacho forçado pelo gestor (entrega 2).
  'configurou_produtos_kds',
  'configurou_fluxo_kds',
  'forcou_despacho_kds',
  // O painel do Delivery mandou o mapa dos entregadores para KDS (ou tirou), entrega 5.
  'mostrou_mapa_nos_kds',
  // Os avisos que cada KDS recebe (mig 408; onda 2 da auditoria do KDS, A13).
  'configurou_avisos_kds',
  // A Rota da cozinha: a ordem e os nomes das etapas e o "vai para" de cada KDS (mig 410).
  'configurou_rota_kds',
  // Como cada KDS abre (mig 547): configurado em Configurações › Produção & KDS › Telas de KDS (ou deixado ao aparelho), e a
  // tela da cozinha liberada pela senha de um gerente ou do presidente para mudar até fechar.
  'configurou_abertura_kds',
  'liberou_tela_kds',
  // Os códigos do teclado do KDS (mig 599).
  'configurou_codigos_kds',
] as const;
