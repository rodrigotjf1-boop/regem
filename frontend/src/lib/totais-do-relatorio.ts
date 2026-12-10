// Os totais do relatório planejado × produzido das Ordens, POR UNIDADE (EST-R2-24 da auditoria do Estoque, rodada 2).
//
// O servidor soma por unidade e passa cada soma para a medida da família (grama → kg, ml → litro — `totais-do-relatorio.ts` do
// backend); o que não se soma (kg × porção × unidade) vem em linhas separadas em `resumo.totais`. A tela mostra cada linha como
// está — nunca soma linhas entre si. Com a API de antes (sem `totais`, durante o deploy), o total único de sempre, sem unidade.

export type TotalDaUnidade = { unidade: string; ordens: number; planejado: number; produzido: number; quebra: number; aderencia: number | null };

const numero = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** As linhas de total do resumo; `[]` sem ordem no período. */
export function totaisDoResumo(resumo: unknown): TotalDaUnidade[] {
  const r = (resumo ?? {}) as Record<string, any>;
  if (Array.isArray(r.totais)) {
    return r.totais.map((t: any) => ({
      unidade: String(t?.unidade ?? ''),
      ordens: numero(t?.ordens),
      planejado: numero(t?.planejado),
      produzido: numero(t?.produzido),
      quebra: numero(t?.quebra),
      aderencia: t?.aderencia == null ? null : numero(t.aderencia),
    }));
  }
  if (!numero(r.ordens)) return [];
  return [
    {
      unidade: '',
      ordens: numero(r.ordens),
      planejado: numero(r.planejadoTotal),
      produzido: numero(r.produzidoTotal),
      quebra: numero(r.quebraTotal),
      aderencia: r.aderenciaMedia == null ? null : numero(r.aderenciaMedia),
    },
  ];
}
