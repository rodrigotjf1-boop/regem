import { sql } from 'drizzle-orm';
import { sqlPrecoDoCardapio } from '../../common/preco-do-canal';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type SecaoDoPdf = { nome: string; itens: any[] };

/**
 * As seções do PDF do "Enviar cardápio" (a reserva de quando a imagem não sai — `WhatsappService.pdfDoCardapio`): as categorias
 * ativas na ordem do cadastro, cada uma com os produtos ativos dela — a PRINCIPAL e o "Também aparece em" (mig 610: o mesmo
 * produto em cada categoria marcada, como no link e no cardápio em imagem — C-2) —, e no fim "Outros" com o produto que não
 * aparece em nenhuma categoria ativa (sem categoria, ou só em categoria desligada). O produto apagado nunca entra. O preço de
 * cada item, nas duas consultas, é o do CARDÁPIO DIGITAL (mig 609, P-2; vazio = o do balcão — `sqlPrecoDoCardapio`): o PDF vai
 * ao cliente do WhatsApp, que paga o do cardápio.
 */
export async function secoesDoPdf(db: { execute: (q: any) => Promise<any> }, tenantId: string): Promise<SecaoDoPdf[]> {
  const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
  const catRows = await db.execute(sql`
    select id, nome from categoria_produto
     where tenant_id = ${tenantId} and coalesce(ativo, true) = true and deleted_at is null
     order by ordem, nome
  `);
  const categorias: SecaoDoPdf[] = [];
  for (const c of linhas(catRows)) {
    const prods = await db.execute(sql`
      select p.id, p.nome, p.descricao, ${sqlPrecoDoCardapio('p')} as "precoVenda",
             p.preco_promocional as "precoPromocional", p.imagem_ref as "imagemUrl"
        from produto p
       where p.tenant_id = ${tenantId} and p.deleted_at is null and coalesce(p.ativo, true) = true
         and (p.categoria_id = ${c.id}
              or exists (select 1 from produto_categoria_extra e
                          where e.tenant_id = p.tenant_id and e.produto_id = p.id and e.categoria_id = ${c.id}
                            and e.deleted_at is null))
       order by p.nome
    `);
    const itens = linhas(prods).map((p: any) => ({ ...p }));
    if (itens.length) categorias.push({ nome: c.nome, itens });
  }
  // Produtos SEM categoria ativa nenhuma (nem a principal, nem uma do "Também aparece em") ficavam de fora — vão numa seção
  // "Outros" no fim, para o cardápio não sair incompleto.
  const semCat = await db.execute(sql`
    select p.id, p.nome, p.descricao, ${sqlPrecoDoCardapio('p')} as "precoVenda",
           p.preco_promocional as "precoPromocional", p.imagem_ref as "imagemUrl"
      from produto p
     where p.tenant_id = ${tenantId} and p.deleted_at is null and coalesce(p.ativo, true) = true
       and (p.categoria_id is null or not exists (
         select 1 from categoria_produto c
          where c.id = p.categoria_id and coalesce(c.ativo, true) = true and c.deleted_at is null
       ))
       and not exists (
         select 1 from produto_categoria_extra e
           join categoria_produto c on c.id = e.categoria_id and c.tenant_id = e.tenant_id
                                   and coalesce(c.ativo, true) = true and c.deleted_at is null
          where e.tenant_id = p.tenant_id and e.produto_id = p.id and e.deleted_at is null
       )
     order by p.nome
  `);
  const outros = linhas(semCat).map((p: any) => ({ ...p }));
  if (outros.length) categorias.push({ nome: 'Outros', itens: outros });
  return categorias;
}
