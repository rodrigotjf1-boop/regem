// ROTEIRO — Configurações › Aplicativos conectados, a gaveta "Detalhes" do Liame (P49, PC11c; P55, mig 603). Com a API simulada (o
// "parar" tira só a permissão pedida, como `autorizacao-loja.service.ts`):
//  • na lista, "Recebe e envia" diz o que o Liame envia e que ele atende os pedidos de plano;
//  • na gaveta, os pedidos de plano ficam em "Envia ao Regem", com a frase que o presidente autorizou, e fora do "Recebe";
//  • "Parar os pedidos de plano": o diálogo diz o que acontece, Cancelar não muda nada, a falha deixa o diálogo aberto com o motivo do
//    servidor, e confirmar manda SÓ a permissão; depois o bloco sai, o acesso segue ativo e o resumo do marketing continua;
//  • só os pedidos (sem o resumo), sem nenhum dos dois e o acesso revogado (nada de "Envia ao Regem");
//  • em 16 larguras: a lista, a gaveta e o diálogo ABERTOS, sem barra para o lado, nada fora da janela, nenhum texto vazando ou
//    esmagado (V45, ERR-1748, ERR-1822), botão com 40 px, e o Esc fechando só o de cima (ERR-275).
import { responder, tokenFalso, umaLinha } from './comum.mjs';

const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Ana Souza', perm: { loja: { ver: true, editar: true } } });
const FOTOS = [375, 1440];
const RESUMO = 'marketing.resumo.enviar';
const PEDIDOS = 'marketing.plano.atender';
const haMin = (m) => new Date(Date.now() - m * 60000).toISOString();

const acesso = (n, loja, escopos, o = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, ativo: true, lojaId: `l${n}`, lojaNome: loja, escopos, autorizadoPor: 'Ana Souza', via: 'clique', criadoEm: haMin(60 * 24 * 9),
  ultimoUsoEm: haMin(4), revogadoEm: null, revogadoPor: null, autorizacao: null, historico: [{ em: haMin(60 * 24 * 9), texto: 'Autorizado por Ana Souza, com a senha.' }],
  ...(escopos.includes(RESUMO) || escopos.includes(PEDIDOS)
    ? { envia: { ...(escopos.includes(RESUMO) ? { resumo: { lido: true, dia: haMin(60 * 5), semana: haMin(60 * 24 * 2) } } : {}), ...(escopos.includes(PEDIDOS) ? { pedidosDePlano: true } : {}) } }
    : {}),
  ...o,
});
const ACESSOS = () => [
  acesso(1, 'Loja Centro', ['pedidos.ler', RESUMO, PEDIDOS]),
  acesso(2, 'Loja Vila Nova', ['pedidos.ler', PEDIDOS]),
  acesso(3, 'Loja Jardim', ['pedidos.ler']),
  acesso(4, 'Loja Antiga', ['pedidos.ler', PEDIDOS], { ativo: false, revogadoEm: haMin(60 * 24), revogadoPor: { tipo: 'loja', nome: 'Ana Souza' } }),
  // o nome comprido e a revogação pela distribuição: o texto mais largo das duas colunas
  acesso(5, 'Loja do Shopping', ['pedidos.ler'], { ativo: false, autorizadoPor: 'Maria Fernanda Albuquerque', revogadoEm: haMin(60 * 24), revogadoPor: { tipo: 'distribuicao', nome: null } }),
];

const PAINEIS = '[role="dialog"], [role="alertdialog"]';
/** Nenhuma barra lateral, nada fora da janela, nenhum texto vazando da própria caixa, botão e campo dos painéis com 40 px. */
const medir = (page) =>
  page.evaluate((paineis) => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    const dentro = ['main *', ...paineis.split(', ').map((p) => `${p} *`)].join(', ');
    for (const el of document.querySelectorAll(dentro)) {
      if (!el.getClientRects().length) continue;
      const r = el.getBoundingClientRect();
      const t = (el.textContent ?? '').trim();
      if (r.width > 1 && r.right > window.innerWidth + 1) achados.push(`passa ${el.tagName.toLowerCase()} "${t.slice(0, 24)}" ${Math.round(r.right)}>${window.innerWidth}`);
      const cs = getComputedStyle(el);
      if (t && el.children.length === 0 && cs.overflowX === 'visible' && cs.display !== 'inline' && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) achados.push(`vaza "${t.slice(0, 24)}" ${el.scrollWidth}>${el.clientWidth}`);
    }
    for (const painel of document.querySelectorAll(paineis))
      for (const el of painel.querySelectorAll('footer button, [data-atende-os-pedidos] button')) {
        const h = el.getBoundingClientRect().height;
        if (h < 39.5) achados.push(`toque ${Math.round(h)} px em "${(el.textContent ?? '').trim().slice(0, 24)}"`);
      }
    return [...new Set(achados)];
  }, PAINEIS);

