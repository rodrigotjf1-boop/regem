/** @type {import('next').NextConfig} */

// A33 — as regras de segurança que a tela manda ao navegador (duas barreiras seguram mais que uma).
//
// VALEM JÁ, nos dois lados (nuvem e servidor da loja): `object-src 'none'` (nenhum plugin), `base-uri 'self'` (ninguém
// troca a base dos endereços da página), a moldura negada (menos no cardápio), a origem só de passagem a outro site, os
// recursos do aparelho só para a própria tela, e a janela aberta por outro site separada da nossa.
//
// SÓ RELATAR, na nuvem: a política completa de onde vêm os programas, estilos, imagens, conexões e molduras. O navegador
// não bloqueia nada e manda um relato a cada vez que algo sairia dela (`POST /api/v1/csp/relato`, só a contagem, mig 587).
// Com os relatos na mão, a política passa a valer num PR próprio. No servidor da loja ela ainda não vai: a API mora na
// porta 3002 do mesmo endereço e os relatos iriam à nuvem por fora — fica para quando a da nuvem estiver valendo.

/** A base que vale para toda página: nada de plugin, base dos endereços só a própria. */
const BASICAS = ["object-src 'none'", "base-uri 'self'"];

/** A política completa da tela da nuvem (só relatar por enquanto). Cada origem de fora com o motivo. */
export const POLITICA_DA_NUVEM = [
  "default-src 'self'",
  // 'unsafe-inline': o Next põe programas na página para montar a tela; o SDK do Facebook (cadastro do WhatsApp oficial) e
  // o widget do chat do iFood (Atendimento) vêm de fora.
  "script-src 'self' 'unsafe-inline' https://connect.facebook.net https://widgets.ifood.com.br",
  "style-src 'self' 'unsafe-inline'",
  // Fotos de produto, do cliente e do mapa (OpenStreetMap) vêm de vários lugares.
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "media-src 'self' data: blob: https:",
  // A API e o tempo real da nuvem; o CEP (ViaCEP), o endereço (Google e OpenStreetMap); o Facebook e o iFood dos SDKs.
  "connect-src 'self' https://api.dmsregem.com wss://api.dmsregem.com https://viacep.com.br https://maps.googleapis.com https://nominatim.openstreetmap.org https://*.facebook.com https://*.ifood.com.br",
  // O mapa da loja (Google ou OpenStreetMap) e as molduras dos SDKs do Facebook e do iFood.
  "frame-src 'self' https://www.google.com https://www.openstreetmap.org https://*.facebook.com https://*.ifood.com.br",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  ...BASICAS,
  "form-action 'self'",
  // Sem `frame-ancestors`: o navegador o ignora no "só relatar" — a moldura já está negada na política que vale.
  'report-uri https://api.dmsregem.com/api/v1/csp/relato',
].join('; ');

const nextConfig = {
  // 'standalone' gera um server.js autossuficiente para rodar em container (Dokploy/Docker).
  output: 'standalone',
  // Não falhar o build por lint (checagem de tipos continua ativa).
  eslint: { ignoreDuringBuilds: true },
  // Sem o `X-Powered-By: Next.js`: não conta a quem varre o site qual é a pilha.
  poweredByHeader: false,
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
      // Tudo, menos o segmento `c` (o cardápio): `/caixa`, `/cadastros` e afins começam com "c" e entram.
      // Nenhuma tela do app pode ser embutida em outro site: quem enquadra a tela induz o clique em "Autorizar",
      // "Revogar", "Cancelar" ou no PIN do Mister (clickjacking). Nenhum produto da DMS nem programa da loja embute o
      // app (conferido: sem `iframe` nem `webview` no front, na ponte do chat e no edge).
      {
        source: '/:caminho((?!c(?:/|$)).*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: [...BASICAS, "frame-ancestors 'none'"].join('; ') },
        ],
      },
      // Só no endereço da nuvem:
      {
        source: '/:caminho*',
        has: [{ type: 'host', value: 'app.dmsregem.com' }],
        headers: [
          // HTTPS sempre. No servidor da loja (regem.local, certificado próprio) o HSTS poderia travar o acesso pela rede
          // local de um aparelho que já abriu por HTTPS.
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
          // A política completa, só relatando.
          { key: 'Content-Security-Policy-Report-Only', value: POLITICA_DA_NUVEM },
        ],
      },
    ];
  },
};

export default nextConfig;
