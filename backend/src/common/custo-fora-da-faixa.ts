// O CUSTO FORA DA FAIXA (MV-12 do protótipo `mockups/regem-estoque-movimentacoes.html`, aprovado em 04/12/2026; ERR-1300).
//
// Uma entrada cujo custo, na unidade do estoque, sai abaixo da METADE ou acima do DOBRO do custo de antes quase sempre é conta de
// embalagem errada: a Maionese "1KG" que entrou como 24 caixas a R$ 10,39 (o custo da caixa era R$ 52,20). A MESMA conta em todo
// lugar, mudando só o "antes": o Mister pergunta antes de receber contra o custo médio de antes (M0); a gaveta Movimentações
// marca a linha e a lista de produtos marca o produto contra a ENTRADA ANTERIOR com custo (M2, "da anterior" na decisão MV-12).

import { sql } from 'drizzle-orm';

/** Abaixo de antes ÷ 2 ou acima de antes × 2. Sem custo de antes (a primeira entrada) ou sem custo novo (bonificação), não. */
export function custoForaDaFaixa(antes: number | null | undefined, depois: number | null | undefined): boolean {
  if (typeof antes !== 'number' || !Number.isFinite(antes) || antes <= 0) return false;
  if (typeof depois !== 'number' || !Number.isFinite(depois) || depois <= 0) return false;
  return depois < antes / 2 || depois > antes * 2;
}

/**
 * Os produtos cuja ÚLTIMA entrada viva com custo saiu da faixa da entrada viva com custo anterior, na loja (M2: o selo "Entrada
 * fora do custo" na lista de Estoque › Produtos). Viva = a que ninguém estornou; a correção (`ref_tipo 'correcao'`) vale na
 * posição da raiz, como na gaveta. Uma consulta só, pela empresa inteira (V39: nada de uma por produto); o "não existe estorno"
 * pelo índice `idx_movimento_ref`. Sem loja escolhida (todas), vale o produto que sai da faixa em alguma loja.
 */
export async function produtosComEntradaForaDoCusto(exec: any, tenantId: string, atual: string | null): Promise<Set<string>> {
  const r: any = await exec.execute(sql`
    with e as (
      select m.item_id, m.unidade_id, m.custo_unitario::float8 as c,
             coalesce(r.created_at, m.created_at) as pos_t, coalesce(r.id, m.id) as pos_id, m.created_at, m.id
        from movimento_estoque m
        left join movimento_estoque r on r.id = m.corrige_id and r.tenant_id = m.tenant_id
       where m.tenant_id = ${tenantId} and m.tipo = 'entrada' and m.quantidade > 0 and m.custo_unitario > 0
         and m.ref_tipo is distinct from 'correcao_estorno'
         ${atual ? sql`and (m.unidade_id = ${atual} or m.unidade_id is null)` : sql``}
         and not exists (
           select 1 from movimento_estoque x
            where x.tenant_id = m.tenant_id and x.ref_tipo = 'correcao_estorno' and x.ref_id = m.id and x.item_id = m.item_id)
    ), ord as (
      select item_id, ${atual ? sql`null::uuid` : sql`unidade_id`} as loja, c,
             row_number() over (partition by item_id, ${atual ? sql`null::uuid` : sql`unidade_id`}
                                order by pos_t desc, pos_id desc, created_at desc, id desc) as n
        from e
    )
    select distinct a.item_id::text as id
      from ord a
      join ord b on b.item_id = a.item_id and b.loja is not distinct from a.loja and b.n = 2
     where a.n = 1 and (a.c < b.c / 2 or a.c > b.c * 2)`);
  return new Set(((r.rows ?? r) as { id: string }[]).map((x) => String(x.id)));
}
