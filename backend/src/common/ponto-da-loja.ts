import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A coordenada gravada no cadastro da loja (`cardapio_config.end_lat`/`end_lng`, `numeric` que volta em texto), ou `null` quando
 * não serve: vazia, só uma das duas, fora do mapa ou 0,0. `Number(null)` é 0 (LIC-564): sem esta conferência, a loja sem endereço
 * no mapa virava o ponto 0,0 — a cerca do "Entrar na fila" recusava todo entregador a ~5.000 km (ERR-1782). Todo leitor da
 * coordenada da loja passa por aqui.
 */
export function coordenadaDoCadastro(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  if (lat == null || lng == null || lat === '' || lng === '') return null;
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return null;
  if (Math.abs(la) > 90 || Math.abs(ln) > 180 || (la === 0 && ln === 0)) return null;
  return { lat: la, lng: ln };
}

/**
 * O "Ponto da loja no mapa" (Configurações › Loja — `cardapio_config.end_lat/end_lng`): o da loja; sem ele, o da empresa
 * inteira (a linha sem loja). O leitor FILTRA a da loja ou a sem loja (V59 — nunca a de outra filial); a ordem é total, pois
 * `cardapio_config` tem uma linha por (empresa, loja) e uma só sem loja (índice único da mig 041). Sem loja (`unidadeId`
 * nulo), só a linha da empresa. Nada configurado → `null`. O ponto que não serve (0,0, fora do mapa) conta como não configurado:
 * a loja que o tem cai no da empresa (no máximo duas linhas: a da loja e a sem loja).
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
     order by (unidade_id is null), unidade_id`);
  for (const l of r?.rows ?? r ?? []) {
    const ponto = coordenadaDoCadastro(l.lat, l.lng);
    if (ponto) return ponto;
  }
  return null;
}
