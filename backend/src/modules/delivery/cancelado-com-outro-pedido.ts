import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { pedidoExterno } from '../../db/schema';
import { chaveTelefone, formasDaChaveTelefone } from '../../common/telefone-chave';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O motivo que fica no registro do aviso (`pedido_envio`) quando o "Pedido cancelado" não sai por esta regra. */
export const MOTIVO_CANCELADO_COM_OUTRO =
  'o Pix deste pedido venceu, e o cliente já tinha feito outro pedido depois dele — "pedido cancelado" pareceria o pedido novo';

/** O prazo do Pix cancelou este pedido? (`expirarPixNaoPagos` grava "…não recebido no prazo (10 min)", com o pagamento ainda aguardando) */
export function venceuNoPrazoDoPix(ped: any): boolean {
  return (
    ped?.status === 'cancelado' &&
    (ped.statusPagamento ?? ped.status_pagamento) === 'aguardando' &&
    /no prazo/i.test(String(ped.motivoCancelamento ?? ped.motivo_cancelamento ?? ''))
  );
}

/**
 * O PIX VENCIDO DE QUEM JÁ REFEZ O PEDIDO (a noite de 29/12/2026, ERR-2108). O cliente deixou o Pix de lado, fez outro pedido logo em
 * seguida e, aos 10 minutos, recebeu "Pedido cancelado": achou que era o pedido novo, que estava na cozinha. Com outro pedido do cardápio
 * feito DEPOIS, do mesmo cliente (o cadastro ou o telefone) e que não foi cancelado, o WhatsApp do que venceu não sai; o aviso no cardápio
 * online fica (é o histórico, com o número). Só leitura; quem chama decide o que fazer se ela falhar.
 */
export async function venceuComOutroPedidoDepois(db: any, tenantId: string, ped: any): Promise<boolean> {
  if (!venceuNoPrazoDoPix(ped)) return false;
  const criadoEm = ped.criadoEm ?? ped.criado_em;
  const clienteId = ped.clienteId ?? ped.cliente_id ?? null;
  const formas = formasDaChaveTelefone(chaveTelefone(ped.clienteTelefone ?? ped.cliente_telefone));
  if (!criadoEm || (!clienteId && !formas.length)) return false;
  const [outro] = await db
    .select({ id: pedidoExterno.id })
    .from(pedidoExterno)
    .where(
      and(
        eq(pedidoExterno.tenantId, tenantId),
        eq(pedidoExterno.canal, 'cardapio'),
        ne(pedidoExterno.id, String(ped.id)),
        ne(pedidoExterno.status, 'cancelado'),
        isNull(pedidoExterno.deletedAt),
        sql`${pedidoExterno.criadoEm} > ${new Date(criadoEm).toISOString()}::timestamptz`,
        or(
          clienteId ? eq(pedidoExterno.clienteId, String(clienteId)) : undefined,
          formas.length ? inArray(pedidoExterno.clienteTelefone, formas) : undefined,
        ),
      ),
    )
    .limit(1);
  return !!outro;
}
