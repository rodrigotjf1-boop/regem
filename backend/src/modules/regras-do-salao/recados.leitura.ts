import { sql } from 'drizzle-orm';
import { emMicros, linhas, listaPg, type Executor } from './salao.comum';
import type { TipoDeRecado } from './recados.textos';

// OS RECADOS A UM COLEGA, lidos do banco (mig 663). Quem escreve é o `recados.service.ts`; o que cada um diz, `recados.textos.ts`.

export interface RecadoGuardado {
  id: string;
  numero: number;
  lojaId: string;
  tipo: TipoDeRecado;
  sobre: string;
  paraId: string;
  paraNome: string;
  texto: string;
  marca: string;
  mandadoEm: string | null;
  mandadoPor: string | null;
  vistoEm: string | null;
}
const COLUNAS = sql`r.id::text as id, r.numero, r.unidade_id::text as "lojaId", r.tipo, r.sobre, r.para_id::text as "paraId", coalesce(btrim(c.nome), '') as "paraNome", r.texto, r.marca,
  ${emMicros(sql`r.mandado_em`)} as "mandadoEm", r.mandado_por_nome as "mandadoPor", ${emMicros(sql`r.visto_em`)} as "vistoEm"`;
const daLinha = (l: Record<string, unknown>): RecadoGuardado => ({
  id: String(l.id), numero: Number(l.numero), lojaId: String(l.lojaId), tipo: l.tipo as TipoDeRecado, sobre: String(l.sobre), paraId: String(l.paraId), paraNome: String(l.paraNome), texto: String(l.texto), marca: String(l.marca),
  mandadoEm: (l.mandadoEm as string | null) ?? null, mandadoPor: (l.mandadoPor as string | null) ?? null, vistoEm: (l.vistoEm as string | null) ?? null,
});

export async function umRecado(ex: Executor, tenantId: string, id: string): Promise<RecadoGuardado | null> {
  const [l] = linhas(await ex.execute(sql`select ${COLUNAS} from salao_recado r left join colaborador c on c.id = r.para_id and c.tenant_id = r.tenant_id where r.id = ${id}::uuid and r.tenant_id = ${tenantId}::uuid`));
  return l ? daLinha(l) : null;
}
export async function recadosPelosNumeros(ex: Executor, tenantId: string, numeros: readonly number[]): Promise<RecadoGuardado[]> {
  if (!numeros.length) return [];
  return linhas(
    await ex.execute(sql`
      select ${COLUNAS} from salao_recado r left join colaborador c on c.id = r.para_id and c.tenant_id = r.tenant_id
       where r.tenant_id = ${tenantId}::uuid and r.numero = any(${`{${numeros.join(',')}}`}::int[]) order by r.numero`),
  ).map(daLinha);
}
/** Os mandados a uma pessoa desde um instante, do mais novo ao mais velho. */
export async function recadosPara(ex: Executor, tenantId: string, pessoa: string, desde: string): Promise<(RecadoGuardado & { loja: string; fuso: string | null })[]> {
  return linhas(
    await ex.execute(sql`
      select ${COLUNAS}, l.nome as loja, l.timezone as fuso from salao_recado r
        join unidade l on l.id = r.unidade_id and l.tenant_id = r.tenant_id and l.deleted_at is null
        join colaborador c on c.id = r.para_id and c.tenant_id = r.tenant_id and c.deleted_at is null
       where r.tenant_id = ${tenantId}::uuid and r.para_id = ${pessoa}::uuid and r.mandado_em >= ${desde}::timestamptz
       order by r.mandado_em desc, r.numero desc`),
  ).map((l) => ({ ...daLinha(l), loja: String(l.loja ?? ''), fuso: (l.fuso as string | null) ?? null }));
}

/** O recado que já saiu, como a tela o mostra ao lado do assunto. */
export interface RecadoDado {
  para: string;
  em: string;
  visto: boolean;
}
export interface UltimosRecados {
  /** O último mandado sobre o assunto; com `pessoa`, só o que foi para ela. */
  get(loja: string, sobre: string, pessoa?: string): RecadoDado | null;
}
export async function ultimosRecados(ex: Executor, tenantId: string, lojas: readonly string[], tipo: TipoDeRecado): Promise<UltimosRecados> {
  const achados = new Map<string, RecadoDado>();
  if (lojas.length) {
    const lidos = linhas(
      await ex.execute(sql`
        select distinct on (r.unidade_id, r.sobre, r.para_id) r.unidade_id::text as loja, r.sobre, r.para_id::text as para, coalesce(btrim(c.nome), '') as nome, ${emMicros(sql`r.mandado_em`)} as em, (r.visto_em is not null) as visto
          from salao_recado r left join colaborador c on c.id = r.para_id and c.tenant_id = r.tenant_id
         where r.tenant_id = ${tenantId}::uuid and r.unidade_id = any(${listaPg(lojas)}::uuid[]) and r.tipo = ${tipo} and r.mandado_em is not null
         order by r.unidade_id, r.sobre, r.para_id, r.mandado_em desc, r.numero desc`),
    );
    for (const l of lidos) {
      const dado: RecadoDado = { para: String(l.nome), em: String(l.em), visto: l.visto === true };
      achados.set(`${l.loja}|${l.sobre}|${l.para}`, dado);
      const deTodos = `${l.loja}|${l.sobre}|`;
      if ((achados.get(deTodos)?.em ?? '') < dado.em) achados.set(deTodos, dado);
    }
  }
  return { get: (loja, sobre, pessoa) => achados.get(`${loja}|${sobre}|${pessoa ?? ''}`) ?? null };
}
