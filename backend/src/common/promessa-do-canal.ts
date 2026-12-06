/* eslint-disable @typescript-eslint/no-explicit-any */
import { sql, type SQL } from 'drizzle-orm';

// A PROMESSA DE CADA CANAL — até quando o cliente ouviu que o pedido chega (L3 do `docs/plano-tempo-estimado.md`, 06/12/2026).
// Cada aplicativo promete um tempo diferente para a mesma cozinha e manda a hora no pedido (`raw`), mas o Regem só usava o
// prazo do cardápio próprio: no "cadê meu pedido?" de um pedido do iFood ou do Anota Aí, o atendente não sabia se estava
// atrasado. Regra ÚNICA (V74) para a rotina do tempo estimado (`pedido_prazo`) e para o atendente (`prazo-do-pedido.ts`):
//
//  • iFood — `delivery.deliveryDateTime` (entrega) ou `takeout.takeoutDateTime` (retirada), hora com fuso ("…Z"). O agendado
//    (`orderTiming = SCHEDULED`) tem o horário dele: fica de fora.
//  • 99 — `expected_arrived_eta`, em segundos desde 1970 (a mesma leitura do `limit_time` em `food99/entregador-99.ts`).
//  • Anota Aí — `time_max`, hora com fuso ("…Z").
//
// Lido no banco da nuvem em 06/12/2026 (só o formato, nenhum dado): os três vêm assim. Hora SEM fuso é recusada — lida como a
// hora do servidor (UTC na nuvem), daria 3 horas de diferença. Fora de 5 a 240 min depois da entrada do pedido, também (dado
// estranho não vira promessa: sem promessa, o atendente não inventa).

export type FonteDaPromessa = 'ifood' | '99food' | 'anotaai';

/** Os campos do `raw` com a promessa — os que `camposDaPromessaSql` lê, com os mesmos nomes. */
export type CamposDaPromessa = {
  prom_ifood_entrega?: unknown;
  prom_ifood_retirada?: unknown;
  prom_ifood_timing?: unknown;
  prom_99_eta?: unknown;
  prom_anota_max?: unknown;
};

export type PromessaDoCanal = { ate: Date; fonte: FonteDaPromessa; minutos: number };

/** A promessa só vale entre estes minutos depois da entrada do pedido. */
export const PROMESSA_MIN_MIN = 5;
export const PROMESSA_MAX_MIN = 240;

const ALIAS = /^[a-z_][a-z0-9_]{0,30}$/;

/**
 * Os campos da promessa no `raw` do pedido (`alias` = o apelido de `pedido_externo` na consulta — constante do código), com
 * os nomes de `CamposDaPromessa`. Só esses cinco textos saem do banco: o `raw` inteiro pode ser grande.
 */
export function camposDaPromessaSql(alias = 'p'): SQL {
  if (!ALIAS.test(alias)) throw new Error(`apelido inválido: ${alias}`);
  const r = sql.raw(`${alias}.raw`);
  return sql`${r} #>> '{delivery,deliveryDateTime}' as prom_ifood_entrega,
    ${r} #>> '{takeout,takeoutDateTime}' as prom_ifood_retirada,
    ${r} ->> 'orderTiming' as prom_ifood_timing,
    ${r} ->> 'expected_arrived_eta' as prom_99_eta,
    ${r} ->> 'time_max' as prom_anota_max`;
}

/**
 * O pedido AGENDADO (tem o horário dele: não entra na promessa nem na carga da cozinha de agora) — a MESMA regra na rotina do
 * tempo estimado e no prazo do atendente (V74): o agendamento do cardápio, a retirada agendada ou a encomenda, e o iFood
 * marcado como `SCHEDULED` (que não preenche o `agendamento`).
 */
export function pedidoAgendadoSql(alias = 'p'): SQL {
  if (!ALIAS.test(alias)) throw new Error(`apelido inválido: ${alias}`);
  const a = (col: string) => sql.raw(`${alias}.${col}`);
  return sql`(${a('agendamento')} is not null or coalesce(${a('retirada_tipo')}, '') in ('agendado', 'encomenda')
    or upper(coalesce(${a('raw')} ->> 'orderTiming', '')) = 'SCHEDULED')`;
}

function data(v: unknown): Date | null {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Hora ISO só COM fuso ("…Z" ou "…-03:00"); sem fuso, null. */
function isoComFuso(v: unknown): Date | null {
  const s = String(v ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) || !/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(s)) return null;
  return data(s);
}

/** Segundos desde 1970 (10 ou 11 algarismos), como a 99 manda. */
function deUnix(v: unknown): Date | null {
  const n = Number(String(v ?? '').trim());
  if (!Number.isFinite(n) || n < 1_000_000_000 || n > 99_999_999_999) return null;
  return new Date(n * 1000);
}

/**
 * Até quando o CANAL prometeu este pedido (null = o canal não manda, o pedido é agendado, ou o dado não serve). O cardápio
 * próprio não passa por aqui: o prazo dele é o tempo da loja (`cardapio_config`).
 */
export function promessaDoCanal(
  p: { canal: unknown; tipo: unknown; criadoEm: unknown; agendado?: boolean },
  c: CamposDaPromessa,
): PromessaDoCanal | null {
  const entrou = data(p.criadoEm);
  if (!entrou || p.agendado) return null;
  const canal = String(p.canal ?? '');
  const retirada = String(p.tipo ?? '') === 'retirada';
  let ate: Date | null = null;
  if (canal === 'ifood') {
    if (String(c.prom_ifood_timing ?? '').trim().toUpperCase() === 'SCHEDULED') return null;
    ate = isoComFuso(retirada ? c.prom_ifood_retirada : c.prom_ifood_entrega);
  } else if (canal === '99food') {
    ate = deUnix(c.prom_99_eta);
  } else if (canal === 'anotaai') {
    ate = isoComFuso(c.prom_anota_max);
  } else {
    return null;
  }
  if (!ate) return null;
  const minutos = (ate.getTime() - entrou.getTime()) / 60_000;
  if (!(minutos >= PROMESSA_MIN_MIN && minutos <= PROMESSA_MAX_MIN)) return null;
  return { ate, fonte: canal as FonteDaPromessa, minutos: Math.round(minutos * 10) / 10 };
}
