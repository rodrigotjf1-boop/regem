// ROTEIRO — Console › Vigia de código (G2; protótipo mockups/regem-vigia-de-codigo.html, aprovado pelo dono em 09/12/2026 com as
// recomendadas, VG-1 a VG-10). Com a API simulada:
//  • a aba é da Diretoria e do Técnico (VG-1); o selo da aba conta o que pede atenção; o Técnico não lê nem troca a chave (VG-3);
//  • em 16 larguras: a faixa "entregando", os achados (tabela no largo, cartões no estreito), a gaveta do achado com a prova
//    comprida, as voltas com a gaveta do relatório e a chave com o diálogo de troca e a chave nova — nenhuma barra para o lado e
//    nenhum texto esmagado (V45);
//  • a decisão "Não se aplica": o motivo de 10 letras libera o botão e o POST leva a situação vista (VG-7);
//  • a troca da chave manda o id da atual e a nova aparece uma vez (VG-3);
//  • as voltas em páginas ("Ver mais voltas");
//  • a fila de achados do hub (mig 597): o atalho, a lista só de leitura e a gaveta sem decidir, nas 16 larguras; antes de a
//    lista ir, a tela diz por que e ainda decide;
//  • os estados: sem volta há mais de 4 h (VG-4), nunca entregou, sem a migration, o erro com "Tentar de novo".
import { responder, tokenFalso, umaLinha } from './comum.mjs';

const DIRETORIA = tokenFalso({ escopo: 'distribuicao', perfil: 'diretoria', nome: 'Rodrigo' });
const TECNICO = tokenFalso({ escopo: 'distribuicao', perfil: 'tecnico', nome: 'Técnica' });

const agora = Date.now();
const haH = (h) => new Date(agora - h * 3_600_000).toISOString();

