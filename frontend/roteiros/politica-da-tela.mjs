// Roteiro de tela — a política da tela VALENDO na nuvem (A33, 24/12/2026): o navegador barra o programa, a leitura e a
// moldura de endereço que não está na lista do `next.config.mjs`. Os outros roteiros já rodam com ela (`como-na-nuvem.mjs`);
// aqui o app abre no endereço de verdade (https://app.dmsregem.com, respondido pelo Next do PC), com tudo de fora simulado.
//  • Os cabeçalhos que o Next manda: a política completa na nuvem, só a base no servidor da loja, nada "só relatando".
//  • TODAS as páginas do app abrem sem nada barrado (as de link, com um código de mentira).
//  • O que está na lista passa e o que não está nem sai do navegador: programa, leitura, moldura, formulário, `eval`,
//    plugin e a troca da base dos endereços.
//  • A foto de endereço http:// é pedida por https.
//  • Nenhuma tela dentro da moldura de outro site; o cardápio, sim.
//  • "Mandar esta foto ao iFood": a do armazenamento do Regem vai como está; a de outro endereço, pela cópia.
//  • A janela de impressão e o PDF aberto na aba funcionam.
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { responder, tokenFalso } from './comum.mjs';
import { NUVEM, anotarBarrados, dizerBarrados, esperarDeFora, pedirAoNext, semAsRegras } from './como-na-nuvem.mjs';

/** Este roteiro provoca o que a política barra: o executor não conta isso como falha. */
export const barraDeProposito = true;

const APP = `https://${NUVEM}`;
const API = 'https://api.dmsregem.com';
const RELATO = `report-uri ${API}/api/v1/csp/relato`;
const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', perm: { delivery: true } });
const DIRETORIA = tokenFalso({ escopo: 'distribuicao', perfil: 'diretoria', nome: 'Rodrigo' });

const ARMAZEM = 'https://projeto.supabase.co/storage/v1/object/public/cardapio';
const FOTO = {
  quadrada: `${ARMAZEM}/quadrada.jpg`,
  deitada: `${ARMAZEM}/deitada.jpg`,
  deFora: 'https://storage.googleapis.com/outro-sistema/x-salada.jpg',
};
const PONTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** As páginas do app, pelo caminho; a de link com um código que nem chega a ser lido no servidor do Next. */
function paginas() {
  const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'app');
  const achadas = [];
  const andar = (d, caminho) => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      if (n.isDirectory()) andar(join(d, n.name), `${caminho}/${n.name.replace(/^\[.+\]$/, 'zz')}`);
      else if (n.name === 'page.tsx') achadas.push(caminho || '/');
    }
  };
  andar(raiz, '');
  return achadas.sort();
}

/** Um PDF de uma página toda preta (para dizer, pela foto, se o leitor do navegador desenhou). */
function pdfPreto() {
  const objs = [
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n',
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n',
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Contents 4 0 R>>endobj\n',
    '4 0 obj<</Length 24>>stream\n0 0 0 rg 0 0 300 300 re f\nendstream endobj\n',
  ];
  let corpo = '%PDF-1.4\n';
  const onde = objs.map((o) => {
    const n = corpo.length;
    corpo += o;
    return `${String(n).padStart(10, '0')} 00000 n \n`;
  });
  return `${corpo}xref\n0 5\n0000000000 65535 f \n${onde.join('')}trailer<</Size 5/Root 1 0 R>>\nstartxref\n${corpo.length}\n%%EOF`;
}

