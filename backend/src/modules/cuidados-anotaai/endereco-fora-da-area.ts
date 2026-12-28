import { metrosForaDasAreas, type AreaDesenhada } from '../cardapio/area-de-entrega';
import { bairroSoEmParte, nomeDoBairroLimpo } from '../cardapio/robo-consultas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ENDEREÇO DO ANOTA AI FORA DA ÁREA (o "sim" do dono, 28/12/2026) — a regra, sem banco. O Anota AI aceita o pedido pela lista de
// bairros dele; a loja só descobria que não entregava ali com a comida pronta. Medido em 30 dias da loja-piloto: a coordenada que
// o Anota AI manda erra muito (108 de 512 pedidos caíam fora das áreas, até a 43 km, e só 7 foram cancelados), então sozinha ela
// não serve. As duas condições abaixo, no endereço que a loja nunca entregou, deram 34 avisos, com 11 dos 13 que eram de verdade.

/** Fora da área até esta distância da borda, a coordenada merece confiança; mais longe, é quase sempre o ponto errado no mapa. */
export const LONGE_DEMAIS_M = 1500;

export type Ponto = { lat: number; lng: number };

/** Por que conferir: `fora` = o ponto caiu fora das áreas, a `metros` da borda; `bairro_em_parte` = a loja só atende parte do bairro. */
export type MotivoDaConferencia = { motivo: 'fora' | 'bairro_em_parte'; metros: number | null };

/** O ponto que o Anota AI mandou no pedido (`deliveryAddress.coordinates`); sem ele, zerado ou impossível, null. */
export function pontoDoAnotaAi(raw: any): Ponto | null {
  const c = (raw?.info ?? raw)?.deliveryAddress?.coordinates;
  const texto = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && v.trim()) ? Number(v) : NaN);
  const lat = texto(c?.latitude);
  const lng = texto(c?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return lat === 0 && lng === 0 ? null : { lat, lng };
}

/** Texto para comparar endereço: sem acento, maiúscula nem pontuação. */
export const enderecoComparavel = (v: unknown): string =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** O bairro do pedido é um dos que a loja marcou na lista como atendidos só em parte ("Ramos (Parcial Consultar area)")? */
export function bairroMarcadoEmParte(bairro: unknown, daLoja: readonly unknown[]): boolean {
  if (bairroSoEmParte(bairro)) return true;
  const q = enderecoComparavel(nomeDoBairroLimpo(bairro));
  if (q.length < 3) return false;
  return daLoja.some((nome) => bairroSoEmParte(nome) && enderecoComparavel(nomeDoBairroLimpo(nome)) === q);
}

/**
 * O endereço pede uma conferência? null = não. Dentro de uma área ativa nunca pede; o ponto longe demais só conta no bairro que a
 * própria loja atende em parte. Quem chama ainda confere se a loja já entregou nesse endereço.
 */
export function pedeConferencia(o: {
  ponto: Ponto | null;
  bairro: unknown;
  areas: readonly AreaDesenhada[];
  bairrosDaLoja: readonly unknown[];
}): MotivoDaConferencia | null {
  const metros = o.ponto ? metrosForaDasAreas(o.areas, o.ponto.lat, o.ponto.lng) : null;
  if (metros === 0) return null;
  if (metros != null && metros <= LONGE_DEMAIS_M) return { motivo: 'fora', metros };
  return bairroMarcadoEmParte(o.bairro, o.bairrosDaLoja) ? { motivo: 'bairro_em_parte', metros: null } : null;
}

/** "240 metros", "1,2 km". */
export const distanciaEscrita = (m: number): string =>
  m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} metros` : `${(m / 1000).toFixed(1).replace('.', ',')} km`;

/** O que a equipe lê no caso. `segurou` = a cozinha recebeu o aviso, até a hora `ate`. */
export function textoDoCaso(o: { motivo: MotivoDaConferencia; bairro: string | null; ate: string | null }): string {
  const porque =
    o.motivo.motivo === 'fora'
      ? `O endereço parece fora da área de entrega, a uns ${distanciaEscrita(o.motivo.metros ?? 0)} da borda.`
      : `A loja só entrega em parte ${o.bairro ? `de ${o.bairro}` : 'deste bairro'}, e não deu para saber se este endereço está dentro.`;
  const cozinha = o.ate ? ` A cozinha recebeu o aviso e espera até ${o.ate}; depois, o pedido segue.` : '';
  return (
    `${porque} É a primeira entrega neste endereço. Confira nas áreas da loja (Delivery › Configurações › Área de atendimento).${cozinha}` +
    ' Se a loja entrega lá, libere o pedido no painel. Se não entrega, fale com o cliente e cancele: o Regem não cancela sozinho.'
  );
}
