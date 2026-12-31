// A33 — as regras de segurança que a tela manda ao navegador (`next.config.mjs`). Confere, simulando o Next (as regras na
// ordem, a de baixo vence o mesmo cabeçalho, o `has` do endereço):
//   1) toda página, nos dois lados, leva a política que VALE com `object-src 'none'` e `base-uri 'self'`;
//   2) a moldura é negada em toda página, menos no cardápio (`/c/...`) — e `/caixa`, `/cadastros` continuam negadas;
//   3) a origem só de passagem, os recursos do aparelho só para a tela, a janela separada e o `nosniff`, nos dois lados;
//   4) a política COMPLETA valendo (não só relatando) e o HSTS só no endereço da nuvem, com o relato na rota que a API tem
//      (`csp/relato`); o servidor da loja só com a base e sem trocar `http` por `https`;
//   5) todo programa de fora que o código da tela carrega (`src = 'https://…'`, `SCRIPT = 'https://…'`) está no
//      `script-src` — programa novo sem a política reprova aqui;
//   6) toda leitura do navegador (`fetch`) vai à API do Regem ou a um endereço do `connect-src`; a que recebe o endereço
//      pronto está na lista, com onde ele é conferido, e a foto lida direto é a mesma que a política libera;
//   7) os mapas embutidos (`lib/geo.ts`) estão no `frame-src`, e toda moldura da tela é um deles;
//   8) o repasse que serve o app aos roteiros com a política (`roteiros/como-na-nuvem.mjs`) não perde o pedido que sai pela
//      conexão que o Next acabou de fechar (ERR-1997).
// O que só aparece com a tela aberta (o Next, a janela de impressão, o PDF) é do roteiro `politica-da-tela`.
// Uso: npm run check:cabecalhos
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import http from 'node:http';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { pathToRegexp } = require('next/dist/compiled/path-to-regexp');
const { default: config, POLITICA_DA_NUVEM, FOTOS_DO_REGEM } = await import(pathToFileURL(join(raiz, 'next.config.mjs')).href);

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
    const valendo = h.get('content-security-policy');
    const csp = diretivas(valendo);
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

    assert.equal(h.get('content-security-policy-report-only'), undefined, `${host}${p}: a política vale; nada mais só relata`);
    if (host === NUVEM) {
      assert.equal(valendo, ehCardapio ? POLITICA_DA_NUVEM : `${POLITICA_DA_NUVEM}; frame-ancestors 'none'`, `${host}${p}: a política completa`);
      assert.ok(h.get('strict-transport-security'), `${host}${p}: HSTS`);
    } else {
      // O acesso pelo endereço local da loja é sem certificado: trocar `http` por `https` ali derrubaria a tela.
      assert.deepEqual([...csp.keys()].sort(), ['base-uri', ...(ehCardapio ? [] : ['frame-ancestors']), 'object-src'], `${host}${p}: o servidor da loja só com a base`);
      assert.equal(h.get('strict-transport-security'), undefined, `${host}${p}: HSTS fora da loja`);
    }
  }
}

// 4) A política completa: o relato na rota que a API tem, e as bases.
const completa = diretivas(POLITICA_DA_NUVEM);
assert.deepEqual(completa.get('report-uri'), ['https://api.dmsregem.com/api/v1/csp/relato']);
assert.equal(completa.has('frame-ancestors'), false, 'a moldura negada entra na regra de cada página, não na política comum (o cardápio pode ser embutido)');
assert.ok(completa.has('upgrade-insecure-requests'), 'a foto de endereço http:// é pedida por https, em vez de barrada');
assert.deepEqual(completa.get('object-src'), ["'none'"]);
assert.deepEqual(completa.get('default-src'), ["'self'"]);
for (const [d, fontes] of completa) assert.ok(!fontes.includes('*') && !fontes.includes("'unsafe-eval'"), `${d}: nem "tudo" nem 'unsafe-eval'`);
for (const d of ['script-src', 'connect-src', 'frame-src']) assert.ok(!(completa.get(d) ?? []).includes('https:'), `${d}: só endereço com nome, nunca "qualquer https"`);
const controlador = readFileSync(join(raiz, '..', 'backend', 'src', 'modules', 'relato-da-tela', 'relato-da-tela.controller.ts'), 'utf8');
assert.match(controlador, /@Controller\('csp'\)/, 'a API tem o controlador csp');
assert.match(controlador, /@Post\('relato'\)/, 'a API tem a rota relato');

/** O endereço casa com a fonte da política? (o que o navegador faz: `*.` no começo do nome, caminho terminado em `/` = começo) */
function casa(endereco, fonte) {
  const m = /^(https:|wss:)\/\/(\*\.)?([a-z0-9.-]+)(\/.*)?$/i.exec(fonte);
  if (!m) return false;
  const u = new URL(endereco);
  if (u.protocol !== m[1]) return false;
  if (m[2] ? !u.hostname.endsWith(`.${m[3]}`) : u.hostname !== m[3]) return false;
  return !m[4] || (m[4].endsWith('/') ? u.pathname.startsWith(m[4]) : u.pathname === m[4]);
}

