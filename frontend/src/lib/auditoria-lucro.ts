// O que o lucro de cada prato, a pergunta à operadora do vale e as contas de consumo gravam na Auditoria, com o texto de cada ação. O começo
// `so_presidente_` é o das que levam valor em reais: o servidor só as mostra ao presidente (`auditoria.service.ts`).
export const ACOES_DO_LUCRO: Record<string, string> = {
  conferiu_nota_no_lucro: 'Disse que o preço da nota está certo',
  mudou_ajustes_do_lucro: 'Mudou os ajustes do lucro de cada prato',
  adiou_prato_no_lucro: 'Deixou o preço do prato como está',
  lucro_preco_pin_errado: 'Errou o PIN no lucro de cada prato',
  perguntou_a_operadora_do_vale: 'Mandou a pergunta à operadora do vale',
  conferiu_pergunta_a_operadora: 'Conferiu se a pergunta chegou à operadora do vale',
  disse_no_que_deu_a_operadora: 'Disse no que deu a pergunta à operadora do vale',
  pediu_as_fotos_do_relogio: 'Pediu as duas fotos do relógio da água',
  mandou_a_primeira_foto_do_relogio: 'Informou o número do relógio da água ao fechar',
  mandou_a_segunda_foto_do_relogio: 'Informou o número do relógio da água ao abrir',
  cancelou_as_fotos_do_relogio: 'Cancelou o pedido das fotos do relógio da água',
  resolveu_a_agua_da_noite: 'Disse que resolveu a água que correu à noite',
  so_presidente_iluminacao_da_rua: 'Informou a iluminação da rua da conta de luz',
  so_presidente_internet_da_loja: 'Mudou o contrato da internet',
};
