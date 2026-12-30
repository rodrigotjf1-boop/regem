// QUANTO CUSTA O DINHEIRO (CX-6 e CX-7) — o juro de cada tipo de crédito, as propostas pelo total pago e até quanto o Pronampe empresta.
// Funções puras, em centavos inteiros. Aqui nada se pede, se contrata nem se manda a banco nenhum: só se faz a conta.

/** De onde o dinheiro pode vir, do mais barato ao mais caro. */
export const TIPOS_DE_CREDITO = ['antecipar', 'giro', 'garantida', 'especial'] as const;
export type TipoDeCredito = (typeof TIPOS_DE_CREDITO)[number];
export const NOME_DO_CREDITO: Record<TipoDeCredito, string> = {
  antecipar: 'Antecipar o cartão', giro: 'Capital de giro, até 1 ano', garantida: 'Limite com garantia', especial: 'Cheque especial',
};
/** O juro por ano de cada tipo: 0,17 é 17%. O que não foi lido não está aqui. */
export type TaxasDoDinheiro = Partial<Record<TipoDeCredito, number>>;

/** Juro composto por dia, da taxa por ano. */
export const custoDoDinheiro = (centavos: number, dias: number, porAno: number): number => Math.round(centavos * ((1 + porAno) ** (dias / 365) - 1));

// ─── As propostas ──────────────────────────────────────────────────────────────────────

export type Proposta = {
  valorCentavos: number;
  vezes: number;
  /** Em milésimos de ponto por cento: 1850 é 1,85% ao mês. */
  juroMesMilesimos: number;
  /** Nulos: a proposta não disse. Zero: ela disse que não tem. */
  seguroCentavos: number | null;
  tarifaCentavos: number | null;
  impostoCentavos: number | null;
};
export type FaltaNaProposta = 'seguro' | 'tarifa' | 'imposto';

/** Quanto valem hoje `n` parcelas de 1, ao juro `i` por mês. */
const fator = (i: number, n: number): number => (i ? (1 - (1 + i) ** -n) / i : n);

export type ContaDaProposta = {
  parcelaCentavos: number;
  /** Seguro, tarifa e imposto, os que a proposta disse. */
  alemDoJuroCentavos: number;
  totalCentavos: number;
  /** O juro por ano com tudo dentro, em por cento. Nulo: o que cobram além do juro come o empréstimo inteiro. */
  porAno: number | null;
  /** O que a proposta não disse: sem isso, a conta sai menor do que é. */
  falta: FaltaNaProposta[];
};
export function contaDaProposta(p: Proposta): ContaDaProposta {
  const partes: [FaltaNaProposta, number | null][] = [['seguro', p.seguroCentavos], ['tarifa', p.tarifaCentavos], ['imposto', p.impostoCentavos]];
  const alem = partes.reduce((s, [, centavos]) => s + (centavos ?? 0), 0);
  const parcelaCentavos = Math.round(p.valorCentavos / fator(p.juroMesMilesimos / 100_000, p.vezes));
  return {
    parcelaCentavos, alemDoJuroCentavos: alem, totalCentavos: parcelaCentavos * p.vezes + alem, porAno: tudoPorAno(p.valorCentavos - alem, parcelaCentavos, p.vezes),
    falta: partes.filter(([, centavos]) => centavos === null).map(([qual]) => qual),
  };
}
/** O juro que iguala as parcelas ao que sobra na mão depois do que se paga além dele. */
function tudoPorAno(naMao: number, parcela: number, vezes: number): number | null {
  if (naMao <= 0) return null;
  let [menos, mais] = [0, 5];
  for (let i = 0; i < 100; i++) {
    const meio = (menos + mais) / 2;
    if (parcela * fator(meio, vezes) > naMao) menos = meio;
    else mais = meio;
  }
  return ((1 + menos) ** 12 - 1) * 100;
}

/** O total só se compara entre as que emprestam o mesmo valor, no mesmo número de vezes. */
export const comparaveis = (L: readonly Pick<Proposta, 'valorCentavos' | 'vezes'>[]): boolean => L.every((p) => p.valorCentavos === L[0].valorCentavos && p.vezes === L[0].vezes);
/** Da mais barata à mais cara: pelo total pago ou, quando os empréstimos são diferentes, pelo que saem por ano. */
export function propostasEmOrdem<T extends Proposta>(propostas: readonly T[]): (T & { conta: ContaDaProposta })[] {
  const peloTotal = comparaveis(propostas);
  const pesa = (c: ContaDaProposta): number => (peloTotal ? c.totalCentavos : (c.porAno ?? Infinity));
  return propostas.map((p) => ({ ...p, conta: contaDaProposta(p) })).sort((a, b) => (pesa(a.conta) === pesa(b.conta) ? 0 : pesa(a.conta) - pesa(b.conta)));
}

// ─── O Pronampe ───────────────────────────────────────────────────────────────────────

/** Lei 13.999/2020, art. 2º, § 1º: até 30% da receita bruta do ano anterior; a empresa comandada por mulher, até 50%. */
export const PARTE_DO_PRONAMPE = 30;
export const PARTE_DA_EMPRESA_DE_MULHER = 50;
/** O teto por empresa nos bancos públicos. */
export const TETO_DO_PRONAMPE = 25_000_000;
export function pronampe(faturamentoCentavos: number): { faturamentoCentavos: number; parteCentavos: number; tetoCentavos: number; ateCentavos: number } {
  const parteCentavos = Math.round((faturamentoCentavos * PARTE_DO_PRONAMPE) / 100);
  return { faturamentoCentavos, parteCentavos, tetoCentavos: TETO_DO_PRONAMPE, ateCentavos: Math.min(parteCentavos, TETO_DO_PRONAMPE) };
}
