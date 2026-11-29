import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { formaDoEvento } from './ifood-eventos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO ALTERADO PELO iFOOD (`ORDER_PATCHED`/OPA) e o PEDIDO DE MUDANÇA DE ENDEREÇO (`DAR`) — auditoria de Integrações,
// rodada 1 (INT-R1-08 e 21, 29/11/2026). Antes os dois iam só à telemetria (ERR-421) e eram confirmados ao iFood: a loja
// mandava o item que o iFood tinha tirado, e ninguém via o cliente pedindo outro endereço.
//
// A forma real do OPA vem da telemetria da produção (2 ocorrências, 16 e 26/11): `metadata.changes[].changeType =
// DELETE_ITEMS`, `metadata.changes[].items`, `metadata.payments[]` e `metadata.total.subtotal`. O QUE SAIU é lido do
// detalhe do pedido (`GET /order/v1.0/orders/{id}`, a mesma leitura do pedido novo) contra o detalhe que chegou
// (`pedido_externo.raw`) — não depende dos campos de dentro de `changes[].items`, que a telemetria não guarda.
//
// O caminho é o do cancelamento parcial da 99 (`food99-parcial.ts`): o caso "Mudança no pedido" na central, urgente
// enquanto o pedido está na loja, uma vez só por pedido e "o que saiu até agora" (índice único por empresa, canal e
// `externo_id`, mig 351). A venda não muda sozinha — o "PEDIDO ALTERADO" do Regem recusa pedido de plataforma ("quem
// altera é a plataforma", `pedido-alterado.ts`) e tirar item de pedido já pago fica com a equipe (decisão 4A, 03/11/2026).
// O DAR: a resposta ao iFood segue pelo Gestor de Pedidos dele (a ação de responder não está na doc que o Regem leu); o
// caso guarda só a FORMA do evento (nomes de campo, nunca o endereço).

export type ItemTiradoIfood = {
  /** O id do item no pedido do iFood (`uniqueId`; sem ele, o `id` ou o código). */
  id: string;
  nome: string;
  /** Quantos saíram. */
  quantidade: number;
  /** Quantos o cliente tinha pedido. */
  pedido: number;
};

export type AlteracaoIfood = {
  /** Os tipos de mudança que o iFood mandou (`changes[].changeType`, ex.: DELETE_ITEMS). */
  tipos: string[];
  tirados: ItemTiradoIfood[];
  /** O subtotal do pedido no iFood depois da mudança (R$), quando o detalhe diz. */
  subtotal: number | null;
};

const qtd = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const chaveDoItem = (it: any, i: number) => String(it?.uniqueId ?? it?.id ?? it?.externalCode ?? `item-${i}`);

/** O que saiu: o detalhe de ANTES (o que chegou ao Regem) contra o de AGORA (depois da mudança). */
export function lerAlteracaoIfood(antes: any, agora: any, ev: any): AlteracaoIfood {
  const atual = new Map<string, number>();
  (Array.isArray(agora?.items) ? agora.items : []).forEach((it: any, i: number) => {
    const k = chaveDoItem(it, i);
    atual.set(k, (atual.get(k) ?? 0) + qtd(it?.quantity));
  });
  const tirados: ItemTiradoIfood[] = [];
  (Array.isArray(antes?.items) ? antes.items : []).forEach((it: any, i: number) => {
    const k = chaveDoItem(it, i);
    const pedido = qtd(it?.quantity);
    const ficou = atual.get(k) ?? 0;
    if (pedido > ficou) tirados.push({ id: k, nome: String(it?.name ?? '').trim() || 'Item', quantidade: pedido - ficou, pedido });
  });
  const tipos = [
    ...new Set<string>(
      (Array.isArray(ev?.metadata?.changes) ? ev.metadata.changes : [])
        .map((c: any) => String(c?.changeType ?? '').slice(0, 40))
        .filter(Boolean),
    ),
  ];
  const sub = Number(agora?.total?.subTotal ?? agora?.total?.subtotal);
  return { tipos, tirados, subtotal: Number.isFinite(sub) && sub >= 0 ? sub : null };
}

const brl = (n: number) => `R$ ${n.toFixed(2).replace('.', ',')}`;

/** O texto do caso, como a equipe lê na central e no app de atendimento. */
export function mensagemDaAlteracao(a: AlteracaoIfood): string {
  const linhas = ['O iFood alterou o pedido.'];
  if (a.tirados.length) {
    const itens = a.tirados.map((t) => `${t.quantidade}× ${t.nome}${t.pedido > t.quantidade ? ` (ficam ${t.pedido - t.quantidade})` : ''}`);
    linhas.push(`Saiu: ${itens.join('; ')}.`);
  } else {
    linhas.push(
      `O Regem não conseguiu ler o que mudou${a.tipos.length ? ` (${a.tipos.join(', ')})` : ''}: confira o pedido no Gestor de Pedidos do iFood.`,
    );
  }
  if (a.subtotal != null) linhas.push(`Subtotal no iFood agora: ${brl(a.subtotal)}.`);
  linhas.push('Avise a cozinha e quem embala para não mandar o que saiu. A venda no Regem não muda sozinha.');
  return linhas.join('\n');
}

