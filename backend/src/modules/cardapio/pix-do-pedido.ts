/* eslint-disable @typescript-eslint/no-explicit-any */
import { sql } from 'drizzle-orm';
import { horaNoFuso } from '../../common/data';
import { MINUTOS_DO_PIX_FECHADO_PARA_O_ATENDENTE, pixDoPedidoParaOAtendente } from './adicional-pix';

// O PIX QUE O ATENDENTE MANDOU, JUNTO DO PEDIDO (31/12/2026, ERR-2133). Um lugar só para as duas portas por onde o atendente lê o
// pedido: `ver_pedido` (o pedido em andamento) e `pedidos_do_cliente` (o "cadê meu pedido?"). A tabela é só da nuvem.

const linhasDe = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));

const ABERTAS = ['aguardando', 'pago', 'pedido_a_loja'];

/** `aberto`: espera o pagamento, ou o pago está entrando (uma mudança por vez). `texto`: o que dizer ao cliente que fala dele. */
export type PixDoPedido = { aberto: boolean; texto: string | null };

/**
 * O Pix de mudança de cada pedido: o aberto; sem ele, o último que fechou há até meia hora (venceu, ou o valor está voltando) — é
 * quando o cliente escreve "já paguei". Uma consulta para a lista toda. Quem chama decide o que fazer com a falha.
 */
export async function pixDosPedidos(db: any, tenantId: string, pedidoIds: readonly unknown[]): Promise<Map<string, PixDoPedido>> {
  const ids = [...new Set(pedidoIds.map((x) => String(x ?? '')).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))];
  const saida = new Map<string, PixDoPedido>();
  if (!ids.length || !tenantId) return saida;
  const lista = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  let linhas: any[];
  try {
    linhas = linhasDe(
      await db.execute(sql`
        select distinct on (pedido_id) pedido_id, situacao, descricao, valor, expira_em
          from pedido_adicional_pix
         where tenant_id = ${tenantId}::uuid and pedido_id in (${lista})
           and (situacao in ('aguardando', 'pago', 'pedido_a_loja')
                or (situacao in ('expirado', 'estornar', 'estornando', 'estornado')
                    and atualizado_em > now() - make_interval(mins => ${MINUTOS_DO_PIX_FECHADO_PARA_O_ATENDENTE}::int)))
         order by pedido_id, (situacao in ('aguardando', 'pago', 'pedido_a_loja')) desc, criado_em desc, id`),
    );
  } catch (e: any) {
    if (e?.code === '42P01' || e?.cause?.code === '42P01') return saida;
    throw e;
  }
  for (const l of linhas) {
    const expira = l.expira_em ? new Date(l.expira_em) : null;
    saida.set(String(l.pedido_id), {
      aberto: ABERTAS.includes(String(l.situacao)),
      texto: pixDoPedidoParaOAtendente({
        situacao: String(l.situacao),
        descricao: String(l.descricao ?? ''),
        valor: Number(l.valor),
        hora: expira && !Number.isNaN(expira.getTime()) ? horaNoFuso(expira).replace(':', 'h') : '',
      }),
    });
  }
  return saida;
}
