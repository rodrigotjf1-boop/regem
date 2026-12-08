// CANCELAMENTOS DE ITENS — a lista em páginas do servidor (REL-R1-19 da auditoria de Relatórios, 07/12/2026). Sem React, para o
// `check:relatorios-periodo` conferir; quem usa é `app/vendas/remocoes/page.tsx`.
//
// Antes a rota devolvia as 300 retiradas mais recentes do período e a tela buscava, contava e exportava SÓ essas: a 301ª não
// aparecia na busca, o total dizia 300 e o CSV saía sem as outras. Agora a busca, a situação e quem retirou vão ao SERVIDOR (antes
// do teto), que devolve o total, as contagens, a lista de quem retirou e onde a próxima página começa (o cursor `instante|id`, que
// não repete nem pula com dois instantes iguais). O servidor da loja de versão anterior ignora os parâmetros e manda a lista de
// sempre — aí a tela filtra e conta no navegador, como antes.

/** As situações das fichas, na ordem da tela, com o nome que o servidor entende (`situacao`). */
export const SITUACOES_DAS_RETIRADAS = ['sem_justificativa', 'com_justificativa'] as const;
/** "Quem retirou" = ninguém identificado (a retirada sem pessoa cadastrada): o valor que o servidor entende. */
export const SEM_OPERADOR = 'sem';
/** Quantas linhas cada leitura da tela traz; o CSV lê de mil em mil (o máximo do servidor). */
export const RETIRADAS_POR_VEZ = 100;
export const RETIRADAS_POR_VEZ_NO_CSV = 1000;
/** O teto da busca no servidor (`backend/src/modules/vendas/consulta-das-retiradas.ts`). */
export const BUSCA_MAX_DAS_RETIRADAS = 80;
/** O teto do CSV: 50 páginas de mil. Passando disso o arquivo sai com as primeiras e a tela avisa. */
export const TETO_DO_CSV = 50_000;

export type Retirada = { id: string; data: string; atorId?: string | null; ator: string; descricao: string; justificativa: string };
export type ContagensDasRetiradas = { todas: number; semJustificativa: number; comJustificativa: number };
export type PaginaDasRetiradas = {
  itens: Retirada[];
  /** As retiradas do período e da loja, sem filtro. */
  total: number;
  /** As que passam na busca, em quem retirou e na situação. */
  filtrados: number;
  contagens: ContagensDasRetiradas;
  /** Quem retirou no período (id e nome; `sem` = ninguém identificado). */
  operadores: { id: string; nome: string }[];
  /** Onde a próxima página começa; null = acabou. */
  proxima: string | null;
};
export type ConsultaDasRetiradas = { busca?: string; situacao?: string; operador?: string; apos?: string; limite?: number };

/** A resposta da rota: a página do servidor novo, ou `null` quando o servidor antigo mandou a lista de sempre (um array). */
export function paginaDasRetiradas(r: unknown): PaginaDasRetiradas | null {
  const p = r as Partial<PaginaDasRetiradas> | null;
  if (!p || Array.isArray(p) || !Array.isArray(p.itens) || typeof p.total !== 'number' || !p.contagens) return null;
  return {
    itens: p.itens,
    total: p.total,
    filtrados: typeof p.filtrados === 'number' ? p.filtrados : p.itens.length,
    contagens: p.contagens,
    operadores: Array.isArray(p.operadores) ? p.operadores : [],
    proxima: typeof p.proxima === 'string' && p.proxima ? p.proxima : null,
  };
}

/** Os parâmetros da consulta: só o que tem valor (o servidor recusa com 400 o que não entende). */
export function parametrosDasRetiradas(c: ConsultaDasRetiradas): Record<string, string> {
  const q: Record<string, string> = {};
  // O servidor aceita até 80 letras na busca (mais que isso é 400): a tela corta antes de mandar.
  const busca = (c.busca ?? '').trim().slice(0, BUSCA_MAX_DAS_RETIRADAS).trim();
  if (busca) q.busca = busca;
  if (c.situacao) q.situacao = c.situacao;
  if (c.operador) q.operador = c.operador;
  if (c.apos) q.apos = c.apos;
  q.limite = String(c.limite ?? RETIRADAS_POR_VEZ);
  return q;
}

/**
 * As opções de "Quem retirou" (o valor é o id — duas pessoas com o mesmo nome são duas opções): o nome repetido ganha o número
 * da ordem ("Ana (1)", "Ana (2)") e a retirada sem pessoa identificada vira "Sem identificação".
 */
export function opcoesDeQuemRetirou(operadores: readonly { id: string; nome: string }[]): { v: string; rotulo: string }[] {
  const vezes = new Map<string, number>();
  for (const o of operadores) vezes.set(o.nome, (vezes.get(o.nome) ?? 0) + 1);
  const ordem = new Map<string, number>();
  return operadores.map((o) => {
    if (o.id === SEM_OPERADOR) return { v: o.id, rotulo: 'Sem identificação' };
    if ((vezes.get(o.nome) ?? 0) < 2) return { v: o.id, rotulo: o.nome };
    const n = (ordem.get(o.nome) ?? 0) + 1;
    ordem.set(o.nome, n);
    return { v: o.id, rotulo: `${o.nome} (${n})` };
  });
}

/** Junta a página seguinte à lista já mostrada, sem repetir a retirada que veio nas duas. */
export function juntarRetiradas<T extends { id: string }>(atual: readonly T[], nova: readonly T[]): T[] {
  const ja = new Set(atual.map((e) => e.id));
  return [...atual, ...nova.filter((e) => !ja.has(e.id))];
}

/**
 * TODAS as páginas com os mesmos filtros da tela, para o CSV (o arquivo não pode sair com só o que está na tela). `ler(apos)` lê
 * uma página a partir do cursor. Para no fim da lista, no teto (`completo: false`, a tela avisa) ou se o servidor devolver o mesmo
 * cursor (defesa contra laço). Servidor antigo (a resposta é a lista de sempre) → `null`: a tela exporta o que tem.
 */
export async function lerTodasAsRetiradas(
  ler: (apos: string | null) => Promise<unknown>,
  teto: number = TETO_DO_CSV,
): Promise<{ itens: Retirada[]; filtrados: number; completo: boolean } | null> {
  let itens: Retirada[] = [];
  let apos: string | null = null;
  let filtrados = 0;
  for (;;) {
    const p = paginaDasRetiradas(await ler(apos));
    if (!p) return apos === null ? null : { itens, filtrados, completo: false };
    filtrados = p.filtrados;
    itens = juntarRetiradas(itens, p.itens);
    if (itens.length >= teto) return { itens: itens.slice(0, teto), filtrados, completo: false };
    if (!p.proxima) return { itens, filtrados, completo: true };
    if (p.proxima === apos) return { itens, filtrados, completo: false };
    apos = p.proxima;
  }
}
