// A CONTA DA GORJETA DO MÊS (fase D4), sem banco e sem relógio. A taxa de serviço é da equipe: o que a regra deixa na loja sai primeiro, o resto
// se divide pela regra que a loja confirmou, e a soma das partes é sempre o total, no centavo. A prova é o script do protótipo
// (`mockups/regem-prazos-das-pessoas.html`), nas três formas (`conta-da-gorjeta.spec.ts`). Tudo em centavos e em minutos inteiros.

/** Horas × pontos da função, ou a mesma parte para cada um. */
export const FORMAS_DE_DIVIDIR = ['horas', 'igual'] as const;
export type FormaDeDividir = (typeof FORMAS_DE_DIVIDIR)[number];

const semAcento = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Uma ordem só na tela, na conta e na planilha: pelo nome e, no nome repetido, pelo id. Decide quem leva o centavo no empate (V168). */
export const naOrdemDoNome = <T extends { id: string; nome: string }>(L: readonly T[]): T[] =>
  L.map((x) => ({ x, k: semAcento(x.nome) }))
    .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.x.id < b.x.id ? -1 : a.x.id > b.x.id ? 1 : 0))
    .map(({ x }) => x);

/** O que fica na loja, para os encargos: a fração de centavo é da equipe, e o combinado nunca é passado. */
export const ficaNaLoja = (total: number, porcento: number): number => Math.floor((total * porcento) / 100);

/**
 * Divide pela sobra maior: cada um leva a parte inteira da conta, e o centavo que sobra vai para quem ficou mais perto do próximo; no empate,
 * para o primeiro da lista. O resto é um inteiro, e não uma fração arredondada: empate aqui é empate de verdade.
 */
export function dividir(centavos: number, pesos: readonly number[]): number[] {
  if (!Number.isSafeInteger(centavos) || centavos < 0) throw new Error('A gorjeta a dividir é um número inteiro de centavos.');
  if (!pesos.length || pesos.some((p) => !Number.isSafeInteger(p) || p <= 0)) throw new Error('Cada pessoa da divisão precisa de um peso.');
  const total = BigInt(centavos);
  const soma = pesos.reduce((s, p) => s + BigInt(p), BigInt(0));
  const partes = pesos.map((p, i) => ({ i, centavos: Number((total * BigInt(p)) / soma), resto: (total * BigInt(p)) % soma }));
  const sobra = centavos - partes.reduce((s, x) => s + x.centavos, 0);
  for (const x of [...partes].sort((a, b) => (a.resto > b.resto ? -1 : a.resto < b.resto ? 1 : a.i - b.i)).slice(0, sobra)) x.centavos += 1;
  return partes.map((x) => x.centavos);
}

export interface QuemDivide {
  id: string;
  /** Os da função. Na divisão por igual não contam. */
  pontos: number | null;
  /** Trabalhados no mês. Na divisão por igual não contam. */
  minutos: number | null;
}
export interface ContaDaGorjeta {
  total: number;
  fica: number;
  dividido: number;
  /** Na ordem em que as pessoas vieram. */
  partes: { id: string; centavos: number }[];
}

/** A conta do mês. Quem chama já conferiu que não falta hora nem ponto a ninguém: a falta aqui é erro, e nunca vale zero. */
export function contaDaGorjeta(o: { total: number; porcentoDaLoja: number; forma: FormaDeDividir; pessoas: readonly QuemDivide[] }): ContaDaGorjeta {
  const fica = ficaNaLoja(o.total, o.porcentoDaLoja);
  const dividido = o.total - fica;
  const pesos = o.pessoas.map((p) => (o.forma === 'igual' ? 1 : Number(p.pontos ?? NaN) * Number(p.minutos ?? NaN)));
  const partes = dividir(dividido, pesos);
  return { total: o.total, fica, dividido, partes: o.pessoas.map((p, i) => ({ id: p.id, centavos: partes[i] })) };
}
