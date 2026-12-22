/**
 * Os canais cujo pedido NÃO ganha o cashback do Regem — uma regra só, lida no crédito do pedido aceito
 * (`DeliveryService.telefoneDoCashback`) e na rotina da nuvem que tira o crédito que o servidor da loja ainda der com a versão
 * antiga (`CashbackService.tirarCreditosDosCanaisSemCashback`).
 *
 *  - `anotaai`: regra do dono (21/12/2026) — "o Regem não pode pegar o uso de cashback dos pedidos do Anota AI". O pedido feito
 *    no Anota AI segue o programa de lá; o Regem só anota o desconto que veio nele (`descontos`, adaptador do Anota AI). Antes o
 *    Regem dava o próprio cashback em cima, e o cliente usava esse saldo no cardápio do Regem.
 *  - `ifood`: o telefone do pedido do iFood é sempre o 0800 da central (o cliente vem pelo localizador). O crédito caía num número
 *    que não é de ninguém e somava o de milhares de pedidos — 13 números com R$ 8.256 na loja-piloto em 21/12/2026 (ERR-1868). Sem
 *    o celular do cliente não há a quem creditar (a mesma régua da 99 sem o celular, ERR-1200).
 */
export const CANAIS_SEM_CASHBACK: readonly string[] = ['anotaai', 'ifood'];

/** O pedido deste canal ganha o cashback do Regem? */
export function canalGanhaCashback(canal: string | null | undefined): boolean {
  return !CANAIS_SEM_CASHBACK.includes(String(canal ?? '').trim().toLowerCase());
}
