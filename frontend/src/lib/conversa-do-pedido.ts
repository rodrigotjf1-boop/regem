/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A CONVERSA COM O CLIENTE A PARTIR DO PEDIDO (pedido do dono, 31/12/2026): um toque no pedido abre a conversa dele, no lugar certo.
 *  • o pedido da loja (cardápio, lançado à mão, do atendente) com o celular do cliente → Delivery › WhatsApp, já na conversa;
 *  • o do iFood e o da 99 → Atendimento, na conversa do pedido pela ponte (o telefone deles é o da central, não o do cliente);
 *  • os outros (Anota Aí, Cardápio Web, totem, Keeta) → nada: quem fala com o cliente é o aplicativo.
 * Só aparece para quem a API deixa entrar: a caixa do WhatsApp pede "Delivery" (ou "Bot"), o Atendimento pede "Pedidos".
 */
export type OndeConversar = 'whatsapp' | 'ifood' | '99food';
export type ConversaDoPedido = { onde: OndeConversar; href: string; rotulo: string };
export type AcessoAsConversas = { whatsapp: boolean; atendimento: boolean };

/** Os canais em que a conversa com o cliente é a do WhatsApp da loja. */
export const CONVERSA_DA_LOJA: readonly string[] = ['cardapio', 'manual', 'n8n', 'whatsapp'];
/** Os canais em que a conversa é o chat do aplicativo, pela ponte. */
export const CONVERSA_PELA_PONTE: readonly string[] = ['ifood', '99food'];

/** O número como a tela do WhatsApp espera em `?numero=`: só dígitos, com o 55. `null` = não dá para conversar por ele. */
export function numeroDoWhatsapp(telefone: unknown): string | null {
  const d = String(telefone ?? '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) return `55${d}`;
  return (d.length === 12 || d.length === 13) && d.startsWith('55') ? d : null;
}

export function conversaDoPedido(p: any, acesso: AcessoAsConversas): ConversaDoPedido | null {
  const canal = String(p?.canal ?? '').toLowerCase();
  const quem = String(p?.clienteNome ?? '').trim() || 'o cliente';
  if (CONVERSA_DA_LOJA.includes(canal)) {
    const numero = acesso.whatsapp ? numeroDoWhatsapp(p?.clienteTelefone) : null;
    return numero ? { onde: 'whatsapp', href: `/whatsapp?numero=${numero}`, rotulo: `Conversar com ${quem} no WhatsApp` } : null;
  }
  if (CONVERSA_PELA_PONTE.includes(canal) && acesso.atendimento && p?.id)
    return {
      onde: canal as 'ifood' | '99food',
      href: `/atendimento?pedido=${encodeURIComponent(String(p.id))}`,
      rotulo: `Conversar com ${quem} pelo chat ${canal === 'ifood' ? 'do iFood' : 'da 99'}`,
    };
  return null;
}

/** O acesso de quem está na tela — a mesma régua das rotas (a trava de verdade é a do servidor). O presidente entra em tudo. */
export function acessoAsConversas(categoria: string | null, perm: any): AcessoAsConversas {
  const tudo = categoria === 'presidente';
  return { whatsapp: tudo || !!perm?.delivery || !!perm?.bot, atendimento: tudo || !!perm?.pedidos };
}
