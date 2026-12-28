import { sql, type SQL } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** O ajuste `c` que vale para o pedido `p`: o da loja dele, senão o da empresa; o de OUTRA filial nunca (V59). */
export function sqlConfigDoPedido(p: string): SQL {
  if (!/^[a-z_][a-z0-9_]*$/.test(p)) throw new Error(`apelido inválido: ${p}`);
  const a = sql.raw(p);
  return sql`join lateral (
      select k.anotaai_avisa_pronto from cardapio_config k
       where k.tenant_id = ${a}.tenant_id and (k.unidade_id is not distinct from ${a}.unidade_id or k.unidade_id is null)
       order by (k.unidade_id is not distinct from ${a}.unidade_id) desc, k.id limit 1) c on true`;
}

/**
 * Destes pedidos, quais são retiradas do Anota AI que o Regem avisa quando ficam prontas (o ajuste da loja, mig 652)? É o que deixa o
 * atendente prometer "assim que ficar pronto, você recebe um aviso aqui". Só consulta se houver um candidato e nunca rejeita: sem
 * conseguir ler, o atendente não promete.
 */
export async function prontoAvisadoPeloRegem(db: any, tenantId: string, pedidos: readonly any[]): Promise<Set<string>> {
  const ids = pedidos.filter((p) => p?.canal === 'anotaai' && p?.tipo === 'retirada' && UUID.test(String(p?.id))).map((p) => String(p.id));
  if (!ids.length) return new Set();
  try {
    const r: any = await db.execute(sql`
      select p.id from pedido_externo p ${sqlConfigDoPedido('p')}
       where p.tenant_id = ${tenantId}::uuid and p.id = any(${`{${ids.join(',')}}`}::uuid[])
         and p.cliente_telefone is not null and c.anotaai_avisa_pronto`);
    return new Set((r?.rows ?? r ?? []).map((l: any) => String(l.id)));
  } catch {
    return new Set();
  }
}
