// O QUE A CONFERÊNCIA ANOTA EM CADA LINHA (`compra_item.divergencia` e `recebimento_item.divergencia`): um dicionário só, para as duas
// portas que recebem mercadoria e para quem lê depois. A coluna é texto livre: quem lê trata o valor que não conhece como "chegou certo".

export const DIVERGENCIAS = [
  'ok',
  'parcial',
  'nao_veio',
  'danificado',
  'excedente',
  // As duas que a quantidade não mostra: veio tudo, e não serve.
  'validade_curta',
  'item_trocado',
] as const;
export type Divergencia = (typeof DIVERGENCIAS)[number];

export const lerDivergencia = (v: unknown): Divergencia => ((DIVERGENCIAS as readonly unknown[]).includes(v) ? (v as Divergencia) : 'ok');
