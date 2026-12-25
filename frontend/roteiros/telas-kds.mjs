// Roteiro de tela de "Telas de KDS" (Configurações › Produção & KDS; pedido do dono, 02/12/2026; mig 547): como cada KDS
// cadastrado abre. A API simulada. Confere quem vê a parte (presidente; gerente só com a permissão "Como cada KDS abre"), a
// lista (contagem, situações, busca, tipo, loja, o resumo de cada um), a gaveta (só as opções do tipo do KDS, o aviso do
// filtro que esconde, o corpo que vai ao servidor — tudo na 1ª vez, só o que mudou depois), "Deixar o aparelho escolher"
// com confirmação, a recusa do servidor na gaveta e, em cada largura, a lista, a gaveta e o diálogo abertos: sem barra
// lateral, sem corte, nada esmagado e toque ≥ 44 px na gaveta (pedido do dono: "uma gaveta boa, sem comprimir").
// E os "Códigos do teclado" nos Ajustes do KDS (dono, 20/12/2026; mig 599): quem vê, o 5555 de fábrica, o erro em cada campo,
// só o que mudou vai ao servidor e a recusa aparece.
import { comALojaEscolhida, focoChega, responder, tokenFalso, umaLinha } from './comum.mjs';

const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', perm: { producao_kds: true } });
const GERENTE_SEM = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: { producao_kds: true } });
const GERENTE_COM = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: { producao_kds: true, kds_abertura: true } });

const CONFIG_FRITA = {
  canal: 'todos', filtroDelivery: 'todos', filtroBalcao: 'todos', etapa: 'todos', ver: 'item', itensIguais: 'somados',
  resumo: 'aberto', letra: '125', tema: 'claro', uso: 'toque', som: 'ligado', em: '2026-12-02T21:30:00.000Z', por: 'Rodrigo',
};
function telasIniciais() {
  return [
    { id: 'frita', nome: 'Fritadeira', escopo: 'producao', unidadeId: 'u1', abertura: CONFIG_FRITA },
    { id: 'frita2', nome: 'Fritadeira 2', escopo: 'producao', unidadeId: 'u1', abertura: null },
    { id: 'desp', nome: 'Despacho do balcão com nome bem comprido', escopo: 'despacho', unidadeId: 'u2', abertura: null },
  ];
}

// Barra lateral e corte na página toda; toque e texto esmagado só na gaveta e no diálogo (a ação da linha da lista é a do
// componente comum de todas as listas).
const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) {
        // A faixa de partes desliza SEM barra abaixo de 640 px (decisão de 07/10/2026; a mesma régua dos outros roteiros).
        const semBarra = el.offsetHeight === el.clientHeight + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
        if (el.classList.contains('faixa-abas') && window.innerWidth < 640 && semBarra) continue;
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
      }
      if (el.clientWidth > 1 && cs.overflowX === 'hidden' && el.scrollWidth > el.clientWidth + 1 && el.textContent.trim() && !el.closest('nav,aside'))
        achados.push(`corta ${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 30)}"`);
    }
    for (const d of document.querySelectorAll('[role="dialog"], [role="alertdialog"]')) {
      const caixa = d.getBoundingClientRect();
      if (caixa.right > window.innerWidth + 1 || caixa.left < -1) achados.push(`diálogo fora da janela (${Math.round(caixa.left)}–${Math.round(caixa.right)})`);
      for (const b of d.querySelectorAll('button, input[type="radio"]')) {
        const alvo = b.type === 'radio' && b.closest('label') ? b.closest('label') : b;
        const r = alvo.getBoundingClientRect();
        if (!r.width) continue;
        if (r.height < 43.5) achados.push(`toque ${Math.round(r.height)}px "${(alvo.textContent || b.getAttribute('aria-label') || '').trim().slice(0, 25)}"`);
        if (r.right > caixa.right + 1) achados.push(`fora da gaveta "${(alvo.textContent || '').trim().slice(0, 25)}"`);
      }
      // Texto esmagado: rótulo ou parágrafo estreito que quebra em 3 linhas ou mais (quase uma palavra por linha). Texto
      // curto na largura natural dele ("Filtrar delivery", 95 px numa linha) não é esmagado.
      for (const t of d.querySelectorAll('legend, p, label span, h3')) {
        const r = t.getBoundingClientRect();
        const linha = parseFloat(getComputedStyle(t).lineHeight) || 20;
        if (r.width && r.width < 160 && r.height / linha >= 2.5) achados.push(`esmagado ${Math.round(r.width)}px, ${Math.round(r.height / linha)} linhas "${t.textContent.trim().slice(0, 25)}"`);
      }
    }
    return achados;
  });

