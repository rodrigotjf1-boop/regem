import { sql } from 'drizzle-orm';
import { sqlTrava, sqlTravaNoProduto } from './fora-de-venda';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Pausa por falta de estoque POR LOJA (mig 260 — decisão do dono: "a pausa por falta em
// estoque é só por unidade"). Uma linha por (produto, loja) em `produto_pausa_estoque`.
// `produto.pausado_estoque` segue existindo como "pausado em TODAS as lojas": é o que vale
// para empresa sem loja cadastrada e para quem ainda não conhece a loja.
//
// A mesma linha guarda o produto TIRADO DE VENDA (`fora-de-venda.ts`): pausado com o motivo da trava, que só o PIN tira.

const rows = (r: any) => (r.rows ?? r) as any[];

export async function lojasAtivas(db: any, tenantId: string): Promise<string[]> {
  const r = await db.execute(
    sql`select id from unidade where tenant_id = ${tenantId} and deleted_at is null order by id`,
  );
  return rows(r).map((x) => x.id);
}

// A loja de um cardápio/canal: a dele; se não tem, a única loja da empresa; se a empresa
// tem várias e o cardápio é da rede (ou não tem loja nenhuma) → null = vale o campo antigo.
export async function lojaDoCanal(
  db: any,
  tenantId: string,
  unidadeId: string | null | undefined,
): Promise<string | null> {
  if (unidadeId) return unidadeId;
  const lojas = await lojasAtivas(db, tenantId);
  return lojas.length === 1 ? lojas[0] : null;
}

// Produtos pausados NAQUELA loja e, dentre eles, os tirados de venda — numa leitura só. O tirado de venda quando a empresa
// ainda não tinha loja (a trava está no produto) vale em todas as que vieram depois.
export async function pausasDaLoja(
  db: any,
  tenantId: string,
  unidadeId: string,
  produtoIds: string[] | null = null,
): Promise<{ pausados: Set<string>; foraDeVenda: Set<string> }> {
  if (produtoIds && !produtoIds.length) return { pausados: new Set(), foraDeVenda: new Set() };
  const r = await db.execute(sql`
    select pe.produto_id, ${sqlTrava('pe')} as trava from produto_pausa_estoque pe
     where pe.tenant_id = ${tenantId} and pe.unidade_id = ${unidadeId}
       and pe.pausado = true and pe.deleted_at is null
       ${produtoIds ? sql`and pe.produto_id in ${produtoIds}` : sql``}
    union all
    select p.id, true from produto p
     where p.tenant_id = ${tenantId} and ${sqlTravaNoProduto('p')}
       ${produtoIds ? sql`and p.id in ${produtoIds}` : sql``}`);
  const lidas = rows(r);
  return {
    pausados: new Set(lidas.map((x) => x.produto_id)),
    foraDeVenda: new Set(lidas.filter((x) => x.trava === true).map((x) => x.produto_id)),
  };
}

// Produtos pausados NAQUELA loja (por estoque ou tirados de venda).
export async function pausadosNaLoja(
  db: any,
  tenantId: string,
  unidadeId: string,
  produtoIds: string[] | null = null,
): Promise<Set<string>> {
  return (await pausasDaLoja(db, tenantId, unidadeId, produtoIds)).pausados;
}

export type LojaPausada = { id: string; nome: string; foraDeVenda?: true };

// produto → lojas em que está pausado (com o nome da loja, para a tela de gestão). `foraDeVenda` = é a trava, não o estoque.
export async function pausasPorProduto(
  db: any,
  tenantId: string,
): Promise<Map<string, LojaPausada[]>> {
  const r = await db.execute(sql`
    select pe.produto_id, un.id, un.nome, ${sqlTrava('pe')} as trava
      from produto_pausa_estoque pe
      join unidade un on un.id = pe.unidade_id and un.deleted_at is null
     where pe.tenant_id = ${tenantId} and pe.pausado = true and pe.deleted_at is null
    union all
    select p.id, un.id, un.nome, true
      from produto p
      join unidade un on un.tenant_id = p.tenant_id and un.deleted_at is null
     where p.tenant_id = ${tenantId} and p.deleted_at is null and ${sqlTravaNoProduto('p')}
     order by 3, 2`);
  const mapa = new Map<string, LojaPausada[]>();
  for (const x of rows(r)) {
    const l = mapa.get(x.produto_id) ?? [];
    const ja = l.find((y) => y.id === x.id);
    if (ja) {
      if (x.trava === true) ja.foraDeVenda = true;
      continue;
    }
    l.push({ id: x.id, nome: x.nome, ...(x.trava === true ? { foraDeVenda: true as const } : {}) });
    mapa.set(x.produto_id, l);
  }
  return mapa;
}
