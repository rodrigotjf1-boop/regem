import type { ContaDoItem } from './conta-do-preparo';
import { MINIMO_DE_DIAS } from './dias-parecidos';
import { linhaDoPreparo, oQueTem, type AoVivo } from './lista-do-preparo';
import { folgaDoItem, horaDe, quantoFazer } from './quanto-fazer';

// "VAI ACABAR ÀS 21:40" (QP4) — só conta, sem banco. A hora sai do ritmo que ESTA loja teve nos dias parecidos: que parte dos pedidos do dia já
// tinha chegado até cada hora. Se até agora saíram 12 kg e sobram 4, o que sobra acaba na hora em que a parte do dia crescer um terço.
//
// Sem três dias parecidos, sem saber quanto tem pronto, ou com uma ordem a caminho, não há hora: nenhuma é inventada.

const PASSO_MIN = 5;
const PASSOS = 1440 / PASSO_MIN;
/** O dia de trabalho vira às 6h da manhã: a posição 0. */
const VIRADA_MIN = 6 * 60;
/** Antes de um quinto dos pedidos do dia, o que já saiu ainda não diz o ritmo de hoje. */
export const MENOR_PARTE_DO_DIA = 0.2;
/** O que dura até quase o último pedido não acaba cedo. */
const QUASE_TUDO = 0.95;
/** Mais longe que isso, a hora ainda muda muito. */
export const ATE_ONDE_SE_VE_MIN = 180;

export type RitmoLido = (ate: string) => ReadonlyMap<string, { ate: number; total: number }>;
/** De cada dia, a parte dos pedidos que já tinha chegado em cada passo de 5 minutos. */
export type RitmoDosDias = ReadonlyMap<string, readonly number[]>;

const horaDaPosicao = (min: number): string => horaDe((min + VIRADA_MIN) % 1440);

/** O dia sem nenhum pedido não tem ritmo. */
export function ritmoDosDias(lido: RitmoLido): RitmoDosDias {
  const r = new Map<string, number[]>();
  for (let k = 0; k <= PASSOS; k++) {
    // A posição 1440 é o dia inteiro, e a hora dela seria a 0 de novo.
    const ate = k === PASSOS ? null : lido(horaDaPosicao(k * PASSO_MIN));
    for (const [dia, { ate: n, total }] of ate ?? lido(horaDaPosicao(0))) {
      if (total <= 0) continue;
      if (!r.has(dia)) r.set(dia, []);
      r.get(dia)![k] = ate ? n / total : 1;
    }
  }
  return r;
}

/** Os dias que servem para este item: os parecidos que entram na conta. O que acabou cedo teve os mesmos pedidos, e serve. */
export const diasQueServem = (i: Pick<ContaDoItem, 'parecidos'>): string[] => i.parecidos.filter((p) => !p.fora || p.fora.tipo === 'acabou').map((p) => p.dia);

/**
 * Vale a pena ler o ritmo? Só com o item que tem saldo conhecido, já saiu hoje e não espera ordem nenhuma. O que alguém mandou não preparar mais
 * até um lote acabar fica fora: acabar é o que essa pessoa quer.
 */
export function podeAcabar(i: ContaDoItem, v: AoVivo): boolean {
  if (v.lixo?.lotes.has(i.id)) return false;
  const p = oQueTem(i, v);
  return p.tem !== null && p.tem > 0 && p.saiuHoje > 0 && p.aCaminho <= 0 && diasQueServem(i).length >= MINIMO_DE_DIAS;
}

export type VaiAcabar = {
  /** HH:MM no relógio da loja. */
  acabaAs: string;
  emMin: number;
  tem: number;
  porHora: number;
  /** Quanto fazer para chegar ao fim do dia; nulo no item em que a lista não oferece a ordem. */
  fazer: number | null;
  prontoAs: string | null;
  /** As ordens de hoje que já entregaram: o pedido de mais uma diz quantas viu. */
  vistas: number;
};

/** `posicao`: os minutos desde a virada do dia. */
export function vaiAcabar(i: ContaDoItem, v: AoVivo, ritmo: RitmoDosDias, posicao: number): VaiAcabar | null {
  if (!podeAcabar(i, v)) return null;
  const pronto = oQueTem(i, v);
  const [tem, saiu] = [pronto.tem!, pronto.saiuHoje];
  const dias = diasQueServem(i).flatMap((d) => (ritmo.has(d) ? [ritmo.get(d)!] : []));
  if (dias.length < MINIMO_DE_DIAS) return null;
  const parte = (k: number): number => dias.reduce((s, d) => s + (d[Math.min(k, PASSOS)] ?? 0), 0) / dias.length;
  const agora = Math.floor(posicao / PASSO_MIN);
  const jaFoi = parte(agora);
  if (jaFoi < MENOR_PARTE_DO_DIA) return null;
  const precisa = jaFoi * (1 + tem / saiu);
  if (precisa >= QUASE_TUDO) return null;
  let k = agora + 1;
  // A folga é a do ponto flutuante: 0,4 × 1,5 passa de 0,6 por um fio, e a hora iria 5 minutos adiante (V157).
  while (k < PASSOS && parte(k) < precisa - 1e-9) k++;
  const emMin = k * PASSO_MIN - posicao;
  if (emMin <= 0 || emMin > ATE_ONDE_SE_VE_MIN) return null;

  const linha = linhaDoPreparo(i, v);
  const oferece = i.conta === 'oferece' && i.passo !== null;
  const pct = folgaDoItem(v.ajuste.folga, v.dito.get(i.id)?.folga ?? null, i.folgaDeFabrica);
  const fazer = oferece ? quantoFazer(saiu / jaFoi, pct, pronto, i.passo!).quantidade : 0;
  const demora = fazer > 0 && i.tempo ? i.tempo.base + i.tempo.cada * fazer : null;
  return {
    acabaAs: horaDaPosicao(k * PASSO_MIN), emMin, tem, porHora: (tem * 60) / emMin, fazer: fazer > 0 ? fazer : null,
    prontoAs: demora === null ? null : horaDaPosicao(Math.ceil((posicao + demora) / PASSO_MIN) * PASSO_MIN), vistas: linha.ordem?.quantas ?? 0,
  };
}
