import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { conversaDoPedido } from '../../ponte-chat/casos-do-chat';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CANCELAMENTO PARCIAL DA 99 (aviso `orderPartialCancel` — auditoria do KDS de 11/11/2026, achado O8). Fonte: 99Food
// Open Platform, conferida em 11/11/2026:
//   • Order Webhooks › Event5 `orderPartialCancel`: "triggered when a portion of the order is canceled" — o corpo só traz
//     o `order_id`;
//   • Order API › Get Order Details: em cada item, `submit_refund_amount` = quantos saíram ("Amount −
//     submit_refund_amount = Actual number of items currently in order"); `price.refund_price` = o total devolvido.
// Até aqui o Regem tratava este aviso como o cancelamento do pedido INTEIRO: estornava a venda e tirava o pedido da
// cozinha — e o cliente ficava sem o resto. Agora: lê o detalhe (nunca o corpo do aviso — CL-3); a 99 cancelou o pedido
// (situação 9xx) ou não sobrou item → é cancelamento, pelo serviço de sempre; senão, a equipe recebe um caso "Mudança no
// pedido" com o que saiu. A venda não muda sozinha: tirar item de pedido já pago fica com a equipe (decisão 4A do pedido
// alterado, 03/11/2026).

export type ItemTirado99 = {
  /** O id do item no pedido da 99 (`mdu_id`; sem ele, o `app_item_id`). */
  mdu: string;
  nome: string;
  /** Quantos saíram. */
  quantidade: number;
  /** Quantos o cliente tinha pedido. */
  pedido: number;
};

export type CancelamentoParcial99 = {
  /** A 99 cancelou o pedido (situação 9xx) ou não sobrou item nenhum: é o cancelamento do pedido inteiro. */
  cancelado: boolean;
  tirados: ItemTirado99[];
  /** O total que a 99 devolveu ao cliente (R$), quando ela diz. */
  devolvido: number | null;
  /**
   * Algum item do detalhe veio SEM a quantidade pedida (`amount` ausente, zero ou não inteiro — INT-R1-23). Antes ela
   * valia 0 e "não sobrou item" virava o cancelamento do pedido INTEIRO (estorno e fim na cozinha) por um detalhe
   * incompleto. Agora o detalhe incompleto nunca cancela tudo: o pedido segue ativo e a equipe confere no caso.
   */
  incompleto?: boolean;
};

const inteiro = (v: unknown) => Math.max(0, Math.trunc(Number(v) || 0));
/** A quantidade pedida só vale se vier: inteiro maior que zero. Senão null (o detalhe está incompleto). */
const quantidadePedida = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/**
 * A situação FINAL que o detalhe do pedido já diz (tabela "Order Status" da doc da 99): 901–981 cancelado, 600 concluído;
 * as outras (100, 200, 400, 500) não são fim. Usada no pedido novo que chega depois do fim (INT-R1-06).
 */
export function situacaoFinal99(detalhe: any): 'cancelado' | 'concluido' | null {
  const o = detalhe?.order_info ?? detalhe ?? {};
  const s = Number(o?.status);
  if (!Number.isFinite(s)) return null;
  if (s >= 900 && s < 1000) return 'cancelado';
  if (s === 600) return 'concluido';
  return null;
}

/**
 * A loja AINDA não aceitou o pedido na 99? Só com a situação 100 e sem a hora do aceite (`shop_confirm_time`, em segundos; 0 = não
 * aceitou): aceito, no app dela ou por outro sistema, ele vem em 200 e com a hora (conferido nos pedidos reais em 25/12/2026). Outra
 * situação, ou nenhuma, é "não": quem pergunta é a recusa do dia fechado (ERR-1939), que cancela o pedido do cliente e não tem volta.
 */
export function esperaOAceiteNa99(detalhe: any): boolean {
  const campo = (nome: string) => detalhe?.order_info?.[nome] ?? detalhe?.[nome];
  return Number(campo('status')) === 100 && !(Number(campo('shop_confirm_time')) > 0);
}

/** O cancelamento parcial lido do DETALHE do pedido (a resposta do `order/detail`, com ou sem o `order_info`). */
export function lerCancelamentoParcial(detalhe: any): CancelamentoParcial99 {
  const o = detalhe?.order_info ?? detalhe ?? {};
  const status = Number(o?.status);
  const itens: any[] = Array.isArray(o?.order_items) ? o.order_items : [];
  const tirados: ItemTirado99[] = [];
  let sobrou = false;
  let incompleto = false;
  itens.forEach((it, i) => {
    const lida = quantidadePedida(it?.amount);
    if (lida == null) incompleto = true;
    const pedido = lida ?? 0;
    // Sem a quantidade pedida, o que saiu é o que a 99 diz que saiu (não há teto para conferir).
    const saiu = lida == null ? inteiro(it?.submit_refund_amount) : Math.min(pedido, inteiro(it?.submit_refund_amount));
    if (pedido - saiu > 0) sobrou = true;
    if (saiu > 0)
      tirados.push({
        mdu: String(it?.mdu_id ?? it?.app_item_id ?? `item-${i}`),
        nome: String(it?.name ?? '').trim() || 'Item',
        quantidade: saiu,
        pedido,
      });
  });
  // Os códigos 901–981 da tabela "Order Status" da doc são todos de cancelamento.
  const canceladoNa99 = Number.isFinite(status) && status >= 900 && status < 1000;
  const centavos = Number(o?.price?.refund_price);
  return {
    // "Não sobrou item" só cancela tudo com o detalhe COMPLETO; a situação 9xx da própria 99 cancela sempre.
    cancelado: canceladoNa99 || (itens.length > 0 && !sobrou && !incompleto),
    tirados,
    devolvido: Number.isFinite(centavos) && centavos > 0 ? Math.round(centavos) / 100 : null,
    ...(incompleto ? { incompleto: true } : {}),
  };
}

