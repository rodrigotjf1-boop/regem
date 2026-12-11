// Os totais do relatório planejado × produzido das Ordens, POR UNIDADE (EST-R2-24 da auditoria do Estoque, rodada 2).
//
// O servidor soma por unidade e passa cada soma para a medida da família (grama → kg, ml → litro — `totais-do-relatorio.ts` do
// backend); o que não se soma (kg × porção × unidade) vem em linhas separadas em `resumo.totais`. A tela mostra cada linha como
// está — nunca soma linhas entre si. Com a API de antes (sem `totais`, durante o deploy), o total único de sempre, sem unidade.

export type TotalDaUnidade = { unidade: string; ordens: number; planejado: number; produzido: number; quebra: number; aderencia: number | null };

const numero = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// A MEDIDA PEQUENA NÃO VIRA ZERO (EST-R3-15 da auditoria do Estoque, rodada 3): o servidor soma massa em kg e volume em litro, e o
// cartão mostrava até 3 casas — 0,4 g planejados e 0,2 g feitos viravam "0 kg", "0 kg" e "50%"; 1 g e 0,5 g, "0,001 kg" nos dois.
// Agora (1) o total de massa ou de volume abaixo de 1 kg (ou 1 litro) — o maior entre o planejado e o feito — é mostrado em grama
// (ou ml), os dois na MESMA medida para comparar; e (2) nenhum número diferente de zero sai como "0": a quantidade que as 3 casas
// apagariam sai com 3 algarismos significativos. O número da API não muda — só como a tela escreve.
const MENOR_DA_FAMILIA: Record<string, string> = { kg: 'grama', litro: 'ml' };

/** O total na medida que dá para ler: kg/litro abaixo de 1 vira grama/ml (× 1000). As outras unidades ficam como estão. */
export function totalParaMostrar(t: TotalDaUnidade): TotalDaUnidade {
  const menor = MENOR_DA_FAMILIA[t.unidade];
  if (!menor) return t;
  const maior = Math.max(Math.abs(t.planejado), Math.abs(t.produzido));
  if (maior === 0 || maior >= 1) return t;
  const mil = (v: number) => Number((v * 1000).toPrecision(12)); // sem o ruído do binário (V157)
  return { ...t, unidade: menor, planejado: mil(t.planejado), produzido: mil(t.produzido), quebra: mil(t.quebra) };
}

/** A quantidade com até 3 casas; a diferente de zero que as 3 casas apagariam ("0") sai com 3 algarismos significativos. */
export function quantidadeLegivel(n: unknown): string {
  const v = Number.isFinite(Number(n)) ? Number(n) : 0;
  const curto = v.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
  if (v === 0 || !/^-?0$/.test(curto)) return curto;
  return v.toLocaleString('pt-BR', { maximumSignificantDigits: 3 });
}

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
