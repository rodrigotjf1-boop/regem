// O GRUPO DO CANAL DE UM PEDIDO — a regra que era só do `DeliveryService` (`grupoCanal`, `podeAvisarPeloWhatsapp`) e agora
// mora aqui para quem não pode importar o Delivery (o WhatsApp é dependência dele — o import seria circular). O Delivery
// passa a usar ESTA função: uma regra só (V74).
//  • regem: o cardápio, o pedido manual, o balcão, o n8n… — o cliente recebe mensagem pelo WhatsApp do Regem;
//  • marketplace: iFood, 99, Keeta — o contato com o cliente é pelo app deles (termo do iFood, ERR-342);
//  • integrado: Anota Aí, Cardápio Web, Delivery Direto, Rappi — têm o próprio contato com o cliente;
//  • totem: o pedido do totem (GoGeM).

export type GrupoDoCanal = 'regem' | 'integrado' | 'marketplace' | 'totem';

export function grupoDoCanal(canal: unknown): GrupoDoCanal {
  const c = String(canal ?? '').toLowerCase();
  if (c === 'totem' || c === 'gogem') return 'totem'; // pedido do totem (GoGeM)
  if (['ifood', '99food', 'keeta'].includes(c)) return 'marketplace';
  if (['anotaai', 'cardapio_web', 'delivery_direto', 'rappi'].includes(c)) return 'integrado';
  return 'regem'; // cardapio, manual, balcao, n8n…
}

/** O cliente deste pedido pode receber mensagem pelo WhatsApp do Regem? Só o do canal do Regem (o motivo do #391). */
export function canalAvisaPeloWhatsapp(canal: unknown): boolean {
  return grupoDoCanal(canal) === 'regem';
}
