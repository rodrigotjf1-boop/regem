import type { Metadata, Viewport } from 'next';

// A página em que a pessoa convidada escolhe o horário da entrevista (CV4): de uma pessoa só, pelo código do link. Fora de qualquer busca (`noindex`) e
// sem mandar o endereço, que leva o código, a nenhum outro site. Como a da admissão, o `/h/` fica FORA do `robots.ts` de propósito: o `Disallow`
// impediria o buscador de ler este `noindex`.
export const metadata: Metadata = {
  title: 'Entrevista',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const viewport: Viewport = {
  themeColor: '#0F2230',
  width: 'device-width',
  initialScale: 1,
};

export default function EscolhaDoHorarioLayout({ children }: { children: React.ReactNode }) {
  return children;
}
