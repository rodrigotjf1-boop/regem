// O COMPROVANTE de uma operação (o cancelamento, por ora) é impresso pelo servidor, que devolve na resposta se ele saiu
// (`comprovante: { enfileirados, aviso }`). Antes a falha era engolida e ninguém sabia que o papel não tinha saído. Um
// lugar só para as telas que cancelam.
import { toast } from '@/lib/toast';

export type Comprovante = { enfileirados: number; aviso: string | null };

/** Avisa quando o comprovante não saiu (ou saiu com ressalva); sem comprovante na resposta, nada. */
export function avisarComprovante(resposta: unknown, oQue = 'O comprovante do cancelamento') {
  const c = (resposta as { comprovante?: Comprovante } | null)?.comprovante;
  if (!c) return;
  if (!c.enfileirados) toast.error(`${oQue} não foi impresso${c.aviso ? `: ${c.aviso}` : '.'}`, 12000);
  else if (c.aviso) toast.info(c.aviso, 8000);
}

/**
 * A VIA DA RETIRADA "na entrega" (pedido do dono, 24/12/2026): a entrega no PDV devolve `via: { enfileirados, aviso }` quando a
 * loja escolheu essa hora em Configurações › Impressoras e cupons (sem a escolha, nada vem). A entrega já foi feita — o papel que
 * não saiu nunca desfaz nada, só avisa com o motivo do servidor (o PC que não é PDV, a impressora sem o endereço).
 */
export function avisarViaDaRetirada(resposta: unknown) {
  const v = (resposta as { via?: Comprovante } | null)?.via;
  if (!v) return;
  if (!v.enfileirados) toast.error(v.aviso || 'A via da retirada não saiu: reimprima pelo Delivery › Painel (o pedido › 🖨 Reimprimir).', 12000);
  else if (v.aviso) toast.info(v.aviso, 8000);
}