/** A chave do caso: o pedido e o que saiu até agora (o mesmo aviso repetido não abre outro; mais um item tirado, abre). */
export function chaveDaAlteracao(pedidoExterno: string, a: AlteracaoIfood, eventoId: string): string {
  const assinatura = a.tirados.length
    ? a.tirados
        .map((t) => `${t.id}:${t.quantidade}`)
        .sort()
        .join(',')
    : `evento:${eventoId}`;
  return `alterado-${pedidoExterno}-${createHash('sha256').update(assinatura).digest('hex').slice(0, 16)}`;
}

type Emitir = (evento: string, dados: any) => unknown;

/** Situações em que o pedido ainda está na loja (a cozinha e quem embala ainda podem deixar de mandar o item). */
const NA_LOJA = ['novo', 'confirmado', 'pronto'];

async function pedidoDoIfood(db: any, tenantId: string, pedidoExterno: string) {
  return ((
    await db.execute(sql`
      select id, unidade_id, numero, cliente_nome, status, raw from pedido_externo
       where tenant_id = ${tenantId} and canal = 'ifood' and external_id = ${pedidoExterno}
       order by criado_em
       limit 1`)
  ).rows ?? [])[0];
}

async function abrirCaso(
  db: any,
  emitir: Emitir,
  ig: { tenantId: string; unidadeId: string | null },
  ped: any,
  o: { mensagem: string; prioridade: string; externoId: string; detalhe: Record<string, unknown> },
): Promise<{ aberto: boolean; id: string | null }> {
  const r: any = await db.execute(sql`
    insert into atendimento_chamado (tenant_id, unidade_id, tipo, canal, cliente, pedido_id, pedido_numero, mensagem,
                                     prioridade, externo_id, detalhe, status)
    values (${ig.tenantId}, ${ped.unidade_id ?? ig.unidadeId ?? null}, 'mudanca', 'ifood', ${ped.cliente_nome ?? null},
            ${ped.id}, ${ped.numero != null ? String(ped.numero) : null}, ${o.mensagem},
            ${o.prioridade}, ${o.externoId}, ${JSON.stringify(o.detalhe)}::jsonb, 'aberto')
    on conflict (tenant_id, canal, externo_id) where externo_id is not null do nothing
    returning *`);
  const row = (r.rows ?? r)[0];
  if (row) emitir('atendimento.novo', { tenantId: ig.tenantId, chamado: row });
  return { aberto: !!row, id: row?.id ?? null };
}

/**
 * O pedido alterado (OPA): abre o caso com o que saiu. `achou = false`: o pedido ainda não chegou ao Regem — o evento fica
 * sem confirmação e volta no próximo polling.
 */
export async function registrarAlteracaoIfood(
  db: any,
  emitir: Emitir,
  ig: { tenantId: string; unidadeId: string | null },
  pedidoExterno: string,
  agora: any,
  ev: any,
): Promise<{ achou: boolean; aberto: boolean; id: string | null }> {
  const ped = await pedidoDoIfood(db, ig.tenantId, pedidoExterno);
  if (!ped) return { achou: false, aberto: false, id: null };
  const a = lerAlteracaoIfood(ped.raw ?? {}, agora, ev);
  const r = await abrirCaso(db, emitir, ig, ped, {
    mensagem: mensagemDaAlteracao(a),
    prioridade: NA_LOJA.includes(String(ped.status)) ? 'urgente' : 'normal',
    externoId: chaveDaAlteracao(pedidoExterno, a, String(ev?.id ?? '')),
    detalhe: { plataforma: 'ifood', alteradoIfood: { pedidoExterno, tipos: a.tipos, tirados: a.tirados, subtotal: a.subtotal } },
  });
  return { achou: true, ...r };
}

export function mensagemDoEndereco(): string {
  return [
    'O cliente pediu ao iFood para mudar o endereço de entrega.',
    'Confira o novo endereço e responda no Gestor de Pedidos do iFood (o Regem ainda não responde este pedido por aqui).',
    'Se a loja aceitar e o pedido já saiu, avise o entregador.',
  ].join('\n');
}

/**
 * O pedido de mudança de endereço (DAR): caso urgente com a FORMA do evento (nomes de campo, nunca o endereço). Uma vez só
 * por evento do iFood (o mesmo evento repetido não abre outro). `achou = false`: o pedido ainda não chegou ao Regem.
 */
export async function registrarPedidoDeEnderecoIfood(
  db: any,
  emitir: Emitir,
  ig: { tenantId: string; unidadeId: string | null },
  pedidoExterno: string,
  ev: any,
): Promise<{ achou: boolean; aberto: boolean; id: string | null }> {
  const ped = await pedidoDoIfood(db, ig.tenantId, pedidoExterno);
  if (!ped) return { achou: false, aberto: false, id: null };
  const eventoId = String(ev?.id ?? ev?.createdAt ?? '');
  const r = await abrirCaso(db, emitir, ig, ped, {
    mensagem: mensagemDoEndereco(),
    prioridade: 'urgente',
    externoId: `endereco-${pedidoExterno}-${createHash('sha256').update(eventoId).digest('hex').slice(0, 16)}`,
    detalhe: { plataforma: 'ifood', enderecoIfood: { pedidoExterno, forma: formaDoEvento(ev) } },
  });
  return { achou: true, ...r };
}
