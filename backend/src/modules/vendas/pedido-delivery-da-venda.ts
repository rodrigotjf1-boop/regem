import { sql } from 'drizzle-orm';
import { voltaNoPix } from '../delivery/volta-no-pix';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O pedido de delivery de uma venda, como a tela do cupom mostra. */
export type PedidoDaVenda = { id: string; rotulo: string; canal: string; status: string; tipo: 'entrega' | 'retirada' };
/** O pedido de canal desta venda, em qualquer situação, com o que volta ao cliente pelo Pix se ela for cancelada. */
export type PedidoLigado = PedidoDaVenda & { emAndamento: boolean; voltaNoPix: number | null; pagoNoApp: boolean; criadoEm: Date | string };

const NOME_DO_CANAL: Record<string, string> = {
  ifood: 'iFood',
  '99food': '99 Food',
  anotaai: 'Anota AI',
  cardapio_web: 'Cardápio Web',
  rappi: 'Rappi',
  keeta: 'Keeta',
};

/**
 * A venda é de um pedido de delivery AINDA EM ANDAMENTO (não concluído nem cancelado)? Então ela se cancela pelo painel
 * do delivery: lá o cancelamento avisa o canal (iFood, 99…), devolve o cashback e os pontos do cliente e tira o pedido
 * da tela. Cancelar a venda pelo PDV ("Cupons") deixava o pedido ativo no painel e no canal, sem nenhum estorno.
 *
 * Fica de fora o pedido do TOTEM: ele se cancela por aqui mesmo, com o aviso de estorno ao GoGeM. E o pedido já
 * concluído: o painel não cancela pedido concluído, e a venda dele segue cancelável aqui (devolução depois da entrega) —
 * o pedido segue "concluído", sai do faturamento pela venda cancelada (`pedidoVale`) e o `VendasService.cancelar`
 * devolve o cashback e os pontos junto (D-03).
 *
 * `db` = o banco ou a transação do cancelamento.
 */
export async function pedidoDeliveryEmAndamento(db: any, tenantId: string, comandaId: string): Promise<PedidoDaVenda | null> {
  const p = await pedidoDaVenda(db, tenantId, comandaId);
  return p?.emAndamento ? { id: p.id, rotulo: p.rotulo, canal: p.canal, status: p.status, tipo: p.tipo } : null;
}

/** Onde se cancela o pedido em andamento de uma venda: a retirada é do balcão, a entrega é do painel (o menu do `shell.tsx`). */
export const ondeCancelar = (p: Pick<PedidoDaVenda, 'tipo'>): string =>
  p.tipo === 'retirada' ? 'PDV · Balcão › Retirada / Encomendas (o pedido › Cancelar)' : 'Delivery › Painel (botão CANCELAR)';

/**
 * O pedido de canal desta venda (fora o do totem), o em andamento antes dos outros. Uma consulta só, também quando a venda é do balcão
 * (não acha nada). `null` = não é de pedido de canal.
 */
export async function pedidoDaVenda(db: any, tenantId: string, comandaId: string): Promise<PedidoLigado | null> {
  const r: any = await db.execute(sql`
    select id, canal, status, numero, display_id, tipo, total, pago, criado_em, pagamentos, descontos, desconto,
           status_pagamento as "statusPagamento", gateway_payment_id as "gatewayPaymentId", gateway_provider as "gatewayProvider",
           sinal_status as "sinalStatus", sinal_valor as "sinalValor", caixa_sessao_id as "caixaSessaoId"
      from pedido_externo
     where tenant_id = ${tenantId} and comanda_id = ${comandaId}
       and canal not in ('totem', 'gogem')
     order by (status not in ('cancelado', 'concluido')) desc, criado_em desc
     limit 1`);
  const p = (r.rows ?? r)[0];
  if (!p) return null;
  const numero = p.display_id ?? (p.numero != null ? String(p.numero) : null);
  const canal = NOME_DO_CANAL[String(p.canal)];
  const rotulo = [numero ? `#${numero}` : null, canal ? `(${canal})` : null].filter(Boolean).join(' ') || 'do cardápio';
  const status = String(p.status);
  return {
    id: p.id,
    rotulo,
    canal: String(p.canal),
    status,
    tipo: String(p.tipo ?? '').toLowerCase() === 'retirada' ? 'retirada' : 'entrega',
    emAndamento: status !== 'cancelado' && status !== 'concluido',
    voltaNoPix: voltaNoPix(p),
    // Pago no aplicativo do canal (iFood, 99…): cancelar aqui não devolve nada — quem devolve é o aplicativo.
    pagoNoApp: p.pago === true && !p.caixaSessaoId && !!NOME_DO_CANAL[String(p.canal)],
    criadoEm: p.criado_em,
  };
}
