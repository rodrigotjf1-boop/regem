import type { Metadata, Viewport } from 'next';

// A página do link seguro da admissão (frente 2 da contratação): de UMA pessoa, com os dados do registro. Fora de qualquer
// busca (`noindex`, `nofollow` — também para quem segue o link) e sem mandar o endereço, que leva o código, a nenhum outro
// site (nem ao ViaCEP, nem às fontes). Zoom liberado (acessibilidade).
// O `/a/` fica FORA do `robots.ts` de propósito: o `Disallow` impediria o buscador de ler este `noindex` (a página poderia
// entrar no índice só pelo endereço, sem o conteúdo), e o check dos assistentes confere as regras dele.
export const metadata: Metadata = {
  title: 'Admissão no Regem',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const viewport: Viewport = {
  themeColor: '#0F2230',
  width: 'device-width',
  initialScale: 1,
};

export default function LinkDaAdmissaoLayout({ children }: { children: React.ReactNode }) {
  return children;
}
