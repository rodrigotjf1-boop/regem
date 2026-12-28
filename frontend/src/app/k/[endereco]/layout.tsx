import type { Metadata, Viewport } from 'next';

// A página do escritório do contador (`/k/<endereço>`): de UMA pessoa, com a parte dela do pacote do mês. Fora de qualquer busca (`noindex`, `nofollow`) e sem mandar o
// endereço, que é metade da chave, a nenhum outro site. Zoom liberado (acessibilidade). Como o `/t/`, o `/k/` fica FORA do `robots.ts` de propósito: o `Disallow` impediria
// o buscador de ler este `noindex`.
export const metadata: Metadata = {
  title: 'Pacote do contador',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const viewport: Viewport = {
  themeColor: '#0F2230',
  width: 'device-width',
  initialScale: 1,
};

export default function PaginaDoEscritorioLayout({ children }: { children: React.ReactNode }) {
  return children;
}
