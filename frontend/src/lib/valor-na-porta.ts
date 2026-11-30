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

type Pedido = { total?: unknown; pagamentos?: unknown; sinalValor?: unknown; sinalStatus?: unknown; sinal_valor?: unknown; sinal_status?: unknown };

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
