import { sql } from 'drizzle-orm';
import { conversaDoPedido } from '../../ponte-chat/casos-do-chat';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CANCELAMENTO QUE A 99 NÃO ACEITOU (ERR-1939, 25/12/2026) — o que o iFood já tinha desde a auditoria d8e23ffe
// (`ifood/ifood-cancelamento.ts`, INT-R1-73).
//
// A loja cancela no Regem (ou a recusa do dia fechado cancela), a 99 não aceita na hora, e o pedido fica em `pendingCancels`: a rotina
// reenvia a cada volta e para depois de 20 tentativas. Ela parava com uma linha de log — o pedido cancelado aqui e ativo lá, o cliente
// esperando, e ninguém sabia (V147). Agora, antes de sair da fila, vira um caso "Mudança no pedido" na central.
//
// Diferente do iFood, ninguém tira este caso da fila sozinho: a mensagem pede que a pessoa resolva o caso depois de cancelar por lá.

type Emitir = (evento: string, dados: any) => unknown;

/** O começo da chave do caso (`externo_id`) deste pedido — um caso só por pedido (índice único por empresa, canal e `externo_id`, mig 351). */
export const chaveDoCancelamentoNaoFeitoNa99 = (orderId: string) => `cancelamento-99:${orderId}:`;

/** A frase do caso: o que aconteceu, a situação do pedido nos dois lados e o que a loja faz. A 99 pode não ter respondido: "pode continuar". */
export function mensagemDoCancelamentoNaoFeitoNa99(ped: any, tentativas: number): string {
  const n = ped?.numero != null ? `#${ped.numero}` : 'da 99';
  return [
    `O cancelamento do pedido ${n} não foi aceito pela 99 depois de ${tentativas} tentativas.`,
    String(ped?.status) === 'cancelado'
      ? 'No Regem o pedido está cancelado, mas na 99 ele pode continuar ativo, com o cliente esperando.'
      : 'O pedido pode continuar ativo na 99.',
    'Cancele pelo app da 99 e depois resolva este caso.',
  ].join('\n');
}

/**
 * Abre o caso do cancelamento que a 99 não aceitou, uma vez só por pedido. `achou = false`: o pedido não está no Regem (não há o que a
 * equipe conferir aqui). Lança se a gravação falhar — quem chama não tira o pendente.
 */
export async function abrirCasoDoCancelamentoNa99(
  db: any,
  emitir: Emitir,
  ig: { tenantId: string; unidadeId: string | null },
  orderId: string,
  tentativas: number,
): Promise<{ achou: boolean; aberto: boolean }> {
  const ped: any = ((
    await db.execute(sql`
      select id, unidade_id, numero, cliente_nome, status from pedido_externo
       where tenant_id = ${ig.tenantId}::uuid and canal = '99food' and external_id = ${orderId}
       order by criado_em
       limit 1`)
  ).rows ?? [])[0];
  if (!ped) return { achou: false, aberto: false };
  const detalhe = {
    plataforma: '99food',
    cancelamentoNaoFeito99: { pedidoExterno: orderId, tipo: 'desistido', tentativas },
    chat: conversaDoPedido(orderId), // quem pega o caso fica com a conversa do pedido (ERR-1974)
  };
  const r: any = await db.execute(sql`
    insert into atendimento_chamado (tenant_id, unidade_id, tipo, canal, cliente, pedido_id, pedido_numero, mensagem,
                                     prioridade, externo_id, detalhe, status)
    values (${ig.tenantId}::uuid, ${ped.unidade_id ?? ig.unidadeId ?? null}::uuid, 'mudanca', '99food', ${ped.cliente_nome ?? null},
            ${ped.id}::uuid, ${ped.numero != null ? String(ped.numero) : null}, ${mensagemDoCancelamentoNaoFeitoNa99(ped, tentativas)},
            ${String(ped.status) === 'cancelado' ? 'urgente' : 'normal'}, ${`${chaveDoCancelamentoNaoFeitoNa99(orderId)}desistido`},
            ${JSON.stringify(detalhe)}::jsonb, 'aberto')
    on conflict (tenant_id, canal, externo_id) where externo_id is not null do nothing
    returning *`);
  const row = (r.rows ?? r)[0];
  if (row) emitir('atendimento.novo', { tenantId: ig.tenantId, chamado: row });
  return { achou: true, aberto: !!row };
}
