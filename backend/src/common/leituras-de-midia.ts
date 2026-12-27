import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../db/drizzle.module';
import { RECURSO_DA_LEITURA_DA_GUIA } from './agenda-obrigacoes';
import { hojeISO } from './data';
import { RECURSO_DO_DOCUMENTO } from './documento-por-foto';
import { RECURSO_DA_FOTO_DO_MISTER } from '../modules/mister/mister-midia.regras';
import { RECURSO_DA_LEITURA_DO_PAPEL } from '../modules/vencimentos/leitura-do-papel';

// O TETO DE LEITURAS DE MÍDIA DA EMPRESA NO DIA (Rodada 7, MIS-H-06, ERR-660): as leituras de foto e documento pela IA
// contam juntas, pelo medidor `ia_uso_dia`, em TODO caminho que lê (a conversa do Mister e as telas de Vencimentos e da agenda, V129).

/** As leituras de mídia que contam no teto do dia: a foto do Mister (e a lista lida dela), o documento, o papel de Vencimentos e a guia. */
export const RECURSOS_DE_MIDIA: readonly string[] = [RECURSO_DA_FOTO_DO_MISTER, RECURSO_DO_DOCUMENTO, RECURSO_DA_LEITURA_DO_PAPEL, RECURSO_DA_LEITURA_DA_GUIA];

/** Quantas leituras de mídia a empresa já fez hoje. Banco sem o medidor (sem a 415): 0 — os outros tetos seguem valendo. */
export async function leiturasDeMidiaHoje(db: DrizzleDB, tenantId: string): Promise<number> {
  try {
    const r: any = await db.execute(sql`
      select coalesce(sum(chamadas), 0)::int as n from ia_uso_dia
       where tenant_id = ${tenantId}::uuid and dia = ${hojeISO()}::date and recurso in (${sql.join(
         RECURSOS_DE_MIDIA.map((x) => sql`${x}`),
         sql`, `,
       )})`);
    const [l] = r?.rows ?? r ?? [];
    return Number(l?.n) || 0;
  } catch {
    return 0;
  }
}
