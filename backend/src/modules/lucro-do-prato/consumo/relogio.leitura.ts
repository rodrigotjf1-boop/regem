import { sql, type SQL } from 'drizzle-orm';
import { linhas, listaPg, sqlInstante, type Executor, type Loja } from '../lucro.comum';
import type { RelogioLido } from './tela-do-consumo';

// OS PEDIDOS DAS DUAS FOTOS DO RELÓGIO DA ÁGUA NO BANCO (`lucro_relogio`, mig 659). Só leitura. O que fica guardado é o número, a hora e quem
// mandou: a foto, nunca.

export const COLUNAS_DO_RELOGIO: SQL = sql`
  r.id::text as id, r.versao, r.unidade_id::text as loja, r.motivo, r.mes::text as mes, r.situacao, ${sqlInstante(sql`r.pedido_em`)} as pedido, r.pedido_por_nome,
  r.fechou_centesimos, ${sqlInstante(sql`r.fechou_em`)} as fechou, r.fechou_por_nome, r.abriu_centesimos, ${sqlInstante(sql`r.abriu_em`)} as abriu, r.abriu_por_nome,
  ${sqlInstante(sql`r.resolvido_em`)} as resolvido, r.resolvido_por_nome`;

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
export const montarRelogio = (l: any): RelogioLido => ({
  id: l.id, versao: Number(l.versao), unidadeId: l.loja, motivo: l.motivo, mes: l.mes ?? null, situacao: l.situacao, pedidoEm: l.pedido, pedidoPor: l.pedido_por_nome ?? null,
  fechouCentesimos: num(l.fechou_centesimos), fechouEm: l.fechou ?? null, fechouPor: l.fechou_por_nome ?? null,
  abriuCentesimos: num(l.abriu_centesimos), abriuEm: l.abriu ?? null, abriuPor: l.abriu_por_nome ?? null, resolvidoEm: l.resolvido ?? null, resolvidoPor: l.resolvido_por_nome ?? null,
});

/** Depois disto, uma noite medida não diz mais nada sobre a loja de hoje. */
const DIAS_NA_TELA = 90;

/** O pedido mais novo de cada loja que ainda diz alguma coisa: o aberto; sem ele, a última noite medida. */
export async function lerRelogios(ex: Executor, tenantId: string, lojas: readonly string[], agora: Date): Promise<RelogioLido[]> {
  if (!lojas.length) return [];
  const desde = new Date(agora.getTime() - DIAS_NA_TELA * 86_400_000).toISOString();
  return linhas(
    await ex.execute(sql`
      select distinct on (r.unidade_id) ${COLUNAS_DO_RELOGIO}
        from lucro_relogio r
       where r.tenant_id = ${tenantId}::uuid and r.unidade_id = any(${listaPg(lojas)}::uuid[]) and r.situacao <> 'cancelado'
         and (r.situacao = 'aberto' or r.abriu_em >= ${desde}::timestamptz)
       order by r.unidade_id, (r.situacao = 'aberto') desc, r.pedido_em desc, r.id`),
  ).map(montarRelogio);
}

/** Os pedidos abertos de todas as empresas (`empresas` nulo), cada um com a loja dele: é o que a volta dos avisos olha. */
export async function lerRelogiosAbertos(ex: Executor, empresas: readonly string[] | null): Promise<{ tenantId: string; loja: Loja; relogio: RelogioLido }[]> {
  return linhas(
    await ex.execute(sql`
      select ${COLUNAS_DO_RELOGIO}, r.tenant_id::text as empresa, u.nome as loja_nome, u.timezone as fuso,
             not exists (select 1 from unidade o where o.tenant_id = r.tenant_id and o.id <> r.unidade_id and o.deleted_at is null) as sozinha
        from lucro_relogio r
        join unidade u on u.id = r.unidade_id and u.tenant_id = r.tenant_id and u.deleted_at is null
        join empresa e on e.id = r.tenant_id and e.deleted_at is null
       where r.situacao = 'aberto' ${empresas ? sql`and r.tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
       order by r.pedido_em, r.id`),
  ).map((l) => ({ tenantId: l.empresa, loja: { id: l.loja, nome: String(l.loja_nome ?? ''), fuso: l.fuso ?? null, sozinha: !!l.sozinha }, relogio: montarRelogio(l) }));
}

/** Um pedido, nas lojas de quem olha; travado até o fim da transação quando `travar`. */
export async function lerRelogio(ex: Executor, tenantId: string, lojas: readonly string[], id: string, travar = false): Promise<RelogioLido | null> {
  if (!lojas.length) return null;
  const [l] = linhas(
    await ex.execute(sql`
      select ${COLUNAS_DO_RELOGIO} from lucro_relogio r
       where r.tenant_id = ${tenantId}::uuid and r.unidade_id = any(${listaPg(lojas)}::uuid[]) and r.id = ${id}::uuid ${travar ? sql`for update of r` : sql``}`),
  );
  return l ? montarRelogio(l) : null;
}
