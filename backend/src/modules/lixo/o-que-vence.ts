import { diaDaSemana, somarDias } from '../perfil-cliente/calendario-regra';
import { arredondar } from '../quanto-preparar/dias-parecidos';

// O QUE VENCE ANTES DE SER USADO — só conta, sem banco (protótipo, aba "O lixo", "Vence antes de ser usado").
//
// O dia da validade é o do calendário, no relógio da loja: o lote serve até o fim desse dia. A conta anda dia a dia e usa primeiro o que vence
// primeiro, como a cozinha deve fazer; o que restar no fim do último dia do lote é o que vai sobrar. O lote que já venceu não entra: ele não se
// usa nem se doa. Sem ritmo conhecido, a resposta é "não sei", e o aviso não sai.

export const ESCOLHAS_DE_DIAS = [1, 2, 3] as const;
export const DIAS_DE_FABRICA = 2;

export type LoteVivo = { id: string; item: string; validade: string; resta: number };
export type LoteQueVence = LoteVivo & { /** Quantos dias faltam: 0 = vence hoje. */ faltam: number; /** Nulo: não se sabe em que ritmo sai. */ sobra: number | null };

/**
 * `uso`: quanto deve sair do item em cada dia, a partir de hoje (o de hoje, só o que ainda falta sair); nulo quando não se sabe.
 * Volta só o lote que vence em até `dias` e deve sobrar, ou de que não se sabe o ritmo.
 */
export function oQueVence(lotes: readonly LoteVivo[], uso: ((dia: string) => number) | null, unidade: string, hoje: string, dias: number): LoteQueVence[] {
  const ate = somarDias(hoje, dias);
  const vivos = lotes.filter((l) => l.validade >= hoje && l.validade <= ate && l.resta > 0).sort((a, b) => (a.validade < b.validade ? -1 : a.validade > b.validade ? 1 : a.id < b.id ? -1 : 1));
  const resta = new Map(vivos.map((l) => [l.id, l.resta]));
  if (uso)
    for (let d = hoje; d <= ate; d = somarDias(d, 1)) {
      let sai = Math.max(0, uso(d));
      for (const l of vivos) {
        if (l.validade < d || sai <= 0) continue;
        const daqui = Math.min(sai, resta.get(l.id)!);
        resta.set(l.id, resta.get(l.id)! - daqui);
        sai -= daqui;
      }
    }
  return vivos
    .map((l) => ({ ...l, faltam: diasAte(hoje, l.validade), sobra: uso ? arredondar(resta.get(l.id)!, unidade) : null }))
    .filter((l) => l.sobra === null || l.sobra > 0);
}
export const diasAte = (de: string, ate: string): number => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000);

// ─── O ritmo de um item ──────────────────────────────────────────────────────

export const SEMANAS_DO_RITMO = 8;
const DIAS_IGUAIS = { olha: 4, minimo: 3 } as const;
const DIAS_QUAISQUER = { olha: 28, minimo: 7 } as const;
const media = (l: readonly number[]): number => l.reduce((s, x) => s + x, 0) / l.length;

/**
 * Quanto costuma sair do item em um dia, pela venda e pelo que virou outra receita: a média dos últimos 4 dias iguais da semana ou, sem 3
 * deles, a média dos últimos 28 dias abertos. O dia aberto sem saída vale zero; o dia fechado não conta, e nele nada sai.
 */
export function ritmoDoItem(saiu: ReadonlyMap<string, number>, fechados: ReadonlySet<string>, hoje: string): ((dia: string) => number) | null {
  const primeiro = [...saiu.keys()].filter((d) => d < hoje).sort()[0];
  if (!primeiro) return null;
  const abertos: string[] = [];
  for (let d = somarDias(hoje, -1); d >= primeiro && d >= somarDias(hoje, -7 * SEMANAS_DO_RITMO); d = somarDias(d, -1)) if (!fechados.has(d)) abertos.push(d);
  const doDia = (l: readonly string[]) => media(l.map((d) => saiu.get(d) ?? 0));
  const todos = abertos.slice(0, DIAS_QUAISQUER.olha);
  const geral = todos.length >= DIAS_QUAISQUER.minimo ? doDia(todos) : null;
  const porSemana = new Map<number, number>();
  for (let s = 0; s < 7; s++) {
    const iguais = abertos.filter((d) => diaDaSemana(d) === s).slice(0, DIAS_IGUAIS.olha);
    if (iguais.length >= DIAS_IGUAIS.minimo) porSemana.set(s, doDia(iguais));
  }
  if (geral === null && !porSemana.size) return null;
  const qualquer = geral ?? media([...porSemana.values()]);
  return (dia) => (fechados.has(dia) ? 0 : (porSemana.get(diaDaSemana(dia)) ?? qualquer));
}
