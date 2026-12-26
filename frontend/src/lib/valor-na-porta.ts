// O QUE O CLIENTE DEVE NA PORTA — a mesma conta do servidor (`backend/src/modules/delivery/valor-na-porta.ts`, CAR-C-03/C-04/D-04 da
// revisão de 25/11/2026): o total do pedido (itens + frete − desconto) menos as parcelas que o canal já recebeu antes (`pagamentos[]`
// com `prepago`). Em centavos inteiros; a tela mostra em reais. O servidor confere de novo e recusa o recebimento que não fecha.

type Parcela = { valor?: unknown; prepago?: unknown };

function parcelas(pagamentos: unknown): Parcela[] {
  if (Array.isArray(pagamentos)) return pagamentos as Parcela[];
  if (typeof pagamentos === 'string') {
    try {
      const v = JSON.parse(pagamentos);
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }
  return [];
}

type Pedido = {
  total?: unknown;
  pagamentos?: unknown;
  sinalValor?: unknown;
  sinalStatus?: unknown;
  sinal_valor?: unknown;
  sinal_status?: unknown;
  desconto?: unknown;
  descontos?: unknown;
  pago?: unknown;
  statusPagamento?: unknown;
  status_pagamento?: unknown;
};

/**
 * O pré-pago do formato ANTIGO do checkout (FIN-R1-01, rodada 4) — a mesma regra de `parcelasReconciliadas` no servidor: com
 * sinal no pedido, nenhuma parcela marcada `sinal` e todas pré-pagas, o pré-pago é o sinal PAGO (não o total inteiro). `null` =
 * o pedido não está no formato antigo.
 */
function prePagoDoFormatoAntigo(pedido: Pedido, totalCent: number): number | null {
  const sinalCent = Math.round((Number(pedido.sinalValor ?? pedido.sinal_valor) || 0) * 100);
  const ps = parcelas(pedido.pagamentos);
  if (sinalCent <= 0 || !ps.length || ps.some((p: any) => p?.sinal === true || p?.sinal === 'true')) return null;
  if (!ps.every((p) => p?.prepago === true || p?.prepago === 'true')) return null;
  if (String(pedido.sinalStatus ?? pedido.sinal_status ?? '') !== 'pago') return 0;
  return Math.min(sinalCent, totalCent);
}

/** Centavos que o cliente deve na porta (nunca negativo). */
export function centavosAReceber(pedido: Pedido | null | undefined): number {
  const total = Math.round((Number(pedido?.total) || 0) * 100);
  const antigo = pedido ? prePagoDoFormatoAntigo(pedido, total) : null;
  const prePago =
    antigo ??
    parcelas(pedido?.pagamentos)
      .filter((p) => p?.prepago === true || p?.prepago === 'true')
      .reduce((s, p) => s + Math.max(0, Math.round((Number(p?.valor) || 0) * 100)), 0);
  return Math.max(0, total - prePago);
}

// ── O PEDIDO SEM CUSTO (pedido do dono, 25/12/2026) ── a mesma regra do servidor (`pedidoSemCusto` e `nadaAReceberNaPorta` de
// `backend/src/modules/delivery/valor-na-porta.ts`, com a mesma tabela de casos no `valor-na-porta.spec.ts`): o prêmio da fidelidade,
// o cupom ou o cashback cobriu o pedido inteiro. Não há o que receber: a tela não pede forma nem caixa e escreve que não há custo.

/** Centavos de um valor como o servidor o manda (número ou "12.34"). Vazio, negativo ou outro texto não é valor: 0. */
function centavosDoValor(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) ? Number(v) : 0;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}

/** Centavos de desconto: a coluna e o detalhe contam o MESMO desconto — vale o maior, nunca a soma. */
export function centavosDeDesconto(pedido: Pedido | null | undefined): number {
  const doDetalhe = parcelas(pedido?.descontos).reduce((s, d) => s + centavosDoValor(d?.valor), 0);
  return Math.max(centavosDoValor(pedido?.desconto), doDetalhe);
}

/** O pedido saiu de graça: total R$ 0,00 com um desconto que explica o zero (sem desconto, segue a conferência de sempre). */
export function pedidoSemCusto(pedido: Pedido | null | undefined): boolean {
  const total = pedido?.total;
  if (total == null || (typeof total === 'string' && !total.trim())) return false;
  const n = Number(total);
  return Number.isFinite(n) && Math.round(n * 100) <= 0 && centavosDeDesconto(pedido) > 0;
}

/** Nada a receber na porta: já pago, de graça ou com o sinal de 100% já pago. O Pix que ainda não caiu nunca conta. */
export function nadaAReceberNaPorta(pedido: Pedido | null | undefined): boolean {
  if (!pedido) return false;
  if (pedido.pago === true) return true;
  const sinal = String(pedido.sinalStatus ?? pedido.sinal_status ?? '');
  if (String(pedido.statusPagamento ?? pedido.status_pagamento ?? '') === 'aguardando' || sinal === 'pendente') return false;
  if (pedidoSemCusto(pedido)) return true;
  return sinal === 'pago' && Math.round((Number(pedido.total) || 0) * 100) > 0 && centavosAReceber(pedido) === 0;
}
