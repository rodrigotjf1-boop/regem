import { somarDias } from '../../common/data';

// CASAR PELO VALOR (V8-7 e CN-5): a regra única de "este crédito do extrato é deste recebível", para os repasses da 99
// (`food99-repasses.service.ts`, em SQL) e para a conciliação (`conciliacao/`, em memória). O valor EXATO, o dia do crédito de 2 dias
// antes a 5 dias depois do previsto, e um par só quando os dois se escolhem. Sem tolerância de centavos: é nela que a diferença se
// esconde.

/** Os dias em volta do previsto em que o crédito ainda é dele. */
export const JANELA_DO_CASAR = { antes: 2, depois: 5 } as const;

export interface EsperadoNoExtrato {
  id: string;
  /** O dia previsto (AAAA-MM-DD). */
  dia: string;
  centavos: number;
  /** Quais créditos servem além do valor e do dia: a loja, a origem que o extrato mostra, o que a pessoa já disse que é. */
  serve?: (credito: CreditoDoExtrato) => boolean;
}

export interface CreditoDoExtrato {
  id: string;
  dia: string;
  centavos: number;
}

const distancia = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

/**
 * Os pares esperado → crédito. Em cada volta, o esperado escolhe o crédito mais perto do dia (empate: o mais cedo, depois o id) e o
 * crédito escolhe o esperado mais perto (o mesmo desempate); só vale quando os dois se escolhem. Repete com quem sobrou, até não
 * sair par novo — como as voltas de `casarPendentes`. Um crédito fica com um esperado só.
 */
export function casarPares(
  esperados: readonly EsperadoNoExtrato[],
  creditos: readonly CreditoDoExtrato[],
  janela: { antes: number; depois: number } = JANELA_DO_CASAR,
): Map<string, string> {
  const pares = new Map<string, string>();
  // Só o valor exato casa: agrupar por ele evita comparar cada esperado com cada crédito.
  const porValor = new Map<number, CreditoDoExtrato[]>();
  for (const c of creditos) porValor.set(c.centavos, [...(porValor.get(c.centavos) ?? []), c]);

  let livres = esperados.filter((e) => porValor.has(e.centavos));
  const usados = new Set<string>();
  while (livres.length) {
    const candidatos: { e: EsperadoNoExtrato; c: CreditoDoExtrato; dist: number }[] = [];
    for (const e of livres) {
      const de = somarDias(e.dia, -janela.antes);
      const ate = somarDias(e.dia, janela.depois);
      for (const c of porValor.get(e.centavos) ?? [])
        if (!usados.has(c.id) && c.dia >= de && c.dia <= ate && (!e.serve || e.serve(c))) candidatos.push({ e, c, dist: distancia(c.dia, e.dia) });
    }
    const doEsperado = new Map<string, (typeof candidatos)[number]>();
    const doCredito = new Map<string, (typeof candidatos)[number]>();
    for (const x of candidatos) {
      const a = doEsperado.get(x.e.id);
      if (!a || ordem(x.dist, x.c.dia, x.c.id, a.dist, a.c.dia, a.c.id) < 0) doEsperado.set(x.e.id, x);
      const b = doCredito.get(x.c.id);
      if (!b || ordem(x.dist, x.e.dia, x.e.id, b.dist, b.e.dia, b.e.id) < 0) doCredito.set(x.c.id, x);
    }
    const novos = [...doEsperado.values()].filter((x) => doCredito.get(x.c.id)?.e.id === x.e.id);
    if (!novos.length) break;
    for (const x of novos) {
      pares.set(x.e.id, x.c.id);
      usados.add(x.c.id);
    }
    livres = livres.filter((e) => !pares.has(e.id));
  }
  return pares;
}

function ordem(dist: number, dia: string, id: string, dist2: number, dia2: string, id2: string): number {
  if (dist !== dist2) return dist - dist2;
  if (dia !== dia2) return dia < dia2 ? -1 : 1;
  return id < id2 ? -1 : id > id2 ? 1 : 0;
}
