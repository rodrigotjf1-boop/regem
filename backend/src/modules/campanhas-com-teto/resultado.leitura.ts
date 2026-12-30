import { sql } from 'drizzle-orm';
import { dataNoFuso } from '../../common/data';
import { emMs, linhas, listaPg, type Executor } from './campanhas.comum';
import type { Medida } from './campanhas.contas';

// QUEM RECEBEU × QUEM FICOU SEM RECEBER (CV-6): a mesma régua de Marketing › Campanhas. De quem recebeu, conta o pedido feito em até 7 dias depois
// da mensagem de cada um; de quem ficou de fora, em até 7 dias depois da primeira. Pedido cancelado não conta. Só leitura.

export const DIAS_DA_MEDIDA = 7;

export type MedidaDaCampanha = Medida & { primeiraEm: number; ultimaEm: number };
/** O último dia que ainda conta, enquanto a última mensagem não completou os 7 dias. Depois, a medida está fechada. */
export function contaAte(m: Pick<MedidaDaCampanha, 'ultimaEm'>, agora: number): string | null {
  const fim = m.ultimaEm + DIAS_DA_MEDIDA * 24 * 60 * 60_000;
  return fim > agora ? dataNoFuso(new Date(fim)) : null;
}

/** Uma linha por campanha que já mandou alguma mensagem. */
export async function medirCampanhas(ex: Executor, tenantId: string, ids: readonly string[]): Promise<Map<string, MedidaDaCampanha>> {
  if (!ids.length) return new Map();
  const t = sql`${tenantId}::uuid`;
  const delas = sql`e.tenant_id = ${t} and e.campanha_id = any(${listaPg(ids)}::uuid[])`;
  const lidas = linhas(await ex.execute(sql`
    with saida as materialized (
      select e.campanha_id, min(e.enviado_em) as primeira, max(e.enviado_em) as ultima from campanha_envio e where ${delas} and e.status = 'enviado' group by e.campanha_id
    )
    select e.campanha_id::text as id, ${emMs(sql`min(s.primeira)`)} as primeira, ${emMs(sql`min(s.ultima)`)} as ultima,
           count(*) filter (where e.status = 'enviado')::int as r, count(*) filter (where e.status = 'enviado' and x.pediu)::int as p,
           count(*) filter (where e.status = 'controle')::int as c, count(*) filter (where e.status = 'controle' and x.pediu)::int as q
      from campanha_envio e join saida s on s.campanha_id = e.campanha_id
      cross join lateral (select case when e.status = 'enviado' then e.enviado_em else s.primeira end as desde) d
      cross join lateral (
        select exists (select 1 from pedido_externo pe where pe.tenant_id = e.tenant_id and pe.cliente_id = e.cliente_id and pe.status <> 'cancelado'
                          and pe.criado_em >= d.desde and pe.criado_em <= d.desde + make_interval(days => ${DIAS_DA_MEDIDA})) as pediu) x
     where ${delas} and e.cliente_id is not null and e.status in ('enviado', 'controle')
     group by e.campanha_id`));
  return new Map(lidas.map((l) => [l.id, { r: l.r, p: l.p, c: l.c, q: l.q, primeiraEm: Number(l.primeira), ultimaEm: Number(l.ultima) }]));
}
