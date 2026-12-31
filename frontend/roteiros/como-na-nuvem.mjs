// O app como a NUVEM o serve (A33, 24/12/2026). O `next start` do PC atende por "localhost", e o Next só manda a política
// completa da tela a `app.dmsregem.com`. Aqui um repasse local pede a página ao Next com o endereço da nuvem e devolve a
// resposta inteira, com a política VALENDO: cada roteiro roda com ela, e o que ela barrar reprova o roteiro
// (`vigiarAPolitica`). Tela nova que busca algo de fora sem pôr a origem no `next.config.mjs` aparece aqui, não na loja.
import http from 'node:http';

export const NUVEM = 'app.dmsregem.com';

/** A política sem uma ou mais regras (`report-uri`: relato de teste nunca vai à API de verdade). */
export const semAsRegras = (politica, ...regras) =>
  String(politica)
    .split(';')
    .map((r) => r.trim())
    .filter((r) => r && !regras.includes(r.split(/\s+/)[0]))
    .join('; ');

/** Uma resposta do Next do PC, pedida com o endereço que se quiser (o da nuvem, o da loja). */
export function pedirAoNext(direto, { caminho, host = NUVEM, metodo = 'GET', cabecalhos = {}, corpo = null }) {
  const alvo = new URL(direto);
  return new Promise((ok, erro) => {
    const pedido = http.request(
      { host: alvo.hostname, port: alvo.port, method: metodo, path: caminho, headers: { ...cabecalhos, host, 'accept-encoding': 'identity' } },
      (r) => {
        const partes = [];
        r.on('data', (p) => partes.push(p));
        r.on('error', erro);
        r.on('end', () => ok({ status: r.statusCode, headers: r.headers, corpo: Buffer.concat(partes) }));
      },
    );
    pedido.on('error', erro);
    pedido.end(corpo ?? undefined);
  });
}

/** Sobe o repasse. A política vai como o Next a manda, menos o relato e a troca de http por https (o PC atende sem certificado). */
export async function servirComoNaNuvem(direto) {
  const alvo = new URL(direto);
  const agente = new http.Agent({ keepAlive: true, maxSockets: 64 });
  const servidor = http.createServer((req, res) => {
    const mandar = (agent) => {
      const pedido = http.request(
        { host: alvo.hostname, port: alvo.port, method: req.method, path: req.url, headers: { ...req.headers, host: NUVEM }, agent },
        (r) => {
          const h = { ...r.headers };
          if (h['content-security-policy']) h['content-security-policy'] = semAsRegras(h['content-security-policy'], 'report-uri', 'upgrade-insecure-requests');
          res.writeHead(r.statusCode, h);
          r.pipe(res);
        },
      );
      // Quem fecha a página no meio do carregamento não lê o resto dela. Sem largar o pedido, a conexão ficava ocupada para sempre, e
      // com as 64 ocupadas o repasse parava de responder a todos os roteiros seguintes.
      res.once('close', () => {
        if (!res.writableFinished) pedido.destroy();
      });
      pedido.on('error', (e) => {
        if (res.destroyed) return; // foi embora: não há a quem responder
        // O Next fecha a conexão que ficou uns segundos parada, e o pedido que sai por ela nesse instante volta sem ter sido lido: vai de
        // novo, por uma conexão nova. Sem isso, de vez em quando a página vinha 502 e o roteiro só dizia "tempo estourado" (ERR-1997).
        if (pedido.reusedSocket && !res.headersSent && ['GET', 'HEAD'].includes(req.method)) return void mandar(false).end();
        if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
        res.end(`o Next do PC não respondeu: ${e.message}`);
      });
      return pedido;
    };
    req.pipe(mandar(agente));
  });
  // Só neste PC. O Chrome abre "localhost" primeiro pelo IPv6; num PC sem ele, pelo IPv4.
  const escutar = (host) =>
    new Promise((ok, erro) => {
      servidor.once('error', erro);
      servidor.listen(0, host, () => {
        servidor.off('error', erro);
        ok();
      });
    });
  await escutar('::1').catch(() => escutar('127.0.0.1'));
  return {
    base: `http://localhost:${servidor.address().port}`,
    fechar: () => {
      servidor.close();
      servidor.closeAllConnections();
      agente.destroy();
    },
  };
}

/** Anota, neste contexto, tudo o que a política barrar — em toda página, janela e moldura que ele abrir. */
export async function anotarBarrados(ctx, anotar) {
  await ctx.exposeBinding('__roteiroBarrado', ({ frame }, b) => anotar({ ...b, pagina: frame.url() }));
  await ctx.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      if (e.disposition !== 'enforce') return;
      window.__roteiroBarrado?.({ regra: e.effectiveDirective, alvo: e.blockedURI, onde: `${e.sourceFile || '—'}:${e.lineNumber}` });
    });
  });
}

const ESPERA_PADRAO_MS = 30_000;

/**
 * O `waitForFunction` do Playwright monta a função com `eval` DENTRO da página, e a política da tela proíbe `eval` (nada da tela
 * usa). Aqui a mesma espera é feita de fora: a pergunta vai pelo `evaluate` a cada 100 ms, até o prazo — com a política inteira.
 */
export function esperarDeFora(pagina) {
  if (pagina.__esperaDeFora) return pagina;
  pagina.__esperaDeFora = true;
  pagina.waitForFunction = async (funcao, arg = null, { timeout = ESPERA_PADRAO_MS } = {}) => {
    const fim = timeout ? Date.now() + timeout : Infinity;
    for (;;) {
      const r = await pagina.evaluate(funcao, arg).catch((e) => {
        if (/context was destroyed|because of a navigation/i.test(String(e?.message))) return null; // a página trocou no meio: pergunta de novo
        throw e;
      });
      if (r) return r;
      if (Date.now() >= fim) throw new Error(`page.waitForFunction: Timeout ${timeout}ms exceeded.`);
      await new Promise((ok) => setTimeout(ok, 100));
    }
  };
  return pagina;
}

/** O navegador com vigia: o mesmo, e cada contexto aberto por ele anota em `barrados` o que a política barrou. */
export function vigiarAPolitica(nav) {
  const barrados = [];
  const vigiado = new Proxy(nav, {
    get(alvo, nome) {
      const v = alvo[nome];
      if (typeof v !== 'function') return v;
      if (nome !== 'newContext') return v.bind(alvo);
      return async (...a) => {
        const ctx = await alvo.newContext(...a);
        await anotarBarrados(ctx, (b) => barrados.push(b));
        const abrirPagina = ctx.newPage.bind(ctx);
        ctx.newPage = async (...p) => esperarDeFora(await abrirPagina(...p));
        ctx.on('page', esperarDeFora); // a janela que a tela abre
        return ctx;
      };
    },
  });
  return { nav: vigiado, barrados };
}

/** Os barrados numa frase, sem repetir (para a mensagem da conferência). */
export const dizerBarrados = (barrados) => [...new Set(barrados.map((b) => `${b.regra} ${b.alvo} em ${b.pagina}`))].slice(0, 6).join(' | ');
