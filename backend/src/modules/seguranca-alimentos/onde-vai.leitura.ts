import { sql } from 'drizzle-orm';
import { foraDeVendaAqui } from '../../common/fora-de-venda';
import { linhas, type Executor } from './alimentos.comum';

// EM QUE PRATOS UM INSUMO VAI, pela ficha técnica: na ficha do prato, numa ficha dentro dela ou num insumo que a casa prepara (o molho). A linha
// que só vale no delivery ou só no balcão também conta: o que foi recolhido importa em qualquer canal. O combo não aparece: ele sai de venda
// junto com o prato que leva.

/** Uma ficha dentro da outra, até aqui. Mais fundo que isto é uma ficha que se contém. */
const NIVEIS = 6;

export interface PratoQueLeva {
  id: string;
  nome: string;
  /** Tirado de venda nesta loja. */
  fora: boolean;
}
export interface OndeVai {
  pratos: PratoQueLeva[];
  /** Os complementos que levam o insumo direto, sem ser um produto: quem pausa é a loja, no cardápio. */
  complementos: string[];
}

export async function ondeVai(ex: Executor, tenantId: string, lojaId: string, itemId: string): Promise<OndeVai> {
  const lidos = linhas(
    await ex.execute(sql`
      with recursive fichas(id, nivel) as (
        select fi.ficha_id, 1
          from ficha_ingrediente fi join ficha_tecnica f on f.id = fi.ficha_id and f.tenant_id = fi.tenant_id and f.deleted_at is null
         where fi.tenant_id = ${tenantId}::uuid and fi.item_id = ${itemId}::uuid and fi.deleted_at is null
        union
        select fi.ficha_id, x.nivel + 1
          from fichas x
          join ficha_ingrediente fi on fi.tenant_id = ${tenantId}::uuid and fi.deleted_at is null
           and (fi.sub_ficha_id = x.id or fi.item_id in (select i.id from item_estoque i where i.tenant_id = ${tenantId}::uuid and i.ficha_id = x.id and i.deleted_at is null))
          join ficha_tecnica f on f.id = fi.ficha_id and f.tenant_id = fi.tenant_id and f.deleted_at is null
         where x.nivel < ${NIVEIS}::int),
      itens as (
        select ${itemId}::uuid as id
        union
        select i.id from item_estoque i where i.tenant_id = ${tenantId}::uuid and i.deleted_at is null and i.ficha_id in (select id from fichas))
      select 'prato' as que, p.id::text as id, p.nome
        from produto p
       where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and coalesce(p.ativo, true) and (p.unidade_id is null or p.unidade_id = ${lojaId}::uuid)
         and (p.ficha_id in (select id from fichas) or p.item_id in (select id from itens))
      union
      select 'complemento', null, o.nome
        from complemento_opcao o
        join complemento_grupo g on g.id = o.grupo_id and g.tenant_id = o.tenant_id and g.deleted_at is null
        join produto p on p.id = g.produto_id and p.tenant_id = g.tenant_id and p.deleted_at is null and coalesce(p.ativo, true)
       where o.tenant_id = ${tenantId}::uuid and o.deleted_at is null and o.produto_ref_id is null and o.item_id in (select id from itens)`),
  );
  const pratos = lidos.filter((l) => l.que === 'prato');
  const fora = new Set((await foraDeVendaAqui(ex, tenantId, lojaId, pratos.map((p) => p.id as string))).map((p) => p.id));
  const porNome = (a: string, b: string): number => a.localeCompare(b, 'pt-BR');
  return {
    pratos: pratos.map((p) => ({ id: p.id as string, nome: String(p.nome), fora: fora.has(p.id) })).sort((a, b) => porNome(a.nome, b.nome)),
    complementos: lidos.filter((l) => l.que === 'complemento').map((l) => String(l.nome)).sort(porNome),
  };
}
