import { sql, type SQL } from 'drizzle-orm';

/**
 * Os canais cujo pedido GANHA o cashback do Regem — uma regra só, lida no crédito do pedido aceito
 * (`DeliveryService.telefoneDoCashback`), no recálculo da alteração do pedido (`DeliveryService.alterar`) e na rotina da nuvem que
 * tira o crédito que o servidor da loja ainda der com a versão antiga (`CashbackService.tirarCreditosDosCanaisSemCashback`, pela
 * mesma lista em SQL: `sqlCanalGanhaCashback`).
 *
 * REGRA DO DONO (22/12/2026): "cashback do cardápio Regem é só para compras no Regem, pedidos de outras plataformas não geram
 * cashback". Por isso a regra é uma lista de PERMISSÃO (os canais do próprio Regem), e não mais a de exclusão de 21/12/2026 (o Anota AI
 * e o iFood): canal que não está aqui — a 99, o Keeta, o Cardápio Web, o Rappi e qualquer canal novo — não ganha, sem precisar
 * lembrar de pôr o nome dele numa lista.
 *
 *  - `cardapio`: o cardápio digital do Regem (`CardapioService.receberPedido`) — inclusive o pedido que o atendente do WhatsApp
 *    registra, que entra pelo mesmo caminho com este canal;
 *  - `manual`: o pedido que a equipe lança no Painel do Delivery (`DeliveryService.criarManual`);
 *  - `totem` e `gogem`: o totem da própria loja (os dois nomes, como no `grupoDoCanal` e na via — V56). Hoje ele não manda o
 *    telefone do cliente, então não credita na prática; fica na lista porque a venda é da loja.
 *
 * Fica de fora o `cardapio_web`: é o Cardápio Web (cardapioweb.com), outra plataforma ligada pela integração — não o cardápio do
 * Regem. A história: o Anota AI ficou sem cashback por regra do dono em 21/12/2026; o iFood porque o telefone do pedido é sempre o
 * 0800 da central (ERR-1868); a 99 manda o número virtual quando o cliente não deixa o celular (ERR-1200) — e desde 22/12/2026
 * nenhum deles, por serem pedidos de outra plataforma.
 */
export const CANAIS_COM_CASHBACK: readonly string[] = ['cardapio', 'manual', 'totem', 'gogem'];

/** O canal como a regra compara: minúsculo e sem espaço nas pontas (o servidor da loja e as integrações mandam o texto que vier). */
const normalizar = (canal: string | null | undefined) => String(canal ?? '').trim().toLowerCase();

/** O pedido deste canal ganha o cashback do Regem? Só os canais do próprio Regem; vazio ou desconhecido não ganha. */
export function canalGanhaCashback(canal: string | null | undefined): boolean {
  return CANAIS_COM_CASHBACK.includes(normalizar(canal));
}

/** A mesma regra em SQL, sobre a coluna `canal` do pedido (`lower(trim(...))`, como `canalGanhaCashback`). */
export function sqlCanalGanhaCashback(coluna: SQL): SQL {
  return sql`lower(btrim(coalesce(${coluna}, ''))) in (${sql.join(CANAIS_COM_CASHBACK.map((c) => sql`${c}`), sql`, `)})`;
}
