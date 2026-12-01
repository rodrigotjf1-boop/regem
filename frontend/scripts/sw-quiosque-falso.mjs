// O service worker do quiosque (public/sw.js) rodando em Node, com um CacheStorage e um fetch FALSOS — para o
// `check:servidor-local` provar as regras da cópia offline (EDGE-R4-04 e EDGE-R4-10, auditoria do edge, rodada 4).
// O sw.js é um script clássico: roda num contexto `vm` com `self`, `caches` e `fetch` deste arquivo; os eventos `install`,
// `activate` e `fetch` são disparados à mão, e o que ele espera (`waitUntil`) é aguardado antes de conferir o cache.
import vm from 'node:vm';

export const ORIGEM = 'https://regem.local:3443';

/** Um pedido como o navegador manda ao service worker (o `Request` do Node não aceita `mode: 'navigate'`). */
export function pedido(caminho, o = {}) {
  return {
    url: new URL(caminho, ORIGEM).href,
    method: o.method ?? 'GET',
    mode: o.navegacao ? 'navigate' : 'cors',
    destination: o.destino ?? (o.navegacao ? 'document' : ''),
  };
}

export const html = (texto, status = 200) =>
  new Response(`<!doctype html><title>${texto}</title><body>${texto}</body>`, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
export const js = (texto) => new Response(texto, { status: 200, headers: { 'content-type': 'application/javascript' } });
/** O que o proxy HTTPS da loja (edge-web.mjs) responde com o Next interno reiniciando. */
export const proxy502 = () =>
  new Response('App iniciando, tente de novo em instantes.', { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' } });

function chave(req) {
  return typeof req === 'string' ? new URL(req, ORIGEM).href : req.url;
}
const semConsulta = (u) => u.split('?')[0];

function cacheFalso(mapa) {
  return {
    async put(req, res) {
      mapa.set(chave(req), { req: typeof req === 'string' ? pedido(req) : req, res });
    },
    async match(req, o = {}) {
      const k = chave(req);
      if (mapa.has(k)) return mapa.get(k).res.clone();
      if (o.ignoreSearch) for (const [kk, v] of mapa) if (semConsulta(kk) === semConsulta(k)) return v.res.clone();
      return undefined;
    },
    async keys() {
      return [...mapa.values()].map((v) => v.req);
    },
    async delete(req) {
      return mapa.delete(chave(req));
    },
  };
}

/**
 * Carrega o sw.js (o texto) com a rede `rede(req)` — devolve uma Response ou lança (sem rede). `rede` pode ser trocada depois
 * (`sw.rede = …`). `armazem` = Map(nome do cache → Map(url → { req, res })) — dá para pré-carregar uma cópia ruim.
 */
export function carregarSW(fonte, rede, armazem = new Map()) {
  const ouvintes = {};
  const sw = { ouvintes, armazem, rede, buscas: [] };
  const caches = {
    async open(nome) {
      if (!armazem.has(nome)) armazem.set(nome, new Map());
      return cacheFalso(armazem.get(nome));
    },
    async keys() {
      return [...armazem.keys()];
    },
    async delete(nome) {
      return armazem.delete(nome);
    },
    async match(req, o) {
      for (const m of armazem.values()) {
        const r = await cacheFalso(m).match(req, o);
        if (r) return r;
      }
      return undefined;
    },
  };
  const self = {
    location: { origin: ORIGEM },
    clients: { claim: async () => undefined },
    skipWaiting: () => undefined,
    addEventListener: (tipo, fn) => void (ouvintes[tipo] = fn),
  };
  const fetchFalso = async (req) => {
    sw.buscas.push(chave(req));
    // O worker também busca por endereço (EDGE-R5-13: guardar a tela): a rede falsa recebe sempre um pedido.
    return sw.rede(typeof req === 'string' ? pedido(req) : req);
  };
  const ctx = vm.createContext({ self, caches, fetch: fetchFalso, Response, Headers, URL, console, setTimeout, Promise });
  vm.runInContext(fonte, ctx, { filename: 'sw.js' });
  return sw;
}

/** Dispara um `fetch` no service worker; devolve a resposta dele (null = não interceptou) depois do que ele espera. */
export async function buscar(sw, req) {
  let resposta = null;
  const espera = [];
  sw.ouvintes.fetch({ request: req, respondWith: (p) => void (resposta = p), waitUntil: (p) => void espera.push(p) });
  const r = resposta ? await resposta : null;
  await Promise.all(espera);
  return r;
}

/**
 * O `navigator.serviceWorker` da página com este worker já ativo (EDGE-R5-13): `ready.active.postMessage` dispara o evento
 * `message` dele com as portas do MessageChannel. Worker sem ouvinte de mensagem (o antigo): a mensagem se perde, como no
 * navegador. `sw.esperas` = o que ele pediu para esperar.
 */
export function navegadorFalso(sw) {
  const active = {
    postMessage(dados, portas = []) {
      const fn = sw.ouvintes.message;
      if (!fn) return;
      const espera = [];
      fn({ data: dados, ports: portas, source: null, waitUntil: (p) => void espera.push(p) });
      sw.esperas = Promise.all(espera);
    },
  };
  return { ready: Promise.resolve({ active }) };
}

export async function ativar(sw) {
  const espera = [];
  sw.ouvintes.activate({ waitUntil: (p) => void espera.push(p) });
  await Promise.all(espera);
}

/** O texto da resposta (null fica null). */
export const texto = async (r) => (r ? await r.text() : null);