/** Palavra partida em duas linhas, ou 3 linhas com até 2 palavras cada (ERR-1822): as linhas contadas pelo `Range` do texto. */
const esmagados = (page, sel) =>
  page.evaluate((s) => {
    const achados = [];
    const linhas = (r) => new Set([...r.getClientRects()].filter((c) => c.width > 0 && c.height > 0).map((c) => Math.round(c.top))).size;
    for (const raiz of document.querySelectorAll(s)) {
      const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) {
        const t = w.currentNode;
        const el = t.parentElement;
        if (!el || !t.textContent.trim() || !el.getClientRects().length || el.closest('.sr-only')) continue;
        const r = document.createRange();
        r.selectNodeContents(t);
        const n = linhas(r);
        if (n >= 3 && t.textContent.trim().split(/\s+/).length / n <= 2) achados.push(`esmagado "${t.textContent.trim().slice(0, 30)}" ${n} linhas`);
        for (const m of t.textContent.matchAll(/[A-Za-zÀ-ÿ-]{4,}/g)) {
          const rr = document.createRange();
          rr.setStart(t, m.index);
          rr.setEnd(t, m.index + m[0].length);
          if (!m[0].includes('-') && linhas(rr) > 1) achados.push(`palavra partida "${m[0]}"`);
        }
      }
    }
    return [...new Set(achados)];
  }, sel);

const espera = async (condicao, prazo = 6000) => {
  const fim = Date.now() + prazo;
  for (;;) {
    if (await condicao()) return true;
    if (Date.now() > fim) return false;
    await new Promise((r) => setTimeout(r, 60));
  }
};

