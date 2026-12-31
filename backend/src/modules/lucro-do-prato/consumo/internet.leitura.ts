import { sql } from 'drizzle-orm';
import { noPeriodoDeDias, FUSO_SQL } from '../../../common/fuso-sql';
import { linhas, listaPg, sqlInstante, type Executor } from '../lucro.comum';
import type { ContratoLido, QuedaLida } from './tela-do-consumo';

// A INTERNET DE CADA LOJA NO BANCO (LP4, mig 659): o contrato que a pessoa disse e as vezes em que o servidor da loja ficou sem falar com a nuvem.
// Só leitura.

/** As quedas que começaram entre os dois dias (inclusive), da mais antiga à mais nova, cada uma com o mês dela na hora da operação. E as abertas. */
export async function lerQuedasDaInternet(ex: Executor, tenantId: string, lojas: readonly string[], de: string, ate: string): Promise<(QuedaLida & { mes: string })[]> {
  if (!lojas.length) return [];
  return linhas(
    await ex.execute(sql`
      select q.id::text as id, q.unidade_id::text as loja, ${sqlInstante(sql`q.caiu_em`)} as caiu, ${sqlInstante(sql`q.voltou_em`)} as voltou, q.conclusao,
             to_char(q.caiu_em at time zone ${FUSO_SQL}, 'YYYY-MM') as mes
        from lucro_internet_queda q
       where q.tenant_id = ${tenantId}::uuid and q.unidade_id = any(${listaPg(lojas)}::uuid[]) and ${noPeriodoDeDias(sql`q.caiu_em`, de, ate)}
       order by q.unidade_id, q.caiu_em, q.id`),
  ).map((l) => ({ id: l.id, unidadeId: l.loja, caiuEm: l.caiu, voltouEm: l.voltou ?? null, conclusao: l.conclusao ?? null, mes: l.mes }));
}

/** O contrato da internet de cada loja, para quem o presidente é. */
export async function lerContratos(ex: Executor, tenantId: string, lojas: readonly string[], travar = false): Promise<ContratoLido[]> {
  if (!lojas.length) return [];
  return linhas(
    await ex.execute(sql`
      select i.unidade_id::text as loja, i.mensal_centavos, i.fidelidade_ate::text as ate, i.versao, i.quem_nome
        from lucro_internet i
       where i.tenant_id = ${tenantId}::uuid and i.unidade_id = any(${listaPg(lojas)}::uuid[]) ${travar ? sql`for update` : sql``}`),
  ).map((l) => ({ unidadeId: l.loja, mensalCentavos: l.mensal_centavos === null ? null : Number(l.mensal_centavos), fidelidadeAte: l.ate ?? null, versao: Number(l.versao), quem: l.quem_nome ?? null }));
}

/** As lojas que têm servidor: é pela falta do sinal dele que o Regem vê a queda. A credencial de integração não é servidor de loja (ERR-108). */
export async function lojasComServidor(ex: Executor, tenantId: string, lojas: readonly string[]): Promise<Set<string>> {
  if (!lojas.length) return new Set();
  return new Set(
    linhas(
      await ex.execute(sql`
        select distinct coalesce(es.unidade_id, e.unidade_id)::text as loja
          from edge_status es
          join equipamento e on e.id = es.equipamento_id and e.tenant_id = es.tenant_id and e.tipo = 'servidor_local' and e.ativo and e.integrador is null
         where es.tenant_id = ${tenantId}::uuid and es.recebido_em is not null and coalesce(es.unidade_id, e.unidade_id) = any(${listaPg(lojas)}::uuid[])`),
    ).map((l) => String(l.loja)),
  );
}
