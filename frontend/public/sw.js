/* Regem — service worker do quiosque (KDS/Ponto).
 * Objetivo: SHELL offline (a UI abre sem internet). NÃO intercepta a API
 * (outra origem) — chamadas de dados vão direto e o app trata a falha.
 *
 * Auditoria do edge, rodada 4 (30/11/2026):
 *  • EDGE-R4-04 — num reinício breve do Next, o proxy HTTPS da loja (edge-web.mjs) responde 502 "App iniciando…": a navegação
 *    gravava o 502 no lugar do HTML e o revalidador gravava o 502 no lugar do JS; na queda seguinte o quiosque abria o erro.
 *    Agora só vira cópia offline a resposta VÁLIDA (2xx, da própria origem, sem redirecionamento, do tipo esperado); com erro
 *    da origem (5xx) ou sem rede, vale a cópia boa; o revalidador em segundo plano nunca troca a cópia boa por erro; e, ao
 *    ativar, as cópias ruins que a versão anterior gravou saem.
 *  • EDGE-R4-10 — sem rede, abrir o Ponto mostrava o KDS (e o inverso): a cópia offline era "a do pedido, senão /kds, senão
 *    /terminal/ponto". Agora é só a da MESMA tela (o mesmo caminho, com qualquer parâmetro); sem ela, uma página neutra diz qual
 *    tela não está disponível, fica no mesmo endereço e tenta de novo sozinha.
 * As regras são provadas em Node pelo `npm run check:servidor-local` (CacheStorage e fetch falsos).
 */
const CACHE = 'regem-shell-v1';

/** O caminho da tela, sem a barra do fim ("/kds/" = "/kds"). */
function caminhoDaTela(pathname) {
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
}

/**
 * Pode virar cópia offline? 2xx, da própria origem (não opaca), sem redirecionamento — e do tipo esperado: a navegação só
 * com HTML; o estático (script, estilo, imagem, fonte) nunca com uma página ou um texto de erro no lugar.
 */
function respostaGuardavel(res, navegacao, destino) {
  if (!res || !res.ok || res.redirected) return false;
  if (res.type && res.type !== 'basic' && res.type !== 'default') return false;
  const tipo = String((res.headers && res.headers.get('content-type')) || '').toLowerCase();
  if (navegacao) return tipo.includes('text/html');
  if (['script', 'style', 'image', 'font'].includes(destino || '')) {
    return !tipo.includes('text/html') && !tipo.includes('text/plain');
  }
  return true;
}

/** A origem respondeu, mas com erro do servidor (o Next reiniciando atrás do proxy dá 502/503/504): a cópia boa vale mais. */
function erroDaOrigem(res) {
  return !!res && res.status >= 500;
}

/** A cópia offline DESTA tela: o pedido exato; senão o mesmo caminho com outros parâmetros. Nunca a de outra tela. */
async function copiaDaTela(req) {
  return (await caches.match(req)) || (await caches.match(req, { ignoreSearch: true })) || null;
}

function escapar(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** O nome da tela para quem está na frente do aparelho. */
function nomeDaTela(caminho) {
  if (caminho === '/kds') return 'o KDS da cozinha';
  if (caminho === '/kds/alertas') return 'o KDS de alertas';
  if (caminho === '/terminal/ponto') return 'o terminal de ponto';
  return `a tela ${caminho}`;
}

/**
 * Sem cópia desta tela: uma página neutra (não a de outra tela), no MESMO endereço — o "Tentar agora" e a nova tentativa
 * automática abrem a tela pedida assim que o servidor responder. Nunca vira cópia offline.
 */
function paginaSemCopia(url, motivo) {
  const tela = escapar(nomeDaTela(caminhoDaTela(url.pathname)));
  const porque =
    motivo === 'origem' ? 'O servidor da loja está reiniciando o app' : 'Este aparelho está sem conexão com o servidor da loja';
  const html =
    '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Sem conexão · Regem</title>' +
    '<style>' +
    ':root{color-scheme:dark}' +
    'body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0D1A2B;color:#F5F7FA;' +
    'font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:16px;box-sizing:border-box}' +
    'main{max-width:32rem;width:100%}h1{font-size:1.5rem;line-height:1.25;margin:0 0 .75rem}p{margin:0 0 .75rem;color:#C9D2DC}' +
    'button{margin-top:.5rem;min-height:48px;padding:0 1.25rem;border:0;border-radius:10px;background:#E2A340;color:#0F2230;' +
    'font:600 1rem system-ui,sans-serif;cursor:pointer}button:focus-visible{outline:3px solid #F5F7FA;outline-offset:3px}' +
    '</style></head><body><main role="alert">' +
    `<h1>${porque}.</h1>` +
    `<p>Não há cópia de ${tela} guardada neste aparelho para abrir agora. A cópia fica guardada depois da primeira vez ` +
    'que a tela abre com o servidor no ar.</p>' +
    '<p>Tentando de novo a cada 15 segundos…</p>' +
    '<button type="button" onclick="location.reload()">Tentar agora</button>' +
    '</main><script>setTimeout(function(){location.reload()},15000)</script></body></html>';
  return new Response(html, {
    status: 503,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** Guarda a cópia válida (falha do CacheStorage não derruba a resposta). */
async function guardar(req, copia) {
  try {
    const c = await caches.open(CACHE);
    await c.put(req, copia);
  } catch {
    /* sem espaço ou cache indisponível: segue sem a cópia */
  }
}

/** Navegação: a rede primeiro (o mais novo online); sem rede ou com erro da origem, a cópia boa DESTA tela. */
async function navegar(e, req) {
  let res = null;
  try {
    res = await fetch(req);
  } catch {
    res = null; // sem rede / servidor fora
  }
  if (res && respostaGuardavel(res, true, 'document')) {
    const copia = res.clone(); // ANTES de devolver: o consumidor lê o corpo
    e.waitUntil(guardar(req, copia));
    return res;
  }
  if (res && !erroDaOrigem(res)) return res; // 404, redirecionamento…: a resposta de verdade, sem guardar
  const copia = await copiaDaTela(req);
  if (copia) return copia;
  return paginaSemCopia(new URL(req.url), res ? 'origem' : 'rede');
}

/** Estáticos (JS/CSS/imagem/fonte): a cópia na hora e a revalidação em segundo plano — que só grava resposta válida. */
async function estatico(e, req) {
  const cached = await caches.match(req);
  const rede = fetch(req).then(
    (res) => {
      if (respostaGuardavel(res, false, req.destination)) {
        const copia = res.clone(); // ANTES de devolver (ver acima)
        return guardar(req, copia).then(() => res);
      }
      return res;
    },
    () => null,
  );
  if (cached) {
    e.waitUntil(rede.then(() => undefined));
    return cached;
  }
  const res = await rede;
  return res || Response.error();
}

/** Tira as cópias ruins (erro gravado pela versão anterior deste service worker — EDGE-R4-04). */
async function limparCopiasRuins() {
  try {
    const c = await caches.open(CACHE);
    for (const req of await c.keys()) {
      const res = await c.match(req);
      if (!res || !res.ok) await c.delete(req);
    }
  } catch {
    /* segue: a próxima resposta válida substitui */
  }
}

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await limparCopiasRuins();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // não toca na API/externos

  if (req.mode === 'navigate') {
    e.respondWith(navegar(e, req));
    return;
  }
  e.respondWith(estatico(e, req));
});
