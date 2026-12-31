'use client';

import Link from 'next/link';
import { MessageCircle } from 'lucide-react';
import type { ConversaDoPedido } from '@/lib/conversa-do-pedido';

/** A marca do WhatsApp, na cor do texto (o `lucide` não traz marcas). */
function MarcaDoWhatsapp({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
    </svg>
  );
}

// As cores dos três lugares, como nas etiquetas de origem do Painel — o verde e o vermelho escurecidos para o desenho branco ler.
const COR = {
  whatsapp: 'bg-[#0b7a3e] text-white hover:bg-[#096433]',
  ifood: 'bg-[#c8141d] text-white hover:bg-[#a71018]',
  '99food': 'bg-[#ffd400] text-[#1f1f1f] hover:bg-[#ecc400]',
} as const;

/**
 * O botão que leva à conversa do pedido (`lib/conversa-do-pedido.ts`): o do WhatsApp abre Delivery › WhatsApp; o do iFood e o da 99,
 * o Atendimento. Mora dentro de linhas e cartões que também se tocam: o toque aqui não abre o pedido.
 */
export function BotaoDeConversa({ conversa, className = '' }: { conversa: ConversaDoPedido; className?: string }) {
  return (
    <Link
      href={conversa.href}
      aria-label={conversa.rotulo}
      title={conversa.rotulo}
      data-conversa-do-pedido={conversa.onde}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      className={`inline-grid h-7 w-7 flex-none place-items-center rounded-md align-middle transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${COR[conversa.onde]} ${className}`}
    >
      {conversa.onde === 'whatsapp' ? <MarcaDoWhatsapp className="h-4 w-4" /> : <MessageCircle className="h-4 w-4" aria-hidden="true" />}
    </Link>
  );
}