/**
 * A chave do caso (`externo_id`): o pedido e o que saiu até agora. A 99 reenviando o mesmo aviso não abre outro caso; a 99
 * tirando MAIS um item depois abre um caso novo, com tudo o que saiu. Os pedidos do cliente usam o `apply_id` (só dígitos)
 * — o prefixo não deixa as chaves se encontrarem.
 */
export function chaveDoParcial(pedidoExterno: string, tirados: ItemTirado99[]): string {
  const assinatura = tirados
    .map((t) => `${t.mdu}:${t.quantidade}`)
    .sort()
    .join(',');
  return `parcial-${pedidoExterno}-${createHash('sha256').update(assinatura).digest('hex').slice(0, 16)}`;
}

const brl = (n: number) => `R$ ${n.toFixed(2).replace('.', ',')}`;

/** O texto do caso, como a equipe lê na central ("O que o cliente precisa") e no app de atendimento. */
export function mensagemDoParcial(c: CancelamentoParcial99): string {
  const linhas = ['A 99 cancelou parte do pedido.'];
  if (c.tirados.length) {
    const itens = c.tirados.map((t) => `${t.quantidade}× ${t.nome}${t.pedido > t.quantidade ? ` (ficam ${t.pedido - t.quantidade})` : ''}`);
    linhas.push(`Saiu: ${itens.join('; ')}.`);
  } else {
    linhas.push('O detalhe da 99 não diz o que saiu: confira o pedido no portal da 99.');
  }
  if (c.incompleto)
    linhas.push('O detalhe da 99 veio sem a quantidade de algum item: o pedido segue ativo no Regem — confira no portal da 99 o que ficou.');
  if (c.devolvido != null) linhas.push(`A 99 devolveu ${brl(c.devolvido)} ao cliente.`);
  linhas.push('Avise a cozinha e quem embala para não mandar o que saiu. A venda no Regem não muda sozinha.');
  return linhas.join('\n');
}

type Emitir = (evento: string, dados: any) => unknown;

/** Situações do pedido em que ele ainda está na loja (a cozinha e quem embala ainda podem deixar de mandar o item). */
const NA_LOJA = ['novo', 'confirmado', 'pronto'];

/**
 * Abre o caso "Mudança no pedido" (canal '99food') do cancelamento parcial, uma vez só por pedido e por "o que saiu" —
 * índice único por empresa, canal e `externo_id` (mig 351). Urgente enquanto o pedido está na loja. `achou = false`: o
 * pedido ainda não chegou ao Regem — a 99 reenvia o aviso (ERR-061). A conversa do pedido vai junto (`detalhe.chat`): quem pega
 * o caso responde por ele, e o robô do chat se cala até resolver (`estaComAConversaSql`).
 */
export async function registrarCancelamentoParcial(
  db: any,
  emitir: Emitir,
  ig: { tenantId: string; unidadeId: string | null },
  pedidoExterno: string,
  c: CancelamentoParcial99,
): Promise<{ achou: boolean; aberto: boolean; id: string | null }> {
  const ped: any = ((
    await db.execute(sql`
      select id, unidade_id, numero, cliente_nome, status from pedido_externo
       where tenant_id = ${ig.tenantId} and canal = '99food' and external_id = ${pedidoExterno}
       order by criado_em
       limit 1`)
  ).rows ?? [])[0];
  if (!ped) return { achou: false, aberto: false, id: null };
  const prioridade = NA_LOJA.includes(String(ped.status)) ? 'urgente' : 'normal';
  const detalhe = {
    plataforma: '99food',
    parcial99: { pedidoExterno, tirados: c.tirados, devolvido: c.devolvido },
    chat: conversaDoPedido(pedidoExterno),
  };
  const r: any = await db.execute(sql`
    insert into atendimento_chamado (tenant_id, unidade_id, tipo, canal, cliente, pedido_id, pedido_numero, mensagem,
                                     prioridade, externo_id, detalhe, status)
    values (${ig.tenantId}, ${ped.unidade_id ?? ig.unidadeId ?? null}, 'mudanca', '99food', ${ped.cliente_nome ?? null},
            ${ped.id}, ${ped.numero != null ? String(ped.numero) : null}, ${mensagemDoParcial(c)},
            ${prioridade}, ${chaveDoParcial(pedidoExterno, c.tirados)}, ${JSON.stringify(detalhe)}::jsonb, 'aberto')
    on conflict (tenant_id, canal, externo_id) where externo_id is not null do nothing
    returning *`);
  const row = (r.rows ?? r)[0];
  if (row) emitir('atendimento.novo', { tenantId: ig.tenantId, chamado: row });
  return { achou: true, aberto: !!row, id: row?.id ?? null };
}
