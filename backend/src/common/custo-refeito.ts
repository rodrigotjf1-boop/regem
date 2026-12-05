import { sql } from 'drizzle-orm';
import { contarLojas, custoMedioNaLoja } from './custo-loja';
import { custoMedioPonderado } from './regras-negocio';
import { travarInsumos } from './trava-do-insumo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CUSTO MÉDIO REFEITO PELA CORREÇÃO (frente "Movimentações do estoque", M1, decisão MV-7 do protótipo aprovado em 04/12/2026).
//
// Corrigir um lançamento antigo (a nota que entrou com 24 unidades a R$ 2 quando eram 4 caixas a R$ 12) muda o custo médio de
// lá para cá: cada entrada depois dela ponderou sobre um saldo e um custo que agora são outros. O custo não tem histórico
// gravado — só o de agora (`item_estoque` / `item_estoque_unidade`) e o razão. Então:
//
//  1. VOLTA: do custo de agora, desfaz-se cada entrada que ponderou, da mais nova para trás, até a linha corrigida — o custo
//     de ANTES dela, reconstruído pela conta inversa da média. Assim o custo que veio do cadastro, da planilha ou de uma
//     correção antiga (que o razão não explica) é preservado: a volta parte do número real de hoje.
//  2. IDA: refaz-se a média dali para frente duas vezes — sem a correção e com ela.
//  3. GRAVA hoje + (com − sem). Sem correção nenhuma, "com" = "sem" e o custo fica EXATAMENTE o de hoje (a prova da MV-7).
//     Quando a volta não chega à linha corrigida (o estoque zerou no meio e uma entrada recomeçou o custo — a média dali para
//     trás não se recupera), a ida parte do custo desconhecido; se a correção também não mexe no saldo daquela entrada, as duas
//     idas recomeçam nela e a diferença é zero (exato); se mexe, a diferença é a melhor estimativa e nunca derruba o custo
//     abaixo de zero.
//
// A ORDEM das linhas é a do razão (`created_at`, `id`), com uma exceção: o estorno e o lançamento novo de uma correção contam
// na POSIÇÃO da linha original (a raiz, `corrige_id`) — corrigir a nota de segunda-feira é corrigir segunda-feira, não hoje.
//
// QUEM PONDERA: a entrada com custo cuja origem pondera onde nasce (compra, nota avulsa, produção — a mesma lista de
// `ponderarCustoDaEntrada` e do sync). O estorno de uma entrada dessas (quantidade negativa) TIRA da média o que ela pôs, ao
// custo dela — a devolução ao custo de compra, como no ERP. Venda, ajuste e perda só mexem no saldo (que pesa nas entradas
// seguintes). A regra das entradas grátis do `ponderarCustoDaEntrada` (só com o custo médio em zero) não entra aqui: com o custo
// desconhecido a volta não acontece e a diferença não toca o número de hoje.
//
// DONO DO CUSTO: a nuvem (o pull força o custo dela no servidor da loja). A correção feita no servidor da loja refaz o custo lá
// (a tela mostra na hora) e a nuvem refaz o MESMO cálculo quando as linhas sobem (`refazerCustoDasCorrecoesQueSubiram`, chamado
// pelo push do sync) — as duas partem do razão e do custo de cada lado; o pull seguinte iguala.

export const ORIGENS_QUE_PONDERAM = ['compra_item', 'recebimento_item', 'producao'] as const;

/**
 * A ENTRADA DE COMPRA (a nota ou o pedido recebido) para o valor comprado e o CMV: o motivo 'compra'/'recebimento' — e as linhas
 * da correção de uma delas (o estorno e o lançamento novo levam o MOTIVO DA CORREÇÃO, então são reconhecidas pela raiz). Somando
 * a raiz, o estorno (quantidade negativa ao custo dela) e o novo, o valor comprado fica o do lançamento certo.
 */
export const sqlEntradaDeCompra = (alias = 'm') => {
  const a = sql.raw(alias);
  return sql`(${a}.tipo = 'entrada' and (${a}.motivo in ('recebimento', 'compra') or (${a}.corrige_id is not null and exists (
    select 1 from movimento_estoque rc
     where rc.id = ${a}.corrige_id and rc.tenant_id = ${a}.tenant_id and rc.motivo in ('recebimento', 'compra')))))`;
};
const EPS = 1e-9;
const rows = (r: any) => (r.rows ?? r) as any[];

