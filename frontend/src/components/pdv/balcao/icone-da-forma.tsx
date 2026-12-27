'use client';

import { Banknote, CreditCard, QrCode, Smartphone, Ticket, Wallet } from 'lucide-react';

/**
 * O ícone de cada forma de pagamento no Balcão, pelo TIPO do cadastro (Financeiro › Formas de pagamento) — o nome é o que a
 * loja escreveu e não serve para decidir. Pedido do dono (22/12/2026): "botões de pagamentos pix dinheiro cartão ficar
 * maior" — o ícone ajuda a achar a forma sem ler o nome inteiro.
 */
export function IconeDaForma({ tipo, className = 'h-5 w-5' }: { tipo?: string | null; className?: string }) {
  const Icone =
    tipo === 'dinheiro'
      ? Banknote
      : tipo === 'pix'
        ? QrCode
        : tipo === 'pix_transferido'
          ? Smartphone
        : tipo === 'credito' || tipo === 'debito' || tipo === 'cartao'
          ? CreditCard
          : tipo === 'vr' || tipo === 'va'
            ? Ticket
            : Wallet;
  return <Icone className={`flex-none ${className}`} aria-hidden="true" />;
}
