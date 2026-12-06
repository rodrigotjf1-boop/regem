import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { ESCOPO_DO_RESUMO } from '../integracao-api/marketing-resumo.regras';
import { CLIENTE_DO_LIAME, type MarketingDaLojaLido, type ResumoGuardado } from './mister-marketing';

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

export { semTabela as semTabelaDoMarketing };
