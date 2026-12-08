import { chaveUnidade, fatorParaEstoque, porcaoNoRendimento, unidadesDoProduto, type Conversao } from './conversao-unidade';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ORDEM DE PRODUÇÃO — as regras que a gaveta "Nova ordem" e o "Concluir" usam (auditoria do Estoque, PDF R1, frente E).
//
// EST-R1-82 — A UNIDADE DA ORDEM ENTRA NA CONTA. A gaveta deixava escolher QUALQUER unidade e o servidor tratava a quantidade como
// porções: a ficha que rende 1 kg com porção de 100 g, na ordem de "1 kg", dizia 1 kg produzido e movimentava 0,1 kg. Agora:
//  • a gaveta só oferece as unidades que entram na conta desta ficha (`unidadesDaOrdem`): "porção" (se a ficha tem porção), a
//    unidade em que ela rende e as que se convertem nela (kg ↔ grama, litro ↔ ml, as conversões do rendimento);
//  • a conta (`quantidadeNoRendimento`) é a MESMA do servidor (`backend/src/modules/ordem-producao/quantidade-da-ordem.ts`) —
//    `scripts/check-ordem-de-producao.mjs` roda os mesmos casos nos dois arquivos e falha se as respostas diferirem.
//
// EST-R1-99 — "LANÇAR DEPOIS" SÓ DO QUE AINDA ESTÁ A FAZER. A ordem já em pendência crítica voltava a "aguardando lançamento" sem
// desfecho nenhum; o servidor agora recusa (409) e a tela nem oferece (`podeLancarDepois`).

/** O que a conta precisa da ficha: a unidade e o tamanho do rendimento, as conversões dele e a porção. */
export type FichaDaOrdem = {
  rendeEm: string;
  conversoes: Conversao[];
  rendimento: number;
  porcaoTamanho?: unknown;
  porcaoUnidade?: unknown;
};

export type QuantidadeNoRendimento =
  | { quantidade: number; como: 'porcao' | 'medida' | 'fichas' }
  | { erro: 'porcao_sem_conversao' | 'unidade_sem_conversao' };

/** 12 algarismos significativos: tira o ruído do binário (0,1 × 3 = 0,30000000000000004) — V157. */
const limpa = (x: number) => Number(x.toPrecision(12));

/** A quantidade da ordem na unidade do rendimento da ficha — a MESMA regra do servidor (ver o topo). */
export function quantidadeNoRendimento(quantidade: number, unidadeDaOrdem: unknown, ficha: FichaDaOrdem): QuantidadeNoRendimento {
  const porcao = porcaoNoRendimento(ficha.porcaoTamanho, ficha.porcaoUnidade, ficha.rendeEm, ficha.conversoes);
  if (porcao == null) return { erro: 'porcao_sem_conversao' };
  const u = chaveUnidade(unidadeDaOrdem) || 'unidade';
  if (u === 'porcao' && porcao > 0) return { quantidade: limpa(quantidade * porcao), como: 'porcao' };
  const fator = fatorParaEstoque(u, ficha.rendeEm, ficha.conversoes);
  if (fator != null) return { quantidade: limpa(quantidade * fator), como: 'medida' };
  if (u === 'unidade' || u === 'porcao') {
    if (porcao > 0) return { quantidade: limpa(quantidade * porcao), como: 'porcao' };
    const rend = Number(ficha.rendimento) || 0;
    return { quantidade: limpa(rend > 0 ? quantidade * rend : quantidade), como: 'fichas' };
  }
  return { erro: 'unidade_sem_conversao' };
}

// ─── Só da tela (o servidor não tem: não entra na comparação com o servidor) ───

/** A ficha como a lista de fichas devolve → o que a conta precisa (sem unidade de rendimento, a ficha rende em porções). */
export function fichaDaOrdem(ficha: any): FichaDaOrdem {
  return {
    rendeEm: String(ficha?.rendimentoUnidade ?? '').trim() || 'porção',
    conversoes: Array.isArray(ficha?.conversoes) ? ficha.conversoes : [],
    rendimento: Number(ficha?.rendimento) > 0 ? Number(ficha.rendimento) : 1,
    porcaoTamanho: ficha?.porcaoTamanho,
    porcaoUnidade: ficha?.porcaoUnidade,
  };
}

/**
 * As unidades que a gaveta oferece para a ficha, na ordem: "porção" (se a ficha tem porção), a unidade em que ela rende e as que
 * se convertem nela. Só as que entram na conta (EST-R1-82): "kg" numa ficha que rende em porções sem conversão não aparece.
 * Vazia = a porção da ficha não se converte no rendimento (o servidor recusa a ordem).
 */
export function unidadesDaOrdem(ficha: FichaDaOrdem): string[] {
  const porcao = porcaoNoRendimento(ficha.porcaoTamanho, ficha.porcaoUnidade, ficha.rendeEm, ficha.conversoes);
  if (porcao == null) return [];
  const nomes = [...(porcao > 0 ? ['porção'] : []), ...unidadesDoProduto(ficha.rendeEm, ficha.conversoes).map((u) => u.unidade)];
  const vistas = new Set<string>();
  return nomes.filter((n) => {
    const k = chaveUnidade(n);
    if (!k || vistas.has(k)) return false;
    vistas.add(k);
    return 'quantidade' in quantidadeNoRendimento(1, n, ficha);
  });
}

/** A unidade que a gaveta deixa escolhida: a atual, se ainda serve para a ficha; senão a primeira da lista (ou vazia). */
export function unidadeDaOrdemParaFicha(atual: string, ficha: FichaDaOrdem): string {
  const lista = unidadesDaOrdem(ficha);
  return lista.find((u) => chaveUnidade(u) === chaveUnidade(atual)) ?? lista[0] ?? '';
}

/** De onde "Lançar depois" vale (EST-R1-99): só do que ainda está a fazer ou em produção — a mesma lista do servidor. */
export const LANCAM_DEPOIS = ['planejada', 'liberada', 'em_producao'];
export const podeLancarDepois = (o: { status?: string } | null | undefined): boolean => LANCAM_DEPOIS.includes(String(o?.status ?? ''));
