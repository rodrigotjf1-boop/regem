import { sql } from 'drizzle-orm';
import { lerEscolha, type EscolhaDaBebida } from '../../../common/bebida-pela-internet';
import { somarDias } from '../../../common/data';
import { COM_A_ORIGEM, opcaoEhOProduto } from '../../../common/fora-de-venda';
import { noPeriodoDeDias } from '../../../common/fuso-sql';
import { pedidoDoCanalConta } from '../../../common/vendas-que-contam';
import { pedeDocumentoNaVia } from '../../delivery/documento-da-via';
import { linhas, sqlInstante, uuids, type Executor } from '../comum';

// O QUE O BANCO DIZ DA BEBIDA: a escolha da empresa, onde cada produto é vendido, quanto saiu pela internet em 30 dias e o que a via do entregador
// escreve. Só leitura, uma consulta para cada coisa. Que produto É bebida quem diz é `cardapio/bebida-do-cardapio.ts`.

/** As vendas da tela: os últimos 30 dias, com hoje. */
export const DIAS_DE_VENDA = 30;

export type EscolhaGuardada = { qual: EscolhaDaBebida; em: string; quem: string | null; versao: number };
export async function lerEscolhaGuardada(ex: Executor, tenantId: string): Promise<EscolhaGuardada | null> {
  const [l] = linhas(await ex.execute(sql`select escolha, ${sqlInstante(sql`escolhida_em`)} as em, quem_nome, versao from bebida_internet where tenant_id = ${tenantId}::uuid`));
  const qual = lerEscolha(l?.escolha);
  return qual ? { qual, em: l.em, quem: l.quem_nome ?? null, versao: Number(l.versao) } : null;
}

export type OndeVende = { loja: boolean; cardapio: boolean; ifood: boolean; n99: boolean };
/**
 * Onde cada produto destas lojas é vendido hoje, pelo cadastro. Vêm o que está à venda e o que um combo à venda leva. O produto da rede (sem loja)
 * é de todas. O cardápio digital só conta na empresa que tem um no ar.
 */
export async function lerOndeVende(ex: Executor, tenantId: string, lojaIds: readonly string[]): Promise<Map<string, OndeVende>> {
  const r = await ex.execute(sql`
    select p.id::text as id, coalesce(p.ativo, true) as ativo, coalesce(p.disponivel_balcao, true) as loja,
           coalesce(p.disponivel_cardapio, true) and exists (select 1 from cardapio_config c where c.tenant_id = p.tenant_id and c.ativo) as cardapio,
           coalesce(p.no_ifood, false) and coalesce(btrim(p.codigo), '') <> '' and not coalesce(p.canais_pausados, '[]'::jsonb) ? 'ifood' as ifood,
           coalesce(p.na_99, false) and coalesce(btrim(p.codigo), '') <> '' and not coalesce(p.canais_pausados, '[]'::jsonb) ? '99food' as n99
      from produto p
     where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and (p.unidade_id is null or p.unidade_id in (${uuids(lojaIds)}))
       and (coalesce(p.ativo, true) or exists (
             select 1 from produto_combo_item ci join produto c on c.id = ci.combo_produto_id and c.tenant_id = ci.tenant_id and c.deleted_at is null and coalesce(c.ativo, true)
              where ci.tenant_id = p.tenant_id and ci.componente_produto_id = p.id and ci.deleted_at is null))`);
  return new Map(linhas(r).map((l) => [l.id, { loja: l.ativo && l.loja, cardapio: l.ativo && l.cardapio, ifood: l.ativo && l.ifood, n99: l.ativo && l.n99 }]));
}

/** O que chega por aqui não é internet: a pessoa está na loja, ou foi a loja que lançou. */
const NA_LOJA = sql.raw(`('totem', 'gogem', 'balcao', 'mesa', 'pdv', 'manual')`);
/** Quantos de cada produto saíram por pedido da internet em 30 dias (cardápio digital, WhatsApp, iFood, 99 e os outros), pela régua dos relatórios. */
export async function contarPelaInternet(ex: Executor, tenantId: string, lojaId: string | null, hoje: string): Promise<Map<string, number>> {
  const r = await ex.execute(sql`
    with pedidos as (
      select distinct pe.comanda_id as id from pedido_externo pe
       where ${pedidoDoCanalConta({ tenantId, unidade: lojaId, periodo: (coluna) => noPeriodoDeDias(sql.raw(coluna), somarDias(hoje, 1 - DIAS_DE_VENDA), hoje) })}
         and pe.comanda_id is not null and lower(coalesce(pe.canal, '')) not in ${NA_LOJA})
    select ci.produto_id::text as id, sum(ci.quantidade)::float8 as quantidade
      from pedidos p join comanda_item ci on ci.comanda_id = p.id and ci.tenant_id = ${tenantId}::uuid
     where ci.produto_id is not null
     group by 1`);
  return new Map(linhas(r).map((l) => [l.id, Math.max(Math.round(Number(l.quantidade)), 0)]));
}

/**
 * As opções à venda no cardápio digital que não são produto nenhum e de que o insumo também não diz se tem álcool: por elas, a regra não tem como
 * valer. Devolve o nome e de que produto são; quem chama fica com as que têm nome de bebida.
 */
export async function lerOpcoesSoltas(ex: Executor, tenantId: string, lojaIds: readonly string[]): Promise<{ nome: string; produto: string }[]> {
  const r = await ex.execute(sql`
    select o.nome, min(dono.nome) as produto
      from complemento_opcao o ${COM_A_ORIGEM}
      join complemento_grupo g on g.id = o.grupo_id and g.tenant_id = o.tenant_id and g.deleted_at is null
      join produto dono on dono.id = g.produto_id and dono.tenant_id = o.tenant_id and dono.deleted_at is null and coalesce(dono.ativo, true)
                       and coalesce(dono.disponivel_cardapio, true) and (dono.unidade_id is null or dono.unidade_id in (${uuids(lojaIds)}))
      left join item_estoque ie on ie.id = coalesce(o.item_id, origem.item_id) and ie.tenant_id = o.tenant_id
     where o.tenant_id = ${tenantId}::uuid and o.deleted_at is null and ie.alcool is null
       and not exists (select 1 from produto p where p.tenant_id = o.tenant_id and p.deleted_at is null and ${opcaoEhOProduto})
     group by o.nome order by o.nome`);
  return linhas(r).map((l) => ({ nome: String(l.nome ?? ''), produto: String(l.produto ?? '') }));
}

/** A via do entregador pede documento? Sem configuração nenhuma, pede: é o de fábrica. */
export async function lerVia(ex: Executor, tenantId: string): Promise<boolean> {
  return linhas(await ex.execute(sql`select cupom_layout from delivery_config where tenant_id = ${tenantId}::uuid`)).every((l) => pedeDocumentoNaVia(l.cupom_layout));
}
