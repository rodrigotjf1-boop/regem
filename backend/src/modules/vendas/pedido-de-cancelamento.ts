import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { comanda } from '../../db/schema';
import { condUnidadeOuRede } from '../../common/filtro-unidade';
import { origemDaVenda } from './cupons-do-balcao';
import { ondeCancelar, pedidoDeliveryEmAndamento } from './pedido-delivery-da-venda';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO DE CANCELAMENTO DA VENDA (mig 626; pedido do dono, 26/12/2026: "a tela de cupons tem que ficar disponível para execução,
// se não ela não consegue pedir um cancelamento para alguém depois autorizar"). Quem não cancela sozinho pede, com o motivo; a venda
// continua valendo até quem libera (presidente, gerente ou supervisão) autorizar (`VendasService.cancelar`, o caminho de sempre) ou recusar.

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MOTIVO_MINIMO = 3;
const MOTIVO_MAXIMO = 300;

/** O motivo do pedido: obrigatório — quem autoriza depois não estava lá. */
export function lerMotivoDoPedido(valor: unknown): string {
  const motivo = typeof valor === 'string' ? valor.replace(/\s+/g, ' ').trim() : '';
  if (motivo.length < MOTIVO_MINIMO) throw new BadRequestException('Escreva o motivo do cancelamento: quem autoriza precisa dele.');
  if (motivo.length > MOTIVO_MAXIMO) throw new BadRequestException(`O motivo vai até ${MOTIVO_MAXIMO} letras.`);
  return motivo;
}

export type PedidoDeCancelamento = {
  id: string;
  senha: number | null;
  senhaPrefixo: string | null;
  mesa: string | null;
  total: string | null;
  forma: string | null;
  fechadaEm: string | null;
  pedidoEm: string;
  motivo: string | null;
  porId: string | null;
  porNome: string | null;
  /** "Balcão", "Mesa 3", "Retirada", "Delivery": quem autoriza sabe de onde é a venda. */
  origem: ReturnType<typeof origemDaVenda>;
};

/** Os pedidos em aberto da loja, o mais antigo primeiro. */
export async function pedidosDeCancelamento(db: any, tenantId: string, unidadeId: string | null): Promise<PedidoDeCancelamento[]> {
  const r: any = await db.execute(sql`
    select c.id, c.senha, c.senha_prefixo as "senhaPrefixo", c.mesa, c.total, c.forma, c.fechada_em as "fechadaEm",
           c.cancelamento_pedido_em as "pedidoEm", c.cancelamento_pedido_motivo as motivo,
           c.cancelamento_pedido_por_id as "porId", col.nome as "porNome",
           (select x.tipo from pedido_externo x
             where x.tenant_id = c.tenant_id and x.comanda_id = c.id and x.canal not in ('totem', 'gogem')
             order by x.criado_em desc limit 1) as tipo_do_pedido
      from comanda c
      left join colaborador col on col.id = c.cancelamento_pedido_por_id and col.tenant_id = c.tenant_id
     where c.tenant_id = ${tenantId} and c.status = 'fechada' and c.cancelamento_pedido_em is not null
       ${unidadeId ? sql`and (c.unidade_id = ${unidadeId}::uuid or c.unidade_id is null)` : sql``}
     order by c.cancelamento_pedido_em, c.id`);
  return ((r.rows ?? r) as any[]).map(({ tipo_do_pedido, ...c }) => ({ ...c, origem: origemDaVenda(c, tipo_do_pedido) }));
}

/**
 * Pede o cancelamento de uma venda fechada. Já pedido: devolve o que está em aberto (o primeiro motivo fica) — o segundo toque, ou
 * outro atendente, não troca o pedido de ninguém. A venda de um pedido de delivery em andamento se cancela no Painel, como sempre.
 */
export async function pedirCancelamento(
  db: any,
  a: { tenantId: string; unidadeId: string | null; atorId: string },
  comandaId: string,
  motivoDito: unknown,
): Promise<{ ok: true; jaPedido: boolean; pedidoEm: Date | null; motivo: string | null }> {
  const motivo = lerMotivoDoPedido(motivoDito);
  const c = await daLoja(db, a, comandaId);
  if (c.status !== 'fechada') throw new BadRequestException(c.status === 'cancelada' ? 'Já cancelado.' : 'Só cancela venda fechada.');
  const ped = await pedidoDeliveryEmAndamento(db, a.tenantId, comandaId);
  if (ped)
    throw new ConflictException({
      code: 'PEDIDO_DE_DELIVERY',
      pedidoId: ped.id,
      message: `Esta venda é do pedido de delivery ${ped.rotulo}, que ainda está em andamento. Cancele em ${ondeCancelar(ped)}.`,
    });
  const [novo] = await db
    .update(comanda)
    .set({ cancelamentoPedidoEm: new Date(), cancelamentoPedidoPorId: a.atorId, cancelamentoPedidoMotivo: motivo, updatedAt: new Date() })
    .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, a.tenantId), eq(comanda.status, 'fechada'), isNull(comanda.cancelamentoPedidoEm)))
    .returning({ pedidoEm: comanda.cancelamentoPedidoEm, motivo: comanda.cancelamentoPedidoMotivo });
  if (novo) return { ok: true, jaPedido: false, ...novo };
  const agora = await daLoja(db, a, comandaId);
  if (agora.status !== 'fechada') throw new BadRequestException('Já cancelado.');
  return { ok: true, jaPedido: true, pedidoEm: agora.cancelamentoPedidoEm, motivo: agora.cancelamentoPedidoMotivo };
}