export default async function roteiroTelasKds({ nav, base, ok, foto, larguras }) {
  const CODIGOS = { dividir: '5555', porItem: '', somar: '', resumo: '', som: '7777', escuro: '' };
  const S = { telas: telasIniciais(), salvos: [], recusar: null, codigos: { ...CODIGOS }, codigosPut: [], codigosGet: 0, recusarCodigos: null };
  async function abrir(w, h, token = PRESIDENTE) {
    S.telas = telasIniciais();
    S.salvos = [];
    S.recusar = null;
    Object.assign(S, { codigos: { ...CODIGOS }, codigosPut: [], codigosGet: 0, recusarCodigos: null });
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    if (token === PRESIDENTE) await comALojaEscolhida(ctx);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      if (p === '/producao/kds/telas') return responder(route, S.telas);
      const m = p.match(/^\/producao\/kds\/([^/]+)\/abertura$/);
      if (m && req.method() === 'PUT') {
        const corpo = JSON.parse(req.postData() || '{}');
        S.salvos.push({ id: m[1], corpo });
        if (S.recusar) return responder(route, { statusCode: 400, message: S.recusar }, 400);
        const t = S.telas.find((x) => x.id === m[1]);
        const nova = corpo.abertura === null ? null : { ...(t?.abertura ?? {}), ...corpo.abertura, em: '2026-12-02T22:00:00.000Z', por: 'Rodrigo' };
        S.telas = S.telas.map((x) => (x.id === m[1] ? { ...x, abertura: nova } : x));
        return responder(route, { id: m[1], abertura: nova, mudou: true });
      }
      if (p === '/producao/kds/codigos') {
        if (req.method() !== 'PUT') {
          S.codigosGet++;
          return responder(route, { codigos: S.codigos });
        }
        const corpo = JSON.parse(req.postData() || '{}');
        S.codigosPut.push(corpo);
        if (S.recusarCodigos) return responder(route, { statusCode: 400, message: S.recusarCodigos }, 400);
        S.codigos = { ...S.codigos, ...corpo.codigos };
        return responder(route, { codigos: S.codigos, mudou: true });
      }
      if (p === '/unidades') return responder(route, [{ id: 'u1', nome: 'Centro' }, { id: 'u2', nome: 'Bairro Novo' }]);
      if (p === '/setores') return responder(route, [{ id: 's1', nome: 'Cozinha' }]);
      if (p === '/equipamento') return responder(route, []);
      if (p === '/producao/cores') return responder(route, { verdeAteMin: 5, amareloAteMin: 10, usaPreparo: true, usaEntregue: true });
      if (p === '/producao/senha/config') return responder(route, { periodo: 'diario' });
      if (p === '/delivery/config') return responder(route, { adiarProducaoAteKds: false });
      if (/^\/producao\/setores\/[^/]+\/destinos$/.test(p)) return responder(route, []);
      return responder(route, {});
    });
    await page.goto(base + '/producao-config');
    await page.waitForSelector('text=Ajustes do KDS', { timeout: 25000 });
    return { ctx, page, erros };
  }
  const parteTelas = (page) => page.locator('main button:has-text("Telas de KDS")');
  async function abrirParte(page) {
    await parteTelas(page).first().click();
    await page.waitForSelector('#telas-kds-titulo', { timeout: 8000 });
  }
  const gaveta = (page) => page.locator('[role="dialog"]').last();

  // ── quem vê a parte ──
  {
    const { ctx, page } = await abrir(1280, 900, GERENTE_SEM);
    await page.waitForTimeout(300);
    ok((await parteTelas(page).count()) === 0, 'gerente SEM a permissão "Como cada KDS abre": a parte "Telas de KDS" não aparece');
    ok((await page.locator('text=Códigos do teclado').count()) === 0 && S.codigosGet === 0, 'gerente SEM a permissão: os códigos do teclado não aparecem nem são pedidos');
    await ctx.close();
  }
  {
    const { ctx, page } = await abrir(1280, 900, GERENTE_COM);
    await page.waitForSelector('main button:has-text("Telas de KDS")', { timeout: 8000 });
    ok((await parteTelas(page).count()) > 0, 'gerente COM a permissão: a parte aparece');
    await page.waitForSelector('#kds-codigo_dividir');
    ok(true, 'gerente COM a permissão: os códigos do teclado aparecem');
    await ctx.close();
  }

  // ── os códigos do teclado (Ajustes do KDS) ──
  {
    const { ctx, page, erros } = await abrir(1280, 900);
    const campo = (c) => page.locator(`#kds-codigo_${c}`);
    const salvar = page.locator('button:has-text("Salvar alterações")');
    await campo('dividir').waitFor();
    ok((await campo('dividir').inputValue()) === '5555' && (await campo('som').inputValue()) === '7777' && (await campo('porItem').inputValue()) === '', 'os códigos de agora, com o 5555 de dividir a tela');
    const grupo = umaLinha(await page.locator('main').innerText(), 6000);
    ok(/Códigos do teclado/.test(grupo) && /aperte Enter para ligar a configuração; digite de novo para desligar/.test(grupo), 'o grupo explica como usar');
    for (const r of ['Dividir a tela em pares e ímpares', 'Mostrar por item', 'Somar os itens iguais', 'Resumo de itens', 'Som dos avisos', 'Tema escuro'])
      ok((await page.locator(`main label:text-is("${r}")`).count()) === 1, `o código de "${r}"`);
    ok((await salvar.count()) === 0, 'sem alteração, sem a barra de salvar');
    // o que não é número nem entra; curto e repetido dizem o motivo no campo e desligam o "Salvar"
    await campo('dividir').fill('');
    await campo('dividir').pressSequentially('1a2');
    ok((await campo('dividir').inputValue()) === '12', 'letra não entra no campo');
    ok(/Use de 4 a 6 números/.test(await page.locator('#kds-codigo_dividir-erro').innerText()) && (await salvar.isDisabled()), 'curto demais: o motivo no campo e "Salvar" desligado');
    await campo('dividir').fill('4321');
    ok((await page.locator('#kds-codigo_dividir-erro').count()) === 0 && (await salvar.isEnabled()), 'com 4 números, pode salvar');
    await campo('escuro').fill('4321');
    ok(/já está em "Dividir a tela em pares e ímpares"/.test(await page.locator('#kds-codigo_escuro-erro').innerText()) && (await salvar.isDisabled()), 'repetido: diz onde já está');
    await campo('escuro').fill('');
    await page.locator('#kds-codigo_dividir').scrollIntoViewIfNeeded();
    await page.screenshot({ path: foto('1280-codigos.png') });
    // a recusa do servidor aparece e a mudança continua pendente
    S.recusarCodigos = 'O código 4321 está em dois lugares.';
    await salvar.click();
    await page.waitForSelector('text=O código 4321 está em dois lugares.');
    ok((await campo('dividir').inputValue()) === '4321' && (await salvar.isEnabled()), 'recusado: o motivo aparece e o que foi digitado fica');
    S.recusarCodigos = null;
    S.codigos = { ...S.codigos, resumo: '8888' }; // outra pessoa mudou outro código enquanto isso
    await salvar.click();
    // Espera o que só existe depois da resposta: o botão some também no "Salvando…" (ERR-1843).
    await page.waitForFunction(() => document.querySelector('#kds-codigo_resumo')?.value === '8888', null, { timeout: 8000 }).catch(() => {});
    ok((await salvar.count()) === 0, 'salvo: a barra de salvar sai');
    ok(JSON.stringify(S.codigosPut.at(-1)) === JSON.stringify({ codigos: { dividir: '4321' } }), `só o que mudou vai ao servidor (${JSON.stringify(S.codigosPut.at(-1))})`);
    ok((await campo('dividir').inputValue()) === '4321' && (await campo('resumo').inputValue()) === '8888', 'a tela fica com o conjunto que o servidor devolveu');
    const m = await medir(page);
    ok(m.length === 0, `1280 códigos: ${m.slice(0, 3).join(' | ')}`);
    ok(erros.length === 0, `sem erro na página (códigos): ${erros.join(' | ')}`);
    await ctx.close();
  }

  let { ctx, page, erros } = await abrir(1280, 900);
  await abrirParte(page);
  let t = await page.locator('main').innerText();
  ok(/Telas de KDS/.test(t) && /3 KDS/.test(t), `a lista com a contagem (${umaLinha(t.match(/Telas de KDS[\s\S]{0,40}/)?.[0])})`);
  ok(/Configuradas\s*1/.test(t) && /O aparelho escolhe\s*2/.test(t), 'as duas situações com a quantidade');
  ok(/Tudo · Por item · 125% · Claro/.test(t) && /Rodrigo, 02\/12, 18:30/.test(t), 'a Fritadeira: o resumo e quem configurou, na hora da loja');
  ok(/Preparo · Centro/.test(t) && /Despacho · Bairro Novo/.test(t), 'o tipo e a loja de cada KDS (mais de uma loja)');
  await page.screenshot({ path: foto('1280-lista.png'), fullPage: true });
  // filtros
  await page.getByLabel('Tipo de tela').selectOption('Despacho');
  ok(/1 de 3 KDS/.test(await page.locator('main').innerText()), 'filtro de tipo: só o despacho');
  await page.getByLabel('Tipo de tela').selectOption('');
  await page.fill('#telas-kds-busca', 'fritadeira 2');
  ok(/1 de 3 KDS/.test(await page.locator('main').innerText()), 'a busca pelo nome');
  await page.fill('#telas-kds-busca', '');

  // ── a primeira configuração (Fritadeira 2): nada marcado; manda SÓ o que a pessoa escolheu (ERR-1301) ──
  await page.click('button[aria-label="Configurar: Fritadeira 2"]');
  await page.waitForSelector('text=Como o KDS Fritadeira 2 abre');
  let g = await gaveta(page).innerText();
  ok(/O que entra na tela/.test(g) && /Como mostra os pedidos/.test(g) && /Aparência e uso/.test(g), 'a gaveta em três blocos');
  ok(/Ainda não configurado/.test(g) && /Hoje cada aparelho que abre este KDS usa o que foi escolhido nele/.test(g), 'sem configuração: diz que o aparelho escolhe');
  for (const r of ['Canal', 'Filtrar delivery', 'Filtrar balcão / salão', 'Etapa', 'Como mostra', 'Itens iguais', 'Resumo de itens', 'Dividir a tela', 'Tamanho da letra', 'Tema', 'Forma de uso', 'Som dos avisos'])
    ok((await gaveta(page).locator(`legend:text-is("${r}")`).count()) === 1, `preparo: a opção "${r}"`);
  ok((await gaveta(page).locator('input[type="radio"]:checked').count()) === 0, 'nenhuma opção marcada: o padrão da tela NÃO entra sozinho');
  ok((g.match(/Sem escolha aqui: cada aparelho usa o que estiver nele\./g) ?? []).length === 12, 'cada opção sem marca diz que o aparelho escolhe');
  ok(/Abre assim: como cada aparelho escolher/.test(g), `o resumo sem escolha (${umaLinha(g.match(/Abre assim:[^\n]*/)?.[0])})`);
  ok(!/Com estes filtros a tela não mostra/.test(g) && !/Este KDS recebe/.test(g), 'sem canal escolhido, nenhum aviso de canal nem de filtro');
  ok(await gaveta(page).locator('button:has-text("Salvar como este KDS abre")').isDisabled(), 'sem escolha, "Salvar" desligado');
  // escolher "balcão, só totem, por pedido, 150%"
  await gaveta(page).locator('label:has-text("Balcão / Salão")').first().click();
  g = await gaveta(page).innerText();
  ok(
    /Este KDS recebe só os pedidos do balcão, do salão, do totem e da retirada/.test(g) && /O canal decide para onde o pedido vai/.test(g) &&
      /Direcionamento do catálogo/.test(g) && !/Com estes filtros a tela não mostra/.test(g),
    'o aviso: o canal decide o que o KDS recebe (e nenhum filtro esconde nada ainda)',
  );
  await gaveta(page).locator('label:has-text("Totens")').click();
  await gaveta(page).locator('label:has-text("Por pedido")').click();
  await gaveta(page).locator('label:has-text("150%")').click();
  g = await gaveta(page).innerText();
  ok(/o balcão e o salão fora de "Totens"/.test(g) && /Estes filtros escondem/.test(g), 'o aviso diz o que o filtro de Totens esconde, e que ele só esconde');
  ok(/4 alterações ainda não salvas/.test(g), 'conta só as quatro escolhidas');
  ok(
    /Abre assim: Balcão \/ Salão · Balcão: Totens · Por pedido · 150% · o resto, como cada aparelho escolher/.test(g),
    `o resumo "Abre assim" (${umaLinha(g.match(/Abre assim:[^\n]*/)?.[0])})`,
  );
  const a1280 = await medir(page);
  ok(a1280.length === 0, `1280 gaveta: ${a1280.slice(0, 4).join(' | ')}`);
  await page.screenshot({ path: foto('1280-gaveta.png') });
  await gaveta(page).locator('button:has-text("Salvar como este KDS abre")').click();
  await page.waitForSelector('text=Como o KDS Fritadeira 2 abre', { state: 'detached' });
  const c1 = S.salvos.at(-1);
  const ordenado = (o) => JSON.stringify(Object.fromEntries(Object.entries(o ?? {}).sort(([x], [y]) => x.localeCompare(y))));
  ok(
    c1?.id === 'frita2' && ordenado(c1.corpo.abertura) === ordenado({ canal: 'balcao', filtroBalcao: 'totem', ver: 'pedido', letra: '150' }),
    `a 1ª vez manda só as quatro escolhidas (${JSON.stringify(c1?.corpo)})`,
  );
  t = await page.locator('main').innerText();
  ok(/Configuradas\s*2/.test(t) && /Balcão: Totens/.test(t), 'a lista mostra a configuração nova');

  // ── mudar uma opção: manda só ela ──
  await page.click('button[aria-label="Configurar: Fritadeira"]');
  await page.waitForSelector('text=Como o KDS Fritadeira abre');
  g = await gaveta(page).innerText();
  ok(/Configurado por Rodrigo em 02\/12, 18:30/.test(g) && /Sem alterações/.test(g), 'configurada: quem e quando; nada a salvar');
  ok(await gaveta(page).locator('button:has-text("Salvar como este KDS abre")').isDisabled(), 'sem alteração, "Salvar" desligado');
  await gaveta(page).locator('label:has-text("Escuro")').click();
  ok(/1 alteração ainda não salva/.test(await gaveta(page).innerText()), 'conta a alteração ainda não salva');
  await gaveta(page).locator('button:has-text("Salvar como este KDS abre")').click();
  await page.waitForSelector('text=Como o KDS Fritadeira abre', { state: 'detached' });
  ok(JSON.stringify(S.salvos.at(-1)?.corpo) === JSON.stringify({ abertura: { tema: 'escuro' } }), `depois, só o que mudou (${JSON.stringify(S.salvos.at(-1)?.corpo)})`);

  // ── o despacho: só as opções dele ──
  await page.click('button[aria-label="Configurar: Despacho do balcão com nome bem comprido"]');
  await page.waitForSelector('text=Como o KDS Despacho do balcão com nome bem comprido abre');
  for (const r of ['Etapa', 'Como mostra', 'Itens iguais', 'Resumo de itens'])
    ok((await gaveta(page).locator(`legend:text-is("${r}")`).count()) === 0, `despacho: sem "${r}"`);
  ok(
    (await gaveta(page).locator('section[aria-label="Como mostra os pedidos"] legend').allInnerTexts()).join('|') === 'Dividir a tela',
    'despacho: o bloco "Como mostra os pedidos" só com "Dividir a tela"',
  );
  // a recusa do servidor fica na gaveta
  await gaveta(page).locator('label:has-text("Escuro")').click();
  S.recusar = 'A opção "Como mostra" não vale para o KDS de despacho.';
  await gaveta(page).locator('button:has-text("Salvar como este KDS abre")').click();
  await page.waitForSelector('text=não vale para o KDS de despacho');
  ok(/Como o KDS Despacho/.test(await gaveta(page).innerText()), 'a recusa do servidor aparece na gaveta, que continua aberta');
  S.recusar = null;
  await page.keyboard.press('Escape');
  await page.waitForSelector('text=Como o KDS Despacho do balcão com nome bem comprido abre', { state: 'detached' });

  // ── deixar o aparelho escolher ──
  await page.click('button[aria-label="Configurar: Fritadeira"]');
  await page.waitForSelector('text=Como o KDS Fritadeira abre');
  await gaveta(page).locator('button:has-text("Deixar o aparelho escolher")').click();
  await page.waitForSelector('[role="alertdialog"]');
  const dl = await page.locator('[role="alertdialog"]').innerText();
  ok(/Deixar o aparelho escolher\?/.test(dl) && /sem a senha do gerente/.test(dl), `o diálogo diz o que acontece (${umaLinha(dl, 120)})`);
  ok(await focoChega(page, () => document.activeElement?.textContent?.includes('Não, manter')), 'o foco vai para "Não, manter"');
  const mDialogo = await medir(page);
  ok(mDialogo.length === 0, `1280 diálogo: ${mDialogo.slice(0, 3).join(' | ')}`);
  // Esc fecha só o diálogo (a gaveta fica — ERR-275)
  await page.keyboard.press('Escape');
  ok((await page.locator('[role="alertdialog"]').count()) === 0 && (await page.locator('text=Como o KDS Fritadeira abre').count()) === 1, 'Esc fecha só o diálogo; a gaveta fica');
  await gaveta(page).locator('button:has-text("Deixar o aparelho escolher")').click();
  await page.locator('[role="alertdialog"] button:has-text("Sim, deixar o aparelho escolher")').click();
  await page.waitForSelector('text=Como o KDS Fritadeira abre', { state: 'detached' });
  ok(JSON.stringify(S.salvos.at(-1)?.corpo) === JSON.stringify({ abertura: null }), 'manda abertura nula');
  ok(/Configuradas\s*1/.test(await page.locator('main').innerText()), 'a lista: a Fritadeira volta ao aparelho');
  ok(erros.length === 0, `sem erro na página (${erros.join(' | ')})`);
  await ctx.close();

  // ── cada largura: a lista, a gaveta (preparo, com o aviso) e o diálogo ──
  for (const w of larguras) {
    ({ ctx, page, erros } = await abrir(w, w < 700 ? 820 : 900));
    // os Ajustes com os códigos do teclado e um erro no campo, antes da parte das telas
    await page.locator('#kds-codigo_dividir').fill('12');
    const ajustes = await medir(page);
    if ([375, 768].includes(w)) {
      await page.locator('#kds-codigo_dividir').scrollIntoViewIfNeeded();
      await page.screenshot({ path: foto(`${w}-codigos.png`) });
    }
    ok(ajustes.length === 0, `${w}: ajustes com os códigos sem barra lateral nem corte ${ajustes.slice(0, 4).join(' | ')}`);
    await page.locator('#kds-codigo_dividir').fill('5555');
    await abrirParte(page);
    const a = await medir(page);
    await page.click('button[aria-label="Configurar: Fritadeira"]');
    await page.waitForSelector('text=Como o KDS Fritadeira abre');
    await gaveta(page).locator('label:has-text("Balcão / Salão")').first().click(); // liga o aviso do filtro
    const b = await medir(page);
    if ([320, 375, 768, 1920].includes(w)) {
      await page.screenshot({ path: foto(`${w}-gaveta.png`) });
      // a gaveta rolada até o fim (o resumo e os botões)
      await gaveta(page).locator('text=Abre assim:').scrollIntoViewIfNeeded();
      await page.screenshot({ path: foto(`${w}-gaveta-fim.png`) });
    }
    await gaveta(page).locator('button:has-text("Deixar o aparelho escolher")').click();
    await page.waitForSelector('[role="alertdialog"]');
    const c = await medir(page);
    const todos = [...a, ...b, ...c];
    ok(todos.length === 0, `${w}: lista, gaveta e diálogo sem barra lateral, corte, esmagado ou toque pequeno ${todos.slice(0, 4).join(' | ')}`);
    ok(erros.length === 0, `${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
}
