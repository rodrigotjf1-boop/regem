// Roteiro de tela do TURNO ABERTO HÁ MAIS DE 24 HORAS (pedido do dono, 12/11/2026), na PDV · Balcão › Retirada (o painel do
// caixa é o mesmo no PDV e no Delivery). A API simulada. Confere: o turno de hoje não pede nada; o de 2 dias pede o
// fechamento ao abrir a tela (o diálogo, "Depois", a faixa em alerta com a idade e a data) e "Fechar turno" abre a contagem
// de sempre; nas larguras, o diálogo inteiro na tela e nenhuma barra lateral.
import { responder, tokenFalso, umaLinha } from './comum.mjs';

const TOKEN = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: { delivery: { ver: true }, pedidos: { ver: true } } });

function caixa(horas) {
  const abertaEm = new Date(Date.now() - horas * 3_600_000).toISOString();
  return { id: `cx-${horas}`, status: 'aberta', origem: 'pdv', turnoNumero: 3, abertaEm, operadorNome: 'Rodrigo', horasAberto: horas, passouDoLimite: horas >= 24, limiteHoras: 24 };
}

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    const d = document.querySelector('[role="alertdialog"]');
    if (d) {
      const r = d.getBoundingClientRect();
      if (r.left < 0 || r.right > window.innerWidth + 1 || r.top < 0) achados.push(`diálogo fora da tela ${Math.round(r.left)}..${Math.round(r.right)}`);
      for (const b of d.querySelectorAll('button')) if (b.getBoundingClientRect().height < 39.5) achados.push(`botão baixo "${b.textContent.trim()}"`);
    }
    return achados;
  });

