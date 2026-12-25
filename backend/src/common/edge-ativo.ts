import { ehServidorLocal } from './modo';
import { sql, type SQL } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// F10 — a empresa tem um servidor local (edge) ATIVO agora? Decide pelo último
// `edge_heartbeat` do tenant dentro de uma janela (o edge bate a cada ~30s; sem
// batida por JANELA_MIN, consideramos o edge fora). Fonte única (antes a lógica
// vivia duplicada e com janelas divergentes em cloud-fallback e frota).
export const EDGE_JANELA_MIN = 3;

export async function edgeAtivo(
  db: any,
  tenantId: string,
  unidadeId: string | null = null,
  janelaMin = EDGE_JANELA_MIN,
): Promise<boolean> {
  // No próprio edge não há heartbeat de si mesmo (é tabela da nuvem) → false, e o
  // edge continua editando a própria config. O corte real vale na NUVEM.
  if (ehServidorLocal()) return false;
  if (!tenantId) return false;
  // F2 (por LOJA): quando se pergunta por uma unidade, o edge DELA tem que estar vivo —
  // não basta o tenant ter algum edge (senão a filial materializaria o pedido da matriz).
  // `unidade_id is null` cobre a transição: edge ainda no formato antigo de heartbeat
  // (sem unidade) conta como tenant-wide até atualizar p/ o heartbeat rico (F1).
  // `edge_status` (mig 264) tem UMA linha por servidor local, atualizada a cada batida. O
  // `edge_heartbeat` continua no OR durante a transição: entre o deploy e a primeira batida
  // (≤1 min) o status ainda não existe, e sem isso a loja seria dada como offline e a nuvem
  // assumiria os pedidos dela.
  const r: any = await db.execute(sql`
    select 1 from edge_status
    where tenant_id = ${tenantId}
      and recebido_em >= now() - make_interval(mins => ${janelaMin})
      ${unidadeId ? sql`and (unidade_id = ${unidadeId} or unidade_id is null)` : sql``}
    union all
    select 1 from edge_heartbeat
    where tenant_id = ${tenantId}
      and recebido_em >= now() - make_interval(mins => ${janelaMin})
      ${unidadeId ? sql`and (unidade_id = ${unidadeId} or unidade_id is null)` : sql``}
    limit 1`);
  return (r.rows ?? r).length > 0;
}

/**
 * A pergunta do `edgeAtivo` dentro de uma consulta que percorre várias lojas (a rotina da nuvem que cuida só das que não têm o servidor
 * ligado): a empresa e a loja são colunas, com as MESMAS duas fontes, a mesma janela e o mesmo "da loja OU sem loja" (V4). Só na nuvem: no
 * servidor da loja estas tabelas podem nem existir, e quem chama decide antes, com `ehServidorLocal()`.
 */
export const sqlEdgeAtivo = (empresa: SQL, loja: SQL, janelaMin = EDGE_JANELA_MIN): SQL => sql`(
  exists (select 1 from edge_status es
           where es.tenant_id = ${empresa} and (es.unidade_id = ${loja} or es.unidade_id is null)
             and es.recebido_em >= now() - make_interval(mins => ${janelaMin}))
  or exists (select 1 from edge_heartbeat eh
              where eh.tenant_id = ${empresa} and (eh.unidade_id = ${loja} or eh.unidade_id is null)
                and eh.recebido_em >= now() - make_interval(mins => ${janelaMin})))`;

/** As lojas com servidor da loja vivo agora — o que a tela de Equipamentos recebe para decidir por equipamento. */
export type LojasComEdgeAtivo = { ativo: boolean; unidades: string[]; semUnidade: boolean };

/**
 * EDGE-R1-76 (auditoria do edge, rodada 1 do prompt único, 04/12/2026): a tela perguntava só "a EMPRESA tem servidor?" e
 * escondia as ações de TODA loja — o servidor da loja A travava o parear da TV da loja B, que não tem servidor. Aqui, com as
 * MESMAS duas fontes e a MESMA janela do `edgeAtivo`, as lojas com servidor vivo, para a tela aplicar a mesma regra por
 * equipamento: com loja → `unidades.includes(loja) || semUnidade` (= `edgeAtivo(db, t, loja)`); sem loja → `ativo`
 * (= `edgeAtivo(db, t)`, "da loja OU sem loja" — V4/V53). No próprio servidor da loja: nenhuma, como o `edgeAtivo`.
 */
export async function lojasComEdgeAtivo(db: any, tenantId: string, janelaMin = EDGE_JANELA_MIN): Promise<LojasComEdgeAtivo> {
  if (ehServidorLocal() || !tenantId) return { ativo: false, unidades: [], semUnidade: false };
  const r: any = await db.execute(sql`
    select unidade_id from edge_status
    where tenant_id = ${tenantId}
      and recebido_em >= now() - make_interval(mins => ${janelaMin})
    union
    select unidade_id from edge_heartbeat
    where tenant_id = ${tenantId}
      and recebido_em >= now() - make_interval(mins => ${janelaMin})`);
  const linhas: any[] = r.rows ?? r;
  return {
    ativo: linhas.length > 0,
    unidades: [...new Set(linhas.map((x) => x.unidade_id).filter((u) => u != null).map(String))],
    semUnidade: linhas.some((x) => x.unidade_id == null),
  };
}
