import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { ESCOPO_DO_RESUMO } from '../integracao-api/marketing-resumo.regras';
import { CLIENTE_DO_LIAME, type MarketingDaLojaLido, type ResumoGuardado } from './mister-marketing';
import type { MarketingParaOsAvisos } from './mister-avisos-marketing';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O SQL DO MARKETING NO MISTER (PC11b; as regras em `mister-marketing.ts`). Só leitura e só da nuvem: `marketing_resumo` (mig 541)
// e as tabelas do acesso (migs 295 e 329) não existem no servidor da loja.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => e?.code === '42P01' || e?.code === '42703' || e?.cause?.code === '42P01' || e?.cause?.code === '42703';

/** Os dois ajustes da empresa (mig 558). Sem linha salva, o padrão: o gerente NÃO vê (D-PC-43); o resumo da semana leva (D-PC-45). */
export interface AjustesDoMarketing {
  gerente: boolean;
  noResumo: boolean;
}
export const AJUSTES_DO_MARKETING_PADRAO: AjustesDoMarketing = { gerente: false, noResumo: true };

/**
 * Os ajustes "O gerente vê o marketing da loja dele" e "Marketing no resumo da semana", lidos A CADA USO (V130). Sem a 440 ou sem
 * as colunas da 558 (a migration ainda não entrou): o padrão — que não libera nada ao gerente.
 */
export async function lerAjustesDoMarketing(db: DrizzleDB, tenantId: string): Promise<AjustesDoMarketing> {
  try {
    const [l] = linhas(
      await db.execute(sql`
        select marketing_gerente as gerente, marketing_no_resumo as "noResumo"
          from mister_conversa_config where tenant_id = ${tenantId}::uuid`),
    );
    if (!l) return { ...AJUSTES_DO_MARKETING_PADRAO };
    // V15: só o booleano de verdade liga; o resto fica no padrão.
    return { gerente: l.gerente === true, noResumo: l.noResumo !== false };
  } catch (e: any) {
    if (semTabela(e)) return { ...AJUSTES_DO_MARKETING_PADRAO };
    throw e;
  }
}

/**
 * O marketing de cada loja que a pessoa consulta, pela régua de AGORA (V75/V130), em duas consultas para todas as lojas (nunca
 * uma por loja):
 *  • ligado — um acesso do Liame para a loja (ou para a empresa dela) não revogado, não vencido, a ligação dele (se houver) não
 *    revogada, a loja e a empresa vivas: a mesma régua de `lojaLigadaAoCliente`;
 *  • liberado — além disso, a ligação VIVA (o resumo só entra por ela) e a permissão `marketing.resumo.enviar` no acesso;
 *  • o resumo da semana e a atualização do dia mais novos (o período mais recente; no mesmo período, o gerado por último), só
 *    das lojas liberadas: a loja que perdeu a permissão não mostra o que ficou guardado (sai em 30 dias, D-PC-49).
 * Sem as tabelas (o banco sem a 541): lança — quem chama diz "não li", nunca "não tem".
 */