export default async function roteiroCaixaTurno({ nav, base, ok, foto, larguras }) {
  async function abrir(w, h, horas) {
    const S = { pendencias: 0 };
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), TOKEN);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p === '/financeiro/caixa') return responder(route, caixa(horas));
      if (p === '/financeiro/caixa/pendencias') {
        S.pendencias++;
        return responder(route, { total: 0, pedidos: [] });
      }
      if (p === '/delivery/retirada') return responder(route, { pedidos: [], origensEmUso: {} });
      if (p === '/financeiro/formas-pagamento') return responder(route, []);
      return responder(route, {});
    });
    await page.goto(base + '/pdv/retirada');
    await page.waitForSelector('text=Turno 03', { timeout: 20000 });
    return { ctx, page, erros, S };
  }

  // ── o turno de hoje (3 h): nada a pedir ──
  {
    const { ctx, page, erros } = await abrir(1280, 900, 3);
    await page.waitForTimeout(600);
    ok((await page.locator('[role="alertdialog"]').count()) === 0, 'turno de 3 horas: nenhum pedido de fechamento');
    ok(!(await page.locator('[data-turno-passou]').count()), 'turno de 3 horas: a faixa normal');
    ok(erros.length === 0, `sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── o turno de 2 dias: pede o fechamento ──
  {
    const { ctx, page, erros, S } = await abrir(1280, 900, 50);
    await page.waitForSelector('[role="alertdialog"]', { timeout: 8000 });
    const d = await page.locator('[role="alertdialog"]').innerText();
    ok(/Turno 03 aberto há 2 dias/.test(d) && /\d{2}\/\d{2} \d{2}:\d{2}/.test(d) && /por Rodrigo/.test(d) && /24 horas/.test(d), `o pedido de fechamento: ${umaLinha(d)}`);
    await page.screenshot({ path: foto('1280-pede-fechar.png') });
    await page.click('[role="alertdialog"] button:has-text("Depois")');
    await page.waitForSelector('[role="alertdialog"]', { state: 'detached' });
    const faixa = await page.locator('[data-turno-passou]').innerText();
    ok(/aberto há 2 dias: feche e abra outro/.test(faixa) && /desde \d{2}\/\d{2} \d{2}:\d{2}/.test(faixa), `"Depois": a faixa segue em alerta (${umaLinha(faixa)})`);
    await page.waitForTimeout(800);
    ok((await page.locator('[role="alertdialog"]').count()) === 0, '"Depois": não pede de novo na mesma tela (a releitura do caixa não reabre)');
    // de volta à tela: pede de novo; "Fechar turno" abre a contagem de sempre
    await page.reload();
    await page.waitForSelector('[role="alertdialog"]', { timeout: 8000 });
    await page.click('[role="alertdialog"] button:has-text("Fechar turno")');
    await page.waitForSelector('text=Fechar turno 03', { timeout: 8000 });
    ok(S.pendencias >= 1, '"Fechar turno": abre a contagem (confere as pendências do turno antes)');
    ok(erros.length === 0, `sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── cada largura: o pedido de fechamento aberto, inteiro na tela, sem barra lateral ──
  for (const w of larguras) {
    const { ctx, page, erros } = await abrir(w, w < 700 ? 820 : 900, 50);
    await page.waitForSelector('[role="alertdialog"]', { timeout: 8000 });
    const m = await medir(page);
    ok(m.length === 0, `${w}: pedido de fechamento sem barra lateral e inteiro na tela ${m.slice(0, 3).join(' | ')}`);
    if (w === 375) await page.screenshot({ path: foto('375-pede-fechar.png') });
    ok(erros.length === 0, `${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── FRENTE DO CAIXA (22/12/2026): abrir num diálogo (com o aviso do turno anterior que fechou sem contar), os recebimentos de
  //    pedidos de dias anteriores, a forma em BRANCO que pede "Fechar sem contar" e o resultado por forma em lista ──
  const ANTERIOR = { id: 'cx-antes', turnoNumero: 2, fechadaEm: new Date(Date.now() - 5 * 3_600_000).toISOString(), naoConferidas: [{ chave: 'cartao', rotulo: 'Cartão' }, { chave: 'pix', rotulo: 'Pix' }] };
  const FORMAS = [
    { chave: 'dinheiro', rotulo: 'Dinheiro na gaveta' },
    { chave: 'cartao', rotulo: 'Cartão (terminal)' },
    { chave: 'pix', rotulo: 'Pix' },
  ];
  const RESULTADO = {
    esperado: 2052, esperadoContado: 1478, informado: 1853, diferenca: 375,
    esperadoPorForma: { cartao: 72.5, dinheiro: 1405.5, pix: 574 },
    informadoPorForma: { cartao: 1079.5, dinheiro: 773.5, pix: null },
    diferencaPorForma: { cartao: 1007, dinheiro: -632, pix: null },
    naoConferidas: [{ chave: 'pix', rotulo: 'Pix', esperado: 574 }],
    recebidosOutroDia: { pedidos: 105, valor: 4765.49 },
    formas: ['cartao', 'dinheiro', 'pix'], alertou: true, limite: 5, ocorrenciaRegistrada: true, sessao: { id: 'cx-3' },
  };
  async function abrirFrente(w, h, fechado) {
    const S = { abrir: [], fechar: [], caixa: fechado ? null : { ...caixa(3), formasParaContar: FORMAS, recebidosOutroDia: { pedidos: 105, valor: 4765.49 } } };
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), TOKEN);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    page.on('dialog', (d) => {
      erros.push(`janela do navegador: ${d.message()}`); // o prompt() do troco não pode voltar
      void d.dismiss();
    });
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p === '/financeiro/caixa') return responder(route, S.caixa);
      if (p === '/financeiro/caixa/anterior') return responder(route, ANTERIOR);
      if (p === '/financeiro/caixa/abrir') {
        S.abrir.push(JSON.parse(route.request().postData() || '{}'));
        S.caixa = { ...caixa(0), formasParaContar: FORMAS, recebidosOutroDia: { pedidos: 0, valor: 0 } };
        return responder(route, S.caixa);
      }
      if (p === '/financeiro/caixa/fechar') {
        S.fechar.push(JSON.parse(route.request().postData() || '{}'));
        return responder(route, RESULTADO);
      }
      if (p === '/financeiro/caixa/pendencias') return responder(route, { total: 0, pedidos: [] });
      if (p === '/delivery/retirada') return responder(route, { pedidos: [], origensEmUso: {} });
      if (p === '/financeiro/formas-pagamento') return responder(route, []);
      return responder(route, {});
    });
    await page.goto(base + '/pdv/retirada');
    if (fechado) await page.locator('main button:text-is("Abrir turno")').first().waitFor({ timeout: 20000 });
    else await page.waitForSelector('text=Turno 03', { timeout: 20000 });
    return { ctx, page, erros, S };
  }
  const dialogoDeAbrir = (page) => page.getByRole('dialog', { name: 'Abrir turno' });
  async function abrirDialogo(page) {
    await page.locator('main button:text-is("Abrir turno")').first().click();
    await dialogoDeAbrir(page).waitFor({ timeout: 8000 });
    await dialogoDeAbrir(page).getByText('fechou sem contar').waitFor({ timeout: 8000 });
  }
  async function contarComPixEmBranco(page) {
    await page.locator('main button:text-is("Fechar turno")').first().click();
    await page.waitForSelector('text=Fechar turno 03', { timeout: 8000 });
    await page.fill('#caixa-fechar-0-dinheiro', '773.50');
    await page.fill('#caixa-fechar-1-cartao', '1079.50');
    await page.locator('button:text-is("Fechar turno")').last().click();
    await page.waitForSelector('#caixa-sem-contar-titulo', { timeout: 8000 });
  }

  // o caixa fechado: "Abrir turno" abre o diálogo (nunca o prompt()), com o aviso do turno anterior; o troco conferido
  {
    const { ctx, page, erros, S } = await abrirFrente(1280, 900, true);
    await abrirDialogo(page);
    const d = await dialogoDeAbrir(page).innerText();
    ok(/O turno 02 .*fechou sem contar: Cartão, Pix\./.test(umaLinha(d, 400)), `abrir: o aviso do turno anterior (${umaLinha(d, 220)})`);
    ok(/lote da maquininha/.test(d) && /Pix recebido no turno anterior no extrato/.test(d) && /Conte o dinheiro que ficou na gaveta/.test(d), 'abrir: lembra a gaveta, o lote da maquininha e o Pix');
    ok((await page.locator('#caixa-abertura-valor').evaluate((e) => e === document.activeElement)) === true, 'abrir: o foco no campo do troco');
    await page.fill('#caixa-abertura-valor', 'abc');
    await dialogoDeAbrir(page).locator('button:text-is("Abrir turno")').click();
    await page.waitForTimeout(400);
    ok(S.abrir.length === 0, 'abrir: o troco que não é valor não abre o turno');
    await page.fill('#caixa-abertura-valor', '363');
    await dialogoDeAbrir(page).locator('button:text-is("Abrir turno")').click();
    await dialogoDeAbrir(page).waitFor({ state: 'detached', timeout: 8000 });
    ok(S.abrir.length === 1 && S.abrir[0].valorAbertura === 363 && S.abrir[0].origem === 'pdv', `abrir: manda o troco conferido (${JSON.stringify(S.abrir)})`);
    ok(erros.length === 0, `abrir: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // o turno aberto: os recebimentos de outro dia; o Pix em branco pede "Fechar sem contar Pix"; o resultado por forma
  {
    const { ctx, page, erros, S } = await abrirFrente(1280, 900, false);
    const aviso = await page.locator('[data-recebidos-outro-dia]').innerText();
    ok(/^105 recebimentos de pedidos de dias anteriores — R\$\s?4\.765,49$/.test(aviso.trim()), `turno: os recebimentos de outro dia (${aviso})`);
    await contarComPixEmBranco(page);
    ok(S.fechar.length === 0, 'fechar: com o Pix em branco, nada vai ao servidor antes da escolha');
    const pergunta = await page.locator('[role="group"][aria-labelledby="caixa-sem-contar-titulo"]').innerText();
    ok(/Pix ficou em branco\./.test(pergunta) && /Em branco não é zero/.test(pergunta) && /Se não houve nada, digite 0\./.test(pergunta), `fechar: a pergunta (${umaLinha(pergunta, 240)})`);
    await page.locator('button:text-is("Fechar sem contar Pix")').click();
    await page.waitForSelector('[aria-label="Comparativo do fechamento por forma de pagamento"]', { timeout: 8000 });
    const corpo = S.fechar[0] ?? {};
    ok(
      corpo.valoresInformados?.dinheiro === 773.5 && corpo.valoresInformados?.cartao === 1079.5 && corpo.valoresInformados?.pix === null && JSON.stringify(corpo.fecharSemContar) === '["pix"]',
      `fechar: o branco vai como null com a escolha (${JSON.stringify(corpo).slice(0, 200)})`,
    );
    const pix = await page.locator('li[data-forma="pix"]').innerText();
    ok(/não conferido/.test(pix) && !/contado/.test(pix), `resultado: o Pix "não conferido", sem contado (${umaLinha(pix)})`);
    const cartao = await page.locator('li[data-forma="cartao"]').innerText();
    ok(/\+R\$\s?1\.007,00/.test(cartao), `resultado: a diferença do cartão (${umaLinha(cartao)})`);
    const tela = await page.locator('main').innerText().catch(() => '');
    const todo = `${tela}\n${await page.locator('body').innerText()}`;
    ok(/Ficou sem contar: Pix/.test(todo) && /105 recebimentos de pedidos de dias anteriores — R\$\s?4\.765,49: entraram neste turno\./.test(todo), 'resultado: o não conferido e os recebimentos de outro dia');
    await page.screenshot({ path: foto('1280-fechou-sem-contar.png') });
    ok(erros.length === 0, `fechar: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // cada largura: o diálogo de abrir, a pergunta "Fechar sem contar" e o resultado, cada um aberto, sem barra lateral
  for (const w of larguras) {
    const h = w < 700 ? 820 : 900;
    {
      const { ctx, page, erros } = await abrirFrente(w, h, true);
      await abrirDialogo(page);
      const m = await medir(page);
      ok(m.length === 0, `${w}: o diálogo de abrir sem barra lateral ${m.slice(0, 3).join(' | ')}`);
      const caixaDoDialogo = await dialogoDeAbrir(page).boundingBox();
      ok(!!caixaDoDialogo && caixaDoDialogo.x >= 0 && caixaDoDialogo.x + caixaDoDialogo.width <= w + 1, `${w}: o diálogo de abrir inteiro na largura`);
      if (w === 375 || w === 1440) await page.screenshot({ path: foto(`${w}-abrir-turno.png`) });
      ok(erros.length === 0, `${w}: abrir sem erro (${erros.join(' | ')})`);
      await ctx.close();
    }
    {
      const { ctx, page, erros } = await abrirFrente(w, h, false);
      await contarComPixEmBranco(page);
      const m1 = await medir(page);
      ok(m1.length === 0, `${w}: a pergunta "Fechar sem contar" sem barra lateral ${m1.slice(0, 3).join(' | ')}`);
      const botao = await page.locator('button:text-is("Fechar sem contar Pix")').boundingBox();
      ok(!!botao && botao.x >= 0 && botao.x + botao.width <= w + 1, `${w}: o botão "Fechar sem contar Pix" inteiro na largura`);
      if (w === 375 || w === 1440) await page.screenshot({ path: foto(`${w}-fechar-sem-contar.png`) });
      await page.locator('button:text-is("Fechar sem contar Pix")').click();
      await page.waitForSelector('[aria-label="Comparativo do fechamento por forma de pagamento"]', { timeout: 8000 });
      const m2 = await medir(page);
      ok(m2.length === 0, `${w}: o resultado por forma sem barra lateral ${m2.slice(0, 3).join(' | ')}`);
      // nenhum texto vazando da sua caixa (V45): cada linha do comparativo cabe
      const vaza = await page.$$eval('[aria-label="Comparativo do fechamento por forma de pagamento"] li *', (els) =>
        els.filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.textContent.trim().slice(0, 40)),
      );
      ok(vaza.length === 0, `${w}: nenhum texto do resultado vaza da caixa ${vaza.slice(0, 3).join(' | ')}`);
      if (w === 375 || w === 1440) await page.screenshot({ path: foto(`${w}-resultado-por-forma.png`) });
      ok(erros.length === 0, `${w}: fechar sem erro (${erros.join(' | ')})`);
      await ctx.close();
    }
  }

  // ── REVISÃO DA FRENTE (22/12/2026): o "Este pedido é de DD/MM" pela régua do SERVIDOR — o dia no fuso da loja do pedido (sem
  //    loja, a do turno), nunca sempre o de São Paulo. A loja de Manaus: o pedido das 23:30 de 21/12 (00:30 de 22/12 em São
  //    Paulo) cobrado no turno aberto às 08:00 de 22/12 conta como de outro dia no caixa e no papel; a tela tem de avisar. ──
  const PEDIDO_MANAUS = {
    id: 'ped-mao', numero: 55, displayId: '#55', canal: 'cardapio', grupoCanal: 'regem', tipo: 'retirada', retiradaTipo: 'retirada',
    status: 'pronto', pago: false, total: 30, criadoEm: '2026-12-22T03:30:00.000Z', unidadeId: 'loja-mao', clienteNome: 'Cliente de teste', itens: [],
  };
  async function abrirCobranca(fusos) {
    const ctx = await nav.newContext({ viewport: { width: 1280, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), TOKEN);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p === '/financeiro/caixa')
        return responder(route, { ...caixa(3), abertaEm: '2026-12-22T12:00:00.000Z', unidadeId: 'loja-mao', formasParaContar: FORMAS, recebidosOutroDia: { pedidos: 0, valor: 0 } });
      if (p === '/delivery/retirada') return responder(route, { pedidos: [PEDIDO_MANAUS], origensEmUso: { regem: true }, ...(fusos ? { fusosDasLojas: fusos } : {}) });
      if (p === '/financeiro/formas-pagamento') return responder(route, []);
      if (p === '/financeiro/caixa/pendencias') return responder(route, { total: 0, pedidos: [] });
      return responder(route, {});
    });
    await page.goto(base + '/pdv/retirada');
    await page.waitForSelector('text=Turno 03', { timeout: 20000 });
    await page.locator('button:text-is("Cobrar e entregar")').first().click();
    await page.waitForSelector('text=Cobrar retirada #55', { timeout: 8000 });
    return { ctx, page, erros };
  }
  {
    const { ctx, page, erros } = await abrirCobranca({ 'loja-mao': 'America/Manaus' });
    const aviso = page.locator('[data-pedido-de-outro-dia]');
    const texto = (await aviso.count()) ? await aviso.innerText() : '';
    ok(
      /Este pedido é de 21\/12/.test(texto) && /turno aberto em 22\/12/.test(texto),
      `Manaus: o pedido das 23:30 de 21/12 avisa antes de cobrar, como o caixa e o papel contam (${umaLinha(texto) || 'sem aviso'})`,
    );
    await page.screenshot({ path: foto('1280-cobrar-outro-dia-manaus.png') });
    ok(erros.length === 0, `Manaus: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    // O servidor da loja antes do `.zip` não manda o fuso: a tela fica com o de São Paulo (22/12 nos dois) e não avisa.
    const { ctx, page, erros } = await abrirCobranca(null);
    ok((await page.locator('[data-pedido-de-outro-dia]').count()) === 0, 'sem o fuso das lojas: o dia pelo fuso da operação (sem aviso)');
    ok(erros.length === 0, `sem o fuso: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── A SENHA DE QUEM LIBERA NO SUPRIMENTO (pedido do dono, 23/12/2026: "pedidos de sangria e suprimentos não tinha onde colocar
  //    a senha, feitos pelos perfis de execução"). O operador Execução sem o caixa livre: o turno diz que o suprimento pede a
  //    senha e o diálogo mostra o campo antes de confirmar; a senha vai no pedido. O servidor da loja antes do `.zip` (sem
  //    `pedeSenha`): o campo aparece quando ele recusa pedindo a senha. Com o caixa livre: nenhum campo e nenhuma senha. ──
  const TOKEN_EXECUCAO = tokenFalso({ cat: 'execucao', perfil: 'execucao', perm: { delivery: { ver: true }, pedidos: { ver: true }, pdv: true } });
  async function abrirMovimento(w, pedeSenha, recusaSemSenha) {
    const S = { mov: [] };
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), TOKEN_EXECUCAO);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p === '/financeiro/caixa')
        return responder(route, { ...caixa(3), formasParaContar: FORMAS, recebidosOutroDia: { pedidos: 0, valor: 0 }, ...(pedeSenha === undefined ? {} : { pedeSenha }) });
      if (p === '/financeiro/caixa/movimentar') {
        const corpo = JSON.parse(route.request().postData() || '{}');
        S.mov.push(corpo);
        if (recusaSemSenha && !corpo.senhaAutorizacao) return responder(route, { statusCode: 400, message: 'Informe a senha de autorização.' }, 400);
        return responder(route, { ok: true, comprovante: { enfileirados: 1, aviso: null } });
      }
      if (p === '/financeiro/caixa/pendencias') return responder(route, { total: 0, pedidos: [] });
      if (p === '/delivery/retirada') return responder(route, { pedidos: [], origensEmUso: {} });
      if (p === '/financeiro/formas-pagamento') return responder(route, []);
      return responder(route, {});
    });
    await page.goto(base + '/pdv/retirada');
    await page.waitForSelector('text=Turno 03', { timeout: 20000 });
    await page.locator('button:text-is("Suprimento")').first().click();
    await page.locator('#caixa-mov-valor').waitFor({ timeout: 8000 });
    await page.fill('#caixa-mov-valor', '30');
    return { ctx, page, erros, S };
  }
  const campoDaSenha = (page) => page.locator('label[for="caixa-mov-senha"]');
  const confirmar = (page) => page.locator('button:text-is("Confirmar")').last().click();
  {
    const { ctx, page, erros, S } = await abrirMovimento(1280, { sangria: true, suprimento: true }, true);
    ok((await campoDaSenha(page).count()) === 1 && /Senha de quem libera \(presidente, gerente ou supervisão\)/.test(await campoDaSenha(page).innerText()), 'Execução sem o caixa livre: o suprimento mostra "Senha de quem libera" antes de confirmar');
    await page.fill('#caixa-mov-senha', 'senha-do-gerente');
    await page.screenshot({ path: foto('1280-suprimento-com-senha.png') });
    await confirmar(page);
    await page.waitForSelector('text=Suprimento registrado.', { timeout: 8000 });
    ok(S.mov.length === 1 && S.mov[0].tipo === 'suprimento' && S.mov[0].senhaAutorizacao === 'senha-do-gerente', `a senha vai no suprimento (${JSON.stringify(S.mov.map((m) => ({ tipo: m.tipo, senha: !!m.senhaAutorizacao })))})`);
    ok(erros.length === 0, `suprimento com senha: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    // O servidor da loja antes do `.zip` não manda `pedeSenha`: sem a chave da sangria no login, o suprimento abre sem o campo;
    // a recusa que pede a senha mostra o campo e o segundo envio leva a senha.
    const { ctx, page, erros, S } = await abrirMovimento(1280, undefined, true);
    ok((await campoDaSenha(page).count()) === 0, 'servidor antigo: o suprimento abre sem o campo (a regra do login)');
    await confirmar(page);
    await campoDaSenha(page).waitFor({ timeout: 8000 });
    ok(S.mov.length === 1 && !S.mov[0].senhaAutorizacao, 'servidor antigo: a recusa "Informe a senha de autorização." mostra o campo da senha');
    await page.fill('#caixa-mov-senha', 'senha-da-supervisao');
    await confirmar(page);
    await page.waitForSelector('text=Suprimento registrado.', { timeout: 8000 });
    ok(S.mov.length === 2 && S.mov[1].senhaAutorizacao === 'senha-da-supervisao', 'servidor antigo: o segundo envio leva a senha');
    ok(erros.length === 0, `servidor antigo: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros, S } = await abrirMovimento(1280, { sangria: false, suprimento: false }, false);
    ok((await campoDaSenha(page).count()) === 0, 'com o caixa livre: o suprimento não mostra o campo da senha');
    await confirmar(page);
    await page.waitForSelector('text=Suprimento registrado.', { timeout: 8000 });
    ok(S.mov.length === 1 && !('senhaAutorizacao' in S.mov[0]), 'com o caixa livre: nenhuma senha no pedido');
    ok(erros.length === 0, `caixa livre: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  for (const w of [320, 375]) {
    const { ctx, page, erros } = await abrirMovimento(w, { sangria: true, suprimento: true }, false);
    await campoDaSenha(page).waitFor({ timeout: 8000 });
    const m = await medir(page);
    ok(m.length === 0, `${w}: o diálogo do suprimento com a senha sem barra lateral ${m.slice(0, 3).join(' | ')}`);
    if (w === 375) await page.screenshot({ path: foto('375-suprimento-com-senha.png') });
    ok(erros.length === 0, `${w}: suprimento com senha sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── REVISÃO DA FRENTE (22/12/2026): Relatórios › Turnos — o "Esperado" ao lado do contado é o das formas CONTADAS (na mesma
  //    linha, Contado − Esperado = Diferença) e o das formas sem contar sai à parte. O caso da loja-piloto: 1.478 / 1.853 / +375,
  //    e "sem contar: R$ 574,00" (antes a linha dizia 2.052 / 1.853 / +375 e quem somava achava −199). ──
  const TURNO_PILOTO = {
    id: 'cx-piloto', turnoNumero: 4, origem: 'pdv', operador: 'Operador de teste', abertaEm: '2026-12-21T22:00:00.000Z', fechadaEm: '2026-12-22T06:24:00.000Z',
    valorAbertura: 363, valorEsperado: 1405.5, valorInformado: 773.5, diferenca: -632, obs: null,
    esperadoPorForma: { cartao: 72.5, dinheiro: 1405.5, pix: 574 },
    valoresInformados: { cartao: 1079.5, dinheiro: 773.5, pix: null },
    diferencaPorForma: { cartao: 1007, dinheiro: -632, pix: null },
  };
  for (const w of [1280, 375]) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), TOKEN);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p === '/financeiro/caixa/fechamentos') return responder(route, [TURNO_PILOTO]);
      return responder(route, {});
    });
    await page.goto(base + '/caixa/fechamentos');
    await page.waitForSelector('text=Turno 04', { timeout: 20000 });
    const tela = umaLinha(await page.locator('main').innerText(), 2000);
    ok(
      /R\$\s?1\.478,00/.test(tela) && /sem contar: R\$\s?574,00/.test(tela) && /R\$\s?1\.853,00/.test(tela) && /\+R\$\s?375,00/.test(tela) && !/R\$\s?2\.052,00/.test(tela),
      `${w}: Turnos — esperado das contadas, contado e diferença fecham na linha, e o sem contar à parte (${tela.slice(0, 260)})`,
    );
    const m = await medir(page);
    ok(m.length === 0, `${w}: Turnos sem barra lateral ${m.slice(0, 3).join(' | ')}`);
    await page.screenshot({ path: foto(`${w}-turnos-esperado-das-contadas.png`) });
    ok(erros.length === 0, `${w}: Turnos sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
}
