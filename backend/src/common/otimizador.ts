// O otimizador da escala (fase E2 de `docs/plano-escala-pela-conversa.md`): um modelo de contas — variáveis com limite, linhas
// "mínimo ≤ soma ≤ máximo" e um custo a diminuir — resolvido pelo HiGHS (`highs`, WebAssembly, licença MIT), dentro do Regem e
// sem rede. Aqui não há regra de escala: quem traduz a lei e as regras da loja é o `montador-da-escala.ts`.
//
// Resolver OCUPA a linha de execução por segundos: na API, só dentro do `montador.worker.ts`.
import type { Highs, ModelData } from 'highs';

/** Uma soma: a parte que já se sabe (`c`) e os termos `[variável, coeficiente]`. */
export type Soma = { c: number; t: [number, number][] };

type Linha = { idx: number[]; val: number[]; min: number; max: number };

/** O modelo em construção. */
export class Modelo {
  readonly custo: number[] = [];
  readonly menor: number[] = [];
  readonly maior: number[] = [];
  readonly inteiro: boolean[] = [];
  readonly linhas: Linha[] = [];

  /** Uma variável nova. Devolve o número dela. */
  variavel(custo: number, menor: number, maior: number, inteiro: boolean): number {
    this.custo.push(custo);
    this.menor.push(menor);
    this.maior.push(maior);
    this.inteiro.push(inteiro);
    return this.custo.length - 1;
  }

  /** `min ≤ soma ≤ max`. A mesma variável repetida na soma vira um termo só; a soma sem variável não vira linha. */
  linha(soma: Soma, min: number, max: number): void {
    const m = new Map<number, number>();
    for (const [v, k] of soma.t) m.set(v, (m.get(v) ?? 0) + k);
    const idx: number[] = [];
    const val: number[] = [];
    for (const [v, k] of [...m].sort((a, b) => a[0] - b[0])) {
      if (k === 0) continue;
      idx.push(v);
      val.push(k);
    }
    if (!idx.length) return;
    this.linhas.push({ idx, val, min: min - soma.c, max: max - soma.c });
  }
}

export type Solucao =
  /** `provada`: não existe melhor; falso = a melhor que se achou dentro do prazo. */
  | { situacao: 'resolvida'; valores: Float64Array; custo: number; provada: boolean }
  | { situacao: 'impossivel' }
  | { situacao: 'sem_tempo' };

let carregando: Promise<Highs> | null = null;

/** O HiGHS carregado uma vez por linha de execução (o WebAssembly tem 4 MB; quem não monta escala nunca o carrega). */
function carregar(): Promise<Highs> {
  if (!carregando) {
    // `require` dentro da função: o pacote é CommonJS (a função é o próprio `module.exports` — V14) e só entra na memória de
    // quem monta uma escala.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const abrir = require('highs') as () => Promise<Highs>;
    carregando = abrir().catch((e: unknown) => {
      carregando = null;
      throw e;
    });
  }
  return carregando;
}

/**
 * Resolve o modelo em até `prazoMs`. Os pesos do custo são inteiros: a diferença menor que 1 já prova que não há melhor.
 */
export async function resolver(m: Modelo, prazoMs: number): Promise<Solucao> {
  if (prazoMs <= 0) return { situacao: 'sem_tempo' };
  const n = m.custo.length;
  if (!n) return { situacao: 'resolvida', valores: new Float64Array(0), custo: 0, provada: true };
  const highs = await carregar();

  const starts: number[] = [0];
  const indices: number[] = [];
  const values: number[] = [];
  for (const l of m.linhas) {
    for (let i = 0; i < l.idx.length; i++) {
      indices.push(l.idx[i]);
      values.push(l.val[i]);
    }
    starts.push(indices.length);
  }
  const limite = (x: number) => (x === Infinity ? highs.infinity : x === -Infinity ? -highs.infinity : x);
  const { variableType, modelStatus } = highs.constants;
  const dados: ModelData = {
    numCols: n,
    numRows: m.linhas.length,
    colCost: m.custo,
    colLower: m.menor.map(limite),
    colUpper: m.maior.map(limite),
    rowLower: m.linhas.map((l) => limite(l.min)),
    rowUpper: m.linhas.map((l) => limite(l.max)),
    matrix: { format: 'csr', numRows: m.linhas.length, numCols: n, starts, indices, values },
    integrality: m.inteiro.map((i) => (i ? variableType.integer : variableType.continuous)),
  };
  // A memória do modelo é do WebAssembly: sem o `dispose`, ela fica presa até o fim da linha de execução.
  const modelo = highs.createModel(dados);
  try {
    modelo.options.set({
      output_flag: false,
      time_limit: prazoMs / 1000,
      mip_rel_gap: 0,
      mip_abs_gap: 0.99,
      random_seed: 1,
    });
    modelo.run();
    const st = modelo.getModelStatus();
    // Só a variável de sim ou não tem custo negativo (manter o dia que já está na escala), e ela para no 1: "sem limite ou
    // impossível" aqui é impossível.
    if (st === modelStatus.infeasible || st === modelStatus.unboundedOrInfeasible) return { situacao: 'impossivel' };
    const col = modelo.getSolution().colValue;
    const provada = st === modelStatus.optimal;
    // Fora do ótimo (o prazo acabou), só serve a solução que cumpre tudo de verdade: o vetor pode ser um rascunho.
    if (col && col.length === n && (provada || respeita(m, col))) {
      return { situacao: 'resolvida', valores: Float64Array.from(col), custo: modelo.getObjectiveValue(), provada };
    }
    return { situacao: 'sem_tempo' };
  } finally {
    modelo.dispose();
  }
}

/** A solução cumpre as linhas e os limites? */
function respeita(m: Modelo, x: ArrayLike<number>): boolean {
  const e = 1e-5;
  for (let j = 0; j < m.custo.length; j++) {
    if (x[j] < m.menor[j] - e || x[j] > m.maior[j] + e) return false;
    if (m.inteiro[j] && Math.abs(x[j] - Math.round(x[j])) > e) return false;
  }
  for (const l of m.linhas) {
    let s = 0;
    for (let i = 0; i < l.idx.length; i++) s += l.val[i] * x[l.idx[i]];
    if (s < l.min - e || s > l.max + e) return false;
  }
  return true;
}
