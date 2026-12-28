/** @type {import('next').NextConfig} */

// A33 — as regras de segurança que a tela manda ao navegador (duas barreiras seguram mais que uma).
//
// VALEM JÁ, nos dois lados (nuvem e servidor da loja): `object-src 'none'` (nenhum plugin), `base-uri 'self'` (ninguém
// troca a base dos endereços da página), a moldura negada (menos no cardápio), a origem só de passagem a outro site, os
// recursos do aparelho só para a própria tela, e a janela aberta por outro site separada da nossa.
//
// VALE na nuvem desde 24/12/2026: a política completa de onde vêm os programas, estilos, imagens, conexões e molduras. O que
// sai dela o navegador BLOQUEIA e relata (`POST /api/v1/csp/relato`, só a contagem, mig 587). Antes ela passou 7 dias só
// relatando, com a tela em uso, e o que os relatos e o código mostraram entrou na lista. Recurso novo que busca algo de fora
// põe a origem AQUI, com o motivo: o `check:cabecalhos` reprova o programa e a leitura que ficarem sem ela, e o roteiro
// `politica-da-tela` abre todas as páginas com a política valendo. No servidor da loja ela ainda não vai: a API mora na
// porta 3002 do mesmo endereço, que muda de loja para loja — peça própria, com o teste na loja.

/** A base que vale para toda página: nada de plugin, base dos endereços só a própria. */
const BASICAS = ["object-src 'none'", "base-uri 'self'"];

/** Os arquivos públicos do armazenamento do Regem (só leitura: o envio é por outro caminho, pela API). */
export const FOTOS_DO_REGEM = 'https://*.supabase.co/storage/v1/object/public/';

/** A política completa da tela da nuvem. Cada origem de fora com o motivo. */
export const POLITICA_DA_NUVEM = [
  "default-src 'self'",
  // 'unsafe-inline': o Next põe programas na página para montar a tela. De fora vêm o SDK do Facebook (cadastro do WhatsApp
  // oficial), o widget do chat do iFood (Atendimento) e a medida de visitas que a Cloudflare põe na página ao entregá-la.
  "script-src 'self' 'unsafe-inline' https://connect.facebook.net https://widgets.ifood.com.br https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline'",
  // Fotos de produto, do cliente e do mapa (OpenStreetMap) vêm de vários lugares.
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "media-src 'self' data: blob: https:",
  // A API e o tempo real da nuvem; o CEP (ViaCEP), o endereço (Google e OpenStreetMap); o Facebook e o iFood dos SDKs (o do
  // Facebook também lê do endereço de onde vem); e as fotos públicas do armazenamento do Regem, que a Gestão do catálogo lê
  // para enquadrar e mandar ao iFood (`LEITURA_DIRETA_DE_FOTO`, em `lib/conferencia-apps.ts` — a de outro endereço é lida
  // pela própria imagem).
  `connect-src 'self' https://api.dmsregem.com wss://api.dmsregem.com https://viacep.com.br https://maps.googleapis.com https://nominatim.openstreetmap.org https://connect.facebook.net https://*.facebook.com https://*.ifood.com.br ${FOTOS_DO_REGEM}`,
  // O mapa da loja (Google ou OpenStreetMap) e as molduras dos SDKs do Facebook e do iFood.
  "frame-src 'self' https://www.google.com https://www.openstreetmap.org https://*.facebook.com https://*.ifood.com.br",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  ...BASICAS,
  "form-action 'self'",
  // Endereço `http://` de foto (o que um app de entrega mandou) é pedido por HTTPS, em vez de barrado. Só na nuvem: no
  // servidor da loja, o acesso pelo endereço local é sem certificado.
  'upgrade-insecure-requests',
  'report-uri https://api.dmsregem.com/api/v1/csp/relato',
].join('; ');

/** Nenhuma tela do app pode ser embutida em outro site (a exceção é o cardápio, ver as regras de baixo). */
const SEM_MOLDURA = "frame-ancestors 'none'";
/** Tudo, menos o segmento `c` (o cardápio): `/caixa`, `/cadastros` e afins começam com "c" e entram. */
const TUDO_MENOS_O_CARDAPIO = '/:caminho((?!c(?:/|$)).*)';
/** Só no endereço da nuvem. */
const NA_NUVEM = [{ type: 'host', value: 'app.dmsregem.com' }];

/**
 * Os endereços das lojas que abrem a página de links delas (a bio do Instagram): só a RAIZ, com a página do código. O resto do
 * app não existe ali — qualquer outro caminho volta à raiz, para ninguém digitar senha do Regem fora de app.dmsregem.com.
 * Endereço novo: o registro no DNS da loja e o domínio no serviço `regem-web` do Dokploy (`DEPLOY-DOKPLOY.md`).
 */
