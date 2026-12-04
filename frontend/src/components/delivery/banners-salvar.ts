// O "Salvar" da tela de Banners (Delivery › Configurações › Banners) — auditoria de Promoções R1, 04/12/2026.
// PROMO-R1-20: com a leitura da lista falhando, a tela ficava com a lista vazia e o "Salvar" (para mudar só o intervalo)
// mandava essa lista vazia como a nova: os banners sumiam. Agora a lista só vai quando MUDOU e quando foi LIDA; o intervalo
// vai só quando mudou. PROMO-R1-21: a lista vai com os ids que a tela leu (`lidos`) — o servidor recusa com 409 se outra
// pessoa salvou no meio. Funções puras: a tela e o `check:campanhas` usam.

export type PlanoDosBanners = {
  /** Gravar a lista (ela mudou desde a leitura). */
  lista: boolean;
  /** Gravar o intervalo do carrossel (ele mudou). */
  intervalo: boolean;
  /** Por que não dá para salvar agora (null = dá). */
  recusa: string | null;
};

export const RECUSA_SEM_LEITURA = 'A lista de banners não foi lida. Use "Tentar de novo" antes de salvar os banners.';

/** Os banners como ficam gravados: o que não tem imagem não entra (é o espaço de um banner ainda vazio). */
export const comImagem = (lista: unknown[]): unknown[] =>
  (Array.isArray(lista) ? lista : []).filter((b) => !!(b as { imagemRef?: unknown } | null)?.imagemRef);

/** Os ids da lista lida (a versão que o servidor confere). */
export const idsDosBanners = (lidos: unknown[]): string[] =>
  (Array.isArray(lidos) ? lidos : []).map((b) => (b as { id?: unknown } | null)?.id).filter((id): id is string => typeof id === 'string' && !!id);

export function planoDoSalvarDosBanners(o: {
  lista: unknown[];
  lidos: unknown[];
  listaLida: boolean;
  intervalo: number;
  intervaloLido: number;
}): PlanoDosBanners {
  const lista = JSON.stringify(comImagem(o.lista)) !== JSON.stringify(comImagem(o.lidos));
  const intervalo = Number(o.intervalo) !== Number(o.intervaloLido);
  if (lista && !o.listaLida) return { lista, intervalo, recusa: RECUSA_SEM_LEITURA };
  return { lista, intervalo, recusa: null };
}
