// Roteiro de tela do PEDIDO QUE JÁ ESTÁ COM O SERVIDOR DA LOJA (ERR-1921, 24/12/2026): aceitar pela nuvem um pedido que a loja já
// recebeu fazia duas vendas do mesmo pedido. O servidor recusa com 409 `PEDIDO_NA_LOJA`, e as duas telas que aceitam pedido — o
// Painel do Delivery (/delivery) e a Retirada (/pdv/retirada) — abrem o diálogo. A API simulada. Confere:
//  • nas larguras, com o diálogo aberto: inteiro na tela, nenhuma barra para o lado, nenhum texto vazando, contraste de 4,5:1 ou mais,
//    o foco em "Esperar a loja";
//  • "Esperar a loja" e o Esc fecham sem mandar nada; "Aceitar assim mesmo" manda `mesmoNaLoja: true` uma vez só, e o que o servidor
//    recusar aparece dentro do diálogo, que continua aberto;
//  • o "Avançar" dos marcados: um só com a loja abre o diálogo; dois viram um aviso, sem diálogo; a marca sai (nada avança depois
//    sem a pessoa pedir); o pedido aceito sem recusa segue como antes;
//  • a linha do tempo do pedido com as duas marcas do servidor da loja;
//  • nenhum erro de script.
import { focoChega, responder, tokenFalso, umaLinha } from './comum.mjs';

const TOKEN = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: { delivery: { ver: true, editar: true }, pedidos: { ver: true } } });
const ha = (min) => new Date(Date.now() - min * 60_000).toISOString();

const MENSAGEM =
  'Este pedido já está no servidor da loja (desde 00:03). A loja está sem sinal com a nuvem: lá o pedido segue normal, e aparece aceito aqui quando o sinal voltar. Se você aceitar por aqui, o mesmo pedido pode virar duas vendas.';
// Como no banco: o nº do Regem (`numero`) é um, e o que o cliente recebeu da plataforma (`displayId`, sem "#") é outro — por isso o
// Anota Aí: no pedido do cardápio, desde 25/12/2026, os dois são o mesmo. O Painel chama o pedido pelo primeiro; a Retirada, pelo
// segundo — e o título do diálogo segue a tela.
const pedido = (id, numero, doCliente, extra = {}) => ({
  id, numero, displayId: String(doCliente), canal: 'anotaai', grupoCanal: 'integrado', tipo: 'retirada', retiradaTipo: 'retirada', status: 'novo', pago: true,
  criadoEm: ha(12), total: 44.5, clienteNome: `Cliente de teste ${doCliente}`, clientePedidosCount: 1, itens: [], ...extra,
});
// 227 e 228 já estão com a loja; o 229 não (aceita como sempre).
const PEDIDOS = [pedido('na1', 46, 227), pedido('na2', 47, 228), pedido('ok1', 48, 229)];
const COM_A_LOJA = new Set(['na1', 'na2']);

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const cor = (s) => (s.match(/[\d.]+/g) ?? [0, 0, 0, 0]).map(Number);
    const canal = (v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    const brilho = ([r, g, b]) => 0.2126 * canal(r) + 0.7152 * canal(g) + 0.0722 * canal(b);
    // O fundo que se vê atrás do texto: os translúcidos somados até o primeiro opaco.
    const fundo = (el) => {
      const camadas = [];
      for (let e = el; e; e = e.parentElement) {
        const [r, g, b, a = 1] = cor(getComputedStyle(e).backgroundColor);
        if (a > 0) camadas.push([r, g, b, a]);
        if (a === 1) break;
      }
      return camadas.reverse().reduce((base, [r, g, b, a]) => [r, g, b].map((v, i) => v * a + base[i] * (1 - a)), [255, 255, 255]);
    };
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    const d = document.querySelector('[role="alertdialog"]');
    if (!d) achados.push('sem diálogo');
    else {
      const r = d.getBoundingClientRect();
      if (r.left < 0 || r.right > window.innerWidth + 1 || r.top < 0 || r.bottom > window.innerHeight + 1)
        achados.push(`diálogo fora da tela ${Math.round(r.left)}..${Math.round(r.right)} × ${Math.round(r.top)}..${Math.round(r.bottom)}`);
      for (const el of d.querySelectorAll('*')) {
        if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline' && el.clientWidth > 1) achados.push(`vaza "${(el.textContent ?? '').trim().slice(0, 30)}"`);
      }
      for (const b of d.querySelectorAll('button')) if (b.getBoundingClientRect().height < 39.5) achados.push(`botão baixo "${(b.textContent ?? '').trim()}"`);
      for (const t of d.querySelectorAll('h1, h2, h3, p')) {
        const [x, y] = [brilho(cor(getComputedStyle(t).color)), brilho(fundo(t))];
        const razao = (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
        if (razao < 4.5) achados.push(`contraste ${razao.toFixed(1)}:1 em "${(t.textContent ?? '').trim().slice(0, 30)}"`);
      }
    }
    return achados;
  });