/** Um passo da média para a frente: `base` = saldo antes da linha, `q` = quantidade com sinal, `custo` = o da linha. */
export function passoDoCusto(base: number, c: number, q: number, custo: number | null): number {
  if (custo == null || !(Math.abs(q) > EPS)) return c;
  if (q > 0) return custoMedioPonderado(base, c, q, custo);
  // Estorno de uma entrada (tira o que ela pôs, ao custo dela).
  if (!(c > 0)) return c;
  const b = Math.max(base, 0);
  const resto = b + q;
  if (resto <= EPS) return c; // saiu tudo: fica o último custo
  const v = (b * c + q * custo) / resto;
  return v > 0 ? v : c;
}

/** O passo inverso: o custo ANTES da linha, dado o de depois. `null` = não se recupera (a entrada recomeçou o custo). */
export function voltaDoCusto(base: number, cDepois: number, q: number, custo: number | null): number | null {
  if (custo == null || !(Math.abs(q) > EPS)) return cDepois;
  const b = Math.max(base, 0);
  if (q > 0) {
    if (b <= EPS) return null; // estoque zerado antes: o custo recomeçou nesta entrada
    const v = (cDepois * (b + q) - q * custo) / b;
    return Number.isFinite(v) && v > 0 ? v : null;
  }
  // Estorno: para a frente, saiu tudo (o custo ficou) ou tirou a parte dele.
  if (b + q <= EPS || b <= EPS) return cDepois;
  const v = (cDepois * (b + q) - q * custo) / b;
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** Uma linha da conta: a quantidade com sinal, o custo e o saldo antes dela (sem e com as linhas novas). */
export type LinhaDoCusto = { id: string; q: number; custo: number | null; nova: boolean; sAntes: number; sAntesSemNovas: number };

/**
 * A conta pura (testável sem banco): o custo de hoje, as linhas que ponderam a partir da corrigida (em ordem) e as novas.
 * Devolve o custo refeito (hoje + com − sem) e se a volta chegou à linha corrigida.
 */
export function contaDoCustoRefeito(custoHoje: number, linhas: LinhaDoCusto[]): { custo: number; voltaCompleta: boolean } {
  if (!(custoHoje > 0)) return { custo: custoHoje, voltaCompleta: false }; // custo desconhecido segue desconhecido
  const sem = linhas.filter((l) => !l.nova);
  let c: number | null = custoHoje;
  for (let k = sem.length - 1; k >= 0 && c != null; k--) c = voltaDoCusto(sem[k].sAntesSemNovas, c, sem[k].q, sem[k].custo);
  const inicio = c ?? 0; // null = desconhecido (0, a regra do `custoMedioPonderado`)
  let cSem = inicio;
  for (const l of sem) cSem = passoDoCusto(l.sAntesSemNovas, cSem, l.q, l.custo);
  let cCom = inicio;
  for (const l of linhas) cCom = passoDoCusto(l.sAntes, cCom, l.q, l.custo);
  const v = custoHoje + (cCom - cSem);
  return { custo: v > 0 ? v : custoHoje, voltaCompleta: c != null };
}

/**
 * Refaz o custo médio do insumo NA LOJA depois de gravadas as linhas `novas` (o estorno e o lançamento novo de uma correção,
 * ou as que subiram da loja). Chamar DEPOIS do INSERT, na mesma transação, com o insumo TRAVADO (V114 — quem chama trava antes
 * de ler). Empresa de duas lojas com a linha sem loja: não mexe (a regra do `ponderarCustoDaEntrada`).
 */
export async function refazerCustoDaCorrecao(
  tx: any,
  tenantId: string,
  itemId: string,
  unidadeId: string | null,
  novas: string[],
): Promise<{ antes: number | null; depois: number | null }> {
  if (!novas.length) return { antes: null, depois: null };
  const lojas = await contarLojas(tx, tenantId);
  const loja: string | null = lojas > 1 ? unidadeId : null;
  if (lojas > 1 && !loja) return { antes: null, depois: null };
  const filtroLoja = loja
    ? sql`and m.unidade_id = ${loja}`
    : sql`and (m.unidade_id is null or m.unidade_id in (select u.id from unidade u where u.tenant_id = ${tenantId} and u.deleted_at is null))`;
  const listaNovas = sql.join(novas.map((x) => sql`${x}::uuid`), sql`, `);
  const ponderam = sql.join(ORIGENS_QUE_PONDERAM.map((x) => sql`${x}`), sql`, `);
  // O saldo antes de cada linha pela soma acumulada do razão da loja, na ordem da correção (a linha da correção na posição da
  // raiz). Só voltam as linhas que pesam no custo a partir da primeira posição corrigida — a venda do dia não sai do banco.
  const linhas = rows(
    await tx.execute(sql`
      with mov as (
        select m.id, m.tipo, m.created_at,
               coalesce(r.created_at, m.created_at) as pos_t,
               coalesce(r.id, m.id) as pos_id,
               coalesce(r.ref_tipo, m.ref_tipo) as ref_raiz,
               m.custo_unitario::float8 as custo,
               (case m.tipo when 'entrada' then m.quantidade when 'saida' then -m.quantidade else m.quantidade end)::float8 as q,
               (m.id in (${listaNovas})) as nova
          from movimento_estoque m
          left join movimento_estoque r on r.id = m.corrige_id and r.tenant_id = m.tenant_id
         where m.tenant_id = ${tenantId} and m.item_id = ${itemId} ${filtroLoja}
      ), ord as (
        select *,
               coalesce(sum(q) over w, 0) - q as s_antes,
               coalesce(sum(case when nova then q else 0 end) over w, 0) - (case when nova then q else 0 end) as s_antes_novas
          from mov
        window w as (order by pos_t, pos_id, created_at, id rows unbounded preceding)
      ), inicio as (
        select pos_t, pos_id from ord where nova order by pos_t, pos_id, created_at, id limit 1
      )
      select o.id::text as id, o.q, o.custo, o.nova, o.s_antes, o.s_antes_novas
        from ord o, inicio
       where (o.pos_t, o.pos_id) >= (inicio.pos_t, inicio.pos_id)
         and o.tipo = 'entrada' and o.custo is not null and o.ref_raiz in (${ponderam})
       order by o.pos_t, o.pos_id, o.created_at, o.id`),
  ).map(
    (x): LinhaDoCusto => ({
      id: String(x.id),
      q: Number(x.q),
      custo: x.custo == null ? null : Number(x.custo),
      nova: x.nova === true,
      sAntes: Number(x.s_antes),
      sAntesSemNovas: Number(x.s_antes) - Number(x.s_antes_novas),
    }),
  );
  // A linha nova que não pondera (o ajuste, a saída à mão) não aparece acima, mas mudou o saldo antes das entradas seguintes —
  // "com" e "sem" diferem pelo saldo (`sAntes` × `sAntesSemNovas`), e a conta vale do mesmo jeito.
  const atualTxt = await custoMedioNaLoja(tx, tenantId, itemId, loja);
  const hoje = atualTxt == null ? 0 : Number(atualTxt);
  const { custo } = contaDoCustoRefeito(hoje, linhas);
  if (Math.abs(custo - hoje) > EPS) await gravarCustoMedio(tx, tenantId, itemId, loja, custo);
  return atualTxt == null ? { antes: null, depois: null } : { antes: hoje, depois: custo };
}

/** Grava o custo médio onde a loja o guarda: a linha por loja (duas lojas ou mais) ou o cadastro (uma loja). */
async function gravarCustoMedio(tx: any, tenantId: string, itemId: string, loja: string | null, valor: number): Promise<void> {
  if (loja) {
    await tx.execute(sql`
      insert into item_estoque_unidade (id, tenant_id, item_id, unidade_id, custo_medio)
      values (md5(${itemId}::text || ${loja}::text)::uuid, ${tenantId}, ${itemId}, ${loja}, ${String(valor)})
      on conflict (id) do update set custo_medio = excluded.custo_medio, updated_at = now()`);
  } else {
    await tx.execute(sql`
      update item_estoque set custo_medio = ${String(valor)}, updated_at = now()
       where id = ${itemId} and tenant_id = ${tenantId}`);
  }
}

/**
 * NA NUVEM, as correções que SUBIRAM da loja (EST da frente MV): o push grava a página do razão e devolve o que acabou de
 * entrar; as linhas de correção (`corrige_id` preenchido) refazem o custo de cada insumo e loja, na MESMA transação do push,
 * depois da ponderação das entradas novas. Os insumos travados todos antes, em ordem de id (V114).
 */
export async function refazerCustoDasCorrecoesQueSubiram(
  tx: any,
  tenantId: string,
  entrou: { id: string; item_id: string; unidade_id?: string | null; corrige_id?: string | null }[],
): Promise<number> {
  const grupos = new Map<string, { itemId: string; unidadeId: string | null; ids: string[] }>();
  for (const m of entrou) {
    if (!m.corrige_id) continue;
    const chave = `${m.item_id}|${m.unidade_id ?? ''}`;
    const g = grupos.get(chave) ?? { itemId: String(m.item_id), unidadeId: m.unidade_id ? String(m.unidade_id) : null, ids: [] };
    g.ids.push(String(m.id));
    grupos.set(chave, g);
  }
  if (!grupos.size) return 0;
  await travarInsumos(tx, tenantId, [...grupos.values()].map((g) => g.itemId));
  for (const g of grupos.values()) await refazerCustoDaCorrecao(tx, tenantId, g.itemId, g.unidadeId, g.ids);
  return grupos.size;
}
