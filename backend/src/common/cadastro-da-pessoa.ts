import { sql } from 'drizzle-orm';
import { sqlChaveTelefone, telefoneCadastro } from './telefone-chave';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O CADASTRO DA PESSOA, para quem dá um cupom ou um prêmio só dela: o mais recente com o mesmo telefone; sem nenhum, nasce agora.
 *
 * Quem chama trava a própria conta, e não o cadastro: um pedido novo da mesma pessoa pode criá-lo entre a procura e o insert. Aí vale o dele, em vez
 * de a repetição do telefone derrubar a transação inteira.
 */
export async function cadastroDaPessoa(
  tx: { execute(q: any): Promise<any> }, tenantId: string, o: { chave: string; nome: string | null; telefone: string },
): Promise<string> {
  const linhas = (r: any): any[] => r?.rows ?? r ?? [];
  const achar = async (): Promise<string | undefined> =>
    linhas(await tx.execute(sql`
      select id::text as id from cliente where tenant_id = ${tenantId}::uuid and ${sqlChaveTelefone(sql`telefone`)} = ${o.chave} order by ultimo_pedido_em desc nulls last, criado_em limit 1`))[0]?.id;
  const ja = await achar();
  if (ja) return ja;
  const [novo] = linhas(await tx.execute(sql`
    insert into cliente (tenant_id, nome, telefone) values (${tenantId}::uuid, ${o.nome}, ${telefoneCadastro(o.telefone)}) on conflict do nothing returning id::text as id`));
  const id = novo?.id ?? (await achar());
  if (!id) throw new Error('o cadastro da pessoa não ficou gravado');
  return id;
}
