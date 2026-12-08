import { sql, type SQL } from 'drizzle-orm';
import { pedidoExterno } from '../../db/schema';

/**
 * O `raw` do pedido só com o que as regras do pagamento na porta leem: quem entrega (`modoEntrega` — `delivery.deliveredBy`,
 * `delivery_type`, `fulfillment_mode`) e o detalhe do cartão (as formas — `payments`). O `raw` do iFood é grande, e as leituras de
 * muitos pedidos (a fila do KDS de despacho, lida a toda hora; os pedidos do dia no relatório) não precisam do resto. O `raw` que
 * não é objeto vem inteiro (o `modoEntrega` também lê o texto JSON). Uma expressão nova a cada uso: nada compartilhado entre consultas.
 */
export function rawDoPagamento(): SQL<any> {
  return sql<any>`case when jsonb_typeof(${pedidoExterno.raw}) = 'object' then jsonb_build_object(
      'delivery', jsonb_build_object('deliveredBy', ${pedidoExterno.raw}->'delivery'->'deliveredBy'),
      'delivery_type', ${pedidoExterno.raw}->'delivery_type',
      'fulfillment_mode', ${pedidoExterno.raw}->'fulfillment_mode',
      'payments', ${pedidoExterno.raw}->'payments') else ${pedidoExterno.raw} end`;
}
