import { medidasQueValem } from '../../cozinha/cozinha-contas';
import { lerMedidas } from '../../cozinha/cozinha-dados';
import type { Executor } from '../../manutencao/manutencao.comum';

// A TEMPERATURA ANTES E DEPOIS DA QUEDA (M3), de Checklist & registros › Cozinha: a medida que alguém fez, com a hora de verdade. Sem medida, o
// caso diz "Ninguém mediu": nenhum número é calculado aqui.

const HORA = 3_600_000;
/** A medida de antes conta quando é das últimas 48 horas; a de depois, quando é das 24 seguintes. */
export const ANTES_VALE_MS = 48 * HORA;
export const DEPOIS_VALE_MS = 24 * HORA;

export interface MedidaDaQueda {
  valor: number;
  em: number;
}
export interface AntesEDepois {
  antes: MedidaDaQueda | null;
  depois: MedidaDaQueda | null;
  /** Quantas medidas há nas 24 horas depois da queda: a mostrada é a que foi mais longe. */
  quantasDepois: number;
}

/** A última antes de cair e, depois, a que foi mais longe: a mais quente do que gela, a mais fria do que esquenta. */
export function antesEDepois(medidas: readonly MedidaDaQueda[], caiuEm: number, tipo: string): AntesEDepois {
  const antes = medidas.filter((m) => m.em <= caiuEm && m.em >= caiuEm - ANTES_VALE_MS).pop() ?? null;
  const seguintes = medidas.filter((m) => m.em > caiuEm && m.em <= caiuEm + DEPOIS_VALE_MS);
  const maisLonge = (a: MedidaDaQueda, b: MedidaDaQueda): MedidaDaQueda => (tipo === 'quente' ? b.valor < a.valor : b.valor > a.valor) ? b : a;
  return { antes, depois: seguintes.length ? seguintes.reduce(maisLonge) : null, quantasDepois: seguintes.length };
}

/** As medidas deste aparelho em volta da queda. */
export async function lerAntesEDepois(ex: Executor, tenantId: string, lojaId: string, aparelho: { id: string; tipo: string }, caiuEm: number): Promise<AntesEDepois> {
  const lidas = await lerMedidas(ex, tenantId, lojaId, caiuEm - ANTES_VALE_MS, caiuEm + DEPOIS_VALE_MS + 1);
  const dele = medidasQueValem(lidas.filter((m) => m.aparelhoId === aparelho.id)).map(({ valor, em }) => ({ valor, em }));
  return antesEDepois(dele, caiuEm, aparelho.tipo);
}
