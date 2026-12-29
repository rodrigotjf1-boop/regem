import { sql } from 'drizzle-orm';
import { ligarItemDoCanal, variacoesPorCodigo } from '../delivery/ligacao-do-item';
import { linhas, listaPg, UUID, type Executor } from './alimentos.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO QUE AINDA NÃO VIROU VENDA guarda os itens como o canal mandou. Aqui, cada item diz que produtos do cadastro ele é, pela MESMA régua
// do aceite (`delivery/ligacao-do-item.ts`): o código do produto, o de uma variação e, por último, o nome igual.

const texto = (v: unknown): string => String(v ?? '').trim();
const daCanal = (i: any): any[] => (Array.isArray(i.complementosItens) ? i.complementosItens : []);
const opcoesDe = (i: any): string[] => (Array.isArray(i.opcaoIds) ? i.opcaoIds.filter((o: unknown): o is string => typeof o === 'string' && UUID.test(o)) : []);

/** Os itens de um pedido, sem o que não é item. */
export const itensCrus = (itens: unknown): any[] => (Array.isArray(itens) ? itens : []).filter((i) => i && typeof i === 'object');

/** Lê o cadastro uma vez para todos os itens e devolve, para cada um, os produtos dele: o próprio e os adicionais que são um produto. */
export async function produtosDosItens(ex: Executor, tenantId: string, itens: readonly any[]): Promise<(item: any) => string[]> {
  const codigos = [...new Set(itens.flatMap((i) => [texto(i.codigo), ...daCanal(i).map((c) => texto(c?.codigo))]).filter(Boolean))];
  const nomes = [...new Set(itens.map((i) => texto(i.descricao).toLowerCase()).filter(Boolean))];
  const opcoes = [...new Set(itens.flatMap(opcoesDe))];
  const produtos = linhas(
    await ex.execute(sql`
      select p.id::text as id, btrim(coalesce(p.codigo, '')) as codigo, lower(btrim(p.nome)) as nome from produto p
       where p.tenant_id = ${tenantId}::uuid
         and (p.codigo in (select jsonb_array_elements_text(${JSON.stringify(codigos)}::jsonb)) or lower(btrim(p.nome)) in (select jsonb_array_elements_text(${JSON.stringify(nomes)}::jsonb)))`),
  );
  const variacoes = linhas(
    await ex.execute(sql`
      select v.id::text as id, v.produto_id::text as "produtoId", v.codigo from produto_variacao v
       where v.tenant_id = ${tenantId}::uuid and v.deleted_at is null and v.codigo in (select jsonb_array_elements_text(${JSON.stringify(codigos)}::jsonb))`),
  );
  const daOpcao = opcoes.length
    ? new Map<string, string>(
        linhas(
          await ex.execute(sql`
            select o.id::text as id, o.produto_ref_id::text as produto from complemento_opcao o
             where o.tenant_id = ${tenantId}::uuid and o.id = any(${listaPg(opcoes)}::uuid[]) and o.produto_ref_id is not null`),
        ).map((o) => [String(o.id), String(o.produto)]),
      )
    : new Map<string, string>();
  const porCodigo = new Map(produtos.filter((p) => p.codigo).map((p) => [String(p.codigo), String(p.id)]));
  const porNome = new Map(produtos.map((p) => [String(p.nome), String(p.id)]));
  const porVariacao = variacoesPorCodigo(variacoes as any);
  const ligado = (i: any): string | null => ligarItemDoCanal(i, porCodigo, porVariacao, porNome).produtoId;
  return (i) => [
    ...new Set(
      [
        ligado(i),
        ...opcoesDe(i).map((o) => daOpcao.get(o) ?? null),
        // O adicional do canal se liga só pelo código: "Coca-Cola" escrito num adicional não é o produto de mesmo nome.
        ...daCanal(i).map((c) => (texto(c?.codigo) ? ligado({ codigo: texto(c.codigo) }) : null)),
      ].filter((p): p is string => !!p),
    ),
  ];
}
