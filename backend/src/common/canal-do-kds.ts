import { sql, type SQL } from 'drizzle-orm';
import { equipamento, producaoPedido } from '../db/schema';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CANAL DE CADA KDS NA COZINHA (pedido do dono, 21/12/2026): a loja com a cozinha do balcão e a do delivery separadas quer
// que o pedido de balcão, totem e retirada caia só nos KDS do balcão, e a entrega só nos do delivery. O canal já era escolhido
// em Configurações › Produção & KDS › "Telas de KDS" (`kds_tela_ajuste.abertura->>'canal'`, mig 547), mas só ESCONDIA na tela:
// a batata marcada nas duas fritadeiras criava cartão nas duas, o da fritadeira errada ficava escondido e o pedido nunca ficava
// pronto. Agora o canal também decide PARA ONDE o pedido vai. A régua é uma só, aqui (V74):
//
//  · balcão = tudo o que não é entrega (balcão, mesa, comanda, garçom, totem e a RETIRADA); delivery = a entrega;
//  · KDS sem canal escolhido, ou com "Todos", recebe os dois;
//  · o KDS de outro canal conta, para aquela venda, como um KDS desligado: o item segue para o que mais o receberia (setor,
//    outro KDS, papel). As impressoras não têm canal.

export type CanalDaCozinha = 'balcao' | 'delivery';
export const CANAIS_DA_COZINHA: readonly CanalDaCozinha[] = ['balcao', 'delivery'];

/** O canal de uma venda pela origem do cartão: a entrega é delivery; todo o resto (também a retirada) é balcão. */
export const canalDaOrigem = (origem: string | null | undefined): CanalDaCozinha => (origem === 'delivery' ? 'delivery' : 'balcao');

/** O KDS com este canal ("balcao", "delivery", "todos" ou nada escolhido) recebe a venda desta origem? */
export function kdsRecebeAOrigem(canalDoKds: string | null | undefined, origem: string | null | undefined): boolean {
  return canalDoKds === 'balcao' || canalDoKds === 'delivery' ? canalDoKds === canalDaOrigem(origem) : true;
}

/** Os cartões que a tela aberta neste canal mostra — `null` = sem filtro ("todos" ou vazio). Para o `where` de `producao_pedido`. */
export function cartoesDoCanal(canal: string | null | undefined): SQL | null {
  if (canal === 'delivery') return sql`${producaoPedido.origem} = 'delivery'`;
  if (canal === 'balcao') return sql`${producaoPedido.origem} <> 'delivery'`;
  return null;
}

/**
 * O canal gravado de um KDS, em SQL (`id` e `tenant` = as colunas do equipamento na consulta de fora). `to_jsonb`: a leitura
 * não quebra num banco ainda sem a coluna da mig 547. A empresa vale nas duas pontas (V130).
 */
export const sqlCanalDoKds = (id: SQL, tenant: SQL): SQL =>
  sql`(select to_jsonb(aj) -> 'abertura' ->> 'canal' from kds_tela_ajuste aj where aj.id = ${id} and aj.tenant_id = ${tenant})`;

/** No `where` de quem lê os destinos (com `equipamento` na consulta): fora o KDS do OUTRO canal. A impressora não tem canal. */
export function equipamentoRecebeAOrigem(origem: string | null | undefined): SQL {
  const outro: CanalDaCozinha = canalDaOrigem(origem) === 'delivery' ? 'balcao' : 'delivery';
  return sql`${sqlCanalDoKds(sql`${equipamento.id}`, sql`${equipamento.tenantId}`)} is distinct from ${outro}`;
}

/** O canal escolhido de cada KDS da empresa que atende UM canal só (o que não está no mapa recebe os dois). Uma consulta. */
export async function canaisDosKds(db: any, tenantId: string): Promise<Map<string, CanalDaCozinha>> {
  const r: any = await db.execute(sql`
    select e.id, ${sqlCanalDoKds(sql`e.id`, sql`e.tenant_id`)} as canal
      from equipamento e
     where e.tenant_id = ${tenantId} and e.tipo = 'kds'`);
  const mapa = new Map<string, CanalDaCozinha>();
  for (const k of (r.rows ?? r) as any[]) if (k.canal === 'balcao' || k.canal === 'delivery') mapa.set(String(k.id), k.canal);
  return mapa;
}
