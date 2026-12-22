// O PEDIDO DE OUTRO DIA na cobrança do balcão (frente do caixa, 22/12/2026; revisão do ramo — V74, V46). A régua é a do servidor
// (`lerRecebimentosDeOutroDia` no caixa e no papel, e a auditoria `recebeu_pedido_no_caixa`): o dia do pedido (o agendado pelo dia
// marcado, senão a criação) ANTES do dia em que o turno abriu, os dois no fuso gravado da loja do PEDIDO — sem loja no pedido, a
// do turno; sem nenhuma (ou com a loja que a lista não trouxe), o fuso da operação. A tela usava sempre São Paulo: numa loja de
// Manaus, o pedido das 23:30 de 21/12 (00:30 de 22/12 em São Paulo), cobrado no turno aberto às 08:00 de 22/12, entrava no caixa
// e no papel como de outro dia, e a tela não avisava antes de cobrar.

/** O fuso da operação, o mesmo `coalesce(u.timezone, 'America/Sao_Paulo')` do servidor. */
export const FUSO_DA_OPERACAO = 'America/Sao_Paulo';

/**
 * O fuso da régua: a loja do pedido, senão a do turno (`coalesce(p.unidade_id, s.unidade_id)`), pelo mapa loja → fuso que a lista
 * de Retirada traz (`fusosDasLojas`). A loja que o mapa não tem — ou o mapa que não veio (servidor da loja antes do `.zip`) — fica
 * com o fuso da operação, como o `left join` do servidor.
 */
export function fusoDoPedidoNoTurno(
  pedidoUnidadeId: unknown,
  turnoUnidadeId: unknown,
  fusos: Record<string, unknown> | null | undefined,
): string {
  const loja = (pedidoUnidadeId ? String(pedidoUnidadeId) : '') || (turnoUnidadeId ? String(turnoUnidadeId) : '');
  const f = loja && fusos && typeof fusos === 'object' ? fusos[loja] : undefined;
  return typeof f === 'string' && f.trim() ? f.trim() : FUSO_DA_OPERACAO;
}

/** O dia (AAAA-MM-DD) de um instante no fuso dado; sem instante, ou inválido: null. O fuso que o navegador não conhece: o da operação. */
export function diaNoFuso(instante: unknown, fuso: string): string | null {
  if (instante == null || instante === '') return null;
  const d = instante instanceof Date ? instante : new Date(String(instante));
  if (Number.isNaN(d.getTime())) return null;
  try {
    // en-CA formata AAAA-MM-DD
    return d.toLocaleDateString('en-CA', { timeZone: fuso });
  } catch {
    return d.toLocaleDateString('en-CA', { timeZone: FUSO_DA_OPERACAO });
  }
}

/**
 * O pedido é de outro dia para o turno aberto? `instanteDoPedido` = o agendamento, senão a criação; `aberturaDoTurno` = quando o
 * turno abriu (sem ela, o dia de agora no mesmo fuso).
 */
export function pedidoDeOutroDia(p: {
  instanteDoPedido: unknown;
  aberturaDoTurno: unknown;
  fuso: string;
  agora?: Date;
}): { diaDoPedido: string | null; diaDoTurno: string; deOutroDia: boolean } {
  const diaDoPedido = diaNoFuso(p.instanteDoPedido, p.fuso);
  const diaDoTurno = diaNoFuso(p.aberturaDoTurno, p.fuso) ?? (diaNoFuso(p.agora ?? new Date(), p.fuso) as string);
  return { diaDoPedido, diaDoTurno, deOutroDia: !!diaDoPedido && diaDoPedido < diaDoTurno };
}
