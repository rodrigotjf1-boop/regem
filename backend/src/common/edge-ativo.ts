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

/** Sem batida há mais que isto, o servidor parou: ele bate a cada ~1 min, e uma volta que falha sozinha não chega a 4. */
export const EDGE_PARADO_MIN = 5;
/** Bate, mas o sincronismo falha há mais que isto: nada desce para ele (a régua do resgate, `cloud-fallback`). */
export const EDGE_SEM_SINCRONIZAR_MIN = 10;
/** Calado há mais que isto, a loja deixou de usá-lo: volta a valer como loja sem servidor. */
export const EDGE_SEM_USO_DIAS = 7;

/**
 * Há quantos minutos o servidor DESTA loja não recebe o que entra na nuvem. Nulo = está recebendo, ou a loja trabalha sem
 * servidor. Não é o contrário do `edgeAtivo`: "não vivo" também é a loja que nunca teve um, e nela é a nuvem que imprime.
 *
 * Para quem vai cobrar por algo que só a loja entrega (o totem, 25/12/2026): com o servidor parado, a venda entra na nuvem e
 * o papel da cozinha só sai quando ele volta. De loja a servidor, a mesma regra do `edgeAtivo` (o sem loja vale para todas);
 * com mais de um, basta um recebendo. O revogado em Equipamentos não conta.
 *
 * O sincronismo recebe ANTES de enviar (`sync-daemon › ciclo`): se o erro é do envio, a loja está recebendo.
 */
export async function servidorDaLojaParadoHa(db: any, tenantId: string, unidadeId: string | null): Promise<number | null> {
  if (ehServidorLocal() || !tenantId) return null;
  const r: any = await db.execute(sql`
    select floor(extract(epoch from now() - max(least(s.recebido_em, coalesce(s.falhando, s.recebido_em)))) / 60)::int as minutos,
           bool_or(s.recebido_em >= now() - make_interval(mins => ${EDGE_PARADO_MIN})
                   and coalesce(s.falhando, 'infinity'::timestamptz) > now() - make_interval(mins => ${EDGE_SEM_SINCRONIZAR_MIN})) as recebendo
      from (select es.recebido_em,
                   case when es.saude->>'syncFalhandoDesde' ~ '^\\d{4}-\\d{2}-\\d{2}T' and coalesce(es.erro, '') !~ '^(push|envio adiado)'
                        then (es.saude->>'syncFalhandoDesde')::timestamptz end as falhando
              from edge_status es
              join equipamento e on e.id = es.equipamento_id and e.tenant_id = es.tenant_id and e.ativo
             where es.tenant_id = ${tenantId}
               ${unidadeId ? sql`and (es.unidade_id = ${unidadeId} or es.unidade_id is null)` : sql``}
               and es.recebido_em > now() - make_interval(days => ${EDGE_SEM_USO_DIAS})) s`);
  const linha = (r.rows ?? r)[0];
  return !linha || linha.minutos == null || linha.recebendo ? null : Number(linha.minutos);
}

/**
 * A loja tem servidor em uso e NENHUM está dizendo o que fez: não bate, ou bate e o sincronismo falha. O que a equipe gravou lá pode
 * não ter subido — quem vai gravar por cima de um passo que é dela espera (ERR-2110). `false` = ela está em dia, ou trabalha sem
 * servidor (sobra de instalação calada há mais de `EDGE_SEM_USO_DIAS` e o revogado em Equipamentos não contam).
 *
 * Mais severo que o `servidorDaLojaParadoHa`, de propósito: lá a pergunta é "ela RECEBE?", com folga, para não assustar ninguém
 * com uma volta que falhou; aqui é "o que ela fez JÁ CHEGOU?", e a primeira falha já responde que talvez não.
 */
export async function servidorDaLojaCalado(db: any, tenantId: string, unidadeId: string | null): Promise<boolean> {
  if (ehServidorLocal() || !tenantId) return false;
  const r: any = await db.execute(sql`
    select count(*)::int as servidores,
           coalesce(bool_or(es.recebido_em >= now() - make_interval(mins => ${EDGE_JANELA_MIN})
                            and coalesce(es.saude->>'syncFalhandoDesde', '') = ''), false) as falando
      from edge_status es
      join equipamento e on e.id = es.equipamento_id and e.tenant_id = es.tenant_id and e.ativo
     where es.tenant_id = ${tenantId}
       ${unidadeId ? sql`and (es.unidade_id = ${unidadeId} or es.unidade_id is null)` : sql``}
       and es.recebido_em > now() - make_interval(days => ${EDGE_SEM_USO_DIAS})`);
  const linha = (r.rows ?? r)[0];
  return Number(linha?.servidores ?? 0) > 0 && linha?.falando !== true;
}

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
