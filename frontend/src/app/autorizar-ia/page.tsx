import type { Metadata } from 'next';
import { AutorizarIa } from '@/components/ia-do-dono/autorizar-ia';

// A página para onde o Claude e o ChatGPT mandam a pessoa, com o pedido no endereço (mig 655). Fora do menu e só na nuvem: a pessoa vem da IA dela
// para uma decisão, e volta. O código que a página recebe do servidor vai direto para a IA, e nunca aparece aqui.
export const metadata: Metadata = { title: 'Autorizar a sua IA · Regem', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default function AutorizarIaPage() {
  return <AutorizarIa />;
}