export const DOMINIOS_DE_LINKS = [{ dominio: 'links.misterburguer.com.br', codigo: 'mister-burguer' }];
const noDominio = (dominio) => [{ type: 'host', value: dominio }];
/** A página de links não carrega nem manda nada para fora; a API fica pelo aviso de erro da tela. */
const POLITICA_DOS_LINKS = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self' https://api.dmsregem.com",
  ...BASICAS,
  "form-action 'none'",
  SEM_MOLDURA,
  'upgrade-insecure-requests',
  'report-uri https://api.dmsregem.com/api/v1/csp/relato',
].join('; ');

const nextConfig = {
  // 'standalone' gera um server.js autossuficiente para rodar em container (Dokploy/Docker).
  output: 'standalone',
  // Não falhar o build por lint (checagem de tipos continua ativa).
  eslint: { ignoreDuringBuilds: true },
  // Sem o `X-Powered-By: Next.js`: não conta a quem varre o site qual é a pilha.
  poweredByHeader: false,
  async rewrites() {
    return { beforeFiles: DOMINIOS_DE_LINKS.map((d) => ({ source: '/', has: noDominio(d.dominio), destination: `/l/${d.codigo}` })) };
  },
  async redirects() {
    return DOMINIOS_DE_LINKS.map((d) => ({ source: '/:resto((?!_next/|robots\\.txt$).+)', has: noDominio(d.dominio), destination: '/', permanent: false }));
  },
  // Os cabeçalhos de segurança do app (avaliação interna de segurança, 16/11/2026, e a A33). Este arquivo serve a NUVEM
  // (app.dmsregem.com) e o SERVIDOR DA LOJA (regem.local) ao mesmo tempo (LIC-517): cada regra diz em qual vale. Quando
  // duas regras dão o mesmo cabeçalho a uma página, vale a de BAIXO.
  async headers() {
    return [
      // Vale para tudo, nos dois lados:
      {
        source: '/:caminho*',
        headers: [
          // O navegador não adivinha o tipo do arquivo.
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          // A outro site vai só a origem (nunca o caminho: o do cardápio e o do pedido levam o código do link).
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Câmera (ponto e baixa pelo código), microfone e localização só para a própria tela; o resto, para ninguém.
          {
            key: 'Permissions-Policy',
            value:
              'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=(), serial=(), hid=(), bluetooth=(), midi=(), display-capture=()',
          },
          // A janela aberta por outro site não alcança a nossa; as que a tela abre (impressão, login do Facebook) seguem.
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
          // O cardápio público (`/c/...`) fica com esta: a loja pode querer pôr no próprio site.
          { key: 'Content-Security-Policy', value: BASICAS.join('; ') },
        ],
      },
      // Nenhuma tela do app pode ser embutida em outro site: quem enquadra a tela induz o clique em "Autorizar",
      // "Revogar", "Cancelar" ou no PIN do Mister (clickjacking). Nenhum produto da DMS nem programa da loja embute o
      // app (conferido: sem `iframe` nem `webview` no front, na ponte do chat e no edge).
      {
        source: TUDO_MENOS_O_CARDAPIO,
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: [...BASICAS, SEM_MOLDURA].join('; ') },
        ],
      },
      // Só na nuvem, e por isso embaixo (vencem as de cima): a política completa — a do cardápio, que pode ser embutido…
      {
        source: '/:caminho*',
        has: NA_NUVEM,
        headers: [
          // HTTPS sempre. No servidor da loja (regem.local, certificado próprio) o HSTS poderia travar o acesso pela rede
          // local de um aparelho que já abriu por HTTPS.
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
          { key: 'Content-Security-Policy', value: POLITICA_DA_NUVEM },
        ],
      },
      // … e a de todo o resto, com a moldura negada.
      {
        source: TUDO_MENOS_O_CARDAPIO,
        has: NA_NUVEM,
        headers: [{ key: 'Content-Security-Policy', value: `${POLITICA_DA_NUVEM}; ${SEM_MOLDURA}` }],
      },
      // Os endereços das lojas (a página de links): HTTPS sempre, sem falar pelos outros endereços do domínio da loja.
      ...DOMINIOS_DE_LINKS.map((d) => ({
        source: '/:caminho*',
        has: noDominio(d.dominio),
        headers: [
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
          { key: 'Content-Security-Policy', value: POLITICA_DOS_LINKS },
        ],
      })),
    ];
  },
};

export default nextConfig;
