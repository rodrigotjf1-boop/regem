import { sql } from 'drizzle-orm';
import { linhas, uuids, type Executor } from './lucro.comum';
import { naOrdem, type MudouNaLoja } from './tela-do-lucro';

// O QUE O REGEM GUARDOU SOBRE OS PRATOS (mig 645): o "Deixar assim" de cada um e o custo que mudou numa nota.

/** Prato → o dia em que ele volta a pedir. */
export async function lerAdiados(ex: Executor, tenantId: string, hoje: string): Promise<Map<string, string>> {
  const r = await ex.execute(sql`select prato, ate::text as ate from lucro_adiado where tenant_id = ${tenantId}::uuid and ate > ${hoje}::date`);
  return new Map(linhas(r).map((l) => [l.prato, l.ate]));
}

export type MudouGuardado = MudouNaLoja & { id: string; prato: string };

/** Os custos que mudaram nestas lojas desde um dia, do mais novo ao mais antigo. */
export async function lerCustosQueMudaram(ex: Executor, tenantId: string, lojaIds: readonly string[], desde: string): Promise<MudouGuardado[]> {
  if (!lojaIds.length) return [];
  const r = await ex.execute(sql`
    select m.id::text as id, m.unidade_id::text as loja, m.prato, m.dia::text as dia, m.canal, m.de_centavos as de, m.para_centavos as para, m.causas, to_jsonb(m.perde_em) as perde_em
      from lucro_custo_mudou m
     where m.tenant_id = ${tenantId}::uuid and m.unidade_id in (${uuids(lojaIds)}) and m.dia >= ${desde}::date
     order by m.criado_em desc, m.id`);
  return linhas(r).map((l) => ({ id: l.id, lojaId: l.loja, prato: l.prato, dia: l.dia, canal: l.canal, de: l.de, para: l.para, causas: l.causas ?? [], perdeEm: naOrdem(l.perde_em ?? []) }));
}

/** As de cada prato, na ordem em que vieram: da mais nova à mais antiga. */
export function porPrato(mudaram: readonly MudouGuardado[]): Map<string, MudouGuardado[]> {
  const de = new Map<string, MudouGuardado[]>();
  for (const m of mudaram)
    if (de.has(m.prato)) de.get(m.prato)!.push(m);
    else de.set(m.prato, [m]);
  return de;
}
