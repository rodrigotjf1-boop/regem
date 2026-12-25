import { sql, type SQL } from 'drizzle-orm';
import type { Conversao } from '../../common/conversao-unidade';
import { sqlLojasDoItem, sqlMinimoDaLoja, sqlSaldoDaLoja } from '../../common/custo-loja';
import { fusoValido } from '../../common/dia-util';
import { linhas, listaPg, type Executor, type Loja } from './compras-prontas.comum';
import type { Entrega, PedidoAberto } from './quanto-pedir';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A CONTA PRECISA DE CADA INSUMO DA LOJA: o saldo e o mínimo (os mesmos de Estoque › Produtos), as embalagens do cadastro, de
// quem se compra, e o que já está pedido e não chegou. Uma consulta para tudo, nunca uma por insumo.

export type InsumoDaLoja = {
  id: string;
  /** O nome comercial, se houver: é ele que está na nota e na embalagem (V119). */
  nome: string;
  unidade: string;
  saldo: number;
  minimo: number;
  marcas: string[];
  conversoes: Conversao[];
  /** O fornecedor principal do cadastro, e todos os ligados. */
  principal: string | null;
  ligados: string[];
};

export const marcasDe = (v: unknown): string[] => (Array.isArray(v) ? v.map((m) => String(m ?? '').trim()).filter(Boolean) : []);

/** Com `so`, só estes. Na empresa de uma loja só, o que ficou sem loja é dela. */
function sqlDosInsumos(tenantId: string, loja: Pick<Loja, 'id' | 'sozinha'>, so?: readonly string[]): SQL {
  const atual = loja.sozinha ? null : loja.id;
  return sql`
      with insumos as (
        select i.id, coalesce(nullif(btrim(i.nome_comercial), ''), i.nome) as nome, i.unidade_medida, i.marcas, i.fornecedor_id,
               coalesce(sum(mv.saldo), 0)::float8 as saldo, coalesce(sum(${sqlMinimoDaLoja}), 0)::float8 as minimo
          from item_estoque i
          ${sqlLojasDoItem(atual)}
          ${sqlSaldoDaLoja(tenantId, atual)}
         where i.tenant_id = ${tenantId}::uuid and i.deleted_at is null
           ${atual ? sql`and (i.unidade_id = ${atual}::uuid or i.unidade_id is null)` : sql``}
           ${so ? sql`and i.id = any(${listaPg(so)}::uuid[])` : sql``}
         group by i.id
      )
      select i.id::text as id, i.nome, i.unidade_medida as unidade, i.marcas, i.saldo, i.minimo, p.id::text as principal,
             coalesce((select jsonb_agg(jsonb_build_object('unidadeDe', c.unidade_de, 'fator', c.fator, 'unidadePara', c.unidade_para) order by c.created_at, c.id)
                         from item_conversao c where c.tenant_id = ${tenantId}::uuid and c.item_id = i.id), '[]'::jsonb) as conversoes,
             coalesce((select jsonb_agg(distinct l.fornecedor_id::text)
                         from item_fornecedor l join fornecedor f on f.id = l.fornecedor_id and f.tenant_id = l.tenant_id and f.deleted_at is null
                        where l.tenant_id = ${tenantId}::uuid and l.item_id = i.id), '[]'::jsonb) as ligados
        from insumos i
        left join fornecedor p on p.id = i.fornecedor_id and p.tenant_id = ${tenantId}::uuid and p.deleted_at is null`;
}
const montarInsumo = (l: any): InsumoDaLoja => ({
  id: String(l.id),
  nome: String(l.nome ?? ''),
  unidade: String(l.unidade ?? ''),
  saldo: Number(l.saldo ?? 0),
  minimo: Number(l.minimo ?? 0),
  marcas: marcasDe(l.marcas),
  conversoes: (l.conversoes ?? []) as Conversao[],
  principal: l.principal ?? null,
  ligados: (l.ligados ?? []) as string[],
});

export async function lerInsumos(ex: Executor, tenantId: string, loja: Pick<Loja, 'id' | 'sozinha'>, so?: readonly string[]): Promise<InsumoDaLoja[]> {
  return linhas(await ex.execute(sqlDosInsumos(tenantId, loja, so))).map(montarInsumo);
}

