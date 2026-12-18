// A33 — as regras de segurança que a tela manda ao navegador (`next.config.mjs`). Confere, simulando o Next (as regras na
// ordem, a de baixo vence o mesmo cabeçalho, o `has` do endereço):
//   1) toda página, nos dois lados, leva a política que VALE com `object-src 'none'` e `base-uri 'self'`;
//   2) a moldura é negada em toda página, menos no cardápio (`/c/...`) — e `/caixa`, `/cadastros` continuam negadas;
//   3) a origem só de passagem, os recursos do aparelho só para a tela, a janela separada e o `nosniff`, nos dois lados;
//   4) o "só relatar" e o HSTS só no endereço da nuvem, com o relato na rota que a API tem (`csp/relato`) e sem
//      `frame-ancestors` (o navegador o ignora no "só relatar");
//   5) todo programa de fora que o código da tela carrega (`src = 'https://…'`, `SCRIPT = 'https://…'`) está no
//      `script-src` — programa novo sem a política reprova aqui.
// Uso: npm run check:cabecalhos
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { pathToRegexp } = require('next/dist/compiled/path-to-regexp');
const { default: config, POLITICA_DA_NUVEM } = await import(pathToFileURL(join(raiz, 'next.config.mjs')).href);

const regras = await config.headers();

/** Os cabeçalhos que o Next manda a uma página, neste endereço. */
function cabecalhos(caminho, host) {
  const saida = new Map();
  for (const r of regras) {
    if (!pathToRegexp(r.source, [], {}).test(caminho)) continue;
    if (r.has && !r.has.every((h) => h.type === 'host' && h.value === host)) continue;
    for (const h of r.headers) saida.set(h.key.toLowerCase(), h.value);
  }
  return saida;
}
const diretivas = (politica) =>
  new Map(
    String(politica ?? '')
      .split(';')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => [p.split(/\s+/)[0], p.split(/\s+/).slice(1)]),
  );

const NUVEM = 'app.dmsregem.com';
const LOJA = 'regem.local';
const PAGINAS_DO_APP = ['/', '/painel', '/caixa', '/cadastros', '/kds', '/mister/pin/abc', '/r/codigo123', '/entrar'];
const CARDAPIO = ['/c', '/c/codigo123', '/c/codigo123/produto/1'];

for (const host of [NUVEM, LOJA]) {
  for (const p of [...PAGINAS_DO_APP, ...CARDAPIO]) {
    const h = cabecalhos(p, host);
    const csp = diretivas(h.get('content-security-policy'));
    assert.deepEqual(csp.get('object-src'), ["'none'"], `${host}${p}: object-src`);
    assert.deepEqual(csp.get('base-uri'), ["'self'"], `${host}${p}: base-uri`);
    assert.equal(h.get('x-content-type-options'), 'nosniff', `${host}${p}: nosniff`);
    assert.equal(h.get('referrer-policy'), 'strict-origin-when-cross-origin', `${host}${p}: referrer`);
    assert.equal(h.get('cross-origin-opener-policy'), 'same-origin-allow-popups', `${host}${p}: COOP`);
    const pp = h.get('permissions-policy') ?? '';
    for (const recurso of ['camera=(self)', 'microphone=(self)', 'geolocation=(self)', 'payment=()', 'usb=()']) {
      assert.ok(pp.includes(recurso), `${host}${p}: Permissions-Policy sem ${recurso}`);
    }
    const ehCardapio = CARDAPIO.includes(p);
    assert.equal(csp.has('frame-ancestors'), !ehCardapio, `${host}${p}: frame-ancestors`);
    assert.equal(h.get('x-frame-options'), ehCardapio ? undefined : 'DENY', `${host}${p}: X-Frame-Options`);
    if (!ehCardapio) assert.deepEqual(csp.get('frame-ancestors'), ["'none'"], `${host}${p}: frame-ancestors 'none'`);

    const soRelatar = h.get('content-security-policy-report-only');
    if (host === NUVEM) {
      assert.equal(soRelatar, POLITICA_DA_NUVEM, `${host}${p}: só relatar`);
      assert.ok(h.get('strict-transport-security'), `${host}${p}: HSTS`);
    } else {
      assert.equal(soRelatar, undefined, `${host}${p}: o servidor da loja ainda não leva o "só relatar"`);
      assert.equal(h.get('strict-transport-security'), undefined, `${host}${p}: HSTS fora da loja`);
    }
  }
}

// 4) A política completa: o relato na rota que a API tem, sem frame-ancestors, e as bases.
const completa = diretivas(POLITICA_DA_NUVEM);
assert.deepEqual(completa.get('report-uri'), ['https://api.dmsregem.com/api/v1/csp/relato']);
assert.equal(completa.has('frame-ancestors'), false, 'frame-ancestors não vai no "só relatar"');
assert.deepEqual(completa.get('object-src'), ["'none'"]);
assert.deepEqual(completa.get('default-src'), ["'self'"]);
const controlador = readFileSync(join(raiz, '..', 'backend', 'src', 'modules', 'relato-da-tela', 'relato-da-tela.controller.ts'), 'utf8');
assert.match(controlador, /@Controller\('csp'\)/, 'a API tem o controlador csp');
assert.match(controlador, /@Post\('relato'\)/, 'a API tem a rota relato');

// 5) Os programas de fora que o código da tela carrega estão no script-src.
const scriptSrc = completa.get('script-src') ?? [];
const arquivos = [];
const andar = (d) => {
  for (const n of readdirSync(d)) {
    const c = join(d, n);
    if (statSync(c).isDirectory()) andar(c);
    else if (/\.(tsx?|mjs|js)$/.test(n)) arquivos.push(c);
  }
};
andar(join(raiz, 'src'));
const deFora = new Set();
for (const a of arquivos) {
  const texto = readFileSync(a, 'utf8');
  for (const m of texto.matchAll(/(?:\.src\s*=|\bSCRIPT\s*=|<script[^>]*\ssrc=)\s*['"`{]*(https:\/\/[a-z0-9.-]+)/gi)) deFora.add(m[1]);
}
assert.ok(deFora.size >= 2, `achei ${deFora.size} programa(s) de fora — a busca parou de achar o SDK do Facebook e o widget do iFood?`);
for (const origem of deFora) assert.ok(scriptSrc.includes(origem), `o programa de ${origem} não está no script-src da política`);

console.log(`check:cabecalhos ok — ${PAGINAS_DO_APP.length + CARDAPIO.length} páginas × 2 lados; programas de fora: ${[...deFora].join(', ')}`);
