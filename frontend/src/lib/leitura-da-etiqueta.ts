// A TENTATIVA DE LEITURA do código da etiqueta (EST-R3-04 da auditoria do Estoque, rodada 3) — fora do componente para o
// verificador (`npm run check:estoque-telas`) conferir sem navegador.
//
// A resposta da 1ª leitura se perdia e o leitor mandava o MESMO código de novo: a 2ª chamada baixava (consumido) o pote que a
// 1ª tinha acabado de abrir. Agora cada tentativa leva uma chave: repetir o envio do mesmo código (a resposta não chegou) leva a
// MESMA chave — o servidor devolve o que a 1ª fez; depois da resposta boa a tentativa acaba, e a próxima leitura (mesmo que do
// mesmo código, de propósito) leva outra chave.

export type TentativaDeLeitura = { codigo: string; chave: string };

/** A tentativa deste envio: a mesma de antes se o código é o mesmo e ela não terminou; senão, uma nova. */
export function tentativaDaLeitura(anterior: TentativaDeLeitura | null, codigo: string, novaChave: () => string): TentativaDeLeitura {
  const c = codigo.trim();
  return anterior && anterior.codigo === c ? anterior : { codigo: c, chave: novaChave() };
}

// A TENTATIVA PENDENTE QUE SOBREVIVE AO RECARREGAR (EST-R3-04 da auditoria do Estoque, rodada 4): a resposta da leitura se perdia,
// a pessoa RECARREGAVA a página e o leitor gerava outra chave — o 2º envio do mesmo código baixava (consumido) o pote que o 1º
// tinha aberto. A tentativa sem resposta fica guardada na SESSÃO desta aba (o mesmo padrão de `volta-autorizacao.ts`: não é dado
// de negócio, é só a chave de um envio que ainda não terminou), presa a QUEM lê e à LOJA; volta ao abrir a tela e só some com a
// resposta. Outra pessoa, outra loja ou mais de 30 min depois: não vale (a leitura seguinte é outra).

export const CHAVE_DA_TENTATIVA = 'regem:etiqueta:leitura-pendente';
export const VALIDADE_DA_TENTATIVA_MS = 30 * 60_000;
type Guardada = TentativaDeLeitura & { dono: string; em: number };
type Armazem = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };

/** De quem é a tentativa: a pessoa da sessão e a loja escolhida. */
export function donoDaTentativa(colaboradorId: string | null | undefined, unidadeId: string | null | undefined): string {
  return `${colaboradorId ?? ''}|${unidadeId ?? ''}`;
}

/** A tentativa pendente guardada para este dono, se ainda vale; senão `null` (e a guardada de outro dono não é apagada). */
export function tentativaGuardada(armazem: Armazem | null, dono: string, agora: number = Date.now()): TentativaDeLeitura | null {
  if (!armazem) return null;
  try {
    const g = JSON.parse(armazem.getItem(CHAVE_DA_TENTATIVA) || 'null') as Guardada | null;
    if (!g || g.dono !== dono || typeof g.codigo !== 'string' || typeof g.chave !== 'string') return null;
    if (!(agora - Number(g.em) < VALIDADE_DA_TENTATIVA_MS)) return null;
    return { codigo: g.codigo, chave: g.chave };
  } catch {
    return null;
  }
}

/** Guarda a tentativa ANTES do envio (`t`) ou apaga depois da resposta (`null`). Falha do armazém não impede a leitura. */
export function guardarTentativa(armazem: Armazem | null, dono: string, t: TentativaDeLeitura | null, agora: number = Date.now()): void {
  if (!armazem) return;
  try {
    if (t) armazem.setItem(CHAVE_DA_TENTATIVA, JSON.stringify({ ...t, dono, em: agora } satisfies Guardada));
    else armazem.removeItem(CHAVE_DA_TENTATIVA);
  } catch {
    /* sessão cheia ou bloqueada: a leitura segue sem a proteção do recarregar */
  }
}

/**
 * O dia de hoje NA LOJA da etiqueta (EST-R1-09 da auditoria do Estoque, rodada 4): o fuso cadastrado da loja (`fontes.fuso`, que
 * o servidor manda); sem ele (servidor antigo) ou inválido, o da operação. Às 23h30 de 31/12 em Manaus a gaveta abria com 01/01
 * (o dia de São Paulo) e a etiqueta saía fabricada no dia seguinte, vencendo um dia depois do certo.
 */
export function hojeNoFusoDaLoja(fuso: string | null | undefined, agora: Date = new Date()): string {
  for (const tz of [fuso, 'America/Sao_Paulo']) {
    if (!tz) continue;
    try {
      return agora.toLocaleDateString('en-CA', { timeZone: tz });
    } catch {
      /* fuso inválido: tenta o da operação */
    }
  }
  return agora.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

/** As situações da lista das vivas, na ordem das fichas da tela, com o nome que o servidor entende (`filtro`). */
export const FILTROS_DAS_ETIQUETAS = ['vencidas', 'vencem_ate_amanha', 'em_uso', 'fechadas'] as const;
export type ContagensDasEtiquetas = { todas: number; vencidas: number; vencemAteAmanha: number; emUso: number; fechadas: number };
export type PaginaDeEtiquetas = { etiquetas: unknown[]; total: number; filtrados: number; contagens: ContagensDasEtiquetas; proximo: string | null };

/**
 * A resposta da lista das vivas (EST-R4-06): com os parâmetros, o servidor manda a página, o total e as contagens; o servidor
 * antigo ignora os parâmetros e manda a lista de sempre (até 1.000) — aí a tela filtra e conta no navegador, como antes.
 */
export function paginaDasEtiquetas(r: unknown): PaginaDeEtiquetas | null {
  const p = r as Partial<PaginaDeEtiquetas> | null;
  if (!p || Array.isArray(p) || !Array.isArray(p.etiquetas) || typeof p.total !== 'number' || !p.contagens) return null;
  return {
    etiquetas: p.etiquetas,
    total: p.total,
    filtrados: typeof p.filtrados === 'number' ? p.filtrados : p.etiquetas.length,
    contagens: p.contagens,
    proximo: typeof p.proximo === 'string' && p.proximo ? p.proximo : null,
  };
}

/** Junta a página seguinte à lista já mostrada, sem repetir a etiqueta que veio nas duas (a lista mudou entre as leituras). */
export function juntarPagina<T extends { id: string }>(atual: T[], nova: T[]): T[] {
  const ja = new Set(atual.map((e) => e.id));
  return [...atual, ...nova.filter((e) => !ja.has(e.id))];
}

/** A sessão do navegador (só desta aba), ou `null` fora dele / bloqueada. */
export function sessaoDoNavegador(): Armazem | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}