const VOLTA = (o = {}) => ({
  id: 'v1',
  tipo: 'curta',
  iniciadaEm: haH(1),
  recebidaEm: haH(0.9),
  semCommits: false,
  commits: [
    { sha: '5de9a416', titulo: 'fix(aud-edge4): auditoria do Edge R3 — PDF 6062b7b7 (#1702)' },
    { sha: '9ac654d4', titulo: 'feat(totem): a foto e a venda das opções no catálogo do GoGeM (#1701)' },
  ],
  testes: { suites: 14, verdes: 1312, falhas: 1 },
  achadosNovos: 1,
  achadosRepetidos: 1,
  achadosVoltaram: 0,
  falhas: 1,
  email: 'enviado',
  ...o,
});
const ESTADO = (o = {}) => ({
  semMigration: false,
  situacao: 'entregando',
  temChave: true,
  semVoltaDesde: null,
  semVoltaAvisadoEm: null,
  semVoltaEmail: null,
  ultimaVolta: VOLTA(),
  proximaPrevista: new Date(agora + 2 * 3_600_000).toISOString(),
  contagens: { atencao: 2, tarefa: 1, corrigido: 1, nao_se_aplica: 1, todos: 5 },
  ...o,
});
const ACHADO = (o = {}) => ({
  id: 'a1',
  tipo: 'prova',
  gravidade: 'critica',
  titulo: 'V46: a data do acerto sai do current_date do banco em listarPedidosDoDiaParaOAcertoDoEntregadorComUmNomeComprido',
  arquivo: 'backend/src/modules/delivery/acerto-do-entregador/acerto-do-entregador-com-um-nome-bem-comprido.service.ts',
  linha: 412,
  regra: 'V46',
  situacao: 'novo',
  vezes: 1,
  primeiroEm: haH(1),
  ultimoEm: haH(1),
  ultimaVoltaTipo: 'curta',
  decididoEm: null,
  decisaoLink: null,
  ...o,
});
const SUSPEITA = ACHADO({ id: 'a2', tipo: 'suspeita', gravidade: 'media', titulo: 'Rota nova sem a marca no mapa do Mister', arquivo: 'backend/src/modules/totem/totem.controller.ts', linha: 88, regra: 'V81', situacao: 'voltou', vezes: 3, primeiroEm: haH(30) });
const PROVA_COMPRIDA = [
  'FAIL src/modules/delivery/acerto-do-entregador/acerto-do-entregador-com-um-nome-bem-comprido.pg.spec.ts',
  '  ● acerto › o dia da loja às 23:30 de Brasília (02:30 UTC) cai no dia seguinte',
  '    Expected: "2026-12-09"',
  '    Received: "2026-12-10"',
  '    at Object.<anonymous> (src/modules/delivery/acerto-do-entregador/acerto-do-entregador-com-um-nome-bem-comprido.pg.spec.ts:212:41)',
  '    ' + 'x'.repeat(220),
].join('\n');
const ACHADO_ABERTO = (situacao = 'novo') => ({
  hubCodigo: 'A-0012',
  ...ACHADO({ situacao, decididoEm: situacao === 'nao_se_aplica' ? new Date().toISOString() : null }),
  cenario: 'A loja fecha o caixa às 23:30. A consulta compara com o current_date do banco (UTC), e o acerto do dia some da lista.',
  prova: PROVA_COMPRIDA,
  correcao: 'Trocar o current_date por ${hojeISO()}::date na consulta (V46).',
  decisaoMotivo: situacao === 'nao_se_aplica' ? 'É o relatório da distribuição, que usa UTC de propósito.' : null,
  decididoPor: situacao === 'nao_se_aplica' ? 'Rodrigo' : null,
  historico: [
    { em: haH(1), oque: 'chegou', volta: 'v1' },
    { em: haH(0.9), oque: 'email', pessoas: 2 },
  ],
  voltas: [{ id: 'v1', tipo: 'curta', iniciadaEm: haH(1), recebidaEm: haH(0.9), commits: [{ sha: '5de9a416', titulo: 'fix' }], linkDaSessao: 'https://claude.ai/code/session_011KRNMUQGymVuQfTrKiSa99' }],
});
const VOLTA_ABERTA = {
  ...VOLTA(),
  ambiente: 'Node v24.22.1 · Postgres 16',
  frontend: 'npm test e tsc: verdes',
  regrasV: 'li até a V171 de 171\n5de9a416: V19 ok, V37 ok, V52 ok, V144 ok\n9ac654d4: V49 ok, V57 ok, V81 achado',
  falhasDoVigia: ['o npm audit do frontend estourou o tempo (120 s): ' + 'y'.repeat(160)],
  relatorio: '**Volta:** curta; 2 commits.\n' + 'Linha comprida do relatório sem espaço para ver a quebra: ' + 'z'.repeat(300),
  linkDaSessao: 'https://claude.ai/code/session_011KRNMUQGymVuQfTrKiSa99',
  emailEm: haH(0.9),
  achados: [{ id: 'a1', titulo: ACHADO().titulo, gravidade: 'critica', tipo: 'prova', situacao: 'novo', arquivo: ACHADO().arquivo }],
};
const CHAVE_NOVA = 'rvg_' + 'Ab3_-'.repeat(8) + 'Xyz';

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    const naPeca = (el) => el.closest('main') || el.closest('[role="dialog"]') || el.closest('[role="alertdialog"]');
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > window.innerWidth + 1 && cs.position !== 'fixed' && naPeca(el))
        achados.push(`passa da borda ${el.tagName.toLowerCase()} ${Math.round(r.right)}>${window.innerWidth}: ${(el.textContent || '').trim().slice(0, 24)}`);
    }
    // Texto que vaza da PRÓPRIA caixa (palavra comprida sem quebra): a caixa cabe, a letra passa por cima do vizinho.
    for (const el of document.querySelectorAll('main h2, main h3, main p, main td, main pre, main li, [role="dialog"] h2, [role="dialog"] h3, [role="dialog"] p, [role="dialog"] pre, [role="dialog"] li, [role="alertdialog"] h2, [role="alertdialog"] p')) {
      const cs = getComputedStyle(el);
      if (el.clientWidth > 0 && cs.overflowX === 'visible' && el.scrollWidth > el.clientWidth + 1)
        achados.push(`texto vaza ${el.tagName.toLowerCase()} ${el.scrollWidth}>${el.clientWidth}: ${(el.textContent || '').trim().slice(0, 24)}`);
    }
    for (const el of document.querySelectorAll('main p, main li, main td, main pre, [role="dialog"] li, [role="dialog"] p, [role="dialog"] pre, [role="alertdialog"] p')) {
      const r = el.getBoundingClientRect();
      const lh = parseFloat(getComputedStyle(el).lineHeight) || 20;
      if (r.width > 0 && r.width < 60 && r.height > lh * 3.2 && (el.textContent || '').trim().length > 12)
        achados.push(`esmagado ${el.tagName.toLowerCase()} ${Math.round(r.width)}px: ${(el.textContent || '').trim().slice(0, 24)}`);
    }
    return [...new Set(achados)].slice(0, 8);
  });
