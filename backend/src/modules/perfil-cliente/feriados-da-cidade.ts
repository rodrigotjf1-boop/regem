import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { ocorrencias, somarDias } from './calendario-regra';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS FERIADOS DA CIDADE de cada loja, para as contas que dependem deles: o 5º dia útil do salário e as parcelas do 13º. Uma leitura só,
// para o calendário da loja e para a agenda de obrigações darem a MESMA data. Dois cadastros dizem o que é feriado na cidade:
// Escalas › Feriado / evento (`dia_especial`) e o calendário de eventos (`evento_loja`, feriado municipal; só da nuvem, mig 461).

/** Os feriados de uma loja, em ordem. Sem loja (a empresa toda), só os que valem em todas: o feriado de uma cidade não adia a outra. */
export type FeriadosDaCidade = (lojaId: string | null) => string[];

type Lido = { loja: string | null; de: string; ate: string; repete: string };

/** Entre `de` e `ate`. A empresa de uma loja só não separa: o feriado dela é o de todas. */
export async function feriadosDaCidade(ex: Pick<DrizzleDB, 'execute'>, tenantId: string, de: string, ate: string): Promise<FeriadosDaCidade> {
  const r: any = await ex.execute(sql`
    with lojas as (select count(*)::int as n from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null)
    select case when l.n > 1 then x.unidade_id::text end as loja, to_char(x.data, 'YYYY-MM-DD') as de,
           to_char(coalesce(x.data_fim, x.data), 'YYYY-MM-DD') as ate, 'nao' as repete
      from dia_especial x cross join lojas l
     where x.tenant_id = ${tenantId}::uuid and x.tipo = 'feriado' and x.deleted_at is null and x.colaborador_id is null
       and x.data <= ${ate}::date and coalesce(x.data_fim, x.data) >= ${de}::date
    union all
    select case when l.n > 1 then x.unidade_id::text end, to_char(x.dia, 'YYYY-MM-DD'), to_char(x.dia, 'YYYY-MM-DD'), x.repete
      from evento_loja x cross join lojas l
     where x.tenant_id = ${tenantId}::uuid and x.tipo = 'feriado_municipal' and x.excluido_em is null
       and x.dia <= ${ate}::date and (x.repete <> 'nao' or x.dia >= ${de}::date)`);
  const porLoja = new Map<string | null, Set<string>>();
  for (const x of (r?.rows ?? r ?? []) as Lido[]) {
    const dias = porLoja.get(x.loja) ?? new Set<string>();
    if (x.repete !== 'nao') ocorrencias(x.de, x.repete, de, ate).forEach((d) => dias.add(d));
    else for (let d = x.de > de ? x.de : de; d <= x.ate && d <= ate; d = somarDias(d, 1)) dias.add(d);
    porLoja.set(x.loja, dias);
  }
  return (lojaId) => [...new Set([...(porLoja.get(null) ?? []), ...((lojaId && porLoja.get(lojaId)) || [])])].sort();
}