/**
 * Tira o pedido em aberto: o gestor RECUSA; quem pediu DESISTE. Outra pessoa não mexe. A venda não muda. Devolve o que foi tirado,
 * para a auditoria.
 */
export async function tirarPedidoDeCancelamento(
  db: any,
  a: { tenantId: string; unidadeId: string | null; atorId: string; gestor: boolean },
  comandaId: string,
): Promise<{ desistiu: boolean; porId: string | null; motivo: string | null }> {
  const c = await daLoja(db, a, comandaId);
  if (c.status === 'cancelada') throw new ConflictException('Esta venda já foi cancelada.');
  if (!c.cancelamentoPedidoEm) throw new ConflictException('Este pedido de cancelamento já foi respondido.');
  const desistiu = c.cancelamentoPedidoPorId === a.atorId;
  if (!a.gestor && !desistiu) throw new ForbiddenException('Só quem pediu desiste do pedido; quem recusa é quem libera: presidente, gerente ou supervisão.');
  const [feito] = await db
    .update(comanda)
    .set({ cancelamentoPedidoEm: null, cancelamentoPedidoPorId: null, cancelamentoPedidoMotivo: null, updatedAt: new Date() })
    .where(
      and(
        eq(comanda.id, comandaId),
        eq(comanda.tenantId, a.tenantId),
        eq(comanda.status, 'fechada'),
        isNotNull(comanda.cancelamentoPedidoEm),
        c.cancelamentoPedidoPorId ? eq(comanda.cancelamentoPedidoPorId, c.cancelamentoPedidoPorId) : isNull(comanda.cancelamentoPedidoPorId),
      ),
    )
    .returning({ id: comanda.id });
  if (!feito) throw new ConflictException('Este pedido de cancelamento já foi respondido.');
  return { desistiu, porId: c.cancelamentoPedidoPorId, motivo: c.cancelamentoPedidoMotivo };
}

async function daLoja(db: any, a: { tenantId: string; unidadeId: string | null }, comandaId: string) {
  if (!UUID.test(String(comandaId))) throw new NotFoundException('Cupom não encontrado');
  const [c] = await db
    .select({
      status: comanda.status,
      cancelamentoPedidoEm: comanda.cancelamentoPedidoEm,
      cancelamentoPedidoPorId: comanda.cancelamentoPedidoPorId,
      cancelamentoPedidoMotivo: comanda.cancelamentoPedidoMotivo,
    })
    .from(comanda)
    .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, a.tenantId), condUnidadeOuRede(comanda.unidadeId, a.unidadeId)));
  if (!c) throw new NotFoundException('Cupom não encontrado');
  return c;
}
