import type { MetadataRoute } from 'next';

// O `robots.txt` do Regem (PO-4 do `mockups/regem-assistentes-ia-muse.html`). Em app.dmsregem.com a Cloudflare junta a parte
// que ela gerencia — os sinais de conteúdo (`ai-train=no`) e os rastreadores de TREINO bloqueados, entre eles o
// `meta-externalagent` — e isso continua. Aqui entra só o que é do Regem:
//  • o `Meta-WebIndexer` (índice dos produtos de IA da Meta) lê os cardápios, e só eles;
//  • o `meta-externalfetcher` (abre a página a pedido de uma pessoa, como o Muse) lê o cardápio e o acompanhamento;
//  • o acompanhamento (`/r/`) é de UM cliente: fora de qualquer índice (a página também leva `noindex`).
// Regras de vários grupos para o mesmo rastreador se somam (RFC 9309, 2.2.1): o `Disallow: /r/` vale junto do `Allow: /`
// que a Cloudflare põe no grupo `*`, e a regra mais longa vence.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: 'Meta-WebIndexer', allow: '/c/', disallow: '/' },
      { userAgent: 'meta-externalfetcher', allow: ['/c/', '/r/'], disallow: '/' },
      { userAgent: '*', disallow: '/r/' },
    ],
  };
}
