import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PEDIR_DOCUMENTO } from '../../common/bebida-pela-internet';
import type { DrizzleDB } from '../../db/drizzle.module';
import { bebidasDoPedido } from '../cardapio/bebida-do-cardapio';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "PEDIR DOCUMENTO COM FOTO" NA VIA DO PEDIDO (fase AP4 de "A loja certa em todos os aplicativos"; protótipo
// `mockups/regem-lojas-nos-aplicativos.html`). Quem confere a idade na entrega é a loja, em qualquer canal: a via que vai com o entregador
// lembra disso, SÓ no pedido que leva bebida alcoólica. Quem monta a via é a venda (o aceite, a reimpressão e o "PEDIDO ALTERADO") e a comanda do
// entregador: as duas pedem as linhas aqui, na nuvem e no servidor da loja. O resto da via não muda em pedido nenhum.
//
// Não depende da data nem da escolha do presidente. O liga e desliga é `delivery_config.cupom_layout.pedirDocumento` (ausente = ligado).

const log = new Logger('DocumentoDaVia');
const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

/** O ajuste da loja: nasce ligado, e só o "desligado" gravado apaga. */
export const pedeDocumentoNaVia = (cupomLayout: unknown): boolean => (cupomLayout as any)?.pedirDocumento !== false;

/** O que este pedido leva, pela venda; sem ela (o pedido ainda não aceito), pelos itens do pedido. */
async function oQueLeva(db: Pick<DrizzleDB, 'execute'>, tenantId: string, pedido: any, comandaId: string | null): Promise<{ produtos: unknown[]; opcoes: unknown[] }> {
  const daVenda = comandaId
    ? linhas(
        await db.execute(sql`
          select ci.produto_id::text as produto,
                 (select jsonb_agg(jsonb_build_object('produto', x.produto_ref_id, 'opcao', x.opcao_id))
                    from comanda_item_complemento x where x.comanda_item_id = ci.id and x.tenant_id = ci.tenant_id and x.tipo <> 'remover') as escolhas
            from comanda_item ci
           where ci.tenant_id = ${tenantId}::uuid and ci.comanda_id = ${comandaId}::uuid`),
      )
    : [];
  if (daVenda.length) {
    const escolhas = daVenda.flatMap((i) => (i.escolhas ?? []) as any[]);
    return { produtos: [...daVenda.map((i) => i.produto), ...escolhas.map((e) => e.produto)], opcoes: escolhas.map((e) => e.opcao) };
  }
  const doPedido: any[] = Array.isArray(pedido?.itens) ? pedido.itens : [];
  return { produtos: doPedido.map((i) => i?.produtoId), opcoes: doPedido.flatMap((i) => (Array.isArray(i?.opcaoIds) ? i.opcaoIds : [])) };
}

/**
 * As linhas "pedir documento" deste pedido, ou nenhuma. Na entrega, de qualquer canal; na retirada, só a do cardápio digital, que é por onde a
 * loja pode vender a bebida "só para retirar". A bebida que ninguém marcou não imprime nada: ela aparece em "Falta marcar". Nunca lança: a via não
 * espera por isto, e a falha vai para o log.
 */
export async function documentoDaVia(
  db: Pick<DrizzleDB, 'execute'>,
  o: { tenantId: string; pedido: any; comandaId: string | null; cupomLayout: unknown },
): Promise<string[]> {
  if (!o.pedido || !pedeDocumentoNaVia(o.cupomLayout)) return [];
  const tipo = String(o.pedido.tipo ?? '').trim().toLowerCase();
  if (tipo && tipo !== 'entrega' && !(tipo === 'retirada' && o.pedido.canal === 'cardapio')) return [];
  try {
    const { produtos, opcoes } = await oQueLeva(db, o.tenantId, o.pedido, o.comandaId);
    return (await bebidasDoPedido(db, o.tenantId, produtos, opcoes)).length ? [...PEDIR_DOCUMENTO] : [];
  } catch (e: any) {
    log.error(`não consegui conferir se o pedido leva bebida alcoólica; a via sai sem o "pedir documento": ${String(e?.message ?? e).slice(0, 300)}`);
    return [];
  }
}
