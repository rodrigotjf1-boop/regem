import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O AVISO DE "PRONTO PARA RETIRAR" DE CADA PEDIDO (pedido do dono, 31/12/2026). O "Pronto" da cozinha já manda o WhatsApp ao cliente
 * da retirada, no mesmo segundo — mas o cartão da Retirada só sabia do botão "Avisar pronto" (`avisado_pronto_em`). Sem ver que o
 * aviso tinha saído, a equipe avisava de novo: em 7 dias, 38 de 103 clientes receberam o mesmo aviso duas vezes ou mais. A tela
 * passa a ler o registro dos envios (`pedido_envio`, mig 305).
 *
 * O registro é DESTA máquina (não sincroniza): na nuvem, quem fala com o cliente é o destino `cliente_whatsapp`; no servidor da
 * loja, o aviso é pedido à nuvem (`nuvem`), que responde se saiu. Os dois gravam a mesma ação, venha do KDS ou do botão.
 */
export type AvisoDoPronto = { em: string; saiu: boolean; motivo: string | null };

const log = new Logger('AvisoDoPronto');

export const ACAO_DO_PRONTO = 'pronto_retirada';

/**
 * Um registro por pedido: o último que SAIU; se nenhum saiu, a última tentativa, com o motivo. Uma consulta para a lista inteira;
 * sem pedidos, nenhuma. A leitura que falha não derruba a Retirada — o cartão fica sem a linha do aviso (e o log diz por quê).
 */
export async function avisosDoPronto(db: DrizzleDB, tenantId: string, pedidoIds: readonly string[]): Promise<Map<string, AvisoDoPronto>> {
  const ids = [...new Set(pedidoIds.filter(Boolean))];
  if (!ids.length) return new Map();
  try {
    const r: any = await db.execute(sql`
      select distinct on (e.pedido_id) e.pedido_id, e.resultado, e.motivo, e.criado_em
        from pedido_envio e
       where e.tenant_id = ${tenantId}
         and e.pedido_id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
         and e.destino in ('cliente_whatsapp', 'nuvem')
         and e.acao = ${ACAO_DO_PRONTO}
       order by e.pedido_id, (e.resultado = 'enviado') desc, e.criado_em desc`);
    return new Map(
      ((r.rows ?? r) as any[]).map((x) => {
        const saiu = x.resultado === 'enviado';
        return [String(x.pedido_id), { em: new Date(x.criado_em).toISOString(), saiu, motivo: saiu ? null : (x.motivo ?? null) }];
      }),
    );
  } catch (e: any) {
    log.warn(`o registro do aviso de pronto não foi lido (${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}) — a Retirada segue sem ele`);
    return new Map();
  }
}
