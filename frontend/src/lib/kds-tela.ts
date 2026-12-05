// AUDITORIA DO KDS, RODADA 4 — as regras puras da TELA do KDS que saíram de dentro de `app/kds/page.tsx` (o `check:kds`
// confere caso a caso, em `scripts/check-kds-tela.mjs`).
//  • KDS-R4-07: a fila na tela pertence ao ESCOPO que a leu (estação, canal, setor, despacho, aparelho). Trocar de estação
//    com a 1ª leitura falhando (503) mantinha os cartões da anterior — o cabeçalho "Fritadeira" com o burger da Chapa.
//  • KDS-R4-10: o histórico dos avisos — a contagem e a página que o servidor manda (servidor antigo: a conta é daqui).
//  • KDS-R3-05: o "Ciente" que abre lugar numa leitura cheia de pendentes relê UMA vez depois da sequência de toques — o
//    dado nesta tela e o que chega pelo tempo real (de outra tela).
//  • KDS-R1-41 (rodada 1 do prompt único, 03/12/2026): as leituras sobrepostas da fila — compara com a última APLICADA, e a
//    troca de escopo ou de credencial é uma barreira (também para a falha que chega atrasada).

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

// ── As leituras sobrepostas da fila (KDS-R1-41, auditoria do KDS, rodada 1 de 03/12/2026) ────────────────────────────
// A tela relê a fila por vários caminhos (cada aviso do tempo real, a reconexão, a volta de 30 s, o toque). Antes, a resposta
// só valia se fosse a da ÚLTIMA leitura PEDIDA: com sempre uma leitura mais nova em voo (um aviso atrás do outro, sem falha de
// rede), as primeiras 65 respostas válidas foram descartadas e a fila antiga ficou na tela sem aviso — só a 66ª, a do fim do
// fluxo, pintou o cartão novo. Agora (V64, a mesma regra da TV de senhas — KDS-R2-08):
//  · no MESMO escopo, a resposta entra se é mais nova que a última APLICADA (a velha que chega depois de uma mais nova já
//    aplicada continua descartada);
//  · trocar de escopo (estação, canal, setor, despacho) ou de credencial (pessoa logada × token do aparelho, outro token) é
//    uma BARREIRA: nem a resposta nem a falha das leituras que já tinham saído mexem na tela — só as que saírem depois;
//  · a FALHA também passa pela régua: a de uma leitura mais velha que a lista na tela, ou de antes da barreira, não acende a
//    faixa "Não consegui ler a fila" (uma falha velha não diz nada da lista nova).

export interface ControleDaFila {
  ultima: number; // o número da leitura mais nova pedida
  aplicada: number; // o número da leitura cuja resposta está na tela
  barreira: number; // leituras até este número não valem mais (escopo ou credencial de antes)
  chave: string | null; // o escopo + a credencial da última leitura pedida
}

export function novoControleDaFila(): ControleDaFila {
  return { ultima: 0, aplicada: 0, barreira: 0, chave: null };
}

/**
 * Uma leitura da fila vai sair, para `chave` (o escopo da leitura e a credencial que ela usa): devolve o número dela. Outra
 * chave que a da leitura anterior = barreira — as leituras que já saíram deixam de valer, e as respostas e falhas delas,
 * quando chegarem, não mexem na tela.
 */
export function pedirLeituraDaFila(c: ControleDaFila, chave: string): number {
  if (c.chave !== null && c.chave !== chave) c.barreira = c.ultima;
  c.chave = chave;
  c.ultima += 1;
  return c.ultima;
}

/** As leituras que já saíram deixam de valer (bloqueio, credencial nova): só uma leitura posterior pinta a tela. */
export function invalidarLeiturasDaFila(c: ControleDaFila): void {
  c.barreira = c.ultima;
}

/**
 * A leitura `seq` voltou com uma resposta válida: pinta a tela? Sim se não ficou atrás de uma barreira e é mais nova que a
 * já aplicada — mesmo com leituras mais novas ainda em voo (a que voltar depois a substitui, se for mais nova). Marca como
 * aplicada.
 */
export function respostaDaFilaVale(c: ControleDaFila, seq: number): boolean {
  if (seq <= c.barreira || seq <= c.aplicada) return false;
  c.aplicada = seq;
  return true;
}

/**
 * A leitura `seq` falhou: a tela avisa que a fila pode estar velha? Só se a falha é de depois da barreira e de uma leitura
 * mais nova que a lista que está na tela (a falha da leitura velha, quando uma mais nova já pintou, não diz nada dela).
 */
export function falhaDaFilaVale(c: ControleDaFila, seq: number): boolean {
  return seq > c.barreira && seq > c.aplicada;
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
