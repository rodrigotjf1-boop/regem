/* eslint-disable @typescript-eslint/no-explicit-any */
import { and, desc, eq, inArray } from 'drizzle-orm';
import { pedidoAlteracao } from '../../db/schema';
import { horaNoFuso } from '../../common/data';
import { pedidaVencida } from './pedido-alterado';

// O QUE O CLIENTE JÁ MUDOU NO PEDIDO, PARA O ATENDENTE (a noite de 27/12/2026): o cliente pôs uma Coca, a loja aplicou e o total subiu
// — mas a lista de itens só chega à nuvem no ciclo do sync, uns segundos depois do total. O atendente leu o total novo ao lado dos
// itens velhos, disse que "o valor é o mesmo de antes" e voltou atrás duas vezes no que já tinha confirmado. Aqui ele recebe cada
// mudança pedida por esta conversa com o desfecho dela, e a conta pronta: o total já conta com a que entrou.

export type MudancaDoCliente = { mudanca: string; pedidaAs: string | null; situacao: string };

/** Quantas mudanças de cada pedido vão ao atendente (as mais novas). */
const MAXIMO_POR_PEDIDO = 5;

/** O desfecho, em palavras que já dizem o que responder (V131). */
function situacaoDaMudanca(l: { situacao?: unknown; createdAt?: unknown }, agora: number): string {
  const s = String(l.situacao ?? '');
  if (s === 'aplicada') return 'já entrou no pedido: o total do pedido já conta com ela, mesmo que a lista de itens ainda não mostre';
  if (s === 'recusada') return 'não entrou: o pedido segue como estava antes dela';
  return pedidaVencida(l.createdAt as Date | string | null, agora)
    ? 'a loja ainda não respondeu se entrou'
    : 'a loja está respondendo agora: a resposta chega sozinha nesta conversa em instantes (o total do pedido pode já contar com ela)';
}

/** As mudanças de UM pedido, da mais antiga à mais nova. Sem o texto do que o cliente pediu, a mudança não vai. */
export function mudancasDoCliente(
  linhas: readonly { situacao?: unknown; createdAt?: unknown; pedidoDoCliente?: unknown }[],
  agora = Date.now(),
): MudancaDoCliente[] {
  const quando = (l: { createdAt?: unknown }) => {
    const t = l.createdAt == null ? NaN : new Date(l.createdAt as string | Date).getTime();
    return Number.isNaN(t) ? 0 : t;
  };
  return [...linhas]
    .filter((l) => String(l.pedidoDoCliente ?? '').trim())
    .sort((a, b) => quando(a) - quando(b))
    .slice(-MAXIMO_POR_PEDIDO)
    .map((l) => ({
      mudanca: String(l.pedidoDoCliente).replace(/\s+/g, ' ').trim().slice(0, 200),
      pedidaAs: quando(l) ? horaNoFuso(new Date(quando(l))).replace(':', 'h') : null,
      situacao: situacaoDaMudanca(l, agora),
    }));
}

/**
 * As mudanças que o cliente pediu por esta conversa, por pedido — UMA consulta para a lista toda. Nunca rejeita: é um a mais do
 * "cadê meu pedido?" (sem a leitura, o atendente responde como antes).
 */
export async function mudancasDosPedidos(db: any, tenantId: string, pedidoIds: readonly unknown[]): Promise<Map<string, MudancaDoCliente[]>> {
  const ids = [...new Set(pedidoIds.map((x) => String(x ?? '')).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))];
  const saida = new Map<string, MudancaDoCliente[]>();
  if (!ids.length || !tenantId) return saida;
  try {
    const linhas: any[] = await db
      .select({
        pedidoId: pedidoAlteracao.pedidoId,
        situacao: pedidoAlteracao.situacao,
        createdAt: pedidoAlteracao.createdAt,
        pedidoDoCliente: pedidoAlteracao.pedidoDoCliente,
      })
      .from(pedidoAlteracao)
      .where(and(eq(pedidoAlteracao.tenantId, tenantId), inArray(pedidoAlteracao.pedidoId, ids), eq(pedidoAlteracao.origem, 'robo')))
      .orderBy(desc(pedidoAlteracao.createdAt))
      .limit(50);
    for (const id of ids) {
      const dele = mudancasDoCliente(linhas.filter((l) => String(l.pedidoId) === id));
      if (dele.length) saida.set(id, dele);
    }
  } catch {
    /* sem a leitura, o atendente responde sem o histórico das mudanças */
  }
  return saida;
}
