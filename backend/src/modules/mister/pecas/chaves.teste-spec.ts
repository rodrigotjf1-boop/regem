import type { IdDaPeca } from './pecas';

// As chaves das peças da AG13 e das sugestões dos outros sistemas, para as specs que contam o que o Mister tem com tudo ligado, e para as que provam que, sem a chave, nada existe.

export const CHAVES_DE_CADA_PECA: Record<IdDaPeca, readonly string[]> = { preparo: ['QUANTO_PREPARAR'], camera: ['PADRAO_POR_FOTO', 'CAIXA_CONFERIDO'], ia: ['IA_DO_DONO'], entregador: ['ENTREGADOR_DE_FORA'], lixo: ['QUANTO_PREPARAR'], sugestoes: ['SUGESTOES_DE_FORA'] };
/** Sem repetir: o preparo e o lixo entram com a mesma. */
export const CHAVES_DAS_PECAS: readonly string[] = [...new Set(Object.values(CHAVES_DE_CADA_PECA).flat())];

/** Liga (ou desliga) todas, e devolve como estavam. */
export function mexerNasChaves(valor: '1' | '', chaves: readonly string[] = CHAVES_DAS_PECAS): () => void {
  const antes = chaves.map((k) => process.env[k]);
  for (const k of chaves) if (valor) process.env[k] = valor; else delete process.env[k];
  return () => chaves.forEach((k, i) => (antes[i] === undefined ? delete process.env[k] : (process.env[k] = antes[i])));
}