const arquivos = [];
const andar = (d) => {
  for (const n of readdirSync(d)) {
    const c = join(d, n);
    if (statSync(c).isDirectory()) andar(c);
    else if (/\.(tsx?|mjs|js)$/.test(n)) arquivos.push({ nome: relative(raiz, c).replace(/\\/g, '/'), texto: readFileSync(c, 'utf8') });
  }
};
andar(join(raiz, 'src'));

// 5) Os programas de fora que o código da tela carrega estão no script-src.
const scriptSrc = completa.get('script-src') ?? [];
const deFora = new Set();
for (const { texto } of arquivos) {
  for (const m of texto.matchAll(/(?:\.src\s*=|\bSCRIPT\s*=|<script[^>]*\ssrc=)\s*['"`{]*(https:\/\/[a-z0-9.-]+)/gi)) deFora.add(m[1]);
}
assert.ok(deFora.size >= 2, `achei ${deFora.size} programa(s) de fora — a busca parou de achar o SDK do Facebook e o widget do iFood?`);
for (const origem of deFora) assert.ok(scriptSrc.includes(origem), `o programa de ${origem} não está no script-src da política`);

// 6) As leituras do navegador. A que recebe o endereço pronto (uma por arquivo) diz aqui onde ele é conferido.
const connectSrc = completa.get('connect-src') ?? [];
const RECEBEM_O_ENDERECO = new Map([
  ['src/app/c/[token]/layout.tsx', 'lida no servidor do Next, não no navegador'],
  ['src/components/pagina-de-links/leitura.ts', 'lida no servidor do Next, não no navegador'],
  ['src/lib/conferencia-apps.ts', 'só a foto que casa com LEITURA_DIRETA_DE_FOTO (conferida aqui embaixo)'],
]);
const leituras = { api: 0, fora: new Set(), prontas: new Map() };
for (const { nome, texto } of arquivos) {
  for (const m of texto.matchAll(/(?<![\w.$])(?:window\.|globalThis\.)?fetch\(\s*/g)) {
    const resto = texto.slice(m.index + m[0].length);
    if (resto.startsWith('`${apiBase()}')) {
      leituras.api++;
      continue;
    }
    const literal = /^['"`](https:\/\/[a-z0-9.-]+)/i.exec(resto)?.[1];
    if (literal) {
      assert.ok(connectSrc.some((f) => casa(`${literal}/`, f)), `${nome} lê de ${literal}, que não está no connect-src da política (next.config.mjs)`);
      leituras.fora.add(literal);
      continue;
    }
    leituras.prontas.set(nome, (leituras.prontas.get(nome) ?? 0) + 1);
  }
  // Outro jeito de falar com fora passaria por cima desta conferência: hoje não há nenhum.
  const outro = /\bnew (?:XMLHttpRequest|EventSource|WebSocket|Worker|SharedWorker)\(|\bsendBeacon\(/.exec(texto)?.[0];
  assert.equal(outro, undefined, `${nome}: "${outro}" — conferir o endereço contra a política e pôr a conferência aqui`);
}
assert.ok(leituras.api >= 30 && leituras.fora.size >= 3, `achei ${leituras.api} leituras da API e ${leituras.fora.size} endereços de fora — a busca parou de achar?`);
for (const [nome, n] of leituras.prontas) {
  assert.ok(RECEBEM_O_ENDERECO.has(nome) && n === 1, `${nome}: ${n} leitura(s) de endereço que não dá para ver no código — o endereço está no connect-src? Diga em RECEBEM_O_ENDERECO onde ele é conferido`);
}
for (const nome of RECEBEM_O_ENDERECO.keys()) assert.ok(leituras.prontas.has(nome), `${nome} saiu da lista de quem recebe o endereço pronto: tire-o daqui`);
for (const doTempoReal of ['https://api.dmsregem.com/', 'wss://api.dmsregem.com/']) assert.ok(connectSrc.some((f) => casa(doTempoReal, f)), `${doTempoReal} no connect-src`);

// A foto lida direto (os bytes) é a que a política libera: nem uma a menos (a tela deixaria de mandar ao iFood), nem uma a mais.
assert.ok(connectSrc.includes(FOTOS_DO_REGEM), 'as fotos do armazenamento do Regem no connect-src');
const escrita = /export const LEITURA_DIRETA_DE_FOTO = \/(.+)\/([a-z]*);/.exec(arquivos.find((a) => a.nome === 'src/lib/conferencia-apps.ts').texto);
assert.ok(escrita, 'achei a LEITURA_DIRETA_DE_FOTO');
const leituraDireta = new RegExp(escrita[1], escrita[2]);
for (const [foto, direto] of [
  ['https://abcdefgh.supabase.co/storage/v1/object/public/cardapio/x-bacon.jpg', true],
  ['https://storage.googleapis.com/outro-sistema/x-bacon.jpg', false],
  ['https://abcdefgh.supabase.co/storage/v1/object/sign/contratos/a.pdf', false],
  ['https://abcdefgh.supabase.co/rest/v1/produto', false],
  ['https://abcdefgh.supabase.co.outro.com/storage/v1/object/public/x.jpg', false],
  ['https://outro.com/?x=.supabase.co/storage/v1/object/public/x.jpg', false],
  ['http://abcdefgh.supabase.co/storage/v1/object/public/cardapio/x-bacon.jpg', false],
]) {
  assert.equal(leituraDireta.test(foto), direto, `leitura direta de ${foto}`);
  assert.equal(connectSrc.some((f) => casa(foto, f)), direto, `connect-src e ${foto}`);
}

// 7) As molduras: os mapas de `lib/geo.ts`, e nenhuma outra.
const frameSrc = completa.get('frame-src') ?? [];
const mapas = [...arquivos.find((a) => a.nome === 'src/lib/geo.ts').texto.matchAll(/return `(https:\/\/[a-z0-9.-]+)\/[^`]*embed/g)].map((m) => m[1]);
assert.equal(mapas.length, 2, `os dois mapas embutidos (${mapas.join(', ')})`);
for (const origem of mapas) assert.ok(frameSrc.some((f) => casa(`${origem}/`, f)), `o mapa de ${origem} não está no frame-src`);
for (const { nome, texto } of arquivos) {
  const molduras = (texto.match(/<iframe\b|createElement\(['"]iframe['"]\)/g) ?? []).length;
  if (molduras) assert.ok(texto.includes('mapaEmbedUrl('), `${nome}: moldura que não é o mapa — a origem está no frame-src? Ponha a conferência aqui`);
}

{
  const { servirComoNaNuvem } = await import(pathToFileURL(join(raiz, 'roteiros', 'como-na-nuvem.mjs')).href);
  // O Next do PC que fecha a conexão guardada no instante em que o pedido seguinte chega por ela.
  const usadas = new Set();
  const doPc = http.createServer((req, res) => {
    if (usadas.has(req.socket)) return req.socket.destroy();
    usadas.add(req.socket);
    res.end(req.url);
  });
  await new Promise((ok) => doPc.listen(0, '127.0.0.1', ok));
  const repasse = await servirComoNaNuvem(`http://127.0.0.1:${doPc.address().port}`);
  const pedir = async (caminho, opcoes) => {
    const r = await fetch(repasse.base + caminho, opcoes);
    return `${r.status} ${await r.text()}`;
  };
  assert.equal(await pedir('/a'), '200 /a', 'o repasse entrega a página');
  assert.equal(await pedir('/b'), '200 /b', 'o pedido que saiu pela conexão recém-fechada vai de novo');
  assert.equal(await pedir('/c'), '200 /c', 'e o seguinte também chega');
  assert.match(await pedir('/d', { method: 'POST', body: 'x' }), /^502 /, 'o envio com corpo não se repete');
  repasse.fechar();
  doPc.closeAllConnections();
  doPc.close();
}

{
  const { servirComoNaNuvem } = await import(pathToFileURL(join(raiz, 'roteiros', 'como-na-nuvem.mjs')).href);
  // O navegador que fecha a página no meio do carregamento: o repasse solta a conexão dela (ele guarda 64), e as páginas seguintes abrem.
  const doPc = http.createServer((req, res) => res.end(req.url === '/grande' ? Buffer.alloc(3 * 1024 * 1024, 97) : req.url));
  await new Promise((ok) => doPc.listen(0, '127.0.0.1', ok));
  const repasse = await servirComoNaNuvem(`http://127.0.0.1:${doPc.address().port}`);
  const largarNoMeio = () =>
    new Promise((ok) => {
      const prazo = setTimeout(() => (pedido.destroy(), ok(false)), 5000);
      const pedido = http.get(`${repasse.base}/grande`, { agent: false }, (r) =>
        r.once('data', () => {
          clearTimeout(prazo);
          pedido.destroy();
          ok(true);
        }),
      );
      pedido.on('error', () => {});
    });
  let vieram = 0;
  while (vieram < 80 && (await largarNoMeio())) vieram++;
  assert.equal(vieram, 80, 'a página largada no meio não prende a conexão do repasse');
  assert.equal(await (await fetch(`${repasse.base}/a`)).text(), '/a', 'e a página seguinte abre');
  repasse.fechar();
  doPc.closeAllConnections();
  doPc.close();
}

console.log(
  `check:cabecalhos ok — ${PAGINAS_DO_APP.length + CARDAPIO.length} páginas × 2 lados; programas de fora: ${[...deFora].join(', ')}; ` +
    `${leituras.api} leituras da API e ${leituras.fora.size} de fora: ${[...leituras.fora].join(', ')}; mapas: ${mapas.join(', ')}`,
);