// ─── Os dias de entrega ──────────────────────────────────────────────────────

export type FornecedorQueEntrega = Entrega & { id: string; nome: string };

/** Os fornecedores com algum dia de entrega marcado (`compra_fornecedor`): sem o dia, não há conta nem rascunho. */
export async function lerQuemEntrega(ex: Executor, tenantId: string): Promise<FornecedorQueEntrega[]> {
  const lidos = linhas(
    await ex.execute(sql`
      select f.id::text as id, f.nome, c.dias, to_char(c.entrega_as, 'HH24:MI') as entrega_as, to_char(c.pede_ate, 'HH24:MI') as pede_ate
        from compra_fornecedor c join fornecedor f on f.id = c.fornecedor_id and f.tenant_id = c.tenant_id and f.deleted_at is null
       where c.tenant_id = ${tenantId}::uuid and cardinality(c.dias) > 0
       order by lower(f.nome), f.id`),
  );
  return lidos.map((l: any) => ({
    id: String(l.id),
    nome: String(l.nome ?? ''),
    dias: ((l.dias ?? []) as unknown[]).map(Number),
    entregaAs: l.entrega_as ?? null,
    pedeAte: l.pede_ate ?? null,
  }));
}

// ─── O que já está pedido ────────────────────────────────────────────────────

/** Sem a data combinada, espera-se uma semana depois de feito. */
const ESPERA_SEM_DATA = 7;

/** O pedido sem loja numa empresa com várias não é de nenhuma: vem marcado, e a conta não o usa. */
const sqlDosPedidos = (tenantId: string, loja: Pick<Loja, 'id' | 'fuso' | 'sozinha'>): SQL => sql`
      select ci.item_id::text as item, l.id::text as lista, l.nome, sum(ci.quantidade)::float8 as quantidade,
             to_char(coalesce(l.data_recebimento, (l.created_at at time zone ${fusoValido(loja.fuso)}::text)::date + ${ESPERA_SEM_DATA}::int), 'YYYY-MM-DD') as esperado,
             ${loja.sozinha ? sql`true` : sql`(l.unidade_id is not null)`} as da_loja
        from compra_lista l join compra_item ci on ci.lista_id = l.id and ci.tenant_id = l.tenant_id
       where l.tenant_id = ${tenantId}::uuid and l.status = 'aberta' and l.deleted_at is null
         and (l.unidade_id = ${loja.id}::uuid or l.unidade_id is null)
       group by ci.item_id, l.id`;

/**
 * Os insumos e os pedidos abertos de cada um, num retrato só do banco. Em duas consultas, a mercadoria que chega entre uma e outra
 * contaria duas vezes (no saldo e no que está pedido) ou nenhuma.
 */
export async function lerEstoqueEPedidos(
  ex: Executor, tenantId: string, loja: Pick<Loja, 'id' | 'fuso' | 'sozinha'>, so?: readonly string[],
): Promise<{ insumos: InsumoDaLoja[]; pedidos: Map<string, PedidoAberto[]> }> {
  const lidas = linhas(
    await ex.execute(sql`
      select 'insumo' as o_que, to_jsonb(i) as linha from (${sqlDosInsumos(tenantId, loja, so)}) i
      union all
      select 'pedido', to_jsonb(p) from (${sqlDosPedidos(tenantId, loja)}) p`),
  );
  const pedidos = new Map<string, PedidoAberto[]>();
  for (const { o_que, linha: l } of lidas) {
    if (o_que !== 'pedido') continue;
    const p: PedidoAberto = { listaId: l.lista, nome: String(l.nome ?? ''), quantidade: Number(l.quantidade), esperado: l.esperado, daLoja: !!l.da_loja };
    const lista = pedidos.get(l.item);
    if (lista) lista.push(p);
    else pedidos.set(l.item, [p]);
  }
  for (const lista of pedidos.values()) lista.sort((a, b) => (a.esperado + a.listaId < b.esperado + b.listaId ? -1 : 1));
  return { insumos: lidas.filter((l) => l.o_que === 'insumo').map((l) => montarInsumo(l.linha)), pedidos };
}
