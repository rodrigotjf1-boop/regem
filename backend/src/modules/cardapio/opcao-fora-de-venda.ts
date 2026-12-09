/* eslint-disable @typescript-eslint/no-explicit-any */
import { and, eq, inArray } from 'drizzle-orm';
import { opcao } from '../../db/schema';

/**
 * ADICIONAL FORA DE VENDA (achado da Fase 5 do robô, 30/10/2026): a opção reutilizável de origem (`opcao`, mig 115) que a
 * loja marcou como esgotada ou desativou — ou que foi apagada — não pode ser oferecida nem vendida. Antes, o cardápio
 * materializado (`complemento_opcao`) não olhava para isso: o adicional esgotado continuava no cardápio e no pedido.
 * A MESMA regra para o cardápio (`menu`, não mostra) e para o pedido (`resolverOpcoes`, recusa) — V74.
 *
 * Desde a R3 F3a (Gestão do catálogo › Complementos), também a pausa SÓ no Regem: 'regem' em `opcao.canais_pausados`
 * (mig 401). A pausa só do iFood ou só da 99 não tira o adicional do Regem.
 */
export function opcaoForaDeVenda(
  o: { ativo?: unknown; esgotado?: unknown; deletedAt?: unknown; canaisPausados?: unknown } | null | undefined,
): boolean {
  if (!o) return false; // sem opção de origem (grupo criado à mão no produto): vale o que está no produto
  const pausadaNoRegem = Array.isArray(o.canaisPausados) && o.canaisPausados.includes('regem');
  return o.ativo === false || o.esgotado === true || o.deletedAt != null || pausadaNoRegem;
}

/**
 * As opções de origem FORA DE VENDA (pela regra acima) entre as pedidas, numa leitura só. Quem mostra ou vende as opções
 * materializadas usa esta — o cardápio digital (`menu`, `resolverOpcoes`) e o catálogo do totem (`catalogoParaSync`,
 * pedido do dono de 09/12/2026) —, para uma opção pausada sumir de todos ao mesmo tempo (V74). A apagada também conta (a
 * leitura não filtra `deleted_at`); a origem que não existe mais não vem e não tira nada (como `opcaoForaDeVenda(null)`).
 */
export async function origensForaDeVenda(db: any, tenantId: string, origemIds: string[]): Promise<Set<string>> {
  if (!origemIds.length) return new Set();
  const origens: any[] = await db
    .select({ id: opcao.id, ativo: opcao.ativo, esgotado: opcao.esgotado, deletedAt: opcao.deletedAt, canaisPausados: opcao.canaisPausados })
    .from(opcao)
    .where(and(eq(opcao.tenantId, tenantId), inArray(opcao.id, origemIds)));
  return new Set(origens.filter((o) => opcaoForaDeVenda(o)).map((o) => o.id as string));
}
