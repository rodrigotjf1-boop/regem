import { sql } from 'drizzle-orm';
import { hojeISO } from '../../common/data';
import type { DrizzleDB } from '../../db/drizzle.module';
import { custoEstimadoUsd, MODELO_MAIS_CARO, usoDaSoma } from './ia.regras';

/** O que UM recurso já gastou hoje na chave de IA da empresa, em US$, pelo medidor. Sem conseguir ler, lança: quem não sabe quanto gastou não gasta mais. */
export async function gastoDeHojeUsd(db: Pick<DrizzleDB, 'execute'>, tenantId: string, recurso: string): Promise<number> {
  const r = (await db.execute(sql`
    select modelo, sum(tokens_entrada)::float8 as entrada, sum(tokens_cache_escrita)::float8 as "cacheEscrita",
           sum(tokens_cache_escrita_1h)::float8 as "cacheEscrita1h", sum(tokens_cache_leitura)::float8 as "cacheLeitura", sum(tokens_saida)::float8 as saida
      from ia_uso_dia where tenant_id = ${tenantId}::uuid and dia = ${hojeISO()}::date and recurso = ${recurso} group by modelo`)) as unknown as { rows: Record<string, unknown>[] };
  return r.rows.reduce((s, l) => {
    const uso = usoDaSoma(l as Parameters<typeof usoDaSoma>[0]);
    return s + (custoEstimadoUsd(String(l.modelo), uso) ?? custoEstimadoUsd(MODELO_MAIS_CARO, uso) ?? 0);
  }, 0);
}
