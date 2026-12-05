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
 * Rodada 5 (01/12/2026):
 *  • EDGE-R5-13 — a primeira visita não guardava nada (a tela chegou antes do worker): o componente pede "guardar-tela" e o
 *    worker guarda a página e os recursos dela, respondendo `ok` só com o conjunto conferido (ver `guardarTela`).
 * Rodada 6 (02/12/2026):
 *  • EDGE-R6-04 — o HTML NOVO virava a cópia offline na hora: com a v2 respondendo 200 e um script dela em 502, a LAN caindo
 *    antes de completar abria offline a v2 sem o script (status 0), com a v1 inteira ainda no cache. Agora o HTML novo espera
 *    no cache do PRÓXIMO conjunto e só vira a cópia offline (a "publicada") depois de os scripts e estilos que ele pede estarem
 *    guardados; até lá, sem rede, vale a última cópia íntegra (ver `prepararTela`).
 * As regras são provadas em Node pelo `npm run check:servidor-local` (CacheStorage e fetch falsos).
 */
const CACHE = 'regem-shell-v1';
/** EDGE-R6-04: o HTML novo de cada tela espera AQUI até o conjunto dele estar guardado (nunca é aberto sem rede). */
const CACHE_PROXIMO = 'regem-shell-proximo';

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

/**
 * A cópia offline DESTA tela: o pedido exato; senão o mesmo caminho com outros parâmetros. Nunca a de outra tela — e só a
 * PUBLICADA (EDGE-R6-04: o HTML que ainda espera os recursos dele nunca abre sem rede).
 */
async function copiaDaTela(req) {
  const c = await abrirCache(CACHE);
  if (!c) return null;
  return (await c.match(req)) || (await c.match(req, { ignoreSearch: true })) || null;
}

