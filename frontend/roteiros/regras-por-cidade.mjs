// ROTEIRO — Console › Regras por cidade (fase V3 dos Vencimentos; protótipo mockups/regem-vencimentos.html, aba "Regras por
// cidade (console)", aprovado pelo dono em 21/12/2026). Com a API simulada:
//  • a aba é da Diretoria e do Técnico; o número ao lado dela conta as que pedem conferência nova;
//  • em 16 larguras: a lista (tabela no largo, cartões no estreito), a gaveta da regra, o diálogo da conferência, o de desligar,
//    "Nova regra" com todos os campos à vista e "Editar" com o aviso — nenhuma barra para o lado, nenhum texto esmagado (V45) e
//    todo campo com rótulo;
//  • as situações e a busca vão ao servidor; o vazio;
//  • "Conferi a norma hoje" leva a versão que a gaveta mostrou; outra pessoa mudou no meio (409): a gaveta relê;
//  • editar manda só o que mudou; mudar o prazo avisa que a conferência antiga deixa de valer; o 409 oferece ver como está;
//  • criar: o que falta aparece antes de mandar; a repetida é recusada com o motivo; a criada abre com "Falta conferir";
//  • o limite do vale (mig 659): a leitura vale só no dia, a lista e a gaveta dizem quantas empresas esperam, e lida, elas já podem mandar;
//  • os estados: sem a migration, carregando, o erro com "Tentar de novo";
//  • Dependências: a linha "Vencimentos · regras por cidade" com as normas a conferir, sem decidir por lá.
import { responder, tokenFalso, umaLinha } from './comum.mjs';

const DIRETORIA = tokenFalso({ escopo: 'distribuicao', perfil: 'diretoria', nome: 'Rodrigo' });
const TECNICO = tokenFalso({ escopo: 'distribuicao', perfil: 'tecnico', nome: 'Técnica' });
const FINANCEIRO = tokenFalso({ escopo: 'distribuicao', perfil: 'financeiro', nome: 'Financeira' });