export default async function roteiroPoliticaDaTela({ nav, direto, ok, foto }) {
  // ── 1. Os cabeçalhos que o Next manda de verdade ──
  for (const [caminho, moldura] of [['/entrar', true], ['/caixa/fechamentos', true], ['/c/zz', false]]) {
    const { headers: h } = await pedirAoNext(direto, { caminho });
    const p = String(h['content-security-policy'] ?? '');
    ok(p.includes("default-src 'self'") && p.includes(RELATO) && p.includes('upgrade-insecure-requests'), `nuvem ${caminho}: a política completa vale (${p.slice(0, 40)}…)`);
    ok(p.includes("frame-ancestors 'none'") === moldura, `nuvem ${caminho}: a moldura ${moldura ? 'negada' : 'liberada (cardápio)'}`);
    ok(h['content-security-policy-report-only'] === undefined, `nuvem ${caminho}: nada só relatando`);
    ok(!!h['strict-transport-security'], `nuvem ${caminho}: HTTPS sempre`);
    const { headers: l } = await pedirAoNext(direto, { caminho, host: 'regem.local' });
    const esperada = `object-src 'none'; base-uri 'self'${moldura ? "; frame-ancestors 'none'" : ''}`;
    ok(l['content-security-policy'] === esperada && !l['strict-transport-security'], `servidor da loja ${caminho}: só a base (${l['content-security-policy']})`);
  }

  const fotos = new Map(); // endereço → os bytes
  async function abrirContexto(api, corpoPadrao = '[]') {
    const ctx = await nav.newContext({ viewport: { width: 1280, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', serviceWorkers: 'block' });
    const S = { barrados: [], pedidos: [], corpoPadrao };
    await anotarBarrados(ctx, (b) => S.barrados.push(b));
    await ctx.addInitScript(
      ([jwt, dist]) => {
        try {
          localStorage.setItem('regen_token', jwt);
          localStorage.setItem('regem_dist_token', dist);
        } catch {
          /* moldura ou janela sem armazenamento */
        }
      },
      [PRESIDENTE, DIRETORIA],
    );
    await ctx.route('**/*', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      if (!/^https?:$/.test(u.protocol)) return route.continue();
      S.pedidos.push(req.url());
      if (u.origin === APP) {
        const r = await pedirAoNext(direto, { caminho: u.pathname + u.search, metodo: req.method(), cabecalhos: req.headers(), corpo: req.postDataBuffer() });
        const headers = {};
        for (const [k, v] of Object.entries(r.headers)) if (!['content-length', 'transfer-encoding', 'connection', 'keep-alive'].includes(k)) headers[k] = Array.isArray(v) ? v.join('\n') : v;
        // A política inteira, com a troca de http por https; só o relato sai (relato de teste não vai à API de verdade).
        if (headers['content-security-policy']) headers['content-security-policy'] = semAsRegras(headers['content-security-policy'], 'report-uri');
        return route.fulfill({ status: r.status, headers, body: r.corpo });
      }
      if (u.pathname.includes('/socket.io/')) return route.abort();
      if (u.origin === API) {
        const feito = api ? await api(route, req, u.pathname.replace(/^\/api\/v1/, '')) : false;
        return feito || route.fulfill({ status: 200, contentType: 'application/json', body: S.corpoPadrao });
      }
      const headers = { 'access-control-allow-origin': '*' };
      const tipo = req.resourceType();
      if (fotos.has(req.url())) return route.fulfill({ status: 200, contentType: 'image/jpeg', headers, body: fotos.get(req.url()) });
      if (tipo === 'script') return route.fulfill({ status: 200, contentType: 'text/javascript', headers, body: `(window.__rodou ??= []).push(${JSON.stringify(u.hostname)});` });
      if (tipo === 'image') return route.fulfill({ status: 200, contentType: 'image/png', headers, body: PONTO });
      if (tipo === 'document' && u.pathname === '/moldura')
        return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<!doctype html><title>outro site</title><iframe id="tela" src="${APP}/entrar"></iframe><iframe id="cardapio" src="${APP}/c/zz"></iframe>` });
      if (tipo === 'document') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<!doctype html><title>${u.hostname}</title>` });
      return route.fulfill({ status: 200, contentType: 'application/json', headers, body: '{}' });
    });
    return { ctx, S };
  }

  // ── 2. Todas as páginas, quatro por vez: com listas vazias e, na que não aceita, com um objeto vazio ──
  {
    const todas = paginas();
    ok(todas.length >= 100, `achei as páginas do app (${todas.length})`);
    const abertas = new Map();
    for (const corpo of ['[]', '{}']) {
      const { ctx, S } = await abrirContexto(null, corpo);
      const fila = todas.filter((p) => !abertas.get(p));
      const abrir = async () => {
        const page = await ctx.newPage();
        let erros = 0;
        page.on('pageerror', () => erros++);
        for (let p = fila.shift(); p !== undefined; p = fila.shift()) {
          erros = 0;
          const r = await page.goto(APP + p, { waitUntil: 'load', timeout: 30000 }).catch((e) => ({ falhou: String(e.message).split('\n')[0] }));
          await page.waitForTimeout(500);
          if (r?.falhou) ok(false, `${p}: a página abre (${r.falhou})`);
          abertas.set(p, !erros);
        }
        await page.close();
      };
      await Promise.all([abrir(), abrir(), abrir(), abrir()]);
      ok(!S.barrados.length, `todas as páginas (respostas ${corpo}): nada barrado${S.barrados.length ? ` — ${dizerBarrados(S.barrados)}` : ''}`);
      const origens = [...new Set(S.pedidos.map((x) => new URL(x).origin))].filter((o) => o !== APP && o !== API);
      ok(origens.every((o) => !/example$/.test(o)), `todas as páginas (respostas ${corpo}): de fora, só ${origens.join(', ') || 'nada'}`);
      await ctx.close();
    }
    const inteiras = todas.filter((p) => abertas.get(p)).length;
    ok(inteiras >= todas.length * 0.8, `${inteiras} de ${todas.length} páginas montadas inteiras sem dado nenhum (as outras param por falta de dado, não pela política)`);
  }

  // ── 3. O que passa e o que é barrado, no endereço de verdade ──
  {
    const { ctx, S } = await abrirContexto(null, '{}');
    const page = await ctx.newPage();
    await page.goto(`${APP}/entrar`);
    const saiu = (trecho) => S.pedidos.some((x) => x.startsWith(trecho));
    const barrou = (regra, trecho = '') => S.barrados.some((b) => b.regra.startsWith(regra) && b.alvo.startsWith(trecho));
    const r = await page.evaluate(async () => {
      const programa = (src) =>
        new Promise((pronto) => {
          const s = document.createElement('script');
          s.src = src;
          s.onload = () => pronto('rodou');
          s.onerror = () => pronto('barrado');
          document.head.append(s);
        });
      const imagem = (src) =>
        new Promise((pronto) => {
          const i = new Image();
          i.onload = () => pronto('abriu');
          i.onerror = () => pronto('não abriu');
          i.src = src;
        });
      const ler = (u) => fetch(u).then((x) => `leu ${x.status}`, () => 'barrada');
      const moldura = (src) =>
        new Promise((pronto) => {
          const f = document.createElement('iframe');
          f.src = src;
          f.onload = () => pronto('respondeu');
          document.body.append(f);
          setTimeout(() => pronto('sem resposta'), 1500);
        });
      const saida = {};
      saida.programas = await Promise.all(['https://connect.facebook.net/en_US/sdk.js', 'https://widgets.ifood.com.br/widget.js', 'https://static.cloudflareinsights.com/beacon.min.js'].map(programa));
      saida.programaDeFora = await programa('https://programa-estranho.example/x.js');
      saida.leituras = await Promise.all(
        ['https://viacep.com.br/ws/01001000/json/', 'https://maps.googleapis.com/maps/api/geocode/json', 'https://nominatim.openstreetmap.org/search', 'https://api.dmsregem.com/api/v1/x', 'https://projeto.supabase.co/storage/v1/object/public/cardapio/x.jpg'].map(ler),
      );
      saida.leiturasDeFora = await Promise.all(['https://coleta-estranha.example/x', 'https://projeto.supabase.co/rest/v1/produto', 'https://storage.googleapis.com/outro-sistema/x.jpg'].map(ler));
      saida.imagens = await Promise.all(['https://fotos.example/x.png', 'http://fotos-antigas.example/x.png', 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'].map(imagem));
      saida.molduras = await Promise.all(['https://www.openstreetmap.org/export/embed.html', 'https://www.google.com/maps/embed/v1/place'].map(moldura));
      await moldura('https://moldura-estranha.example/');
      try {
        (0, eval)('1 + 1');
        saida.avaliar = 'rodou';
      } catch (e) {
        saida.avaliar = e.name;
      }
      const base = document.createElement('base');
      base.href = 'https://base-estranha.example/';
      document.head.append(base);
      saida.base = document.baseURI;
      const plugin = document.createElement('object');
      plugin.data = 'https://plugin-estranho.example/x.swf';
      document.body.append(plugin);
      const form = document.createElement('form');
      form.action = 'https://formulario-estranho.example/x';
      document.body.append(form);
      form.submit();
      await new Promise((x) => setTimeout(x, 600));
      saida.ondeFicou = location.href;
      return saida;
    });
    ok(r.programas.every((x) => x === 'rodou'), `os três programas da lista rodam: Facebook, iFood e a medida da Cloudflare (${r.programas.join(', ')})`);
    ok(r.programaDeFora === 'barrado' && barrou('script-src', 'https://programa-estranho.example') && !saiu('https://programa-estranho.example'), `programa de fora: barrado, nem é pedido (${r.programaDeFora})`);
    ok(r.leituras.every((x) => x === 'leu 200'), `as leituras da lista passam: CEP, endereço, API e foto do Regem (${r.leituras.join(', ')})`);
    ok(r.leiturasDeFora.every((x) => x === 'barrada') && !saiu('https://coleta-estranha.example') && !saiu('https://projeto.supabase.co/rest/'), `leitura de fora: barrada, nem é pedida (${r.leiturasDeFora.join(', ')})`);
    ok(r.imagens.every((x) => x === 'abriu'), `as imagens abrem (${r.imagens.join(', ')})`);
    ok(saiu('https://fotos-antigas.example/') && !saiu('http://'), 'a foto de endereço http:// é pedida por https');
    ok(saiu('https://www.openstreetmap.org/export') && saiu('https://www.google.com/maps/embed'), `os dois mapas embutidos são pedidos (${r.molduras.join(', ')})`);
    ok(barrou('frame-src', 'https://moldura-estranha.example') && !saiu('https://moldura-estranha.example'), 'moldura de fora: barrada, nem é pedida');
    ok(r.avaliar === 'EvalError', `texto não vira programa (${r.avaliar})`);
    ok(r.base.startsWith(APP) && barrou('base-uri'), `ninguém troca a base dos endereços (${r.base})`);
    ok(barrou('object-src') && !saiu('https://plugin-estranho.example'), 'nenhum plugin');
    ok(barrou('form-action') && !saiu('https://formulario-estranho.example'), 'formulário para fora: barrado, nem é pedido');
    ok(r.ondeFicou.startsWith(`${APP}/`), `depois do formulário barrado, a tela continua no app (${r.ondeFicou})`);
    await ctx.close();
  }

  // ── 4. A janela de impressão e o PDF aberto na aba ──
  {
    const { ctx, S } = await abrirContexto(null, '{}');
    const page = await ctx.newPage();
    await page.goto(`${APP}/entrar`);
    const [impressao] = await Promise.all([
      ctx.waitForEvent('page'),
      page.evaluate(() => {
        const w = window.open('', '_blank', 'width=380,height=640');
        w.document.write('<style>body{background:rgb(1,2,3)}</style><img id="qr" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"><script>window.onload=function(){window.carregou=true}</script>');
        w.document.close();
      }),
    ]);
    await esperarDeFora(impressao)
      .waitForFunction(() => window.carregou === true, null, { timeout: 5000 })
      .catch(() => {});
    const i = await impressao.evaluate(() => ({ carregou: window.carregou === true, fundo: getComputedStyle(document.body).backgroundColor, qr: document.getElementById('qr').naturalWidth }));
    ok(i.carregou && i.fundo === 'rgb(1, 2, 3)' && i.qr === 1, `a janela de impressão monta: estilo, imagem e o programa dela (${JSON.stringify(i)})`);
    const [leitor] = await Promise.all([
      ctx.waitForEvent('page'),
      page.evaluate((pdf) => void window.open(URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' })), '_blank'), pdfPreto()),
    ]);
    // O leitor de PDF desenha um instante depois: olha a foto até o meio da página ficar preto.
    let cor = '';
    for (let n = 0; n < 12 && cor !== '0,0,0'; n++) {
      await leitor.waitForTimeout(400);
      const png = await leitor.screenshot({ path: foto('pdf.png') });
      cor = await page.evaluate(async (b64) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const x = c.getContext('2d');
        x.drawImage(img, 0, 0);
        return [...x.getImageData(Math.round(img.width * 0.62), Math.round(img.height * 0.3), 1, 1).data.slice(0, 3)].join(',');
      }, png.toString('base64'));
    }
    ok(cor === '0,0,0', `o PDF abre na aba, com a página desenhada (${cor})`);
    ok(!S.barrados.length, `a impressão e o PDF: nada barrado${S.barrados.length ? ` — ${dizerBarrados(S.barrados)}` : ''}`);
    await ctx.close();
  }

  // ── 5. Dentro da moldura de outro site: a tela não, o cardápio sim ──
  {
    const { ctx } = await abrirContexto(null, '{}');
    const page = await ctx.newPage();
    await page.goto('https://site-de-outro.example/moldura');
    await page.waitForTimeout(800);
    const dentro = async (id) => {
      const f = await (await page.$(`#${id}`)).contentFrame();
      return f?.url() ?? 'sem moldura';
    };
    const [tela, cardapio] = [await dentro('tela'), await dentro('cardapio')];
    ok(!tela.startsWith(APP), `a tela do app não abre dentro de outro site (${tela})`);
    ok(cardapio === `${APP}/c/zz`, `o cardápio abre dentro do site da loja (${cardapio})`);
    await ctx.close();
  }

  // ── 6. "Mandar esta foto ao iFood": a do armazenamento do Regem e a de outro endereço ──
  {
    const produto = (o) => ({
      categoriaId: 'c1', tipo: 'simples', precoVenda: '29.00', precoIfood: '35.00', preco99: null, noIfood: true, na99: false,
      canaisPausados: [], disponivelBalcao: true, disponivelCardapio: true, ativo: true, pausadoEstoque: false, ...o,
    });
    const mandadas = [];
    const { ctx, S } = await abrirContexto((route, req, p) => {
      if (p === '/produtos') return responder(route, [produto({ id: 'p1', nome: 'X-Bacon', codigo: '1', imagemRef: FOTO.quadrada }), produto({ id: 'p2', nome: 'X-Tudo', codigo: '2', imagemRef: FOTO.deitada }), produto({ id: 'p3', nome: 'X-Salada', codigo: '3', imagemRef: FOTO.deFora })]).then(() => true);
      if (p === '/produtos/categorias') return responder(route, [{ id: 'c1', nome: 'Lanches', ordem: 0 }]).then(() => true);
      if (p === '/produtos/ifood-pelo-orzuni') return responder(route, { ligado: true }).then(() => true);
      if (p === '/produtos/precos-na-99') return responder(route, { ligado: false }).then(() => true);
      if (p === '/integracoes/publicar/canais') return responder(route, { totem: false, tv: false, semConexao: false }).then(() => true);
      if (p === '/catalogo/conferencia/ligada') return responder(route, { ligada: false }).then(() => true);
      if (p === '/catalogo/conferencia/foto-ifood' && req.method() === 'POST') {
        mandadas.push(JSON.parse(req.postData() || '{}'));
        return responder(route, { ok: true, frase: `Foto ${mandadas.length} mandada ao iFood.` }).then(() => true);
      }
      if (p.startsWith('/catalogo/conferencia')) return responder(route, { message: 'sem conferência' }, 404).then(() => true);
      return false;
    }, '[]');
    const page = await ctx.newPage();
    // As fotos de mentira, desenhadas aqui mesmo.
    for (const [qual, w, h] of [['quadrada', 600, 600], ['deitada', 900, 500], ['deFora', 640, 640]]) {
      const b64 = await page.evaluate(([larg, alt]) => {
        const c = document.createElement('canvas');
        c.width = larg;
        c.height = alt;
        const x = c.getContext('2d');
        x.fillStyle = '#b5472f';
        x.fillRect(0, 0, larg, alt);
        return c.toDataURL('image/jpeg').split(',')[1];
      }, [w, h]);
      fotos.set(FOTO[qual], Buffer.from(b64, 'base64'));
    }
    await page.goto(`${APP}/catalogo`);
    await page.getByText('Produtos e preços').first().waitFor({ timeout: 20000 });
    for (const [n, nome] of [[1, 'X-Bacon'], [2, 'X-Tudo'], [3, 'X-Salada']]) {
      await page.getByRole('button', { name: `Editar: ${nome}` }).first().click();
      const mandar = page.getByRole('button', { name: 'Mandar esta foto ao iFood' });
      await mandar.waitFor({ timeout: 10000 });
      await mandar.click();
      await page.getByText(`Foto ${n} mandada ao iFood.`).waitFor({ timeout: 10000 }).catch(() => {});
      await page.keyboard.press('Escape');
      await mandar.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    }
    ok(mandadas.length === 3, `as três fotos foram (${mandadas.length})`);
    const medidas = await page.evaluate(
      (lista) =>
        Promise.all(
          lista.map(async (x) => {
            if (!x?.imagem) return null;
            const i = new Image();
            i.src = x.imagem;
            await i.decode();
            return `${x.imagem.slice(0, 15)} ${i.naturalWidth}x${i.naturalHeight}`;
          }),
        ),
      mandadas,
    );
    ok(mandadas[0]?.produtoId === 'p1' && !medidas[0], `a do Regem que já serve vai como está (${medidas[0] ?? 'sem cópia'})`);
    ok(medidas[1] === 'data:image/jpeg 500x500', `a do Regem deitada vai pela cópia enquadrada (${medidas[1]})`);
    ok(medidas[2] === 'data:image/jpeg 640x640', `a de outro endereço vai pela cópia, lida da própria imagem (${medidas[2]})`);
    ok(!S.barrados.length, `mandar a foto: nada barrado${S.barrados.length ? ` — ${dizerBarrados(S.barrados)}` : ''}`);
    await ctx.close();
  }
}