export async function lerMarketingDasLojas(db: DrizzleDB, tenantId: string, lojas: { id: string; nome: string }[]): Promise<MarketingDaLojaLido[]> {
  if (!lojas.length) return [];
  const ids = lojas.map((l) => l.id);
  const acesso = linhas(
    await db.execute(sql`
      select u.id::text as "unidadeId",
             bool_or(t.id is not null) as ligado,
             bool_or(l.id is not null and ${ESCOPO_DO_RESUMO} = any(t.escopos)) as liberado,
             max(t.criado_em) filter (where l.id is not null and ${ESCOPO_DO_RESUMO} = any(t.escopos)) as "liberadoEm"
        from unidade u
        join empresa e on e.id = u.tenant_id and e.deleted_at is null
        left join integracao_token_loja t
               on t.tenant_id = u.tenant_id and (t.unidade_id is null or t.unidade_id = u.id)
              and t.cliente = ${CLIENTE_DO_LIAME} and t.revogado_em is null and (t.expira_em is null or t.expira_em > now())
              and not exists (select 1 from integracao_ligacao x where x.id = t.id and x.revogado_em is not null)
        left join integracao_ligacao l on l.id = t.id and l.tenant_id = t.tenant_id and l.revogado_em is null
       where u.tenant_id = ${tenantId}::uuid and u.deleted_at is null and u.id = any(${sql.param(ids)}::uuid[])
       group by u.id`),
  );
  const porLoja = new Map(acesso.map((a) => [String(a.unidadeId), a]));
  const liberadas = ids.filter((id) => porLoja.get(id)?.liberado === true);
  const resumos = new Map<string, ResumoGuardado>();
  if (liberadas.length) {
    for (const r of linhas(
      await db.execute(sql`
        select distinct on (r.unidade_id, r.tipo)
               r.unidade_id::text as "unidadeId", r.tipo, to_char(r.periodo_de, 'YYYY-MM-DD') as "periodoDe",
               to_char(r.periodo_ate, 'YYYY-MM-DD') as "periodoAte", r.gerado_em as "geradoEm", r.blocos
          from marketing_resumo r
         where r.tenant_id = ${tenantId}::uuid and r.cliente = ${CLIENTE_DO_LIAME} and r.tipo in ('semana', 'dia')
           and r.unidade_id = any(${sql.param(liberadas)}::uuid[])
         order by r.unidade_id, r.tipo, r.periodo_ate desc, r.gerado_em desc`),
    )) {
      resumos.set(`${r.unidadeId}|${r.tipo}`, {
        tipo: r.tipo === 'dia' ? 'dia' : 'semana',
        periodoDe: String(r.periodoDe),
        periodoAte: String(r.periodoAte),
        geradoEm: r.geradoEm instanceof Date ? r.geradoEm : new Date(r.geradoEm),
        blocos: r.blocos && typeof r.blocos === 'object' ? r.blocos : {},
      });
    }
  }
  // A ordem das lojas é a do escopo (pelo nome); a loja apagada agora não aparece (a régua da loja viva).
  return lojas
    .filter((l) => porLoja.has(l.id))
    .map((l) => {
      const a = porLoja.get(l.id);
      const liberado = a?.liberado === true;
      return {
        unidadeId: l.id,
        loja: l.nome,
        ligado: a?.ligado === true,
        liberado,
        liberadoEm: liberado && a?.liberadoEm ? new Date(a.liberadoEm) : null,
        semana: liberado ? (resumos.get(`${l.id}|semana`) ?? null) : null,
        dia: liberado ? (resumos.get(`${l.id}|dia`) ?? null) : null,
      };
    });
}

/** No máximo tantos avisos abertos do Liame por loja numa volta (o bloco I do resumo leva até 20 — o mesmo teto). */
export const AVISOS_DO_LIAME_POR_LOJA = 20;

