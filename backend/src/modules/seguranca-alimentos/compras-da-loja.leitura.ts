import { sql, type SQL } from 'drizzle-orm';
import { sqlEntradaDeCompra, sqlQuantidadeComSinal } from '../../common/custo-loja';
import { saldoLoteSql } from '../../common/lotes';
import { marcasDe } from '../compras-prontas/insumos-da-loja.leitura';
import { linhas, listaPg, type Executor } from './alimentos.comum';
import type { CompraDoProduto, ProdutoDoEstoque } from './recolhidos-contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A LOJA COMPROU, para comparar com a lista da Anvisa: o dia, a marca que veio, de quem, e o que ainda resta de cada compra.
//
//  · Vale toda entrada de compra que não foi desfeita, também a de preço zero: a bonificação é mercadoria do mesmo jeito.
//  · A nota corrigida vale pelo lançamento de agora, e a marca e o fornecedor vêm do documento de origem (a raiz da correção).
//  · A entrada sem loja, numa empresa com várias, conta para todas: a mercadoria está em alguma delas, e o aviso é uma suspeita.

/** A loja em que se olha. `sozinha`: a empresa só tem esta, e o que ficou sem loja é dela. */
export interface OndeComprou {
  id: string;
  sozinha: boolean;
}

/** `m` é a entrada e `r`, o documento de origem dela. Toda junção casa a empresa (V130). */
const compraViva = (tenantId: string, desde: string): SQL => sql`
       m.tenant_id = ${tenantId}::uuid and m.tipo = 'entrada' and m.quantidade > 0 and m.data >= ${desde}::date
   and m.ref_tipo is distinct from 'correcao_estorno' and ${sqlEntradaDeCompra('m')}
   and not exists (select 1 from movimento_estoque x
                    where x.tenant_id = m.tenant_id and x.ref_tipo = 'correcao_estorno' and x.ref_id = m.id and x.item_id = m.item_id)`;
const RAIZ = sql`join movimento_estoque r on r.id = coalesce(m.corrige_id, m.id) and r.tenant_id = m.tenant_id
  left join compra_item ci on r.ref_tipo = 'compra_item' and ci.id = r.ref_id and ci.tenant_id = r.tenant_id`;
const MARCA = sql`nullif(btrim(coalesce(ci.marca_recebida, ci.marca)), '')`;

const produtoDe = (l: any): ProdutoDoEstoque => ({ nome: String(l.nome ?? ''), nomeComercial: l.nome_comercial ?? null, marcas: marcasDe(l.marcas) });

// ─── A empresa inteira, para o cruzamento ────────────────────────────────────

export interface CompradoNaEmpresa {
  item: string;
  /** Nula: a entrada ficou sem loja. */
  loja: string | null;
  /** O produto é de uma loja só. */
  soDa: string | null;
  dia: string;
  marca: string | null;
  produto: ProdutoDoEstoque;
}
/** Cada produto, loja, dia e marca uma vez: para saber se bate, a quantidade não importa. Sempre na mesma ordem: é ela que escolhe a marca. */
export async function lerCompradoNaEmpresa(ex: Executor, tenantId: string, desde: string): Promise<CompradoNaEmpresa[]> {
  return linhas(
    await ex.execute(sql`
      select m.item_id::text as item, m.unidade_id::text as loja, i.unidade_id::text as so_da, to_char(m.data, 'YYYY-MM-DD') as dia, ${MARCA} as marca, i.nome, i.nome_comercial, i.marcas
        from movimento_estoque m
        join item_estoque i on i.id = m.item_id and i.tenant_id = m.tenant_id and i.deleted_at is null
        ${RAIZ}
       where ${compraViva(tenantId, desde)}
       group by m.item_id, m.unidade_id, m.data, ${MARCA}, i.id
       order by m.data, ${MARCA} collate "C" nulls last, m.item_id, m.unidade_id nulls last`),
  ).map((l) => ({ item: l.item, loja: l.loja ?? null, soDa: l.so_da ?? null, dia: l.dia, marca: l.marca ?? null, produto: produtoDe(l) }));
}

// ─── Uma loja, só os produtos do aviso ───────────────────────────────────────

export interface ProdutoNaLoja extends ProdutoDoEstoque {
  id: string;
  unidade: string;
  /** Falso: foi tirado do cadastro. */
  vivo: boolean;
  /** O saldo da loja, pela mesma conta de Estoque › Produtos. */
  saldo: number;
  compras: CompraDoProduto[];
}

/** As linhas do mesmo produto e da mesma marca, no mesmo documento, são uma compra: o lote é do documento, e somado por linha dobraria. */
type Compra = { item: string; dia: string; marca: string | null; quantidade: number; fornecedor: string | null; doPedido: Set<string>; recebimento: string | null };

