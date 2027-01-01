// O que as fotos dos checklists e a conferência do caixa gravam na Auditoria, com o texto de cada ação. As do caixa só o presidente recebe: o servidor
// não as manda à gerência, e por isso todas têm o mesmo começo no nome. Nenhuma diz quem estava no turno, nem o que o presidente escreveu.
const DAS_FOTOS: Record<string, string> = {
  certa_guardada: 'Guardou uma foto certa',
  certa_trocada: 'Trocou uma foto certa',
  certa_tirada: 'Tirou uma foto certa',
  certa_mandada: 'Mandou a foto certa para a tela da cozinha',
  leu_errado: 'Disse que a leitura de uma foto estava errada',
  outra_pedida: 'Pediu outra foto de uma tarefa',
  ajustes: 'Mudou os ajustes das fotos',
};
const DO_CAIXA: Record<string, string> = {
  explicou: 'Explicou um registro do caixa',
  conversou: 'Anotou uma conversa com a equipe sobre o caixa',
  ligou: 'Ligou a conferência do caixa',
  desligou: 'Desligou a conferência do caixa',
  ajustes: 'Mudou os ajustes da conferência do caixa',
  ciencia: 'Escolheu o aviso da conferência do caixa à equipe',
  impacto: 'Guardou o relatório de impacto da conferência do caixa',
  sozinho_ligou: 'Ligou o recorte que é pedido quando o caso nasce',
  sozinho_desligou: 'Desligou o recorte que é pedido quando o caso nasce',
  recorte_pediu: 'Pediu um recorte do balcão',
  recorte_pediu_sozinho: 'Pediu o recorte de um caso do caixa que nasceu',
  recorte_abriu: 'Abriu um recorte do balcão',
};
const com = (comeco: string, acoes: Record<string, string>) => Object.fromEntries(Object.entries(acoes).map(([acao, texto]) => [`${comeco}${acao}`, texto]));
export const ACOES_DA_CAMERA_E_FOTO: Record<string, string> = { ...com('foto_', DAS_FOTOS), ...com('so_presidente_caixa_conferido_', DO_CAIXA) };
