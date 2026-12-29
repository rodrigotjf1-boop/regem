import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { linhas, naVezDaEmpresa, type Executor } from './alimentos.comum';
import { lerCompradoNaEmpresa, type CompradoNaEmpresa } from './compras-da-loja.leitura';
import { MESES_DE_COMPRA, TEXTOS_GUARDADOS, type AvisoGuardado, type CompraDoProduto, type Cruzado, type ItemComprado } from './recolhidos-contas';

// A LISTA DA ANVISA × AS COMPRAS DE UMA EMPRESA, gravado: um aviso por loja, produto do estoque e processo. Repetir com a mesma lista não muda
// nada, e o aviso que a loja já conferiu continua o mesmo (a conferência é dele). O que já foi achado não sai daqui, nem quando a Anvisa tira o
// texto da lista: é o que a loja viu. Quem decide se ele ainda aparece é a leitura da tela, pelas compras de agora.

export async function lerListaGuardada(ex: Executor): Promise<AvisoGuardado[]> {
  return linhas(
    await ex.execute(sql`
      select processo, produto, empresa, medida, risco, to_char(publicado_em, 'YYYY-MM-DD') as publicado_em
        from anvisa_aviso order by publicado_em desc, processo, chave`),
  ).map((l) => ({ processo: l.processo, produto: l.produto, empresa: l.empresa ?? null, medida: l.medida, risco: l.risco ?? null, publicadoEm: l.publicado_em }));
}

/** O que conta para uma loja: o que ela comprou, e o que ficou sem loja, a não ser que o produto seja só de outra. */
export function itensDaLoja(comprado: readonly CompradoNaEmpresa[], lojaId: string): ItemComprado[] {
  const itens = new Map<string, ItemComprado & { compras: CompraDoProduto[] }>();
  for (const c of comprado) {
    if (c.loja ? c.loja !== lojaId : c.soDa && c.soDa !== lojaId) continue;
    const item = itens.get(c.item) ?? { id: c.item, produto: c.produto, compras: [] };
    item.compras.push({ dia: c.dia, quantidade: 1, marca: c.marca, fornecedor: null, lotes: null });
    itens.set(c.item, item);
  }
  return [...itens.values()];
}

export type Recolhido = Pick<Cruzado, 'marca' | 'textos' | 'empresa' | 'medida' | 'risco' | 'publicadoEm'>;
/** O que fica gravado depois desta comparação; nulo quando não muda nada. Os textos de antes continuam, e vale a publicação mais nova. */
export function juntarRecolhido(antes: Recolhido | null, novo: Recolhido): Recolhido | null {
  const { marca, publicadoEm, empresa, medida, risco } = novo;
  if (!antes) return { marca, textos: novo.textos.slice(0, TEXTOS_GUARDADOS), empresa, medida, risco, publicadoEm };
  const vale = publicadoEm >= antes.publicadoEm ? novo : antes;
  const depois: Recolhido = {
    marca, textos: [...new Set([...novo.textos, ...antes.textos])].slice(0, TEXTOS_GUARDADOS), empresa: vale.empresa, medida: vale.medida, risco: vale.risco, publicadoEm: vale.publicadoEm,
  };
  const igual = (Object.keys(depois) as (keyof Recolhido)[]).every((k) => JSON.stringify(depois[k]) === JSON.stringify(antes[k]));
  return igual ? null : depois;
}

const chave = (loja: string, item: string, processo: string): string => `${loja}|${item}|${processo}`;

/**
 * Compara as compras de uma empresa com a lista já preparada (`prepararLista`) e grava o que mudou, com o carimbo de qual lista foi. `listaEm` é
 * o `leu_em` dela, como o banco o escreve. A leitura pesada vem antes da vez da empresa.
 */
export async function cruzarEmpresa(
  db: DrizzleDB, tenantId: string, comparar: (itens: readonly ItemComprado[], hoje: string) => Cruzado[], listaEm: string, agora: number,
): Promise<{ achados: number; novos: number }> {
  const lojas = linhas(
    await db.execute(sql`
      select u.id::text as id, u.timezone as fuso
        from unidade u left join alimentos_config c on c.unidade_id = u.id and c.tenant_id = u.tenant_id
       where u.tenant_id = ${tenantId}::uuid and u.deleted_at is null and coalesce(c.ler_anvisa, true)
       order by u.id`),
  ).map((l) => ({ id: l.id as string, hoje: relogioDaLoja(l.fuso).dia(agora) }));
  const primeiro = lojas.map((l) => l.hoje).sort()[0];
  const comprado = primeiro ? await lerCompradoNaEmpresa(db, tenantId, somarMeses(primeiro, -MESES_DE_COMPRA)) : [];
  const achados = lojas.flatMap((l) => comparar(itensDaLoja(comprado, l.id), l.hoje).map((c) => ({ ...c, loja: l.id })));

  return naVezDaEmpresa(db, tenantId, async (tx) => {
    const guardados = new Map<string, Recolhido>(
      linhas(
        await tx.execute(sql`
          select unidade_id::text as loja, item_id::text as item, processo, marca, textos, empresa, medida, risco, to_char(publicado_em, 'YYYY-MM-DD') as publicado_em
            from alimentos_recolhido where tenant_id = ${tenantId}::uuid`),
      ).map((l) => [chave(l.loja, l.item, l.processo), { marca: l.marca, textos: l.textos, empresa: l.empresa ?? null, medida: l.medida, risco: l.risco ?? null, publicadoEm: l.publicado_em }]),
    );
    let novos = 0;
    const gravar = achados.flatMap((c) => {
      const antes = guardados.get(chave(c.loja, c.itemId, c.processo)) ?? null;
      const depois = juntarRecolhido(antes, c);
      if (!depois) return [];
      if (!antes) novos++;
      const { publicadoEm, ...resto } = depois;
      return [{ loja: c.loja, item: c.itemId, processo: c.processo, ...resto, publicado_em: publicadoEm }];
    });
    const em = new Date(agora).toISOString();
    if (gravar.length)
      await tx.execute(sql`
        insert into alimentos_recolhido (tenant_id, unidade_id, item_id, processo, marca, textos, empresa, medida, risco, publicado_em, achado_em)
        select ${tenantId}::uuid, x.loja, x.item, x.processo, x.marca, x.textos, x.empresa, x.medida, x.risco, x.publicado_em, ${em}::timestamptz
          from jsonb_to_recordset(${JSON.stringify(gravar)}::jsonb)
               as x(loja uuid, item uuid, processo text, marca text, textos jsonb, empresa text, medida text, risco text, publicado_em date)
        on conflict (tenant_id, unidade_id, item_id, processo) do update
           set marca = excluded.marca, textos = excluded.textos, empresa = excluded.empresa, medida = excluded.medida, risco = excluded.risco, publicado_em = excluded.publicado_em`);
    await tx.execute(sql`
      insert into alimentos_cruzamento (tenant_id, fez_em, lista_em) values (${tenantId}::uuid, ${em}::timestamptz, ${listaEm}::timestamptz)
      on conflict (tenant_id) do update set fez_em = excluded.fez_em, lista_em = excluded.lista_em`);
    return { achados: achados.length, novos };
  });
}
