// Roteiro de tela do PRIMEIRO ACESSO com a senha provisória (mig 593; decisão do dono, 20/12/2026), em /entrar, e do cartão
// "Acesso & senha" de Pessoas. A API simulada com as respostas do servidor. Confere: a senha errada diz que está errada
// (ERR-1836, dizia "Sessão expirada"); a provisória abre "Crie a sua senha" no mesmo cartão; curta e diferente param na tela;
// a recusa do servidor fica no passo; a certa vai na MESMA chamada com a provisória e entra; a que já foi trocada volta para
// a entrada; e, nas larguras, o passo inteiro na tela e nenhuma barra lateral.
import { responder, tokenFalso, umaLinha } from './comum.mjs';

const TOKEN = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: { ponto_gerencial: { ver: true }, cadastros: { ver: true } } });
const EMPRESA = { tenantId: 't1', nome: 'Lanchonete de teste', unidadeId: 'l1', unidadeNome: 'Centro', modulos: [] };
const PROVISORIA = { statusCode: 403, code: 'SENHA_PROVISORIA', message: 'A sua senha é provisória. Entre no Regem pelo navegador com ela e crie a sua senha.' };

const medir = (page, sel) =>
  page.evaluate((s) => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    const raiz = document.querySelector(s);
    if (!raiz) return [`não achei ${s}`];
    const r = raiz.getBoundingClientRect();
    if (r.left < 0 || r.right > window.innerWidth + 1) achados.push(`fora da tela ${Math.round(r.left)}..${Math.round(r.right)}`);
    for (const el of raiz.querySelectorAll('*')) {
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) achados.push(`rola ${el.tagName.toLowerCase()}`);
      if (el.children.length === 0 && el.tagName !== 'INPUT' && el.scrollWidth > el.clientWidth + 1 && cs.display !== 'inline') achados.push(`texto vaza "${el.textContent.trim().slice(0, 30)}"`);
    }
    return achados;
  }, sel);

