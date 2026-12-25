/**
 * O código que o `DeliveryService.ingest` grava no pedido feito no Regem, para a spec que troca a entrada do pedido por uma gravação
 * simples: desde 25/12/2026 o cardápio não manda código nenhum, e o código É o número do dia da empresa (um número só). Sem isto a
 * imitação gravava o código vazio, e o teste lia um pedido que não existe na produção (V108).
 *
 * O de verdade (a trava da empresa, o dia da operação, o fechamento inteiro) está em `delivery/numero-do-dia-pg.spec.ts`.
 */
export function codigoDoDia(): (tenantId: string, codigo?: string | null) => string {
  const ultimo = new Map<string, number>();
  return (tenantId, codigo) => {
    const numero = (ultimo.get(tenantId) ?? 0) + 1;
    ultimo.set(tenantId, numero);
    return codigo ?? String(numero);
  };
}