export async function lerProdutosNaLoja(ex: Executor, tenantId: string, loja: OndeComprou, itens: readonly string[], desde: string): Promise<Map<string, ProdutoNaLoja>> {
  const mapa = new Map<string, ProdutoNaLoja>();
  if (!itens.length) return mapa;
  const daqui = sql`(m.unidade_id = ${loja.id}::uuid or m.unidade_id is null)`;
  const entradas = linhas(
    await ex.execute(sql`
      select m.item_id::text as item, to_char(m.data, 'YYYY-MM-DD') as dia, m.quantidade::float8 as quantidade, ${MARCA} as marca, m.unidade_id is null as sem_loja,
             coalesce(rc.id, cl.id, r.id)::text as documento, f.nome as fornecedor, ci.id::text as do_pedido, rc.id::text as recebimento
        from movimento_estoque m
        ${RAIZ}
        left join compra_lista cl on cl.id = ci.lista_id and cl.tenant_id = r.tenant_id
        left join recebimento_item ri on r.ref_tipo = 'recebimento_item' and ri.id = r.ref_id and ri.tenant_id = r.tenant_id
        left join recebimento rc on rc.id = ri.recebimento_id and rc.tenant_id = r.tenant_id
        left join fornecedor f on f.id = coalesce(rc.fornecedor_id, ci.fornecedor_id, cl.fornecedor_id) and f.tenant_id = r.tenant_id
       where ${compraViva(tenantId, desde)} and m.item_id = any(${listaPg(itens)}::uuid[]) and ${daqui}
       order by m.data, m.created_at, m.id`),
  );
  const compras = new Map<string, Compra>();
  for (const e of entradas) {
    const chave = `${e.item}|${e.documento}|${e.dia}|${e.marca ?? ''}`;
    const antes = compras.get(chave);
    if (antes) antes.quantidade += Number(e.quantidade);
    else compras.set(chave, { item: e.item, dia: e.dia, marca: e.marca ?? null, quantidade: Number(e.quantidade), fornecedor: e.fornecedor ?? null, doPedido: new Set(), recebimento: e.recebimento ?? null });
    if (e.do_pedido) (compras.get(chave) as Compra).doPedido.add(e.do_pedido);
  }
  const doPedido = [...new Set([...compras.values()].flatMap((c) => [...c.doPedido]))];
  const recebimentos = [...new Set([...compras.values()].flatMap((c) => (c.recebimento ? [c.recebimento] : [])))];
  const lotes = doPedido.length || recebimentos.length
    ? linhas(
        await ex.execute(sql`
          select l.item_id::text as item, l.compra_item_id::text as do_pedido, l.recebimento_id::text as recebimento, nullif(btrim(l.codigo), '') as codigo,
                 (case when l.esgotado then 0 else greatest(${saldoLoteSql('l')}, 0) end)::float8 as sobra
            from lote l
           where l.tenant_id = ${tenantId}::uuid and l.deleted_at is null and l.item_id = any(${listaPg(itens)}::uuid[])
             and (l.compra_item_id = any(${listaPg(doPedido)}::uuid[]) or l.recebimento_id = any(${listaPg(recebimentos)}::uuid[]))
           order by l.entrada, l.created_at, l.id`),
      )
    : [];

  // A entrada sem loja, numa empresa com várias, está em alguma delas: aí o saldo sem loja entra na conta, para não dizer "acabou" à toa.
  const semLoja = new Set(entradas.filter((e) => e.sem_loja).map((e) => e.item as string));
  const cadastro = linhas(
    await ex.execute(sql`
      select i.id::text as id, i.nome, i.nome_comercial, i.marcas, coalesce(i.unidade_medida, '') as unidade, i.deleted_at is null as vivo,
             coalesce((select sum(${sqlQuantidadeComSinal}) from movimento_estoque m
                        where m.tenant_id = i.tenant_id and m.item_id = i.id
                          and (m.unidade_id = ${loja.id}::uuid or (m.unidade_id is null and (${loja.sozinha} or i.id = any(${listaPg([...semLoja])}::uuid[]))))), 0)::float8 as saldo
        from item_estoque i
       where i.tenant_id = ${tenantId}::uuid and i.id = any(${listaPg(itens)}::uuid[])`),
  );
  for (const c of cadastro) mapa.set(c.id, { id: c.id, ...produtoDe(c), unidade: c.unidade, vivo: c.vivo, saldo: Number(c.saldo), compras: [] });
  for (const c of compras.values()) {
    const dela = lotes.filter((l) => l.item === c.item && ((l.do_pedido && c.doPedido.has(l.do_pedido)) || (!l.do_pedido && l.recebimento && l.recebimento === c.recebimento)));
    mapa.get(c.item)?.compras.push({
      dia: c.dia, quantidade: Number(c.quantidade.toPrecision(12)), marca: c.marca, fornecedor: c.fornecedor,
      lotes: dela.length ? dela.map((l) => ({ codigo: l.codigo ?? null, sobra: Number(l.sobra) })) : null,
    });
  }
  return mapa;
}
