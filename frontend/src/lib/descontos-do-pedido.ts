// O DESCONTO DO PEDIDO, LINHA POR LINHA (pedido do dono, 25/12/2026: o desconto do plano "entra com o desconto 'Plano fidelidade
// desconto'"). O servidor manda as linhas prontas em `descontoLinhas` (`backend/src/common/desconto-da-fidelidade.ts`): o prêmio do
// plano com o nome dele e o resto (cupom, cashback, desconto lançado à mão) em "Desconto". O servidor de antes não manda o campo: a
// tela mostra a linha única de sempre.
//
// Sem importação de propósito: o `desconto-da-fidelidade.spec.ts` do servidor carrega este arquivo sozinho.

export type LinhaDeDesconto = { rotulo: string; valor: number };

/** As linhas de desconto para mostrar (vazio = o pedido não tem desconto). */
export function descontoEmLinhas(pedido: { desconto?: unknown; descontoLinhas?: unknown } | null | undefined): LinhaDeDesconto[] {
  const doServidor = pedido?.descontoLinhas;
  if (Array.isArray(doServidor)) return doServidor as LinhaDeDesconto[];
  const valor = Number(pedido?.desconto) || 0;
  return valor > 0 ? [{ rotulo: 'Desconto', valor }] : [];
}