// Espera o texto VISÍVEL: na lista, o mesmo texto está na tabela (escondida no estreito) e no cartão (escondido no largo).
const ver = (page, sel, timeout = 10000) => page.locator(`${sel} >> visible=true`).first().waitFor({ state: 'visible', timeout });
// O conteúdo da peça como está no código: o `innerText` devolve os títulos dos blocos em maiúsculas (CSS `uppercase`).
const conteudo = (page, sel) => page.evaluate((s) => document.querySelector(s)?.textContent.replace(/\s+/g, ' ') ?? '', sel);
const texto = (page, sel = 'main') => page.evaluate((s) => document.querySelector(s)?.innerText.replace(/\s+/g, ' ') ?? '', sel);
const semBarra = (ok, w, oQue, achados) => ok(achados.length === 0, `${w}px: ${oQue} sem barra para o lado nem texto esmagado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);

export default async function roteiroVigiaCodigo({ nav, base, ok, foto, larguras }) {
  async function abrir(w, h, o = {}) {
    const S = { estado: o.estado ?? ESTADO(), pedidos: [], decisoes: [], chaves: [], falharEstado: !!o.falharEstado, decidido: null, chave: { situacao: 'ligada', id: 'k1', geradaEm: haH(48), geradaPor: 'Rodrigo', ultimaEntregaEm: haH(0.9) } };
    const token = o.token ?? DIRETORIA;
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regem_dist_token', jwt), token);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const p = url.pathname.replace(/^.*\/api\/v1/, '');
      const metodo = req.method();
      if (p.startsWith('/distribuicao/vigia-codigo')) S.pedidos.push({ metodo, p: p + url.search });
      if (p === '/distribuicao/me') return responder(route, { sub: 'u1', nome: 'Rodrigo', perfil: JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).perfil });
      if (p === '/distribuicao/vigia-codigo') {
        if (S.falharEstado) return responder(route, { statusCode: 500, message: 'O Console não respondeu agora.' }, 500);
        return responder(route, S.estado);
      }
      if (p === '/distribuicao/vigia-codigo/achados') {
        const sit = url.searchParams.get('situacao');
        if (url.searchParams.get('busca')) return responder(route, { total: 0, itens: [] });
        if (sit === 'atencao') return responder(route, { total: S.decidido ? 1 : 2, itens: S.decidido ? [SUSPEITA] : [ACHADO(), SUSPEITA] });
        if (sit === 'tarefa') return responder(route, { total: 1, itens: [ACHADO({ id: 'a3', situacao: 'tarefa', titulo: 'V39: a busca filtra depois do limit em listarVoltas', decididoEm: haH(5), decisaoLink: 'https://github.com/rodrigotjf1-boop/regem/pull/1703' })] });
        return responder(route, { total: 0, itens: [] });
      }
      if (p === '/distribuicao/vigia-codigo/achados/a1/decisao' && metodo === 'POST') {
        const corpo = JSON.parse(req.postData() || '{}');
        S.decisoes.push(corpo);
        S.decidido = corpo.decisao;
        return responder(route, ACHADO({ situacao: corpo.decisao, decididoEm: new Date().toISOString() }), 201);
      }
      if (p === '/distribuicao/vigia-codigo/achados/a1') return responder(route, ACHADO_ABERTO(S.decidido ?? 'novo'));
      if (p === '/distribuicao/vigia-codigo/voltas') {
        if (url.searchParams.get('antes')) return responder(route, { itens: [VOLTA({ id: 'v3', tipo: 'funda', iniciadaEm: haH(13), testes: { suites: 412, verdes: 9811, falhas: 0 }, achadosNovos: 0, achadosRepetidos: 0, falhas: 0, email: 'nao_precisa' })], proxima: null });
        return responder(route, { itens: [VOLTA(), VOLTA({ id: 'v2', iniciadaEm: haH(4), semCommits: true, commits: [], testes: null, achadosNovos: 0, achadosRepetidos: 0, falhas: 0, email: 'nao_precisa' })], proxima: 'v2' });
      }
      if (p === '/distribuicao/vigia-codigo/voltas/v1') return responder(route, VOLTA_ABERTA);
      if (p === '/distribuicao/vigia-codigo/chave' && metodo === 'GET') return responder(route, S.chave);
      if (p === '/distribuicao/vigia-codigo/chave' && metodo === 'POST') {
        S.chaves.push(JSON.parse(req.postData() || '{}'));
        S.chave = { situacao: 'esperando', id: 'k2', geradaEm: new Date().toISOString(), geradaPor: 'Rodrigo', ultimaEntregaEm: null };
        return responder(route, { id: 'k2', chave: CHAVE_NOVA, geradaEm: S.chave.geradaEm }, 201);
      }
      return responder(route, []);
    });
    await page.goto(base + '/distribuicao');
    await page.waitForSelector('nav button:has-text("Frota")', { timeout: 20000 });
    return { ctx, page, erros, S };
  }
  const naAba = async (page) => {
    await page.click('nav button:has-text("Vigia de código")');
    await page.waitForSelector('h2:has-text("Vigia de código")', { timeout: 20000 });
  };
  const naParte = async (page, rotulo) => page.click(`[aria-label="Partes do vigia"] button:has-text("${rotulo}")`);

  // ── a aba é da Diretoria e do Técnico; a chave, só da Diretoria ──
  {
    const { ctx, page, S } = await abrir(1280, 900, { token: TECNICO });
    await page.waitForSelector('nav button:has-text("Vigia de código (2)")', { timeout: 20000 });
    ok(true, 'perfil técnico: a aba aparece com o selo "(2)" do que pede atenção');
    await naAba(page);
    await page.waitForSelector('text=✅ O vigia está entregando', { timeout: 10000 });
    await naParte(page, 'Chave do vigia');
    await page.waitForSelector('text=Só a Diretoria gera ou troca a chave do vigia', { timeout: 10000 });
    ok(!S.pedidos.some((x) => x.p.startsWith('/distribuicao/vigia-codigo/chave')), 'perfil técnico: a chave não é pedida nem trocada');
    await ctx.close();
  }

  // ── as 16 larguras ──
  for (const w of larguras) {
    const { ctx, page, erros } = await abrir(w, 900);
    await naAba(page);
    await page.waitForSelector('text=✅ O vigia está entregando', { timeout: 20000 });
    await ver(page, 'main >> text=Rota nova sem a marca no mapa do Mister', 20000);
    const t = await texto(page);
    semBarra(ok, w, 'a faixa e os achados', await medir(page));
    ok(t.includes('Última volta') && t.includes('2 commits') && t.includes('1.312 ✓ · 1 ✗') && t.includes('A próxima é por volta das'), `${w}px: a faixa com a última volta, os testes e a próxima`);
    ok(t.includes('Pedem atenção2') || t.includes('Pedem atenção 2'), `${w}px: a contagem das situações`);
    ok(t.includes('Gravidade Achado Visto') === (w >= 1024), `${w}px: a tabela só no largo (lg), os cartões no estreito`);
    if (w === 375 || w === 1440) await page.screenshot({ path: foto(`${w}-vigia.png`), fullPage: true });

    // a gaveta do achado, com a prova comprida
    await page.locator('main button:visible:has-text("Abrir")').first().click();
    await page.waitForSelector('[role="dialog"] >> text=A prova', { timeout: 10000 });
    await page.waitForSelector('[role="dialog"] >> text=Expected: "2026-12-09"', { timeout: 10000 });
    semBarra(ok, w, 'a gaveta do achado', await medir(page));
    const g = await conteudo(page, '[role="dialog"]');
    ok(g.includes('O que acontece') && g.includes('A correção sugerida') && g.includes('Visto nas voltas') && g.includes('Histórico'), `${w}px: a gaveta com os blocos do protótipo`);
    if (w === 375 || w === 1440) await page.screenshot({ path: foto(`${w}-vigia-achado.png`) });
    await page.click('[role="dialog"] button:has-text("Não se aplica")');
    await page.waitForSelector('[role="dialog"] textarea', { timeout: 10000 });
    semBarra(ok, w, 'a gaveta com o motivo aberto', await medir(page));
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"]', { state: 'detached', timeout: 10000 });

    // as voltas e a gaveta do relatório
    await naParte(page, 'Voltas');
    await ver(page, 'main >> text=Sem commit novo na main');
    semBarra(ok, w, 'as voltas', await medir(page));
    await page.locator('main button:visible:has-text("Abrir")').first().click();
    await page.waitForSelector('[role="dialog"] >> text=O relatório inteiro (como o vigia escreveu)', { timeout: 10000 });
    semBarra(ok, w, 'a gaveta da volta', await medir(page));
    const gv = await conteudo(page, '[role="dialog"]');
    ok(gv.includes('li até a V171 de 171') && gv.includes('Falhas do vigia') && gv.includes('Achados desta volta'), `${w}px: a gaveta da volta com as regras V, as falhas e os achados`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"]', { state: 'detached', timeout: 10000 });

    // a chave: o diálogo de troca e a chave nova
    await naParte(page, 'Chave do vigia');
    await ver(page, 'main >> text=Trocar a chave');
    semBarra(ok, w, 'a chave ligada', await medir(page));
    await page.click('main button:has-text("Trocar a chave")');
    await page.waitForSelector('[role="alertdialog"] >> text=Trocar a chave do vigia?', { timeout: 10000 });
    semBarra(ok, w, 'o diálogo de troca da chave', await medir(page));
    await page.click('[role="alertdialog"] button:has-text("Trocar e mostrar a nova")');
    await ver(page, `main >> text=${CHAVE_NOVA}`);
    semBarra(ok, w, 'a chave nova com os passos da nuvem', await medir(page));
    if (w === 375 || w === 1440) await page.screenshot({ path: foto(`${w}-vigia-chave.png`), fullPage: true });
    ok(erros.length === 0, `${w}px: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    await ctx.close();
  }

  // ── a decisão "Não se aplica" leva a situação vista; o motivo curto não libera ──
  {
    const { ctx, page, S } = await abrir(1280, 900);
    await naAba(page);
    await ver(page, 'main >> text=Rota nova sem a marca no mapa do Mister', 20000);
    await page.locator('main button:visible:has-text("Abrir")').first().click();
    await page.waitForSelector('[role="dialog"] >> text=A prova', { timeout: 10000 });
    await page.click('[role="dialog"] button:has-text("Não se aplica")');
    await page.fill('[role="dialog"] textarea', 'curto');
    ok(await page.locator('[role="dialog"] button:has-text("Salvar a decisão")').isDisabled(), 'o motivo com menos de 10 letras não libera o "Salvar a decisão"');
    await page.fill('[role="dialog"] textarea', 'É o relatório da distribuição, que usa UTC de propósito.');
    await page.click('[role="dialog"] button:has-text("Salvar a decisão")');
    await page.waitForSelector('[role="dialog"] >> text=Gravado: Não se aplica.', { timeout: 10000 });
    ok(S.decisoes.length === 1 && S.decisoes[0].decisao === 'nao_se_aplica' && S.decisoes[0].de === 'novo' && S.decisoes[0].motivo.startsWith('É o relatório'), `a decisão sai uma vez com a situação vista ("de": "novo") e o motivo (${umaLinha(JSON.stringify(S.decisoes))})`);
    ok((await texto(page, '[role="dialog"]')).includes('Desfazer a decisão'), 'depois da decisão, a gaveta oferece "Desfazer a decisão"');
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"]', { state: 'detached', timeout: 10000 });
    ok(!(await texto(page)).includes('V46: a data do acerto'), 'a lista "Pedem atenção" relê e o achado decidido sai dela');
    await ctx.close();
  }

  // ── a troca da chave manda o id da atual; as voltas em páginas; a busca sem resultado ──
  {
    const { ctx, page, S } = await abrir(1280, 900);
    await naAba(page);
    await ver(page, 'main >> text=Rota nova sem a marca no mapa do Mister', 20000);
    await page.fill('main input[type="search"]', 'nada disso');
    await page.waitForSelector('text=Nenhum achado com esse filtro. Limpe a busca ou escolha outra situação.', { timeout: 10000 });
    ok(S.pedidos.some((x) => x.p.includes('busca=nada+disso') || x.p.includes('busca=nada%20disso')), 'a busca vai ao servidor');
    await naParte(page, 'Voltas');
    await ver(page, 'main >> text=Ver mais voltas');
    await page.click('main button:has-text("Ver mais voltas")');
    await ver(page, 'main >> text=9.811 ✓');
    ok(S.pedidos.some((x) => x.p === '/distribuicao/vigia-codigo/voltas?antes=v2') && (await page.locator('main button:has-text("Ver mais voltas")').count()) === 0, '"Ver mais voltas" pede a página seguinte e some no fim');
    await naParte(page, 'Chave do vigia');
    await page.click('main button:has-text("Trocar a chave")');
    await page.click('[role="alertdialog"] button:has-text("Trocar e mostrar a nova")');
    await ver(page, `main >> text=${CHAVE_NOVA}`);
    ok(S.chaves.length === 1 && S.chaves[0].atual === 'k1', 'a troca da chave sai uma vez com o id da atual');
    await page.click('main button:has-text("Já colei, fechar")');
    await ver(page, 'main >> text=Esperando a 1ª entrega');
    ok(!(await texto(page)).includes(CHAVE_NOVA), 'fechada, a chave nova não aparece de novo');
    await ctx.close();
  }

  // ── a fila de achados do hub: aqui vira atalho (FA-8) ──
  const FILA = { historiaEm: haH(30), lidoEm: haH(0.05), endereco: 'https://hub.exemplo.test/console#achados', erro: null, pendentes: 0, avisa: true };
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, 900, { estado: ESTADO({ hub: { ...FILA, erro: 'O hub não respondeu. O Regem tenta de novo em 5 minutos, e nada se perde.', pendentes: 2 } }) });
    await naAba(page);
    await page.waitForSelector('text=As decisões dos achados agora são na fila do hub da DMS', { timeout: 20000 });
    await ver(page, 'main >> text=Rota nova sem a marca no mapa do Mister', 20000);
    const t = await texto(page);
    ok(t.includes('aparece aqui em até 5 minutos (última leitura: hoje') || t.includes('aparece aqui em até 5 minutos (última leitura: ontem'), `${w}px: o atalho diz quando leu a fila por último`);
    ok(t.includes('O e-mail dos achados críticos e altos também sai de lá.'), `${w}px: diz de onde sai o e-mail`);
    ok(t.includes('nada se perde. 2 voltas esperam para ir.'), `${w}px: o hub fora do ar: diz que espera e quantas voltas faltam`);
    const link = page.locator('main a:has-text("Abrir a fila de achados")');
    ok((await link.getAttribute('href')) === FILA.endereco && (await link.getAttribute('rel')) === 'noopener noreferrer', `${w}px: o atalho abre a fila do hub em outra aba`);
    semBarra(ok, w, 'o atalho para a fila do hub', await medir(page));
    if (w === 375 || w === 1440) await page.screenshot({ path: foto(`${w}-vigia-fila-do-hub.png`), fullPage: true });
    await page.locator('main button:visible:has-text("Abrir")').first().click();
    await page.waitForSelector('[role="dialog"] >> text=Expected: "2026-12-09"', { timeout: 10000 });
    await page.waitForSelector('[role="dialog"] >> text=A decisão é na fila do hub: achado A-0012.', { timeout: 10000 });
    ok((await page.locator('[role="dialog"] button:has-text("Não se aplica"), [role="dialog"] button:has-text("Virou tarefa"), [role="dialog"] button:has-text("Desfazer")').count()) === 0, `${w}px: a gaveta mostra a prova e não decide`);
    semBarra(ok, w, 'a gaveta com o atalho', await medir(page));
    if (w === 375 || w === 1440) await page.screenshot({ path: foto(`${w}-vigia-achado-no-hub.png`) });
    ok(S.decisoes.length === 0 && erros.length === 0, `${w}px: nenhuma decisão sai daqui e sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    await ctx.close();
  }
  {
    const { ctx, page } = await abrir(375, 900, { estado: ESTADO({ hub: { ...FILA, historiaEm: null, lidoEm: null, endereco: null, erro: 'O hub ainda não tem a fila de achados. O Regem pergunta de novo em 30 minutos.' } }) });
    await naAba(page);
    await page.waitForSelector('text=Por enquanto, decida aqui. O hub ainda não tem a fila de achados.', { timeout: 10000 });
    ok((await page.locator('main a:has-text("Abrir a fila de achados")').count()) === 0, 'antes de a lista ir: a tela diz por que, sem atalho');
    semBarra(ok, 375, 'o aviso de antes da fila', await medir(page));
    await page.locator('main button:visible:has-text("Abrir")').first().click();
    await page.waitForSelector('[role="dialog"] button:has-text("Não se aplica")', { timeout: 10000 });
    ok(true, 'antes de a lista ir, ainda se decide aqui');
    await ctx.close();
  }

  // ── os estados ──
  {
    const { ctx, page } = await abrir(375, 900, { estado: ESTADO({ situacao: 'sem_volta', semVoltaDesde: haH(7), semVoltaAvisadoEm: haH(2.5), semVoltaEmail: 'enviado' }) });
    await naAba(page);
    await page.waitForSelector('text=⚠️ Sem volta desde', { timeout: 10000 });
    const t = await texto(page);
    ok(t.includes('(há 7 h)') && t.includes('faltaram 2 voltas') && t.includes('Avisamos a Diretoria por e-mail') && !t.includes('O vigia está entregando'), 'sem volta há 7 h: a faixa vermelha, as voltas que faltaram e o e-mail, nunca "entregando"');
    semBarra(ok, 375, 'a faixa "sem volta"', await medir(page));
    await ctx.close();
  }
  {
    const { ctx, page } = await abrir(375, 900, { estado: ESTADO({ situacao: 'nunca', temChave: false, ultimaVolta: null, contagens: { atencao: 0, tarefa: 0, corrigido: 0, nao_se_aplica: 0, todos: 0 } }) });
    await naAba(page);
    await page.waitForSelector('text=O vigia ainda não entregou nenhuma volta', { timeout: 10000 });
    await page.click('main button:has-text("Chave do vigia") >> nth=0');
    await page.waitForSelector('[aria-label="Partes do vigia"] button[aria-pressed="true"]:has-text("Chave do vigia")', { timeout: 10000 });
    ok(true, 'nunca entregou: a faixa leva à "Chave do vigia"');
    await ctx.close();
  }
  {
    const { ctx, page } = await abrir(375, 900, { estado: { semMigration: true } });
    await naAba(page);
    await page.waitForSelector('text=As tabelas do vigia ainda não existem nesta nuvem (migration 572)', { timeout: 10000 });
    ok((await page.locator('[aria-label="Partes do vigia"]').count()) === 0, 'sem a migration: o aviso e nenhuma parte');
    await ctx.close();
  }
  {
    // A leitura da situação falha (a do selo da aba e a da aba) até o "Tentar de novo".
    const { ctx, page, S } = await abrir(375, 900, { falharEstado: true });
    await naAba(page);
    await page.waitForSelector('text=O Console não respondeu agora.', { timeout: 10000 });
    S.falharEstado = false;
    await page.click('main button:has-text("Tentar de novo")');
    await page.waitForSelector('text=✅ O vigia está entregando', { timeout: 10000 });
    ok(true, 'o erro com "Tentar de novo" e a leitura que volta');
    await ctx.close();
  }
}