/** O cache pelo nome; indisponível (sem espaço, navegador recusou) = null. */
async function abrirCache(nome) {
  try {
    return await caches.open(nome);
  } catch {
    return null;
  }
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

/** Guarda a cópia válida (falha do CacheStorage não derruba a resposta). Devolve se GUARDOU. */
async function guardar(req, copia) {
  try {
    const c = await caches.open(CACHE);
    await c.put(req, copia);
    return true;
  } catch {
    return false; /* sem espaço ou cache indisponível: segue sem a cópia */
  }
}

/*
 * EDGE-R5-13 (auditoria do edge, rodada 5): na PRIMEIRA visita (perfil limpo), o HTML e os scripts da tela chegam ANTES de o
 * componente registrar e ativar este worker — nada passava por ele e o cache ficava VAZIO: sem rede, o quiosque não abria
 * (só a segunda navegação com rede guardava a tela). Agora, depois de ativo, o componente (`guardar-tela-offline.ts`) pede
 * "guardar-tela": o worker guarda a página atual e os recursos DELA — os que o HTML referencia e os que a página carregou —
 * com as mesmas regras da cópia válida, e só responde `ok` com o CONJUNTO conferido (o que faltou vai em `faltam` e o
 * componente tenta de novo mais tarde). O que já está guardado não volta à rede.
 */
const MAX_RECURSOS = 300;

/** Recurso do "shell" da tela (o build do Next e os arquivos estáticos dela) — nunca a API nem dado. */
function recursoDoShell(pathname) {
  if (pathname.startsWith('/api/') || pathname.startsWith('/_next/data/') || pathname.startsWith('/_next/image')) return false;
  if (pathname.startsWith('/_next/static/')) return true;
  return /\.(?:js|mjs|css|woff2?|ttf|otf|png|jpe?g|svg|ico|webp|gif|mp3|wav|ogg|webmanifest)$/i.test(pathname);
}

/** O tipo que o navegador daria ao recurso (o `respostaGuardavel` recusa uma página no lugar de um script). */
function destinoPeloCaminho(pathname) {
  if (/\.m?js$/i.test(pathname)) return 'script';
  if (/\.css$/i.test(pathname)) return 'style';
  if (/\.(?:woff2?|ttf|otf)$/i.test(pathname)) return 'font';
  if (/\.(?:png|jpe?g|svg|ico|webp|gif)$/i.test(pathname)) return 'image';
  return '';
}

/** Os recursos do shell que o HTML da tela referencia (`src`/`href`), da própria origem. */
function recursosDoHtml(html) {
  const achados = [];
  const re = /(?:src|href)\s*=\s*["']([^"'<>\s]+)["']/gi;
  let m;
  while ((m = re.exec(html)) && achados.length < MAX_RECURSOS) achados.push(m[1].replace(/&amp;/g, '&'));
  return achados;
}

/** A URL da própria origem e do shell (sem o `#`), ou null. */
function urlDoShell(u) {
  try {
    const url = new URL(String(u), self.location.origin);
    if (url.origin !== self.location.origin || !recursoDoShell(url.pathname)) return null;
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

/** O que bloqueia a troca do conjunto: sem o script ou o estilo, a página nova abre quebrada (imagem e fonte não). */
function recursoNecessario(pathname) {
  const d = destinoPeloCaminho(pathname);
  return d === 'script' || d === 'style';
}

/**
 * EDGE-R6-04 (auditoria do edge, rodada 6): PREPARA o conjunto de uma tela e só então PUBLICA o HTML dele (a cópia que a
 * navegação sem rede abre). Antes, a navegação gravava o HTML novo direto na cópia offline e a preparação vinha depois: com o
 * HTML da v2 em 200 e um script dela em 502, a LAN caindo no meio deixava offline a v2 sem o script (status 0), com a v1 inteira
 * no cache. Agora:
 *  1. o HTML novo (o da navegação, ou o que já espera, ou a rede) fica no cache do PRÓXIMO conjunto — sobrevive à queda e a
 *     próxima tentativa continua dali;
 *  2. os recursos dele (os que o HTML referencia + os que a página carregou) vão para o cache, com a regra da cópia válida;
 *  3. só com TODOS os scripts e estilos guardados o HTML vira a cópia publicada — e só se ainda for o que espera (outra
 *     navegação no meio pode ter trazido um mais novo, que se prepara sozinho).
 * Até a publicação, sem rede, vale a última cópia íntegra (o HTML anterior e os recursos dele, que nunca saem do cache).
 * `novo` = a resposta válida da navegação; null = o pedido "guardar-tela" (o que espera, senão o publicado, senão a rede).
 * Devolve { html, publicado (a cópia offline É este HTML), guardados, faltam }.
 */
async function prepararTela(href, novo, extras) {
  const url = new URL(href);
  const faltam = [];
  let guardados = 0;
  const publicados = await abrirCache(CACHE);
  const proximos = await abrirCache(CACHE_PROXIMO);
  // 1) O HTML do conjunto.
  let candidato = novo; // o que espera a publicação (null = o publicado já é este conjunto)
  let html = null;
  if (!candidato) {
    const esperando = proximos ? await proximos.match(href) : null;
    if (esperando && respostaGuardavel(esperando, true, 'document')) candidato = esperando;
    else {
      const publicado = publicados ? await publicados.match(href) : null;
      if (publicado && respostaGuardavel(publicado, true, 'document')) html = await publicado.text();
      else {
        let res = null;
        try {
          res = await fetch(href, { credentials: 'same-origin' });
        } catch {
          res = null;
        }
        if (res && respostaGuardavel(res, true, 'document')) candidato = res;
      }
    }
  }
  let cabecalhos = null;
  if (candidato) {
    html = await candidato.clone().text();
    cabecalhos = candidato.headers;
    if (proximos) {
      try {
        await proximos.put(href, new Response(html, { status: 200, headers: cabecalhos }));
      } catch {
        /* sem espaço: a publicação ainda acontece se o conjunto fechar agora */
      }
    }
  }
  if (html === null) return { html: null, publicado: false, guardados, faltam: [url.pathname] };
  guardados++;
  // 2) Os recursos DA MESMA versão: os que este HTML referencia + os que a página carregou (blocos carregados depois).
  const lista = new Map();
  for (const u of [...recursosDoHtml(html), ...(Array.isArray(extras) ? extras.slice(0, MAX_RECURSOS) : [])]) {
    const r = urlDoShell(u);
    if (r && !lista.has(r.href) && lista.size < MAX_RECURSOS) lista.set(r.href, r);
  }
  const itens = [...lista.values()];
  let faltaNecessario = false;
  for (let i = 0; i < itens.length; i += 6) {
    await Promise.all(
      itens.slice(i, i + 6).map(async (r) => {
        if (await caches.match(r.href)) {
          guardados++;
          return;
        }
        let res = null;
        try {
          res = await fetch(r.href, { credentials: 'same-origin' });
        } catch {
          res = null;
        }
        if (res && respostaGuardavel(res, false, destinoPeloCaminho(r.pathname)) && (await guardar(r.href, res))) guardados++;
        else {
          faltam.push(r.pathname + r.search);
          if (recursoNecessario(r.pathname)) faltaNecessario = true;
        }
      }),
    );
  }
  // 3) A publicação: o conjunto fechou e o HTML ainda é o que espera.
  if (candidato && !faltaNecessario) {
    let aindaEste = !proximos;
    if (proximos) {
      const espera = await proximos.match(href);
      aindaEste = !!espera && (await espera.text()) === html;
    }
    if (aindaEste && (await guardar(href, new Response(html, { status: 200, headers: cabecalhos })))) {
      try {
        if (proximos) await proximos.delete(href);
      } catch {
        /* fica no próximo: a próxima preparação publica de novo o mesmo HTML */
      }
    }
  }
  // A verdade é o que está publicado agora (outra preparação pode ter publicado este mesmo HTML no meio).
  const agora = publicados ? await publicados.match(href) : null;
  const publicado = !!agora && (await agora.text()) === html;
  return { html, publicado, guardados, faltam };
}

async function guardarTela(pagina, recursos) {
  let url;
  try {
    url = new URL(String(pagina), self.location.origin);
  } catch {
    return { tipo: 'tela-guardada', ok: false, tela: null, guardados: 0, faltam: [String(pagina).slice(0, 200)] };
  }
  if (url.origin !== self.location.origin) return { tipo: 'tela-guardada', ok: false, tela: null, guardados: 0, faltam: [] };
  url.hash = '';
  const tela = caminhoDaTela(url.pathname);
  const r = await prepararTela(url.href, null, recursos);
  // `ok` = a cópia offline É esta tela e nada ficou faltando (EDGE-R5-13 e EDGE-R6-04).
  return { tipo: 'tela-guardada', ok: r.publicado && r.faltam.length === 0, tela, guardados: r.guardados, faltam: r.faltam.slice(0, 20) };
}

/**
 * Navegação: a rede primeiro (o mais novo online); sem rede ou com erro da origem, a cópia boa DESTA tela. O HTML novo vai
 * para a preparação (EDGE-R6-04) — vira a cópia offline só com o conjunto dele guardado.
 */
async function navegar(e, req) {
  let res = null;
  try {
    res = await fetch(req);
  } catch {
    res = null; // sem rede / servidor fora
  }
  if (res && respostaGuardavel(res, true, 'document')) {
    const copia = res.clone(); // ANTES de devolver: o consumidor lê o corpo
    e.waitUntil(prepararTela(req.url, copia, []).catch(() => undefined));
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
      await Promise.all(keys.filter((k) => k !== CACHE && k !== CACHE_PROXIMO).map((k) => caches.delete(k)));
      await limparCopiasRuins();
      await self.clients.claim();
    })(),
  );
});

// EDGE-R5-13: o componente pede para guardar a tela aberta (a primeira visita não passou por este worker). A resposta vai pela
// porta da mensagem (MessageChannel) — sem ela, para quem mandou.
self.addEventListener('message', (e) => {
  const d = e.data;
  if (!d || d.tipo !== 'guardar-tela') return;
  const porta = e.ports && e.ports[0];
  const feito = guardarTela(d.pagina, d.recursos)
    .catch(() => ({ tipo: 'tela-guardada', ok: false, tela: null, guardados: 0, faltam: [] }))
    .then((r) => {
      try {
        if (porta) porta.postMessage(r);
        else if (e.source) e.source.postMessage(r);
      } catch {
        /* a página fechou: a próxima abertura pede de novo */
      }
    });
  if (e.waitUntil) e.waitUntil(feito);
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
