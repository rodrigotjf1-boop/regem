// Roteiro de tela — a página de links da loja (a da bio do Instagram; protótipo `mockups/regem-pagina-de-links.html`), no
// endereço DELA (https://links.misterburguer.com.br, respondido pelo Next do PC) e com a política valendo.
//  • Nas 16 larguras: nada rola para o lado, nenhum texto vaza nem se parte, e cada link está à vista e no lugar.
//  • Os 8 links, na ordem, e todos em outra aba; a prévia do link e o ícone existem.
//  • Outro caminho nesse endereço volta à raiz; o código que não existe dá 404.
//  • Quem volta à página depois de um minuto vê a situação de agora, sem recarregar.
// A linha do horário e a das vagas vêm da API pública (o que cada situação escreve é do `check:pagina-de-links`); sem
// resposta, ficam as frases fixas — as duas formas passam aqui.
import { anotarBarrados, dizerBarrados, pedirAoNext, semAsRegras } from './como-na-nuvem.mjs';

export const barraDeProposito = true; // o endereço é outro: este roteiro vigia a política da página por conta própria

const DOMINIO = 'links.misterburguer.com.br';
const SITE = `https://${DOMINIO}`;
const LINKS = [
  ['Fazer meu pedido', /^https:\/\/app\.dmsregem\.com\/c\/[0-9a-f]+$/],
  ['Chamar no WhatsApp', /^https:\/\/wa\.me\/55\d+\?text=Oi/],
  ['iFood', /^https:\/\/www\.ifood\.com\.br\/delivery\//],
  ['99Food', /^https:\/\/oia\.99app\.com\//],
  ['Trabalhe com a gente', /^https:\/\/app\.dmsregem\.com\/v\/[a-z-]+\?o=instagram$/],
  ['Como chegar', /^https:\/\/g\.page\/r\/[^/]+$/],
  ['Avaliar a loja', /^https:\/\/g\.page\/r\/[^/]+\/review$/],
  ['Conhecer nosso site', /^https:\/\/misterburguer\.com\.br$/],
];

export default async function roteiroPaginaDeLinks({ nav, direto, ok, foto, larguras }) {
  const barrados = [];
  const pedidos = [];
  const erros = [];
  const abrirContexto = async (opcoes = {}) => {
    const ctx = await nav.newContext({ viewport: { width: 390, height: 844 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', serviceWorkers: 'block', ...opcoes });
    await anotarBarrados(ctx, (b) => barrados.push(b));
    await ctx.route('**/*', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      if (u.origin !== SITE) {
        pedidos.push(`fora: ${req.url()}`);
        return route.abort();
      }
      pedidos.push(u.pathname + u.search);
      const r = await pedirAoNext(direto, { host: DOMINIO, caminho: u.pathname + u.search, metodo: req.method(), cabecalhos: req.headers(), corpo: req.postDataBuffer() });
      const headers = {};
      for (const [k, v] of Object.entries(r.headers)) if (!['content-length', 'transfer-encoding', 'connection', 'keep-alive'].includes(k)) headers[k] = Array.isArray(v) ? v.join('\n') : v;
      if (headers['content-security-policy']) headers['content-security-policy'] = semAsRegras(headers['content-security-policy'], 'report-uri');
      return route.fulfill({ status: r.status, headers, body: r.corpo });
    });
    ctx.on('page', (p) => {
      p.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
      p.on('console', (m) => m.type() === 'error' && erros.push(m.text()));
    });
    return ctx;
  };

  // ── 1. O que o endereço responde ──
  for (const caminho of ['/entrar', '/painel', '/c/zz', '/l/mister-burguer']) {
    const r = await pedirAoNext(direto, { host: DOMINIO, caminho });
    ok(r.status === 307 && r.headers.location === '/', `${DOMINIO}${caminho}: volta à raiz (${r.status} ${r.headers.location})`);
  }
  ok((await pedirAoNext(direto, { caminho: '/l/zz' })).status === 404, 'código que não existe: 404');
  ok((await pedirAoNext(direto, { caminho: '/l/mister-burguer' })).status === 200, 'pelo endereço do app a página também abre');
  const html = (await pedirAoNext(direto, { host: DOMINIO, caminho: '/' })).corpo.toString('utf8');
  const meta = (nome) => new RegExp(`<meta (?:property|name)="${nome}" content="([^"]+)"`).exec(html)?.[1] ?? '';
  ok(/<title>Mister Burguer/.test(html) && meta('og:title').startsWith('Mister Burguer'), `o título da prévia (${meta('og:title')})`);
  ok(html.includes(`<link rel="canonical" href="${SITE}`), 'o endereço de verdade é o da loja');
  const imagem = meta('og:image');
  ok(imagem.startsWith(`${SITE}/_next/static/media/previa`), `a imagem da prévia sai no endereço da loja (${imagem})`);
  if (imagem) {
    const r = await pedirAoNext(direto, { host: DOMINIO, caminho: new URL(imagem).pathname });
    ok(r.status === 200 && r.headers['content-type'] === 'image/jpeg' && r.corpo.length < 300_000, `a imagem da prévia abre e é leve (${r.corpo.length} bytes)`);
  }
  const icones = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  ok(icones.length > 0 && icones.every((i) => i.includes('/icone.')), `o ícone é o da loja (${icones.join(', ')})`);

  // ── 2. As larguras ──
  const ctx = await abrirContexto({ reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(SITE, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready.then(() => true));
  for (const largura of larguras) {
    await page.setViewportSize({ width: largura, height: largura >= 900 ? 900 : 844 });
    const m = await page.evaluate(() => {
      const larg = document.documentElement.clientWidth;
      const rola = [...document.querySelectorAll('body, body *')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1).length;
      const ruins = [];
      for (const e of document.querySelectorAll('main b, main small, main p')) {
        const caixa = e.closest('a, header').getBoundingClientRect();
        const r = document.createRange();
        r.selectNodeContents(e);
        const linhas = [...r.getClientRects()].filter((x) => x.width > 0);
        const fora = linhas.some((x) => x.left < Math.max(0, caixa.left) - 1 || x.right > Math.min(larg, caixa.right) + 1);
        const maximo = e.tagName === 'SMALL' ? 3 : 2;
        if (fora || new Set(linhas.map((x) => Math.round(x.top))).size > maximo) ruins.push(e.textContent);
      }
      const links = [...document.querySelectorAll('main a')].map((a) => {
        const c = a.getBoundingClientRect();
        return { altura: c.height, dentro: c.left >= -larg * 0.05 && c.right <= larg * 1.05, largura: c.width };
      });
      return { rolagem: document.documentElement.scrollWidth - larg, rola, ruins, links };
    });
    ok(m.rolagem <= 0 && m.rola === 0, `${largura}: nada rola para o lado (${m.rolagem}, ${m.rola})`);
    ok(m.ruins.length === 0, `${largura}: nenhum texto vaza nem se parte demais${m.ruins.length ? ` (${m.ruins.join(' | ')})` : ''}`);
    ok(m.links.length === LINKS.length && m.links.every((l) => l.altura >= 64 && l.largura >= 120 && l.dentro), `${largura}: os ${LINKS.length} links à vista, do tamanho do dedo`);
    if ([320, 390, 1440].includes(largura) || largura === larguras.at(-1)) await page.screenshot({ path: foto(`${largura}.png`), fullPage: largura < 900 });
  }

  // ── 3. Os links ──
  const links = await page.evaluate(() => [...document.querySelectorAll('main a')].map((a) => ({ texto: a.querySelector('b').textContent, href: a.href, alvo: a.target, rel: a.rel })));
  LINKS.forEach(([texto, endereco], i) => {
    const l = links[i];
    ok(l?.texto === texto && endereco.test(l.href.replace(/\/$/, '')) && l.alvo === '_blank' && l.rel === 'noopener', `link ${i + 1}: ${texto} → ${l?.href}`);
  });
  const linha = await page.locator('header p').innerText();
  ok(/^(Aberto agora|Retirada na loja|Abre |Hoje |Pedidos pausados|Loja fechada|Entrega e retirada)/.test(linha), `a linha do horário (${linha})`);
  const mudas = await page.evaluate(() => [...document.images].filter((i) => i.complete && !i.naturalWidth).length);
  ok(mudas === 0, 'todas as imagens abrem');
  await ctx.close();

  // ── 4. A animação termina com o lanche aberto, e a volta à página ──
  const outro = await abrirContexto();
  const p2 = await outro.newPage();
  await p2.clock.install();
  await p2.goto(SITE, { waitUntil: 'load' });
  await p2.waitForTimeout(1800);
  const aberto = await p2.evaluate(() => {
    const [pao, recheio] = [document.querySelector('main a span img'), document.querySelector('main a > img')].map((e) => e.getBoundingClientRect());
    const botao = document.querySelector('main a b').getBoundingClientRect();
    return botao.top > pao.bottom - pao.height * 0.35 && botao.bottom < recheio.top + recheio.height * 0.4 && getComputedStyle(document.querySelector('main a b').parentElement).opacity === '1';
  });
  ok(aberto, 'depois da animação, o botão está entre o pão e o recheio');
  const voltar = () => p2.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')));
  const deAntes = pedidos.length;
  await voltar();
  await p2.waitForTimeout(300);
  ok(pedidos.length === deAntes, 'voltar logo em seguida não pergunta de novo');
  await p2.evaluate(() => (window.__mesma = true));
  await p2.clock.fastForward(61_000);
  await voltar();
  await p2.waitForTimeout(1500);
  ok(pedidos.slice(deAntes).some((p) => p.startsWith('/?_rsc=')), `voltar depois de um minuto lê a situação de agora (${pedidos.slice(deAntes).join(', ')})`);
  ok(await p2.evaluate(() => window.__mesma === true && document.querySelectorAll('main a').length >= 7), 'sem recarregar a página');
  await outro.close();

  ok(!pedidos.some((p) => p.startsWith('fora:')), `a página não busca nada de fora (${pedidos.filter((p) => p.startsWith('fora:')).join(', ')})`);
  ok(barrados.length === 0, `a política não barrou nada (${dizerBarrados(barrados)})`);
  ok(erros.length === 0, `sem erro na página (${erros.slice(0, 3).join(' | ')})`);
}