export default async function roteiroAplicativosConectados({ nav, base, ok, foto, larguras }) {
  async function abrir(w) {
    const S = { acessos: ACESSOS(), corpos: [], recusa: null };
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), PRESIDENTE);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const p = decodeURIComponent(new URL(req.url()).pathname.replace(/^.*\/api\/v1/, ''));
      const corpo = req.postData() ? JSON.parse(req.postData()) : null;
      if (p === '/aplicativos-conectados')
        return responder(route, { aplicativos: [{ cliente: 'liame', rotulo: 'Liame', descricao: 'Marketing e tráfego pago · lê as vendas para medir os anúncios', abrangencia: 'loja', ativos: S.acessos.filter((a) => a.ativo).length, acessos: S.acessos }] });
      const parar = /^\/aplicativos-conectados\/([^/]+)\/parar-de-receber$/.exec(p);
      if (parar) {
        S.corpos.push({ id: parar[1], corpo });
        if (S.recusa) return responder(route, { statusCode: 409, message: S.recusa }, 409);
        S.acessos = S.acessos.map((a) => (a.id === parar[1] ? { ...a, escopos: a.escopos.filter((e) => e !== corpo.permissao) } : a));
        return responder(route, { ok: true }, 201);
      }
      if (p === '/mister/avisos/abertos') return responder(route, { avisos: [] });
      // A porta da IA do dono nasce fechada: a rota não existe (o roteiro dela é o `ia-do-dono`).
      if (p === '/ia-do-dono') return responder(route, { statusCode: 404, code: 'NAO_EXISTE', message: 'Não encontrado.' }, 404);
      return responder(route, {});
    });
    await page.goto(`${base}/integracoes`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('button[aria-label^="Detalhes: Liame"]', { timeout: 20000 });
    return { ctx, page, erros, S };
  }
  const gaveta = (page) => page.locator('[role="dialog"]');
  const dialogo = (page) => page.locator('[role="alertdialog"]');
  const escrito = async (l) => (await l.innerText()).replace(/\s+/g, ' ');
  const detalhes = async (page, loja) => {
    await page.locator(`button[aria-label="Detalhes: Liame na ${loja}"]:visible`).click();
    await gaveta(page).waitFor({ timeout: 6000 });
  };
  const fechar = async (page) => {
    await gaveta(page).locator('footer button:text-is("Fechar")').click();
    await espera(async () => (await gaveta(page).count()) === 0);
  };
  const conferir = async (page, w, oque, sel) => {
    const m = await medir(page);
    ok(m.length === 0, `${w}px: ${oque} sem barra lateral, nada fora da janela, toque grande (${umaLinha(m.join(' | '), 400)})`);
    const e = await esmagados(page, sel);
    ok(e.length === 0, `${w}px: ${oque} sem texto esmagado (${umaLinha(e.join(' | '), 300)})`);
  };

  // ── 1. A lista, a gaveta e "Parar os pedidos de plano" ──
  {
    const { ctx, page, erros, S } = await abrir(1280);
    const lista = await escrito(page.locator('main'));
    ok(/Pedidos Sem criar cupom · envia o resumo do marketing · atende os pedidos de plano/.test(lista), `a lista diz o que o Liame envia e que atende os pedidos (${umaLinha(lista, 500)})`);
    ok(/Ana Souza em \d\d\/\d\d\/\d{4} às \d\d:\d\d/.test(lista), 'a lista diz quem autorizou e, na linha de baixo, quando');
    ok(/Revogado por Ana Souza em \d\d\/\d\d\/\d{4}/.test(lista) && /Revogado pela distribuição DMS em \d\d\/\d\d\/\d{4}/.test(lista), 'a lista diz quem revogou e, na linha de baixo, quando');
    await detalhes(page, 'Loja Centro');
    const g = await escrito(gaveta(page));
    ok(/Envia ao Regem/i.test(g) && /Resumo do marketing para o Mister recebendo/.test(g), 'a gaveta mostra o resumo do marketing em "Envia ao Regem"');
    const b = await escrito(gaveta(page).locator('[data-atende-os-pedidos]'));
    ok(/Pedidos de plano pelo Mister/.test(b) && /O Liame lê o período, os formatos e o nome de quem pediu, e diz ao Mister se deu certo\. Não lê a sua conversa\./.test(b) && /o plano novo espera a sua aprovação no Liame/.test(b), `os pedidos de plano, com a frase autorizada (${umaLinha(b, 400)})`);
    ok(!/Buscar os pedidos de plano que você faz ao Mister/.test(g), 'os pedidos de plano não aparecem também em "Recebe"');

    const parar = gaveta(page).locator('button:text-is("Parar os pedidos de plano")');
    await parar.click();
    await dialogo(page).waitFor({ timeout: 6000 });
    const d = await escrito(dialogo(page));
    ok(/Parar os pedidos de plano pelo Mister/.test(d) && /O Liame continua lendo as vendas\./.test(d) && /um pedido que estiver esperando vence em até 1 hora/.test(d) && /Para voltar, o Liame pede de novo e você confirma com a senha\./.test(d), `o diálogo diz o que para, o que continua e como voltar (${umaLinha(d, 500)})`);
    ok(!/receber/i.test(d), 'o diálogo dos pedidos não fala em "receber" (isso é do resumo)');
    ok(await espera(() => page.evaluate(() => document.activeElement?.textContent === 'Cancelar')), 'o foco começa em "Cancelar"');
    await dialogo(page).locator('button:text-is("Cancelar")').click();
    ok((await espera(async () => (await dialogo(page).count()) === 0)) && S.corpos.length === 0, 'Cancelar fecha e não manda nada');

    S.recusa = 'Este acesso já não atende os pedidos de plano.';
    await parar.click();
    await dialogo(page).locator('button:text-is("Parar os pedidos")').click();
    ok(await page.locator(`text=${S.recusa}`).first().waitFor({ timeout: 6000 }).then(() => true, () => false), 'a recusa do servidor aparece com o motivo');
    ok((await dialogo(page).count()) === 1 && (await dialogo(page).locator('button:text-is("Parar os pedidos")').isEnabled()), 'depois da recusa, o diálogo fica e dá para tentar de novo');
    S.recusa = null;
    await dialogo(page).locator('button:text-is("Parar os pedidos")').click();
    ok(await page.locator('text=O Liame parou de buscar os pedidos de plano.').first().waitFor({ timeout: 6000 }).then(() => true, () => false), 'confirmar: o aviso diz o que parou');
    const ultimo = S.corpos.at(-1);
    ok(ultimo?.id === ACESSOS()[0].id && JSON.stringify(ultimo?.corpo) === JSON.stringify({ permissao: PEDIDOS }), `vai só a permissão dos pedidos (${JSON.stringify(ultimo)})`);
    ok(await espera(async () => (await gaveta(page).locator('[data-atende-os-pedidos]').count()) === 0), 'o bloco dos pedidos sai da gaveta');
    ok((await gaveta(page).locator('[data-envia-o-resumo]').count()) === 1 && (await gaveta(page).locator('button:text-is("Revogar")').count()) === 1, 'o resumo do marketing continua e o acesso segue ativo');
    await fechar(page);

    // O resumo do marketing guarda o texto dele.
    await detalhes(page, 'Loja Centro');
    await gaveta(page).locator('button:text-is("Parar de receber o resumo")').click();
    ok((await dialogo(page).locator('button:text-is("Parar de receber")').count()) === 1, 'o diálogo do resumo continua com "Parar de receber"');
    await page.keyboard.press('Escape');
    ok((await espera(async () => (await dialogo(page).count()) === 0)) && (await gaveta(page).count()) === 1, 'o Esc fecha só o diálogo (ERR-275)');
    await fechar(page);

    await detalhes(page, 'Loja Vila Nova');
    ok((await gaveta(page).locator('[data-atende-os-pedidos]').count()) === 1 && (await gaveta(page).locator('[data-envia-o-resumo]').count()) === 0, 'só os pedidos liberados: o bloco aparece sem o resumo');
    await fechar(page);
    await detalhes(page, 'Loja Jardim');
    ok(!/Envia ao Regem/i.test(await escrito(gaveta(page))), 'sem nenhuma das duas: não há "Envia ao Regem"');
    await fechar(page);
    await detalhes(page, 'Loja Antiga');
    const r = await escrito(gaveta(page));
    ok(/Nada: o acesso foi revogado\./.test(r) && !/Envia ao Regem/i.test(r) && !/Parar os pedidos/.test(r), 'acesso revogado: nada a parar');
    ok(/Revogado por Ana Souza, em \d\d\/\d\d\/\d{4}/.test(r), 'na gaveta, a frase inteira de quem revogou');
    ok(erros.length === 0, `sem erro na página (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }

  // ── 2. As 16 larguras: a lista, a gaveta e o diálogo abertos ──
  for (const w of larguras) {
    const { ctx, page, erros } = await abrir(w);
    await conferir(page, w, 'a lista', 'main');
    if (w === 1280 || FOTOS.includes(w)) await page.screenshot({ path: foto(`${w}-lista.png`) });
    await detalhes(page, 'Loja Centro');
    const bloco = gaveta(page).locator('[data-atende-os-pedidos]');
    await bloco.scrollIntoViewIfNeeded();
    ok(await bloco.isVisible(), `${w}px: o bloco dos pedidos de plano visível na gaveta`);
    await conferir(page, w, 'a gaveta', '[role="dialog"]');
    if (FOTOS.includes(w)) await page.screenshot({ path: foto(`${w}-gaveta.png`) });
    await bloco.locator('button').click();
    await dialogo(page).waitFor({ timeout: 6000 });
    await conferir(page, w, 'o diálogo de parar', '[role="alertdialog"]');
    if (FOTOS.includes(w)) await page.screenshot({ path: foto(`${w}-parar.png`) });
    await page.keyboard.press('Escape');
    ok((await espera(async () => (await dialogo(page).count()) === 0, 2000)) && (await gaveta(page).count()) === 1, `${w}px: o Esc fecha só o diálogo`);
    await page.keyboard.press('Escape');
    ok(await espera(async () => (await gaveta(page).count()) === 0, 2000), `${w}px: o segundo Esc fecha a gaveta`);
    ok(erros.length === 0, `${w}px: sem erro na página (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }
}
