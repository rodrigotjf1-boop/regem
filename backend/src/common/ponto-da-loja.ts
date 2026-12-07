import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O "Ponto da loja no mapa" (Configurações › Loja — `cardapio_config.end_lat/end_lng`): o da loja; sem ele, o da empresa
 * inteira (a linha sem loja). O leitor FILTRA a da loja ou a sem loja (V59 — nunca a de outra filial); a ordem é total, pois
 * `cardapio_config` tem uma linha por (empresa, loja) e uma só sem loja (índice único da mig 041). Sem loja (`unidadeId`
 * nulo), só a linha da empresa. Nada configurado → `null`.
 *
 * Quem usa: a distância do candidato em Vagas e o mapa do rastreio do cliente (`/r/…`, pedido do dono de 07/12/2026: "não
 * tem a marcação da loja no mapa, só da casa do cliente").
 */
export async function pontoDaLoja(
  db: any,
  tenantId: string,
  unidadeId: string | null | undefined,
): Promise<{ lat: number; lng: number } | null> {
  const r: any = await db.execute(sql`
    select end_lat::float8 as lat, end_lng::float8 as lng from cardapio_config
     where tenant_id = ${tenantId}::uuid
       and ${unidadeId ? sql`(unidade_id = ${unidadeId}::uuid or unidade_id is null)` : sql`unidade_id is null`}
       and end_lat is not null and end_lng is not null
     order by (unidade_id is null), unidade_id
     limit 1`);
  const l = (r?.rows ?? r ?? [])[0];
  if (!l) return null;
  const lat = Number(l.lat);
  const lng = Number(l.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}
