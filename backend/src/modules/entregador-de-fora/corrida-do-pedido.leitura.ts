import { sql } from 'drizzle-orm';
import { entregadorDeForaLigado, FALA_DO_SERVICO, type ServicoDeFora } from '../../common/entregador-de-fora';
import type { DrizzleDB } from '../../db/drizzle.module';
import { codigoNaPorta } from './corpo-do-ifood';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O que o cliente precisa saber de quem leva o pedido dele, quando é um de fora. */
export type DeForaNoPedido = {
  servico: string;
  /** "do iFood", "da Lalamove". */
  doServico: string;
  /** Só o primeiro nome. */
  nome: string | null;
  /** A hora que o serviço previu; nulo quando ela já passou ou está em cima: o Regem não promete uma hora que não vai valer. */
  chegaEm: Date | null;
  /** A página do serviço, com o entregador no mapa. */
  rastreioUrl: string | null;
  /** Os 4 últimos números do telefone: é o que o entregador do iFood pede na porta. O da Lalamove não pede nada. */
  codigo: string | null;
};

/** O entregador de fora não entregou: o pedido está voltando com ele, ou já chegou de volta à loja. */
export type VoltaDoPedido = { naLoja: boolean; em: Date };

const MENOS_QUE_ISTO_NAO_PROMETE_MS = 3 * 60_000;

/**
 * QUEM LEVA ESTE PEDIDO É UM DE FORA? Para o aviso de "saiu" e para a página do pedido (EF-11). Nulo quando não é, com a peça desligada (sem
 * ler o banco), antes de a migration entrar e em qualquer falha: aí o aviso e a página são os de sempre. O pedido que alguém da casa levou
 * depois é dele.
 */
export async function corridaDoPedido(db: Pick<DrizzleDB, 'execute'>, tenantId: string, pedidoId: string, agora = new Date()): Promise<DeForaNoPedido | null> {
  if (!entregadorDeForaLigado()) return null;
  try {
    const r: any = await db.execute(sql`
      select c.servico, c.entregador_nome, coalesce(cp.prev_chega_em, c.prev_chega_em) as prev_chega_em, p.cliente_telefone,
             -- A página da corrida com dois pedidos mostra o endereço do outro cliente: aí ninguém a recebe.
             case when (select count(*) from entrega_fora_corrida_pedido o where o.corrida_id = c.id) = 1 then cp.rastreio_url end as rastreio_url
        from entrega_fora_corrida_pedido cp
        join entrega_fora_corrida c on c.id = cp.corrida_id and c.tenant_id = cp.tenant_id
        join pedido_externo p on p.id = cp.pedido_id and p.tenant_id = cp.tenant_id
       where cp.tenant_id = ${tenantId}::uuid and cp.pedido_id = ${pedidoId}::uuid and p.entregador_id is null
         and c.pegou_em is not null and c.voltando_em is null and c.voltou_em is null and c.cancelou_em is null
       order by c.pediu_em desc, c.id limit 1`);
    const l = (r?.rows ?? r ?? [])[0];
    if (!l) return null;
    const chega = new Date(l.prev_chega_em);
    const servico: ServicoDeFora = l.servico === 'lalamove' ? 'lalamove' : 'ifood';
    return {
      servico: FALA_DO_SERVICO[servico].nome, doServico: FALA_DO_SERVICO[servico].do, nome: l.entregador_nome ?? null, rastreioUrl: l.rastreio_url ?? null,
      codigo: servico === 'ifood' ? codigoNaPorta(l.cliente_telefone) : null,
      chegaEm: chega.getTime() - agora.getTime() > MENOS_QUE_ISTO_NAO_PROMETE_MS ? chega : null,
    };
  } catch {
    return null;
  }
}

/**
 * QUAIS DESTES PEDIDOS VOLTARAM COM O DE FORA? No Painel o pedido continua "em rota" até alguém levar de novo, e o atendente e a página do
 * cliente diriam que ele está a caminho. Conta a última corrida que pegou o pedido: a outra que a loja chamou depois, e que ainda não o
 * buscou, não muda nada para o cliente. O que alguém da casa levou é dele. Vazio com a peça desligada (sem ler o banco) e em qualquer falha.
 */
export async function pedidosQueVoltaram(db: Pick<DrizzleDB, 'execute'>, tenantId: string, pedidos: readonly string[]): Promise<Map<string, VoltaDoPedido>> {
  const voltaram = new Map<string, VoltaDoPedido>();
  if (!entregadorDeForaLigado() || !pedidos.length) return voltaram;
  try {
    const r: any = await db.execute(sql`
      select distinct on (cp.pedido_id) cp.pedido_id::text as id, c.voltando_em, c.voltou_em
        from entrega_fora_corrida_pedido cp
        join entrega_fora_corrida c on c.id = cp.corrida_id and c.tenant_id = cp.tenant_id
        join pedido_externo p on p.id = cp.pedido_id and p.tenant_id = cp.tenant_id
       where cp.tenant_id = ${tenantId}::uuid and cp.pedido_id in (${sql.join(pedidos.map((id) => sql`${id}::uuid`), sql`, `)})
         and p.status = 'despachado' and p.entregador_id is null and c.pegou_em is not null
       order by cp.pedido_id, c.pediu_em desc, c.id`);
    for (const l of (r?.rows ?? r ?? []) as any[]) {
      const em = l.voltou_em ?? l.voltando_em;
      if (em) voltaram.set(String(l.id), { naLoja: l.voltou_em != null, em: new Date(em) });
    }
  } catch {
    voltaram.clear();
  }
  return voltaram;
}