export default async function roteiroPrimeiroAcesso({ nav, base, ok, foto, larguras }) {
  async function abrirEntrada(w, h) {
    const S = { logins: [], novaRecusada: 'fácil', jaTrocada: false };
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((e) => localStorage.setItem('regem_workspace', JSON.stringify(e)), EMPRESA);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p === '/auth/login') {
        const c = route.request().postDataJSON();
        S.logins.push(c);
        if (c.senha !== '123456') return responder(route, { statusCode: 401, message: 'Credenciais inválidas' }, 401);
        if (!c.novaSenha) return responder(route, PROVISORIA, 403);
        if (S.jaTrocada) return responder(route, { statusCode: 409, code: 'SENHA_JA_CRIADA', message: 'A sua senha acabou de ser trocada. Entre com a senha nova.' }, 409);
        if (c.novaSenha === '111111') return responder(route, { statusCode: 400, message: 'Esta senha é fácil de adivinhar. Escolha outra: nada de números em sequência, repetidos ou o seu usuário.' }, 400);
        return responder(route, { access_token: TOKEN, user: { categoria: 'gerente' } }, 201);
      }
      if (p === '/auth/me') return responder(route, { message: 'sem sessão' }, 401);
      return responder(route, route.request().method() === 'GET' ? [] : {});
    });
    await page.goto(base + '/entrar');
    await page.waitForSelector('#pass', { timeout: 20000 });
    return { ctx, page, erros, S };
  }
  const entrar = async (page, senha) => {
    await page.fill('#email', 'lua');
    await page.fill('#pass', senha);
    await page.click('button[type="submit"]');
  };

  // ── a senha errada diz que está errada ──
  {
    const { ctx, page, erros, S } = await abrirEntrada(1280, 900);
    await entrar(page, 'nao-e-essa');
    await page.waitForSelector('.msg-err.show[role="alert"]');
    const t = await page.locator('.msg-err.show[role="alert"]').innerText();
    ok(/Usuário ou senha incorretos/.test(t) && !/expirada/i.test(t), `senha errada: ${umaLinha(t)}`);

    // ── a provisória: o passo "Crie a sua senha" ──
    await entrar(page, '123456');
    await page.waitForSelector('#nova-senha');
    const cartao = await page.locator('.lock-card').innerText();
    ok(/A senha que você usou é provisória/.test(cartao) && /Criar a senha e entrar/.test(cartao), `o passo aparece: ${umaLinha(cartao)}`);
    ok((await page.locator('#pass').count()) === 0, 'o formulário da entrada sai da tela');
    ok((await page.evaluate(() => document.activeElement?.id)) === 'nova-senha', 'o cursor começa na nova senha');
    await page.screenshot({ path: foto('1280-crie-a-sua-senha.png') });

    const antes = S.logins.length;
    await page.fill('#nova-senha', 'abc');
    await page.fill('#repete-senha', 'abc');
    await page.click('button[type="submit"]');
    ok(/ao menos 6 caracteres/.test(await page.locator('.msg-err.show').innerText()), 'curta: para na tela');
    await page.fill('#nova-senha', 'minha-senha-9');
    await page.fill('#repete-senha', 'minha-senha-8');
    await page.click('button[type="submit"]');
    ok(/estão diferentes/.test(await page.locator('.msg-err.show').innerText()), 'diferentes: para na tela');
    ok(S.logins.length === antes, 'nenhuma das duas foi ao servidor');

    await page.fill('#nova-senha', '111111');
    await page.fill('#repete-senha', '111111');
    await page.click('button[type="submit"]');
    await page.waitForSelector('text=fácil de adivinhar');
    ok((await page.locator('#nova-senha').count()) === 1, 'a recusa do servidor fica no passo, com o motivo');

    await page.fill('#nova-senha', 'minha-senha-9');
    await page.fill('#repete-senha', 'minha-senha-9');
    await page.click('button[type="submit"]');
    await page.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 15000 });
    const ultimo = S.logins.at(-1);
    ok(ultimo.senha === '123456' && ultimo.novaSenha === 'minha-senha-9' && ultimo.identificador === 'lua' && ultimo.tenantId === 't1', 'a senha nova vai na mesma chamada da provisória, e entra');
    ok(erros.length === 0, `sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── alguém trocou a senha no meio: volta para a entrada com o motivo ──
  {
    const { ctx, page, S } = await abrirEntrada(1280, 900);
    await entrar(page, '123456');
    await page.waitForSelector('#nova-senha');
    S.jaTrocada = true;
    await page.fill('#nova-senha', 'minha-senha-9');
    await page.fill('#repete-senha', 'minha-senha-9');
    await page.click('button[type="submit"]');
    await page.waitForSelector('#pass');
    ok(/acabou de ser trocada/.test(await page.locator('.msg-err.show[role="alert"]').innerText()), 'já trocada: volta para a entrada e diz por quê');
    ok((await page.inputValue('#pass')) === '', 'o campo da senha volta vazio');
    await ctx.close();
  }

  // ── Pessoas › Acesso & senha: a situação e o código que aparece uma vez ──
  async function abrirPessoas(w, h) {
    const S = { senhas: [] };
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), TOKEN);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p === '/colaboradores')
        return responder(route, [
          { id: 'c1', nome: 'Pessoa da gerência com um nome bem comprido', usuario: 'gerente.da.loja', temSenha: S.senhas.length > 0, senhaProvisoria: S.senhas.length > 0, funcaoIds: [] },
          { id: 'c2', nome: 'Pessoa do caixa', usuario: 'caixa', temSenha: true, senhaProvisoria: true, funcaoIds: [] },
        ]);
      if (/^\/colaboradores\/c1\/senha$/.test(p)) {
        S.senhas.push(route.request().postDataJSON());
        return responder(route, { id: 'c1', usuario: 'gerente.da.loja', codigo: '48213097' }, 201);
      }
      return responder(route, route.request().method() === 'GET' ? [] : {});
    });
    await page.goto(base + '/pessoas');
    await page.waitForSelector('#acesso-senha-id', { timeout: 20000 });
    await page.waitForFunction(() => document.querySelectorAll('#acesso-senha-id option').length === 3);
    return { ctx, page, erros, S };
  }
  const CARTAO = 'div:has(> h2:text-is("Acesso & senha"))';
  {
    const { ctx, page, erros, S } = await abrirPessoas(1280, 900);
    await page.selectOption('#acesso-senha-id', 'c2');
    ok(/ainda não criou a própria senha/.test(await page.locator(CARTAO).innerText()), 'a situação de quem ainda não entrou');
    await page.selectOption('#acesso-senha-id', 'c1');
    ok(/Sem senha/.test(await page.locator(CARTAO).innerText()), 'a situação de quem não tem senha');
    await page.click('button:has-text("Gerar código")');
    await page.waitForSelector('text=48213097');
    ok(JSON.stringify(S.senhas) === '[{"gerar":true}]', `pede só o código (${JSON.stringify(S.senhas)})`);
    await page.waitForFunction(() => /ainda não criou a própria senha/.test(document.querySelector('#acesso-senha-id').parentElement.innerText), null, { timeout: 10000 });
    ok(true, 'gerado o código, a situação passa a "com senha provisória"');
    const t = await page.locator(CARTAO).innerText();
    ok(/gerente\.da\.loja/.test(t) && /aparece só agora/.test(t), `o código com quem e como entra: ${umaLinha(t, 400)}`);
    await page.locator(CARTAO).screenshot({ path: foto('1280-codigo.png') });
    await page.selectOption('#acesso-senha-id', 'c2');
    ok((await page.locator('text=48213097').count()) === 0, 'mudou de pessoa: o código some');
    ok(erros.length === 0, `sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── cada largura: o passo da senha e o cartão com o código, sem barra lateral ──
  for (const w of larguras) {
    const a = await abrirEntrada(w, w < 700 ? 780 : 900);
    await entrar(a.page, '123456');
    await a.page.waitForSelector('#nova-senha');
    await a.page.click('button[type="submit"]'); // com o aviso aberto, a forma mais alta do cartão
    const m = await medir(a.page, '.lock-card');
    ok(m.length === 0, `${w}: "Crie a sua senha" sem barra lateral e inteiro ${m.slice(0, 3).join(' | ')}`);
    if (w === 375) await a.page.screenshot({ path: foto('375-crie-a-sua-senha.png') });
    await a.ctx.close();

    const b = await abrirPessoas(w, 900);
    await b.page.selectOption('#acesso-senha-id', 'c1');
    await b.page.click('button:has-text("Gerar código")');
    await b.page.waitForSelector('text=48213097');
    await b.page.evaluate(() => document.getElementById('acesso-senha-id').closest('div.p-4')?.setAttribute('data-cartao-senha', ''));
    const n = await medir(b.page, '[data-cartao-senha]');
    ok(n.length === 0, `${w}: o cartão com o código sem barra lateral ${n.slice(0, 3).join(' | ')}`);
    if (w === 375) await b.page.locator('[data-cartao-senha]').screenshot({ path: foto('375-codigo.png') });
    await b.ctx.close();
  }
}
