import type { Metadata, Viewport } from 'next';

// A página da cópia dos dados (fase CD1, CD-7): de UMA pessoa, aberta com o código. Fora de qualquer busca (`noindex`, `nofollow`) e sem mandar o
// endereço, que é segredo, a nenhum outro site. Como o `/a/` e o `/t/`, o `/d/` fica FORA do `robots.ts` de propósito: o `Disallow` impediria o
// buscador de ler este `noindex`. Zoom liberado (acessibilidade).
export const metadata: Metadata = {
  title: 'Seus dados no Regem',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const viewport: Viewport = {
  themeColor: '#0F2230',
  width: 'device-width',
  initialScale: 1,
};

export default function PaginaDaCopiaLayout({ children }: { children: React.ReactNode }) {
  return children;
}
