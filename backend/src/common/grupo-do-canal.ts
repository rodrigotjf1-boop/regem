import { sql, type SQL } from 'drizzle-orm';

// O GRUPO DO CANAL DE UM PEDIDO — a regra que era só do `DeliveryService` (`grupoCanal`, `podeAvisarPeloWhatsapp`) e agora
// mora aqui para quem não pode importar o Delivery (o WhatsApp é dependência dele — o import seria circular). O Delivery
// passa a usar ESTA função: uma regra só (V74).
//  • regem: o cardápio, o pedido manual, o balcão, o n8n… — o cliente recebe mensagem pelo WhatsApp do Regem;
//  • marketplace: iFood, 99, Keeta — o contato com o cliente é pelo app deles (termo do iFood, ERR-342);
//  • integrado: Anota Aí, Cardápio Web, Rappi — têm o próprio contato com o cliente;
//  • totem: o pedido do totem (GoGeM).

export type GrupoDoCanal = 'regem' | 'integrado' | 'marketplace' | 'totem';

/** Os marketplaces (o contato com o cliente é pelo app deles). */
export const CANAIS_MARKETPLACE_DO_GRUPO: readonly string[] = ['ifood', '99food', 'keeta'];
/** As plataformas integradas (têm o próprio contato com o cliente). */
export const CANAIS_INTEGRADOS_DO_GRUPO: readonly string[] = ['anotaai', 'cardapio_web', 'rappi'];

export function grupoDoCanal(canal: unknown): GrupoDoCanal {
  const c = String(canal ?? '').toLowerCase();
  if (c === 'totem' || c === 'gogem') return 'totem'; // pedido do totem (GoGeM)
  if (CANAIS_MARKETPLACE_DO_GRUPO.includes(c)) return 'marketplace';
  if (CANAIS_INTEGRADOS_DO_GRUPO.includes(c)) return 'integrado';
  return 'regem'; // cardapio, manual, balcao, n8n…
}

/** O cliente deste pedido pode receber mensagem pelo WhatsApp do Regem? Só o do canal do Regem (o motivo do #391). */
export function canalAvisaPeloWhatsapp(canal: unknown): boolean {
  return grupoDoCanal(canal) === 'regem';
}

/** O pedido veio de OUTRA plataforma (marketplace ou integrada)? O resto é da loja: o canal do Regem e o totem. */
export function canalDeOutraPlataforma(canal: unknown): boolean {
  const g = grupoDoCanal(canal);
  return g === 'marketplace' || g === 'integrado';
}

/** A mesma régua de `canalDeOutraPlataforma` em SQL, sobre a coluna `canal` (`lower`, como `grupoDoCanal`). */
export function sqlCanalDeOutraPlataforma(coluna: SQL): SQL {
  const deFora = [...CANAIS_MARKETPLACE_DO_GRUPO, ...CANAIS_INTEGRADOS_DO_GRUPO];
  return sql`lower(coalesce(${coluna}, '')) in (${sql.join(deFora.map((c) => sql`${c}`), sql`, `)})`;
}