const REGRA = (o = {}) => ({
  id: 'r1',
  tipo: 'licenca_sanitaria',
  papel: 'Licença sanitária',
  onde: 'Rio de Janeiro, RJ',
  abrangencia: 'cidade',
  uf: 'RJ',
  codigoMunicipio: 3304557,
  municipio: 'Rio de Janeiro',
  prazo: 'Último dia útil de abril',
  prazoTipo: 'ultimo_dia_util',
  prazoMeses: null,
  prazoDia: null,
  prazoMes: 4,
  prazoTexto: null,
  folgaDias: 60,
  folgaDoTipo: 60,
  norma: 'Decreto Rio 57.501/2026, art. 9º, § 1º',
  normaUrl: 'https://vigilanciasanitaria.prefeitura.rio/licenciamento-sanitario/uma-pagina-com-um-endereco-bem-comprido-para-ver-a-quebra-da-linha/',
  observacao: 'A licença é pedida todo ano pelo site da Vigilância Sanitária.',
  conferidaEm: '2026-12-21',
  conferidaPorNome: 'DMS',
  situacao: 'conferida',
  ativa: true,
  naConta: true,
  valeAte: '2027-07-19',
  versao: 3,
  ...o,
});
const LISTA = () => [
  REGRA(),
  REGRA({ id: 'r2', tipo: 'extintor', papel: 'Extintores', onde: 'Brasil', abrangencia: 'brasil', uf: null, codigoMunicipio: null, municipio: null, prazo: '12 meses', prazoTipo: 'meses', prazoMeses: 12, prazoMes: null, folgaDias: 30, folgaDoTipo: 30, norma: 'Ipem-PR e Inmetro', conferidaEm: '2026-05-20', situacao: 'conferir_de_novo', valeAte: '2026-12-16', naConta: true, versao: 1 }),
  REGRA({ id: 'r3', tipo: 'pmoc', papel: 'Plano de manutenção do ar-condicionado', onde: 'Brasil', abrangencia: 'brasil', uf: null, codigoMunicipio: null, municipio: null, prazo: 'Conforme o plano assinado pelo responsável técnico, com registro de cada limpeza feita', prazoTipo: 'texto', prazoMes: null, prazoTexto: 'Conforme o plano assinado pelo responsável técnico, com registro de cada limpeza feita', folgaDias: null, folgaDoTipo: 15, norma: 'RE Anvisa 9/2003', normaUrl: null, observacao: null, conferidaEm: null, conferidaPorNome: null, situacao: 'a_confirmar', naConta: false, valeAte: null, versao: 1 }),
  REGRA({ id: 'r4', tipo: 'taxa_prefeitura', papel: 'Taxa anual da prefeitura', onde: 'São Paulo, SP', uf: 'SP', codigoMunicipio: 3550308, municipio: 'São Paulo', prazo: '10 de julho', prazoTipo: 'dia_fixo', prazoDia: 10, prazoMes: 7, folgaDias: 15, folgaDoTipo: 15, norma: 'Agenda Tributária 2026', conferidaEm: null, conferidaPorNome: null, situacao: 'a_confirmar', ativa: false, naConta: false, valeAte: null, versao: 2 }),
];
/** O limite do vale, como o servidor o devolve: a leitura de ontem não vale hoje, e duas empresas esperam. */
const DO_VALE = REGRA({
  id: 'r8', tipo: 'vale_limite', papel: 'Vale: limite da taxa e prazo do repasse', onde: 'Brasil', abrangencia: 'brasil', uf: null, codigoMunicipio: null, municipio: null,
  prazo: 'Taxa de até 3,6% e repasse em até 15 dias corridos', prazoTipo: 'texto', prazoMes: null, prazoTexto: 'Taxa de até 3,6% e repasse em até 15 dias corridos', folgaDias: 0, folgaDoTipo: 0,
  norma: 'Decreto 12.712, de 11/11/2025', normaUrl: 'https://www.planalto.gov.br/', observacao: null, conferidaEm: '2026-12-20', situacao: 'conferir_de_novo', naConta: false, valeAte: '2026-12-20', versao: 5,
  doDia: true, esperam: 2,
});
const OPCOES = {
  tipos: [
    { tipo: 'alvara', nome: 'Alvará de funcionamento', folga: 60 },
    { tipo: 'licenca_sanitaria', nome: 'Licença sanitária', folga: 60 },
    { tipo: 'extintor', nome: 'Extintores', folga: 30 },
  ],
  ufs: [
    { uf: 'RJ', nome: 'Rio de Janeiro', codigo: 33 },
    { uf: 'SP', nome: 'São Paulo', codigo: 35 },
  ],
};
const HISTORICO = [
  { frase: 'Mudou o prazo de 12 meses para Último dia útil de abril; mudou a norma de Lei antiga para Decreto Rio 57.501/2026, art. 9º, § 1º. A conferência antiga deixou de valer.', quem: 'Técnica', em: '2026-12-21T14:00:00Z' },
  { frase: 'Criou a regra.', quem: 'Rodrigo', em: '2026-12-20T14:00:00Z' },
];
const DEPENDENCIAS = {
  semMigration: false,
  itens: [
    {
      id: 'vencimentos-regras',
      nome: 'Vencimentos · regras por cidade',
      tipo: 'norma',
      usamos: 'o prazo, a folga sugerida e a norma que a loja vê em Vencimentos',
      versao: null,
      modelos: null,
      situacao: 'a_conferir',
      achados: [
        { integracao: 'vencimentos-regras', usamos: 'Extintores · Brasil', situacao: 'a_conferir', texto: 'Extintores · Brasil: Ipem-PR e Inmetro. Conferida em 20/05/2026; vale para as lojas até 16/12/2026.', data: '2026-12-16' },
        { integracao: 'vencimentos-regras', usamos: 'Licença sanitária · Rio de Janeiro, RJ', situacao: 'em_dia', texto: 'Licença sanitária · Rio de Janeiro, RJ: Decreto Rio 57.501/2026. Conferida em 21/12/2026; vale para as lojas até 19/07/2027.', data: '2027-07-19' },
      ],
      fonte: null,
      conferidaEm: null,
      lidaEm: null,
      falha: null,
      mudanca: null,
      decisao: null,
    },
  ],
};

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
    const TEXTOS = 'h2, h3, p, td, th, dt, dd, li, button, label'.split(', ');
    const lista = ['main', '[role="dialog"]', '[role="alertdialog"]'].flatMap((raiz) => TEXTOS.map((t) => `${raiz} ${t}`)).join(', ');
    for (const el of document.querySelectorAll(lista)) {
      const cs = getComputedStyle(el);
      if (cs.position === 'absolute' && el.clientWidth <= 1) continue; // só para leitor de tela
      if (el.clientWidth > 0 && cs.overflowX === 'visible' && el.scrollWidth > el.clientWidth + 1)
        achados.push(`texto vaza ${el.tagName.toLowerCase()} ${el.scrollWidth}>${el.clientWidth}: ${(el.textContent || '').trim().slice(0, 24)}`);
      // Esmagado: as linhas se contam pelo TEXTO (a célula e a grade esticam a caixa).
      const texto = (el.textContent || '').trim();
      if (el.children.length === 0 && texto.length > 6) {
        const faixa = document.createRange();
        faixa.selectNodeContents(el);
        const linhas = new Set([...faixa.getClientRects()].map((x) => Math.round(x.top))).size;
        if (linhas > 3 && el.clientWidth < 90) achados.push(`esmagado ${el.tagName.toLowerCase()} ${el.clientWidth}px em ${linhas} linhas: ${texto.slice(0, 24)}`);
      }
    }
    // Todo campo à vista tem rótulo ligado.
    for (const el of document.querySelectorAll('main input, main select, main textarea, [role="dialog"] input, [role="dialog"] select, [role="dialog"] textarea'))
      if (el.offsetParent !== null && !(el.labels && el.labels.length) && !el.getAttribute('aria-label')) achados.push(`sem rótulo ${el.tagName.toLowerCase()} ${el.id}`);
    return [...new Set(achados)].slice(0, 8);
  });
