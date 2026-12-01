// AUDITORIA DO KDS, RODADA 4 — as regras puras da TELA do KDS que saíram de dentro de `app/kds/page.tsx` (o `check:kds`
// confere caso a caso, em `scripts/check-kds-tela.mjs`).
//  • KDS-R4-07: a fila na tela pertence ao ESCOPO que a leu (estação, canal, setor, despacho, aparelho). Trocar de estação
//    com a 1ª leitura falhando (503) mantinha os cartões da anterior — o cabeçalho "Fritadeira" com o burger da Chapa.
//  • KDS-R4-10: o histórico dos avisos — a contagem e a página que o servidor manda (servidor antigo: a conta é daqui).
//  • KDS-R3-05: o "Ciente" que abre lugar numa leitura cheia de pendentes relê UMA vez depois da sequência de toques — o
//    dado nesta tela e o que chega pelo tempo real (de outra tela).

/* eslint-disable @typescript-eslint/no-explicit-any */

// ── A fila e o escopo que a leu (KDS-R4-07) ──────────────────────────────────────────────────────────────────────────

/** O escopo de uma leitura da fila: o MESMO cálculo na leitura (`carregarFila`) e no desenho da tela. */
export function escopoDaFila(o: { aparelho: boolean; despacho: boolean; kds: string | null | undefined; setor: string | null | undefined; canal: string }): string {
  if (o.aparelho) return `aparelho|${o.canal}`; // o KDS físico: a estação sai do token, no servidor
  if (o.despacho && o.kds) return `despacho|${o.kds}|${o.canal}`;
  return `fila|${o.kds || '-'}|${o.setor || '-'}|${o.canal}`;
}

export type SituacaoDaFila = 'ok' | 'carregando' | 'erro';
/**
 * O que a tela desenha: a lista só se ela foi lida PARA O ESCOPO de agora. Trocou de estação/canal/setor e a 1ª leitura do
 * novo escopo ainda não voltou → "carregando"; falhou → "erro" deste escopo (nunca os cartões do anterior). No MESMO
 * escopo, a falha mantém a última lista boa (com a faixa "Não consegui ler a fila").
 */
export function filaNaTela<T>(
  lista: T[],
  escopoLido: string | null,
  escopoAtual: string,
  falha: { escopo?: string } | null,
): { lista: T[]; situacao: SituacaoDaFila } {
  if (escopoLido === escopoAtual) return { lista, situacao: 'ok' };
  return { lista: [], situacao: falha && falha.escopo === escopoAtual ? 'erro' : 'carregando' };
}

// ── O histórico dos avisos (KDS-R4-10) ───────────────────────────────────────────────────────────────────────────────

export type FiltroDoHistorico = 'todos' | 'urg' | 'sem' | 'nao';
export type ContagemDoHistorico = Record<FiltroDoHistorico, number>;
type ItemDoHistorico = { id: string; urg: boolean; semCiente: boolean; mostrado: boolean };

/** O aviso entra no filtro? (a mesma régua do servidor: `filtroDa` em `alerta-kds.service.ts`). */
export function noFiltroDoHistorico(a: ItemDoHistorico, f: FiltroDoHistorico): boolean {
  return f === 'todos' || (f === 'urg' && a.urg) || (f === 'sem' && a.semCiente) || (f === 'nao' && !a.mostrado);
}

/**
 * As contagens dos botões: as do SERVIDOR (contadas antes da página — rodada 4) quando ele manda; servidor antigo (sem
 * `contagem`), as da lista que chegou (o que valia).
 */
export function contagemDoHistorico(lista: readonly ItemDoHistorico[], resposta: { contagem?: unknown } | null | undefined): ContagemDoHistorico {
  const c = resposta?.contagem as Record<string, unknown> | undefined;
  const ok = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0;
  if (c && ok(c.todos) && ok(c.urg) && ok(c.sem) && ok(c.nao))
    return { todos: c.todos as number, urg: c.urg as number, sem: c.sem as number, nao: c.nao as number };
  return {
    todos: lista.length,
    urg: lista.filter((a) => a.urg).length,
    sem: lista.filter((a) => a.semCiente).length,
    nao: lista.filter((a) => !a.mostrado).length,
  };
}

/** A página seguinte entra no fim, sem repetir aviso (o que chegou entre as leituras pode aparecer nas duas). */
export function juntarPaginaDoHistorico<T extends { id: string }>(atual: readonly T[], nova: readonly T[]): T[] {
  const ja = new Set(atual.map((a) => a.id));
  return [...atual, ...nova.filter((a) => !ja.has(a.id))];
}

// ── A reposição dos pendentes depois do "Ciente" (KDS-R3-05) ─────────────────────────────────────────────────────────

/** Espera depois do último "Ciente" de uma sequência antes de reler os pendentes (uma leitura só por sequência). */
export const ESPERA_DA_REPOSICAO_MS = 800;

/**
 * Agenda a releitura dos pendentes depois de um "Ciente" (o desta tela ou o que veio de outra pelo tempo real): só quando a
 * última leitura veio CHEIA (pode haver mais guardados) e uma vez por sequência — cada novo "Ciente" adia a mesma releitura.
 * Devolve o temporizador novo (ou o de antes, sem nada a fazer).
 */
export function agendarReposicao<H>(
  noLimite: boolean,
  anterior: H | null,
  o: { agendar: (fn: () => void, ms: number) => H; cancelar: (h: H) => void; reler: () => void },
): H | null {
  if (!noLimite) return anterior;
  if (anterior !== null) o.cancelar(anterior);
  return o.agendar(o.reler, ESPERA_DA_REPOSICAO_MS);
}