const iso = (col: string) => sql.raw(`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);
const data = (v: unknown): Date | null => {
  if (!v) return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * PC11c — o que os avisos do marketing precisam, de TODAS as empresas (ou só das pedidas, nos testes), em duas consultas:
 *  • as lojas LIBERADAS agora (a régua de `lerMarketingDasLojas`, V130: o acesso do Liame não revogado e não vencido, a ligação
 *    VIVA, a permissão `marketing.resumo.enviar`, a loja e a empresa vivas), com a liberação mais nova do acesso DA LOJA e o resumo
 *    (semana ou dia) mais novo pela hora em que o Liame o gerou — para "o Liame parou de mandar o resumo";
 *  • os avisos que o Liame mandou e estão ABERTOS (`tipo = 'aviso'`, `situacao_aviso = 'aberto'`) dessas lojas, os mais novos
 *    primeiro, até `AVISOS_DO_LIAME_POR_LOJA` por loja.
 * Parte das lojas liberadas (o índice `ix_marketing_resumo_loja`): `situacao_aviso` não tem índice. Sem as tabelas: lança — a volta
 * dos avisos diz "não li" e mantém o que está aberto.
 */
export async function lerMarketingParaAvisos(db: DrizzleDB, soEmpresas?: string[]): Promise<MarketingParaOsAvisos> {
  const so = soEmpresas?.length ? sql`and t.tenant_id = any(${sql.param(soEmpresas)}::uuid[])` : sql``;
  const lib = sql`
    select u.tenant_id, u.id as unidade_id, u.nome as loja, u.timezone as fuso,
           bool_or(t.unidade_id = u.id) as da_loja,
           max(t.criado_em) filter (where t.unidade_id = u.id) as liberado_em
      from integracao_token_loja t
      join integracao_ligacao l on l.id = t.id and l.tenant_id = t.tenant_id and l.revogado_em is null
      join empresa e on e.id = t.tenant_id and e.deleted_at is null
      join unidade u on u.tenant_id = t.tenant_id and u.deleted_at is null and (t.unidade_id is null or t.unidade_id = u.id)
     where t.cliente = ${CLIENTE_DO_LIAME} and t.revogado_em is null and (t.expira_em is null or t.expira_em > now())
       and ${ESCOPO_DO_RESUMO} = any(t.escopos) ${so}
     group by u.tenant_id, u.id, u.nome, u.timezone`;
  const lojas = linhas(
    await db.execute(sql`
      with lib as (${lib}),
      ult as (
        select r.tenant_id, r.unidade_id, max(r.gerado_em) as ultimo
          from marketing_resumo r
          join lib on lib.tenant_id = r.tenant_id and lib.unidade_id = r.unidade_id
         where r.cliente = ${CLIENTE_DO_LIAME} and r.tipo in ('semana', 'dia')
         group by r.tenant_id, r.unidade_id)
      select lib.tenant_id::text as "tenantId", lib.unidade_id::text as "unidadeId", lib.loja, lib.da_loja as "daLoja",
             ${iso('lib.liberado_em')} as "liberadoEm", ${iso('ult.ultimo')} as "ultimoResumo"
        from lib
        left join ult on ult.tenant_id = lib.tenant_id and ult.unidade_id = lib.unidade_id`),
  );
  if (!lojas.length) return { lojas: [], avisos: [] };
  const avisos = linhas(
    await db.execute(sql`
      with lib as (${lib})
      select x."tenantId", x."unidadeId", x.loja, x.fuso, x.referencia, x."geradoEm", x.aviso, x.total
        from (select r.tenant_id::text as "tenantId", r.unidade_id::text as "unidadeId", lib.loja, lib.fuso, r.referencia,
                     ${iso('r.gerado_em')} as "geradoEm", r.blocos -> 'aviso' as aviso,
                     count(*) over (partition by r.tenant_id, r.unidade_id)::int as total,
                     row_number() over (partition by r.tenant_id, r.unidade_id order by r.gerado_em desc, r.referencia collate "C") as n
                from lib
                join marketing_resumo r on r.tenant_id = lib.tenant_id and r.unidade_id = lib.unidade_id
               where r.cliente = ${CLIENTE_DO_LIAME} and r.tipo = 'aviso' and r.situacao_aviso = 'aberto') x
       where x.n <= ${AVISOS_DO_LIAME_POR_LOJA}`),
  );
  return {
    lojas: lojas.map((l) => ({
      tenantId: String(l.tenantId),
      unidadeId: String(l.unidadeId),
      loja: String(l.loja ?? ''),
      daLoja: l.daLoja === true,
      liberadoEm: data(l.liberadoEm),
      ultimoResumo: data(l.ultimoResumo),
    })),
    avisos: avisos
      .filter((a) => a.aviso && typeof a.aviso === 'object')
      .map((a) => ({
        tenantId: String(a.tenantId),
        unidadeId: String(a.unidadeId),
        loja: String(a.loja ?? ''),
        referencia: String(a.referencia),
        geradoEm: data(a.geradoEm) ?? new Date(0),
        aviso: a.aviso as Record<string, unknown>,
        // AG0, B4: o fuso da loja — o último dia do plano e as 9h do aviso são os da loja.
        fuso: typeof a.fuso === 'string' && a.fuso ? a.fuso : null,
      })),
    // A loja com mais avisos abertos do que o teto: o que ficou de fora da leitura NÃO sumiu — a volta o mantém (nunca um
    // "Resolvido" falso, V37/V153).
    lojasNoTeto: [...new Set(avisos.filter((a) => Number(a.total) > AVISOS_DO_LIAME_POR_LOJA).map((a) => `${a.tenantId}|${a.unidadeId}`))],
  };
}

export { semTabela as semTabelaDoMarketing };