export default async function roteiroPedidoNaLoja({ nav, base, ok, foto, larguras }) {
  // `S.aceites`: cada "aceitar" que saiu da tela ({ id, corpo }). `S.recusarMesmoAssim`: o "Aceitar assim mesmo" também recusado.
  async function abrir(caminho, w, S, h = w < 700 ? 820 : 900) {
    S.aceites = [];
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), TOKEN);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const p = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
      const aceite = p.match(/^\/delivery\/pedidos\/([^/]+)\/aceitar$/);
      if (aceite && req.method() === 'POST') {
        const id = aceite[1];
        const corpo = JSON.parse(req.postData() || '{}');
        S.aceites.push({ id, corpo });
        if (corpo.mesmoNaLoja && S.recusarMesmoAssim) return responder(route, { statusCode: 400, message: 'Pedido já foi aceito.' }, 400);
        if (COM_A_LOJA.has(id) && !corpo.mesmoNaLoja)
          return responder(route, { statusCode: 409, code: 'PEDIDO_NA_LOJA', message: MENSAGEM, desde: ha(10), comSinal: false }, 409);
        return responder(route, { ...PEDIDOS.find((x) => x.id === id), status: 'confirmado' });
      }
      if (/^\/delivery\/pedidos\/[^/]+\/linha-do-tempo$/.test(p))
        return responder(route, {
          pedido: { criadoEm: ha(12) },
          envios: [
            { id: 'e1', destino: 'servidor_da_loja', acao: 'na_loja', resultado: 'enviado', motivo: 'o servidor da loja recebeu o pedido: quem aceita é ele', httpStatus: null, servidor: 'nuvem', criadoEm: ha(11) },
            { id: 'e2', destino: 'servidor_da_loja', acao: 'avisado_pela_loja', resultado: 'enviado', motivo: 'a loja está sem sinal: a nuvem avisou o aceite em nome dela', httpStatus: null, servidor: 'nuvem', criadoEm: ha(6) },
          ],
        });
      if (p === '/delivery/pedidos') return responder(route, PEDIDOS);
      if (p === '/delivery/retirada') return responder(route, { pedidos: PEDIDOS, origensEmUso: { integrado: true } });
      if (p === '/delivery/config') return responder(route, { prepBalcaoMax: 25, prepDeliveryMax: 55 });
      if (p === '/financeiro/caixa') return responder(route, null);
      if (p === '/financeiro/formas-pagamento' || p === '/delivery/entregadores' || p === '/atendimento' || p === '/delivery/integracoes') return responder(route, []);
      if (p === '/delivery/entregadores-ao-vivo/fila') return responder(route, { entregadores: [] });
      if (p === '/cardapio/config') return responder(route, { ativo: true, roboAtivo: false });
      if (p === '/delivery/recados-da-entrega') return responder(route, { lido: true, recados: [] });
      return responder(route, {});
    });
    await page.goto(base + caminho);
    return { ctx, page, erros };
  }
  const dialogo = (page, numero = 46) => page.getByRole('alertdialog', { name: `O pedido #${numero} já está com a loja` });
  const esperando = (page) => focoChega(page, () => (document.activeElement?.textContent ?? '').trim() === 'Esperar a loja');
  const aviso = (page, texto) =>
    page
      .getByText(texto)
      .first()
      .waitFor({ timeout: 6000 })
      .then(() => true, () => false);

  // ── o Painel do Delivery ──
  const naLista = (page, w, numero) =>
    (w <= 414 ? page.locator('[data-pedido-cartao]', { hasText: `Cliente de teste ${numero}` }) : page.locator('main table tbody tr', { hasText: `Cliente de teste ${numero}` })).first();
  async function abrirPainel(w, S = {}) {
    const r = await abrir('/delivery', w, S);
    await r.page.waitForSelector('h2:has-text("Pedidos pendentes")', { timeout: 20000 });
    await r.page.getByText('Cliente de teste 227').first().waitFor({ timeout: 10000 });
    return r;
  }
  async function avancar(page, w, numero) {
    const cartoes = (await page.locator('[data-pedido-cartao]').count()) > 0;
    const linha = cartoes ? page.locator('[data-pedido-cartao]', { hasText: `Cliente de teste ${numero}` }).first() : naLista(page, w, numero);
    await linha.click(cartoes ? { position: { x: 200, y: 12 } } : undefined);
    await page.locator('main button:has-text("AVANÇAR")').first().click();
  }

  for (const w of larguras) {
    const S = {};
    const { ctx, page, erros } = await abrirPainel(w, S);
    await avancar(page, w, 227);
    const d = dialogo(page);
    await d.waitFor({ timeout: 8000 }).catch(() => {});
    ok(await d.isVisible(), `painel ${w}: o "Avançar" do pedido que está com a loja abre o diálogo, com o nº do Regem`);
    const texto = umaLinha(await d.innerText().catch(() => ''), 700);
    ok(texto.includes('desde 00:03') && texto.includes('sem sinal com a nuvem') && texto.includes('pode virar duas vendas'), `painel ${w}: o motivo do servidor inteiro (${texto.slice(0, 120)})`);
    const m = await medir(page);
    ok(m.length === 0, `painel ${w}: o diálogo cabe, sem barra, sem texto vazando e legível ${m.slice(0, 3).join(' | ')}`);
    ok(await esperando(page), `painel ${w}: o foco começa em "Esperar a loja"`);
    if (w === 320 || w === 375 || w === 1280) await page.screenshot({ path: foto(`painel-${w}.png`) });
    await d.getByRole('button', { name: 'Esperar a loja' }).click();
    await d.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    ok((await page.locator('[role="alertdialog"]').count()) === 0, `painel ${w}: "Esperar a loja" fecha`);
    ok(S.aceites.length === 1 && JSON.stringify(S.aceites[0]) === '{"id":"na1","corpo":{}}', `painel ${w}: só o primeiro aceite saiu, sem pedir "mesmo assim" (${JSON.stringify(S.aceites)})`);
    ok(erros.length === 0, `painel ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  for (const w of [375, 1280]) {
    // "Aceitar assim mesmo": recusado, o motivo fica no diálogo; aceito, fecha e avisa. Nada sai duas vezes.
    const S = { recusarMesmoAssim: true };
    const { ctx, page, erros } = await abrirPainel(w, S);
    await avancar(page, w, 227);
    const d = dialogo(page);
    await d.waitFor({ timeout: 8000 });
    await d.getByRole('button', { name: 'Aceitar assim mesmo' }).click();
    await d.getByRole('alert').waitFor({ timeout: 6000 }).catch(() => {});
    ok(/Pedido já foi aceito\./.test(umaLinha(await d.getByRole('alert').innerText().catch(() => ''))), `painel ${w}: a recusa do "Aceitar assim mesmo" aparece no diálogo, que continua aberto`);
    const m = await medir(page);
    ok(m.length === 0, `painel ${w}: com o motivo, o diálogo ainda cabe e se lê ${m.slice(0, 3).join(' | ')}`);
    if (w === 375) await page.screenshot({ path: foto('painel-375-recusado.png') });
    S.recusarMesmoAssim = false;
    await d.getByRole('button', { name: 'Aceitar assim mesmo' }).click();
    await d.waitFor({ state: 'detached', timeout: 6000 }).catch(() => {});
    ok((await page.locator('[role="alertdialog"]').count()) === 0 && (await aviso(page, 'Pedido aceito e enviado à produção.')), `painel ${w}: aceito assim mesmo, o diálogo fecha e a tela avisa`);
    ok(JSON.stringify(S.aceites.map((a) => a.corpo)) === '[{},{"mesmoNaLoja":true},{"mesmoNaLoja":true}]', `painel ${w}: cada toque manda um aceite só, com "mesmoNaLoja" (${JSON.stringify(S.aceites)})`);
    // O Esc fecha sem mandar nada.
    await avancar(page, w, 228);
    await dialogo(page, 47).waitFor({ timeout: 8000 });
    const antes = S.aceites.length;
    await page.keyboard.press('Escape');
    await dialogo(page, 47).waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    ok((await page.locator('[role="alertdialog"]').count()) === 0 && S.aceites.length === antes, `painel ${w}: o Esc fecha sem aceitar`);
    // O pedido que a loja não recebeu: aceita como sempre.
    await avancar(page, w, 229);
    ok(await aviso(page, 'Pedido aceito e enviado à produção.'), `painel ${w}: o pedido que não está com a loja é aceito como sempre`);
    ok((await page.locator('[role="alertdialog"]').count()) === 0 && JSON.stringify(S.aceites.at(-1)) === '{"id":"ok1","corpo":{}}', `painel ${w}: sem diálogo (${JSON.stringify(S.aceites.at(-1))})`);
    ok(erros.length === 0, `painel ${w}: aceitar: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // Os marcados: um só com a loja abre o diálogo (e o outro avança); dois viram aviso; a marca sai nos dois casos.
  for (const w of [375, 1280]) {
    const S = {};
    const { ctx, page, erros } = await abrirPainel(w, S);
    const marcar = (n) => page.getByLabel(`Selecionar pedido ${n}`).first().check();
    await marcar(46);
    await marcar(48);
    await page.locator('main button:has-text("AVANÇAR")').first().click();
    await dialogo(page).waitFor({ timeout: 8000 }).catch(() => {});
    ok(await dialogo(page).isVisible(), `marcados ${w}: um só com a loja abre o diálogo dele`);
    ok(await aviso(page, '1 pedido(s) avançado(s).'), `marcados ${w}: o outro avançou e a tela diz`);
    await dialogo(page).getByRole('button', { name: 'Esperar a loja' }).click();
    ok((await page.locator('main button:has-text("AVANÇAR (")').count()) === 0, `marcados ${w}: a marca saiu — nada avança depois sem a pessoa pedir`);
    await marcar(46);
    await marcar(47);
    await page.locator('main button:has-text("AVANÇAR")').first().click();
    ok(await aviso(page, /2 pedidos já estão com o servidor da loja, e quem aceita é ele\./), `marcados ${w}: dois com a loja viram um aviso`);
    ok((await page.locator('[role="alertdialog"]').count()) === 0, `marcados ${w}: dois com a loja não abrem diálogo`);
    if (w === 375) await page.screenshot({ path: foto('painel-375-dois-marcados.png') });
    ok(S.aceites.length === 4 && S.aceites.every((a) => !a.corpo.mesmoNaLoja), `marcados ${w}: nenhum "mesmo assim" saiu sozinho (${JSON.stringify(S.aceites)})`);
    ok(erros.length === 0, `marcados ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── a Retirada (PDV · Balcão): o mesmo diálogo no "Aceitar" do cartão ──
  for (const w of larguras) {
    const S = {};
    const { ctx, page, erros } = await abrir('/pdv/retirada', w, S);
    const cartao = page.locator('main', { hasText: 'Cliente de teste 227' }).first();
    await cartao.waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: 'Aceitar', exact: true }).first().click();
    const d = dialogo(page, 227);
    await d.waitFor({ timeout: 8000 }).catch(() => {});
    ok(await d.isVisible(), `retirada ${w}: o "Aceitar" do pedido que está com a loja abre o diálogo, com o nº do cliente`);
    const m = await medir(page);
    ok(m.length === 0, `retirada ${w}: o diálogo cabe, sem barra, sem texto vazando e legível ${m.slice(0, 3).join(' | ')}`);
    ok(await esperando(page), `retirada ${w}: o foco começa em "Esperar a loja"`);
    if (w === 375 || w === 1280) await page.screenshot({ path: foto(`retirada-${w}.png`) });
    if (w === 375 || w === 1280) {
      await d.getByRole('button', { name: 'Aceitar assim mesmo' }).click();
      ok(await aviso(page, 'Pedido aceito.'), `retirada ${w}: aceito assim mesmo, a tela avisa`);
      ok(JSON.stringify(S.aceites) === '[{"id":"na1","corpo":{}},{"id":"na1","corpo":{"mesmoNaLoja":true}}]', `retirada ${w}: o "mesmoNaLoja" só no segundo (${JSON.stringify(S.aceites)})`);
    } else {
      await d.getByRole('button', { name: 'Esperar a loja' }).click();
      ok(S.aceites.length === 1 && !S.aceites[0].corpo.mesmoNaLoja, `retirada ${w}: "Esperar a loja" não manda nada`);
    }
    await d.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    ok((await page.locator('[role="alertdialog"]').count()) === 0, `retirada ${w}: o diálogo fechou`);
    ok(erros.length === 0, `retirada ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── a linha do tempo do pedido (a gaveta aberta pela Retirada): com quem ele está e o aviso em nome da loja ──
  for (const w of [375, 1280]) {
    const { ctx, page, erros } = await abrir('/pdv/retirada', w, {});
    await page.getByText('Cliente de teste 227').first().click();
    await page.getByRole('button', { name: /Linha do tempo e envios ao canal/ }).click();
    const linha = page.locator('#linha-do-tempo-pedido');
    await linha.getByText('Pedido no servidor da loja').waitFor({ timeout: 8000 }).catch(() => {});
    const texto = umaLinha(await linha.innerText().catch(() => ''), 600);
    ok(
      /Pedido no servidor da loja/.test(texto) && /quem aceita é ele/.test(texto) && /Aviso em nome da loja/.test(texto) && /a nuvem avisou o aceite em nome dela/.test(texto),
      `linha do tempo ${w}: as duas marcas com o motivo (${texto.slice(0, 200)})`,
    );
    ok(!/servidor_da_loja|na_loja|avisado_pela_loja|avisado pela loja/.test(texto), `linha do tempo ${w}: nenhum nome interno na tela`);
    if (w === 375) await page.screenshot({ path: foto('linha-do-tempo-375.png') });
    ok(erros.length === 0, `linha do tempo ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
}
