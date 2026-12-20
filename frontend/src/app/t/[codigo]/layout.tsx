import type { Metadata, Viewport } from 'next';

// A página do trabalhador (frente 3 da contratação): de UMA pessoa, com os turnos dela. Fora de qualquer busca (`noindex`,
// `nofollow` — também para quem segue o link) e sem mandar o endereço, que leva o código, a nenhum outro site. Zoom liberado
// (acessibilidade). Como o `/a/`, o `/t/` fica FORA do `robots.ts` de propósito: o `Disallow` impediria o buscador de ler
// este `noindex`.
export const metadata: Metadata = {
  title: 'Seus turnos no Regem',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const viewport: Viewport = {
  themeColor: '#0F2230',
  width: 'device-width',
  initialScale: 1,
};

export default function PaginaDoTrabalhadorLayout({ children }: { children: React.ReactNode }) {
  return children;
}
