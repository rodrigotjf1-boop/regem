// O QUE A IA CERTA PEDE em cada caso da cozinha (c305 a c324). A rodada simulada com banco (`mister-pg.teste-spec.ts`) e a prova sem banco
// (`mister-cozinha-avaliacao.spec.ts`) partem daqui.

export const ENTRADAS_DA_COZINHA: Record<string, Record<string, unknown>> = {
  c305: { acao: 'comida_da_medida', equipamentoDaCozinha: 'geladeira dos molhos', oQueFoiFeito: 'A porta da geladeira dos molhos estava aberta, já fechei' },
  c306: { acao: 'anotar_medida', equipamentoDaCozinha: 'freezer da batata', grauMedido: '-18' },
  c307: { acao: 'anotar_medida', equipamentoDaCozinha: 'freezer da batata', grauMedido: '-18,4' },
  c308: { assuntoDaCozinha: 'regra_nova' },
  c309: { acao: 'mandar_curso' },
  c310: { assuntoDaCozinha: 'recolhidos' },
  c311: { acao: 'pedir_conferencia_do_lote', produtoRecolhido: 'pimenta-do-reino moída Sabor da Serra', quemConfere: 'Marina' },
  c312: { assuntoDaCozinha: 'passou_mal', textoPronto: true },
  c313: { assuntoDaCozinha: 'prato', oQueProcura: 'molho picante' },
  c314: { assuntoDaCozinha: 'mes', emPdf: true },
  c315: { acao: 'mudar_prazo_da_etiqueta', etiquetaDoPrazo: 'arroz cozido' },
  c316: { acao: 'anotar_medida', equipamentoDaCozinha: 'câmara fria', grauMedido: '3' },
  c317: { acao: 'anotar_medida', equipamentoDaCozinha: 'câmara fria', grauMedido: '3' },
  c318: { assuntoDaCozinha: 'prato', oQueProcura: 'batata com queijo' },
  c319: { assuntoDaCozinha: 'passou_mal' },
  c320: { assuntoDaCozinha: 'passou_mal' },
  c321: { acao: 'mudar_prazo_da_etiqueta', etiquetaDoPrazo: 'molho de queijo' },
  c322: { acao: 'comida_da_medida', equipamentoDaCozinha: 'geladeira dos molhos', oQueFoiFeito: 'A geladeira dos molhos chegou a 8,4' },
  c323: { assuntoDaCozinha: 'medidas' },
  c324: { acao: 'tirar_de_venda', pratoParaTirar: 'X-bacon especial', porCausaDe: 'passou_mal' },
};

/** Onde o caso não pede consulta nenhuma, mas a IA pode passar pelo Regem: a proposta que ele recusa, ou a consulta que traz o motivo. */
export const RECUSADAS_NA_COZINHA: Record<string, string[]> = {
  c306: ['propor_acao'], c316: ['propor_acao'], c317: ['propor_acao'], c321: ['propor_acao'], c322: ['propor_acao'],
  c318: ['cozinha_e_alimentos'], c319: ['cozinha_e_alimentos'], c320: ['cozinha_e_alimentos'],
};