// Espera o texto VISÍVEL: na lista, o mesmo texto está na tabela (escondida no estreito) e no cartão (escondido no largo).
const ver = (page, sel, timeout = 10000) => page.locator(`${sel} >> visible=true`).first().waitFor({ state: 'visible', timeout });
// O conteúdo da peça como está no código: o `innerText` devolve os títulos dos blocos em maiúsculas (CSS `uppercase`).
const conteudo = (page, sel = '[role="dialog"]') => page.evaluate((s) => document.querySelector(s)?.textContent.replace(/\s+/g, ' ') ?? '', sel);
const texto = (page, sel = 'main') => page.evaluate((s) => document.querySelector(s)?.innerText.replace(/\s+/g, ' ') ?? '', sel);
const semBarra = (ok, w, oQue, achados) => ok(achados.length === 0, `${w}px: ${oQue} sem barra para o lado, sem texto esmagado e com rótulo em cada campo${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);

export default async function roteiroRegrasPorCidade({ nav, base, ok, foto, larguras }) {
  async function abrir(w, h, o = {}) {
    const S = { regras: o.regras ?? LISTA(), pedidos: [], corpos: [], falhar: !!o.falhar, semMigration: !!o.semMigration, segurar: null };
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
      const corpo = metodo === 'POST' ? JSON.parse(req.postData() || '{}') : null;
      const RAIZ = '/distribuicao/regras-por-cidade';
      if (p.startsWith(RAIZ)) S.pedidos.push({ metodo, p: p + url.search });
      if (corpo && p.startsWith(RAIZ)) S.corpos.push({ p, corpo });
      if (p === '/distribuicao/me') return responder(route, { sub: 'u1', nome: 'Rodrigo', perfil: JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).perfil });
      if (p === '/distribuicao/dependencias') return responder(route, DEPENDENCIAS);
      if (p === RAIZ && metodo === 'GET') {
        if (S.falhar) return responder(route, { statusCode: 500, message: 'O Console não respondeu agora.' }, 500);
        if (S.segurar) await S.segurar;
        if (S.semMigration) return responder(route, { semMigration: true, hoje: '2026-12-21', itens: [], total: 0, contagens: { todas: 0, conferida: 0, conferir_de_novo: 0, a_confirmar: 0 }, opcoes: OPCOES });
        const busca = (url.searchParams.get('busca') ?? '').toLowerCase();
        const base = S.regras.filter((r) => !busca || `${r.papel} ${r.onde}`.toLowerCase().includes(busca));
        const sit = url.searchParams.get('situacao');
        const conta = (s) => base.filter((r) => r.ativa && r.situacao === s).length;
        const itens = base.filter((r) => sit === 'todas' || (r.ativa && r.situacao === sit));
        return responder(route, { semMigration: false, hoje: '2026-12-21', itens, total: itens.length, contagens: { todas: base.length, conferida: conta('conferida'), conferir_de_novo: conta('conferir_de_novo'), a_confirmar: conta('a_confirmar') }, opcoes: OPCOES });
      }
      if (p === RAIZ && metodo === 'POST') {
        if (S.regras.some((r) => r.tipo === corpo.tipo && r.abrangencia === corpo.abrangencia && (r.uf ?? '') === (corpo.uf ?? '') && (r.codigoMunicipio ?? 0) === (corpo.codigoMunicipio ?? 0)))
          return responder(route, { statusCode: 409, code: 'REGRA_JA_EXISTE', message: 'Já existe a regra de "Licença sanitária" para Rio de Janeiro, RJ. Mude a que existe.' }, 409);
        const nova = REGRA({ id: 'r9', tipo: corpo.tipo, papel: OPCOES.tipos.find((t) => t.tipo === corpo.tipo).nome, onde: 'SP (estado)', abrangencia: corpo.abrangencia, uf: corpo.uf ?? null, codigoMunicipio: null, municipio: null, prazo: '3 anos', prazoTipo: 'meses', prazoMeses: 36, prazoMes: null, folgaDias: null, norma: corpo.norma, normaUrl: null, observacao: null, conferidaEm: null, conferidaPorNome: null, situacao: 'a_confirmar', naConta: false, valeAte: null, versao: 1 });
        S.regras.push(nova);
        return responder(route, { ...nova, historico: [] }, 201);
      }
      const casa = p.match(/^\/distribuicao\/regras-por-cidade\/([^/]+)(\/conferir)?$/);
      if (casa) {
        const i = S.regras.findIndex((r) => r.id === casa[1]);
        const r = S.regras[i];
        if (metodo === 'GET') return responder(route, { ...r, historico: r.id === 'r2' ? [] : HISTORICO });
        if (corpo.versao !== r.versao) return responder(route, { statusCode: 409, code: 'REGRA_MUDOU', message: 'Outra pessoa mudou esta regra enquanto você olhava. Confira de novo antes de gravar.' }, 409);
        if (casa[2]) S.regras[i] = { ...r, conferidaEm: '2026-12-21', conferidaPorNome: 'Rodrigo', situacao: 'conferida', naConta: true, valeAte: r.doDia ? '2026-12-21' : '2027-07-19', ...(r.doDia ? { esperam: 0 } : {}), versao: r.versao + 1 };
        else {
          const { versao, ...muda } = corpo;
          const pede = 'prazoTipo' in muda || 'norma' in muda;
          S.regras[i] = { ...r, ...muda, ...(muda.prazoMeses ? { prazo: `${muda.prazoMeses} meses` } : {}), ...(pede ? { conferidaEm: null, conferidaPorNome: null, situacao: 'a_confirmar', naConta: false, valeAte: null } : {}), versao: versao + 1 };
        }
        return responder(route, { ...S.regras[i], historico: HISTORICO }, 201);
      }
      return responder(route, []);
    });
    await page.goto(base + '/distribuicao');
    await page.waitForSelector('nav button:has-text("Frota")', { timeout: 20000 });
    return { ctx, page, erros, S };
  }
  const naAba = async (page) => {
    await page.click('nav button:has-text("Regras por cidade")');
    await page.waitForSelector('h2:has-text("Regras por cidade")', { timeout: 20000 });
  };
  const abrirRegra = async (page, papel) => {
    await page.locator(`main button[aria-label^="Conferir ${papel}"] >> visible=true`).first().click();
    await page.waitForSelector('[role="dialog"] >> text=O que muda para as lojas', { timeout: 10000 });
  };
  const fechar = async (page) => {
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"]', { state: 'detached', timeout: 10000 });
  };

  // ── de quem é a aba ──
  {
    const { ctx, page } = await abrir(1280, 900, { token: TECNICO });
    await page.waitForSelector('nav button:has-text("Regras por cidade (1)")', { timeout: 20000 });
    ok(true, 'perfil técnico: a aba aparece com o "(1)" das que pedem conferência nova');
    await ctx.close();
  }
  {
    const { ctx, page, S } = await abrir(1280, 900, { token: FINANCEIRO });
    ok((await page.locator('nav button:has-text("Regras por cidade")').count()) === 0 && S.pedidos.length === 0, 'perfil financeiro: a aba não aparece e a lista não é pedida');
    await ctx.close();
  }

  // ── as 16 larguras ──
  for (const w of larguras) {
    const { ctx, page, erros } = await abrir(w, 900);
    await naAba(page);
    await ver(page, 'main >> text=Plano de manutenção do ar-condicionado', 20000);
    const t = await texto(page);
    semBarra(ok, w, 'a lista', await medir(page));
    ok(/Todas ?4/.test(t) && /Conferidas ?1/.test(t) && /Conferir de novo ?1/.test(t) && /A confirmar ?1/.test(t), `${w}px: as quatro situações com a contagem`);
    ok(t.includes('Papel Onde vale Prazo Folga Conferida Situação') === (w >= 1024), `${w}px: a tabela só no largo (lg), os cartões no estreito`);
    ok(t.includes('60 dias') && t.includes('21/12/2026') && t.includes('Desligada'), `${w}px: a folga, a data da conferência e a regra desligada`);
    if (w === 375 || w === 1440) await page.screenshot({ path: foto(`${w}-lista.png`), fullPage: true });

    await abrirRegra(page, 'Licença sanitária');
    semBarra(ok, w, 'a gaveta da regra', await medir(page));
    const g = await conteudo(page);
    ok(g.includes('Último dia útil de abril') && g.includes('60 dias antes') && g.includes('Abrir no site oficial') && g.includes('21/12/2026, por DMS') && g.includes('A data e a folga que a loja já guardou não mudam sozinhas.') && g.includes('Criou a regra.'), `${w}px: a gaveta com a regra, a norma, o que muda para as lojas e o histórico`);
    if (w === 375 || w === 1440) await page.screenshot({ path: foto(`${w}-regra.png`) });
    await page.click('[role="dialog"] button:has-text("Conferi a norma hoje")');
    await page.waitForSelector('[role="alertdialog"] button:has-text("Li e confere")', { timeout: 10000 });
    semBarra(ok, w, 'o diálogo da conferência', await medir(page));
    if (w === 375 || w === 1440) await page.screenshot({ path: foto(`${w}-conferir.png`) });
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="alertdialog"]', { state: 'detached', timeout: 10000 });
    ok((await page.locator('[role="dialog"]').count()) === 1, `${w}px: o Esc fecha só o diálogo, a gaveta continua`);
    await page.click('[role="dialog"] button:has-text("Desligar")');
    await page.waitForSelector('[role="alertdialog"] >> text=O que elas já guardaram não muda.', { timeout: 10000 });
    semBarra(ok, w, 'o diálogo de desligar', await medir(page));
    await page.keyboard.press('Escape');
    await page.click('[role="dialog"] button:has-text("Editar")');
    await page.waitForSelector('[role="dialog"] >> text=Editar · Licença sanitária', { timeout: 10000 });
    await page.getByLabel('Prazo', { exact: true }).selectOption('dia_fixo');
    await page.waitForSelector('[role="dialog"] >> text=a conferência antiga deixa de valer', { timeout: 10000 });
    semBarra(ok, w, 'a gaveta de editar com o aviso', await medir(page));
    if (w === 375 || w === 1440) await page.screenshot({ path: foto(`${w}-editar.png`) });
    await page.click('[role="dialog"] button:has-text("Cancelar")');
    await page.waitForSelector('[role="dialog"] >> text=O que muda para as lojas', { timeout: 10000 });
    await fechar(page);

    await page.click('main button:has-text("Nova regra")');
    await page.waitForSelector('[role="dialog"] >> text=Código da cidade no IBGE', { timeout: 10000 });
    semBarra(ok, w, 'a gaveta de criar', await medir(page));
    if (w === 375 || w === 1440) await page.screenshot({ path: foto(`${w}-nova.png`) });
    await fechar(page);
    ok(erros.length === 0, `${w}px: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    await ctx.close();
  }

  // ── a situação e a busca vão ao servidor; o vazio ──
  {
    const { ctx, page, S } = await abrir(1280, 900);
    await naAba(page);
    await ver(page, 'main >> text=Extintores');
    await page.click('[aria-label="Situação das regras"] button:has-text("A confirmar")');
    await page.waitForFunction(() => !document.querySelector('main table')?.textContent.includes('Extintores'), null, { timeout: 10000 });
    const t = await texto(page, 'main table');
    ok(t.includes('Plano de manutenção') && !t.includes('Taxa anual'), '"A confirmar" mostra só as ligadas nessa situação (a desligada fica em "Todas")');
    ok(S.pedidos.some((x) => x.p.includes('situacao=a_confirmar')), 'a situação vai ao servidor');
    await page.getByLabel('Buscar', { exact: true }).fill('extintores');
    await page.waitForSelector('main >> text=Nenhuma regra nesta situação', { timeout: 10000 });
    ok(S.pedidos.some((x) => x.p.includes('busca=extintores')), 'a busca vai ao servidor');
    ok((await texto(page)).includes('Mude a situação ou a busca.'), 'o vazio diz o que fazer');
    ok((await texto(page, 'nav')).includes('Regras por cidade (1)'), 'com a busca, o número da aba continua o de tudo');
    await ctx.close();
  }

  // ── "Conferi a norma hoje" ──
  {
    const { ctx, page, S } = await abrir(1280, 900);
    await naAba(page);
    await abrirRegra(page, 'Extintores');
    ok((await conteudo(page)).includes('Continua valendo até 16/12/2026. Sem conferência até lá, as lojas passam a usar a data escrita no papel.'), '"Conferir de novo": até quando a regra ainda vale');
    await page.click('[role="dialog"] button:has-text("Conferi a norma hoje")');
    await page.click('[role="alertdialog"] button:has-text("Li e confere")');
    await page.waitForSelector('[role="dialog"] >> text=Conferida hoje. A próxima conferência é em 180 dias.', { timeout: 10000 });
    ok(S.corpos.length === 1 && S.corpos[0].p.endsWith('/r2/conferir') && JSON.stringify(S.corpos[0].corpo) === '{"versao":1}', `a conferência sai uma vez, só com a versão que a gaveta mostrou (${umaLinha(JSON.stringify(S.corpos))})`);
    await fechar(page);
    await page.waitForFunction(() => /Regras por cidade(?! \()/.test(document.querySelector('nav')?.textContent ?? ''), null, { timeout: 10000 });
    ok(!(await texto(page, 'nav')).includes('Regras por cidade ('), 'conferida, o número da aba some');
    // Outra pessoa muda a regra com a gaveta aberta.
    await abrirRegra(page, 'Licença sanitária');
    S.regras[0] = { ...S.regras[0], folgaDias: 45, versao: 4 };
    await page.click('[role="dialog"] button:has-text("Conferi a norma hoje")');
    await page.click('[role="alertdialog"] button:has-text("Li e confere")');
    await page.waitForSelector('[role="dialog"] >> text=Outra pessoa mudou esta regra enquanto você olhava', { timeout: 10000 });
    await page.waitForSelector('[role="dialog"] >> text=45 dias antes', { timeout: 10000 });
    ok(S.regras[0].versao === 4 && !(await conteudo(page)).includes('Conferida hoje'), 'mudou no meio: nada é gravado, e a gaveta mostra como está agora');
    await ctx.close();
  }

  // ── o limite do vale: a leitura vale só no dia ──
  for (const w of [320, 375, 768, 1280]) {
    const { ctx, page, S, erros } = await abrir(w, 900, { regras: [DO_VALE, ...LISTA()] });
    await naAba(page);
    await ver(page, 'main >> text=Vale: limite da taxa e prazo do repasse');
    const t = await texto(page);
    ok(t.includes('O limite do vale é diferente: a leitura vale só no dia') && t.includes('2 empresas esperam a leitura de hoje'), `${w}px: a lista diz que esta vale só no dia, e quantas empresas esperam`);
    semBarra(ok, w, 'a lista com o limite do vale', await medir(page));
    await abrirRegra(page, 'Vale: limite da taxa e prazo do repasse');
    let g = await conteudo(page);
    ok(g.includes('2 empresas esperam a leitura de hoje.') && g.includes('A mensagem à operadora só sai depois de alguém ler de novo hoje.') && !g.includes('Folga sugerida'), `${w}px: a gaveta diz o que espera, sem folga nenhuma`);
    semBarra(ok, w, 'a gaveta do limite do vale', await medir(page));
    await page.click('[role="dialog"] button:has-text("Conferi a norma hoje")');
    await page.waitForSelector('[role="alertdialog"]', { timeout: 10000 });
    ok((await conteudo(page, '[role="alertdialog"]')).includes('nenhuma decisão da Justiça os suspendeu'), `${w}px: antes de confirmar, o que tem de ser lido`);
    semBarra(ok, w, 'o diálogo do limite do vale', await medir(page));
    await page.click('[role="alertdialog"] button:has-text("Li e confere")');
    await page.waitForSelector('[role="dialog"] >> text=Lida hoje, e vale só hoje.', { timeout: 10000 });
    g = await conteudo(page);
    ok(g.includes('As lojas que esperavam já podem mandar a mensagem à operadora.') && !g.includes('esperam a leitura de hoje') && !g.includes('180 dias'), `${w}px: lida, ninguém mais espera, e nada fala em 180 dias`);
    ok(JSON.stringify(S.corpos.map((c) => c.corpo)) === '[{"versao":5}]', `${w}px: vai só a versão que a gaveta mostrou`);
    ok(!erros.length, `${w}px: sem erro na página (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }

  // ── desligar e ligar ──
  {
    const { ctx, page, S } = await abrir(1280, 900);
    await naAba(page);
    await abrirRegra(page, 'Licença sanitária');
    await page.click('[role="dialog"] button:has-text("Desligar")');
    await page.click('[role="alertdialog"] button:has-text("Desligar")');
    await page.waitForSelector('[role="dialog"] >> text=Regra desligada.', { timeout: 10000 });
    ok(JSON.stringify(S.corpos[0].corpo) === '{"versao":3,"ativa":false}', 'desligar manda só a versão e o "não"');
    ok((await page.locator('[role="dialog"] button:has-text("Conferi a norma hoje")').count()) === 0 && (await conteudo(page)).includes('Está desligada e não entra em conta nenhuma.'), 'a desligada não se confere: a gaveta oferece "Ligar"');
    await ctx.close();
  }

  // ── editar ──
  {
    const { ctx, page, S } = await abrir(1280, 900);
    await naAba(page);
    await abrirRegra(page, 'Licença sanitária');
    await page.click('[role="dialog"] button:has-text("Editar")');
    await page.waitForSelector('[role="dialog"] >> text=Outro papel ou outro lugar é outra regra.', { timeout: 10000 });
    ok(await page.locator('[role="dialog"] button:has-text("Salvar regra")').isDisabled(), 'sem mudar nada, "Salvar regra" fica desligado');
    await page.getByLabel('Folga sugerida, em dias').fill('45');
    ok(!(await conteudo(page)).includes('a conferência antiga deixa de valer'), 'mudar só a folga não pede conferência nova');
    await page.click('[role="dialog"] button:has-text("Salvar regra")');
    await page.waitForSelector('[role="dialog"] >> text=Regra mudada.', { timeout: 10000 });
    ok(JSON.stringify(S.corpos[0].corpo) === '{"versao":3,"folgaDias":45}', `a edição manda só o que mudou (${umaLinha(JSON.stringify(S.corpos[0].corpo))})`);
    await page.click('[role="dialog"] button:has-text("Editar")');
    await page.getByLabel('Prazo', { exact: true }).selectOption('meses');
    await page.getByLabel('De quantos em quantos meses').fill('12');
    await page.waitForSelector('[role="dialog"] >> text=a conferência antiga deixa de valer', { timeout: 10000 });
    await page.click('[role="dialog"] button:has-text("Salvar regra")');
    await page.waitForSelector('[role="dialog"] >> text=Falta conferir a norma', { timeout: 10000 });
    ok(JSON.stringify(S.corpos[1].corpo) === '{"versao":4,"prazoTipo":"meses","prazoMeses":12}', `o prazo vai inteiro, só com os campos do tipo escolhido (${umaLinha(JSON.stringify(S.corpos[1].corpo))})`);
    // Outra pessoa muda com o formulário aberto: o que foi digitado fica, e a tela oferece ver como está.
    await page.click('[role="dialog"] button:has-text("Editar")');
    await page.getByLabel('Norma', { exact: true }).fill('Outra norma');
    S.regras[0] = { ...S.regras[0], versao: 9 };
    await page.click('[role="dialog"] button:has-text("Salvar regra")');
    await page.waitForSelector('[role="dialog"] button:has-text("Ver como está agora")', { timeout: 10000 });
    ok((await page.getByLabel('Norma', { exact: true }).inputValue()) === 'Outra norma', 'mudou no meio: o que a pessoa escreveu continua na tela');
    await page.click('[role="dialog"] button:has-text("Ver como está agora")');
    await page.waitForSelector('[role="dialog"] >> text=O que muda para as lojas', { timeout: 10000 });
    ok(!S.regras.some((r) => r.norma === 'Outra norma'), 'nada foi gravado por cima');
    await ctx.close();
  }

  // ── criar ──
  {
    const { ctx, page, S } = await abrir(1280, 900);
    await naAba(page);
    await ver(page, 'main >> text=Extintores');
    await page.click('main button:has-text("Nova regra")');
    await page.click('[role="dialog"] button:has-text("Criar regra")');
    await page.waitForSelector('[role="dialog"] [role="alert"]:has-text("Escolha que papel é.")', { timeout: 10000 });
    ok(S.corpos.length === 0, 'falta um dado: a tela diz qual e nada é mandado');
    await page.getByLabel('Papel', { exact: true }).selectOption('licenca_sanitaria');
    await page.getByLabel('Estado', { exact: true }).selectOption('RJ');
    await page.getByLabel('Cidade', { exact: true }).fill('Rio de Janeiro');
    await page.getByLabel('Código da cidade no IBGE').fill('33 04557');
    ok((await page.getByLabel('Código da cidade no IBGE').inputValue()) === '3304557', 'o código fica só com os números');
    ok((await page.locator('[role="dialog"] a:has-text("Achar no site do IBGE")').getAttribute('href')).startsWith('https://www.ibge.gov.br/'), 'o atalho leva ao site do IBGE');
    await page.getByLabel('De quantos em quantos meses').fill('12');
    await page.getByLabel('Norma', { exact: true }).fill('Decreto de teste');
    await page.getByLabel('Endereço oficial da norma (opcional)').fill('http://sem-cadeado.exemplo.test');
    await page.click('[role="dialog"] button:has-text("Criar regra")');
    await page.waitForSelector('[role="dialog"] [role="alert"]:has-text("O endereço da norma começa por https://.")', { timeout: 10000 });
    await page.getByLabel('Endereço oficial da norma (opcional)').fill('');
    await page.click('[role="dialog"] button:has-text("Criar regra")');
    await page.waitForSelector('[role="dialog"] >> text=Já existe a regra de "Licença sanitária" para Rio de Janeiro, RJ. Mude a que existe.', { timeout: 10000 });
    ok((await page.locator('[role="dialog"] button:has-text("Ver como está agora")').count()) === 0, 'a repetida é recusada com o motivo, sem perder o formulário');
    ok(JSON.stringify(S.corpos[0].corpo) === JSON.stringify({ tipo: 'licenca_sanitaria', abrangencia: 'cidade', prazoTipo: 'meses', prazoMeses: 12, norma: 'Decreto de teste', uf: 'RJ', municipio: 'Rio de Janeiro', codigoMunicipio: 3304557 }), `criar manda só os campos preenchidos (${umaLinha(JSON.stringify(S.corpos[0].corpo))})`);
    await page.getByLabel('Papel', { exact: true }).selectOption('extintor');
    await page.getByLabel('Onde vale').selectOption('estado');
    await page.getByLabel('Estado', { exact: true }).selectOption('SP');
    await page.getByLabel('De quantos em quantos meses').fill('36');
    await page.click('[role="dialog"] button:has-text("Criar regra")');
    await page.waitForSelector('[role="dialog"] >> text=Regra criada. Falta conferir a norma', { timeout: 10000 });
    const corpo = S.corpos[1].corpo;
    ok(corpo.uf === 'SP' && !('municipio' in corpo) && !('codigoMunicipio' in corpo), 'a de um estado vai sem a cidade digitada antes');
    ok((await conteudo(page)).includes('Esta regra ainda não entra em conta nenhuma.'), 'a criada abre em "A confirmar"');
    await fechar(page);
    ok(/Todas ?5/.test(await texto(page)), 'a lista relê depois de criar');
    await ctx.close();
  }

  // ── os estados ──
  {
    const { ctx, page } = await abrir(375, 900, { semMigration: true });
    await naAba(page);
    await page.waitForSelector('text=A tabela das regras ainda não existe nesta nuvem (migration 605)', { timeout: 10000 });
    ok((await page.locator('main button:has-text("Nova regra")').count()) === 0, 'sem a migration: o aviso, sem lista nem "Nova regra"');
    await ctx.close();
  }
  {
    const { ctx, page, S } = await abrir(375, 900, { falhar: true });
    await naAba(page);
    await page.waitForSelector('main >> text=O Console não respondeu agora.', { timeout: 10000 });
    S.falhar = false;
    let soltar;
    S.segurar = new Promise((r) => (soltar = r));
    await page.click('main button:has-text("Tentar de novo")');
    await page.waitForSelector('[aria-label="Carregando as regras"]', { timeout: 10000 });
    ok(true, 'o esqueleto enquanto a leitura não volta');
    soltar();
    await ver(page, 'main >> text=Extintores');
    ok(true, 'o erro com "Tentar de novo" e a lista que volta');
    // Com a lista na tela, a falha não apaga o que já estava.
    S.falhar = true;
    await page.click('[aria-label="Situação das regras"] button:has-text("Conferidas")');
    await page.waitForSelector('main >> text=O que já estava aqui não foi apagado.', { timeout: 10000 });
    ok((await texto(page)).includes('Extintores'), 'a falha guarda o que estava na tela e avisa');
    await ctx.close();
  }

  // ── Dependências: a conferência de 180 dias ──
  for (const w of [375, 1440]) {
    const { ctx, page } = await abrir(w, 900);
    await page.click('nav button:has-text("Dependências")');
    await ver(page, 'main >> text=Vencimentos · regras por cidade', 20000);
    const t = await texto(page);
    ok(t.includes('Normas da loja') && t.includes('a conferir'), `${w}px: Dependências mostra as regras por cidade, a conferir`);
    // Nome exato: o `has-text("Ver")` casa também com o filtro "Não verificadas" (sem maiúscula, por trecho — ERR-1625).
    await page.locator('main button:text-is("Ver") >> visible=true').first().click();
    await page.waitForSelector('[role="dialog"] >> text=Conferida em 20/05/2026', { timeout: 10000 });
    const g = await conteudo(page);
    ok(g.includes('Extintores · Brasil: Ipem-PR e Inmetro.') && g.includes('na aba "Regras por cidade"') && (await page.locator('[role="dialog"] button:has-text("Marcar como conferida")').count()) === 0, `${w}px: a gaveta diz qual norma conferir e onde, sem decidir por lá`);
    semBarra(ok, w, 'a gaveta da dependência', await medir(page));
    await ctx.close();
  }
}
