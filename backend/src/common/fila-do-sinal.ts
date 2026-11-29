import { sql } from 'drizzle-orm';
import { GATEWAYS_DO_PIX } from './prazo-estorno-pix';
import { ehServidorLocal } from './modo';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O SINAL PAGO da encomenda CANCELADA entra na fila do estorno do Pix (`pedido_estorno`, mig 372) — numa instrução só: o sinal
 * vira 'reembolso_pendente' e a linha da fila nasce (`pedido_id` único). Quem cancela chama DENTRO da própria transação
 * (rodada 3 da auditoria do Financeiro, 29/11/2026 — a família do FIN-R3-03: a devolução era pedida ao provedor DEPOIS do
 * commit do cancelamento; o processo que caía no meio deixava o sinal "pago" de uma encomenda cancelada, sem estorno e sem
 * aviso). A rotina `EstornoPixService` devolve, com as tentativas e o caso urgente dela, e marca o sinal 'reembolsado'.
 *
 * Só na NUVEM (a fila e o token do gateway moram lá): no servidor da loja não faz nada. Só o sinal 'pago' de um gateway de
 * Pix com o id do pagamento entra; o resto segue pelo caminho de antes. Devolve se a linha da fila entrou agora.
 */
export async function sinalParaAFilaDoEstorno(executor: any, pedidoId: string): Promise<boolean> {
  if (ehServidorLocal()) return false;
  const r = await executor.execute(sql`
    with s as (
      update pedido_externo set sinal_status = 'reembolso_pendente'
       where id = ${pedidoId}::uuid and status = 'cancelado' and sinal_status = 'pago'
         and gateway_payment_id is not null
         and gateway_provider in (${sql.join(GATEWAYS_DO_PIX.map((g) => sql`${g}`), sql`, `)})
      returning id, tenant_id, gateway_provider, coalesce(sinal_valor, total) as valor
    )
    insert into pedido_estorno (tenant_id, pedido_id, provedor, valor)
    select s.tenant_id, s.id, s.gateway_provider, s.valor from s
    on conflict (pedido_id) do nothing
    returning id`);
  return ((r as any)?.rows ?? r ?? []).length > 0;
}

/** O pedido devolvido pela atualização tem o sinal pago de um gateway de Pix? (decide se chama `sinalParaAFilaDoEstorno`). */
export function temSinalNaFila(p: { sinalStatus?: string | null; gatewayPaymentId?: string | null; gatewayProvider?: string | null } | null | undefined): boolean {
  return !!p && p.sinalStatus === 'pago' && !!p.gatewayPaymentId && (GATEWAYS_DO_PIX as readonly string[]).includes(String(p.gatewayProvider ?? ''));
}
