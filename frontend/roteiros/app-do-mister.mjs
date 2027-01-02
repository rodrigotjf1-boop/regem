// Roteiro de tela — O APLICATIVO DO MISTER NO REGEM (App F1, mig 674; protótipo `mockups/regem-mister-app.html`, 12.5 a 12.7): Mister › Pessoas com
// os celulares de cada um, o cartão do Resumo e o console da DMS › "App do Mister". O formato das respostas é o que os serviços devolveram num banco de
// teste (`app-do-mister-respostas.json`, gravado e conferido pela `app-mister-pg.spec.ts`; gravar de novo: GRAVAR_RESPOSTAS=1).
//
//  • Em cada largura, com CADA peça ABERTA: as pessoas com os celulares (nome comprido, dois na mesma pessoa), o diálogo de desligar, o cartão do Resumo,
//    o console com a lista, as denúncias e a confirmação — sem barra para o lado, nada vazando nem esmagado.
//  • Numa largura: desligar manda o celular certo e a lista se lê de novo; cancelar não manda nada; sem o aplicativo, nada novo aparece; a leitura que
//    falha não derruba a lista; o gerente só com o dele; o console busca, libera com o que a tela mostrava, recusa o que mudou no meio e é da Diretoria.
import { readFileSync } from 'node:fs';
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { alerta, ate, botao, chega, conferencias, dormir, PAINEIS, sumiu } from './medidas.mjs';

const R = JSON.parse(readFileSync(new URL('./app-do-mister-respostas.json', import.meta.url), 'utf8'));
const UM = R['celulares · presidente'].celulares[0];
const TELA = R['console · pelo nome'];
const ha = (horas) => new Date(Date.now() - horas * 3_600_000).toISOString();
const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Ana Souza', perm: {} },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Carlos Lima', uni: 'u1', perm: {} },
};
const pessoa = (colaboradorId, nome, o = {}) => ({
  colaboradorId, nome, nivel: 'gerente', loja: 'Loja Centro', voce: false, ligado: true, final: '8890', ligadoEm: '2026-12-05T15:00:00Z', pausado: false, pode: ['avisos', 'consulta'], ...o,
});
const AS_PESSOAS = [
  pessoa('c1', 'Ana Souza', { nivel: 'presidente', loja: null, voce: true, final: '4321', pode: ['avisos', 'consulta', 'autorizacao'] }),
  pessoa('c2', 'Carlos Lima'),
  pessoa('c3', 'Maria Aparecida dos Santos Albuquerque', { loja: 'Loja Shopping Metropolitano da Zona Oeste' }),
  pessoa('c4', 'Davi Reis', { ligado: false, final: null, ligadoEm: null }),
];
const CELULARES = () => [
  { ...UM, id: 'a1', colaboradorId: 'c1', nome: 'Galaxy A54', sistema: 'android', usadoEm: ha(0) },
  { ...UM, id: 'a2', colaboradorId: 'c1', nome: 'iPhone 13', sistema: 'ios', usadoEm: ha(24 * 20) },
  { ...UM, id: 'a3', colaboradorId: 'c3', nome: 'Samsung Galaxy Tab S10 Ultra 5G da recepção', sistema: 'android', usadoEm: ha(24 * 9) },
];
const empresa = (id, nome, o = {}) => ({ ...TELA.empresas[0], id, nome, liberado: true, liberadoEm: '2027-01-02T15:00:00Z', por: 'Pessoa da DMS', pessoas: 3, celulares: 4, naSemana: 2, ...o });
const LIBERADA = empresa('e1', 'Lanchonete Exemplo');
const SEM = empresa('e2', 'Pizzaria e Restaurante Exemplo da Praça Central', { liberado: false, liberadoEm: null, por: null, pessoas: 0, celulares: 0, naSemana: 0 });
const DENUNCIAS = [
  { ...TELA.denuncias[0], id: 'd1', empresa: 'Lanchonete Exemplo', motivo: 'O número da venda de ontem não é esse: deu outro valor no relatório de vendas.', em: ha(30) },
  { ...TELA.denuncias[0], id: 'd2', empresa: 'Lanchonete Exemplo', motivo: null, em: ha(24 * 40) },
];

const servidor = (o = {}) => ({
  quem: 'presidente', perfil: 'diretoria', ativo: true, celulares: CELULARES(), pessoas: AS_PESSOAS, falha: null, ligado: true, empresas: [LIBERADA], denuncias: DENUNCIAS, mudou: false, envios: [], leituras: [], ...o,
});

async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  const metodo = req.method();
  if (metodo !== 'GET') S.envios.push([`${metodo} ${p}`, JSON.parse(req.postData() || 'null')]);
  else if (/celulares|app-do-mister/.test(p)) S.leituras.push(p + u.search);
  if (p === '/mister/celulares') {
    if (S.falha) return responder(route, { statusCode: S.falha, code: 'INTERNAL_ERROR', message: 'Erro interno' }, S.falha);
    return responder(route, S.ativo ? { ativo: true, celulares: S.celulares } : R['celulares · sem o aplicativo']);
  }
  const desligar = /^\/mister\/celulares\/([^/]+)\/desligar$/.exec(p);
  if (desligar) {
    S.celulares = S.celulares.filter((c) => c.id !== desligar[1]);
    return responder(route, { ok: true });
  }
  if (p === '/mister/pessoas') return responder(route, { disponivel: true, numeroDoMister: '5521900000000', souPresidente: S.quem === 'presidente', total: S.pessoas.length, pessoas: S.pessoas });
  if (p === '/mister/whatsapp') return responder(route, { disponivel: true, ligado: true, final: '4321', ligadoEm: '2026-11-02T15:00:00Z', codigo: null });
  if (p === '/mister/pin-de-aprovacao') return responder(route, { disponivel: true, criadoEm: '2026-12-20T15:00:00Z', trocadoEm: null });
  if (p === '/mister/para-voce/contagem') return responder(route, { espera: 0 });
  if (p === '/mister/avisos/historico') return responder(route, { avisos: [] });
  if (p === '/ia/chave') return responder(route, { origem: 'incluida', chave: null });
  if (p === '/modulos/meus') return responder(route, { mister: true });
  if (p === '/distribuicao/me') return responder(route, { sub: 'u1', nome: 'Suporte do Teste', perfil: S.perfil });
  if (p === '/distribuicao/app-do-mister') {
    if (S.falha) return responder(route, { statusCode: S.falha, code: 'INTERNAL_ERROR', message: 'Erro interno' }, S.falha);
    const busca = u.searchParams.get('busca') ?? '';
    const todas = [...S.empresas, ...(S.empresas.some((e) => e.id === SEM.id) ? [] : [SEM])];
    return responder(route, { ...TELA, ligado: S.ligado, busca, empresas: busca ? todas.filter((e) => e.nome.toLowerCase().includes(busca.toLowerCase())) : S.empresas.filter((e) => e.liberado), denuncias: S.denuncias });
  }
  const liberar = /^\/distribuicao\/app-do-mister\/empresas\/([^/]+)$/.exec(p);
  if (liberar) {
    if (S.mudou) return responder(route, { statusCode: 409, code: 'MUDOU', message: 'Esta empresa mudou desde que você abriu a tela. Confira de novo.' }, 409);
    const { liberado } = JSON.parse(req.postData());
    const agora = { ...[...S.empresas, SEM].find((e) => e.id === liberar[1]), liberado, liberadoEm: liberado ? ha(0) : null, por: 'Suporte do Teste' };
    S.empresas = [...S.empresas.filter((e) => e.id !== agora.id), agora];
    return responder(route, { ...R['console · liberou'], empresa: agora });
  }
  return responder(route, p.startsWith('/distribuicao/') && metodo === 'GET' ? [] : {});
}

export default async function roteiroAppDoMister({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  async function abrir(w, S, caminho, espera) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx);
    await ctx.addInitScript(([loja, dms]) => {
      localStorage.setItem('regen_token', loja);
      localStorage.setItem('regem_dist_token', dms);
    }, [tokenFalso(PESSOAS[S.quem]), tokenFalso({ escopo: 'distribuicao', perfil: S.perfil, nome: 'Suporte do Teste' })]);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', (route) => atender(route, S).catch((e) => !/closed|handled/i.test(String(e?.message)) && erros.push(umaLinha(e?.message))));
    await page.goto(base + caminho);
    await page.locator(espera).first().waitFor({ state: 'visible', timeout: 20000 });
    return { ctx, page, erros, main: page.locator('main') };
  }
  const fim = async ({ ctx, erros }, onde) => {
    ok(!erros.length, `${onde}: sem erro na página (${umaLinha(erros.join(' | '), 300)})`);
    await ctx.close();
  };
  const PESSOAS_TELA = ['/mister?parte=pessoas', 'text=Quem fala com o Mister'];
  const noConsole = async (w, S) => {
    const a = await abrir(w, S, '/distribuicao', 'nav button:has-text("Frota")');
    await a.page.locator('nav').getByRole('button', { name: 'App do Mister', exact: true }).click();
    await a.page.locator('#console-app-mister-titulo').waitFor({ timeout: 15000 });
    return a;
  };
  const naEmpresa = (page, nome) => page.locator(`[data-empresa="${nome}"]`);

  // ── cada largura, com cada peça aberta ──
  for (const w of larguras) {
    const S = servidor();
    const a = await abrir(w, S, ...PESSOAS_TELA);
    const desligar = a.main.getByRole('button', { name: 'Desligar o celular Galaxy A54 · Android', exact: true }).locator('visible=true');
    await desligar.waitFor({ timeout: 15000 });
    await conferir(a.page, `${w} · Pessoas com os celulares`, desligar, 'main');
    if (w === 375 || w === 768 || w === 1280) await a.page.screenshot({ path: foto(`app-pessoas-${w}.png`), fullPage: true });
    await desligar.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await desligar.click();
    await conferir(a.page, `${w} · o diálogo de desligar`, alerta(a.page, 'Desligar o seu celular'), PAINEIS);
    await esc(a.page, alerta(a.page, 'Desligar o seu celular'), null, `${w} · o diálogo`);
    await fim(a, `${w} · Pessoas`);

    const r = await abrir(w, servidor(), '/mister?parte=resumo', '#mister-aplicativo');
    await conferir(r.page, `${w} · o cartão do Resumo`, r.main.getByRole('region', { name: 'Aplicativo do Mister' }), 'main');
    await fim(r, `${w} · Resumo`);

    const c = await noConsole(w, servidor({ empresas: [LIBERADA, empresa('e3', 'Rede de Hamburguerias com um Nome Bem Comprido Filial Norte', { pessoas: 1234, celulares: 2345, naSemana: 1111 })] }));
    await naEmpresa(c.page, 'Lanchonete Exemplo').waitFor({ timeout: 15000 });
    await conferir(c.page, `${w} · o console`, c.page.getByRole('list', { name: 'As respostas denunciadas' }), 'main');
    if (w === 375 || w === 1280) await c.page.screenshot({ path: foto(`app-console-${w}.png`), fullPage: true });
    await naEmpresa(c.page, 'Lanchonete Exemplo').getByRole('button').click();
    await conferir(c.page, `${w} · tirar o aplicativo`, alerta(c.page, 'Tirar o aplicativo de Lanchonete Exemplo?'), PAINEIS);
    await fim(c, `${w} · console`);
  }

  // ── Pessoas: o que aparece, e desligar ──
  {
    const S = servidor();
    const a = await abrir(1280, S, ...PESSOAS_TELA);
    const linha = (nome) => a.main.locator('table tbody tr', { hasText: nome });
    await chega(linha('Ana Souza'), ['Galaxy A54 · Android', 'Usou hoje às', 'iPhone 13']);
    ok(/Usou em \d\d\/\d\d/.test(await linha('Ana Souza').innerText()), 'a presidente, com os dois celulares e quando usou cada um');
    ok(/Ainda não entrou no aplicativo\./.test(await linha('Carlos Lima').innerText()), 'quem tem o WhatsApp ligado e não entrou: "Ainda não entrou no aplicativo."');
    ok(/não ligado/.test(await linha('Davi Reis').innerText()) && !/aplicativo/.test(await linha('Davi Reis').innerText()), 'quem não ligou o WhatsApp: só o que falta ligar');
    const dela = linha('Maria Aparecida').getByRole('button', { name: 'Desligar o celular Samsung Galaxy Tab S10 Ultra 5G da recepção · Android', exact: true });
    const dialogo = alerta(a.page, 'Desligar o celular de Maria Aparecida dos Santos Albuquerque');
    await dela.click();
    ok(/fecha no Samsung Galaxy Tab S10 Ultra 5G da recepção · Android e pede o código de novo\. O WhatsApp desta pessoa continua ligado/.test((await dialogo.innerText()).replace(/\s+/g, ' ')), 'o diálogo diz qual celular e que o WhatsApp continua');
    await botao(dialogo, 'Cancelar').click();
    ok((await sumiu(dialogo)) && !S.envios.length, 'cancelar não manda nada');
    await dela.click();
    await botao(dialogo, 'Desligar').click();
    ok((await sumiu(dialogo)) && JSON.stringify(S.envios) === '[["POST /mister/celulares/a3/desligar",{}]]', `desligar manda o celular certo (${JSON.stringify(S.envios)})`);
    ok(await ate(async () => /Ainda não entrou no aplicativo\./.test(await linha('Maria Aparecida').innerText())), 'e a lista se lê de novo');
    await botao(linha('Carlos Lima'), 'Desligar').click();
    ok(/O aplicativo do Mister sai junto\./.test(await alerta(a.page, 'Desligar o WhatsApp de Carlos Lima').innerText()), 'desligar o WhatsApp avisa que o aplicativo sai junto');
    await fim(a, 'Pessoas');
  }
  {
    const S = servidor({ quem: 'gerente', pessoas: [{ ...AS_PESSOAS[1], voce: true }], celulares: [{ ...CELULARES()[0], id: 'a9', colaboradorId: 'c2' }] });
    const a = await abrir(1280, S, ...PESSOAS_TELA);
    await a.main.getByRole('button', { name: 'Desligar o celular Galaxy A54 · Android', exact: true }).click();
    await botao(alerta(a.page, 'Desligar o seu celular'), 'Desligar').click();
    ok(await ate(() => S.envios.length === 1 && S.envios[0][0] === 'POST /mister/celulares/a9/desligar'), 'o gerente desliga o dele');
    await fim(a, 'Pessoas do gerente');
  }

  // ── sem o aplicativo, e a leitura que falha ──
  {
    const a = await abrir(1280, servidor({ ativo: false }), ...PESSOAS_TELA);
    await a.main.locator('table tbody tr').first().waitFor();
    await dormir(400);
    ok(!/Aplicativo no |no aplicativo/.test(await a.main.innerText()), 'sem o aplicativo, Pessoas fica como sempre');
    await fim(a, 'Pessoas sem o aplicativo');
    const r = await abrir(1280, servidor({ ativo: false }), '/mister?parte=resumo', '#mister-etapas');
    await dormir(400);
    ok((await r.page.locator('#mister-aplicativo').count()) === 0, 'e o Resumo também');
    await fim(r, 'Resumo sem o aplicativo');
    const S = servidor({ falha: 500 });
    const f = await abrir(1280, S, ...PESSOAS_TELA);
    const aviso = f.main.getByRole('alert').filter({ hasText: 'Não consegui ler os celulares com o aplicativo do Mister.' });
    await aviso.waitFor({ timeout: 15000 });
    ok((await f.main.locator('table tbody tr').count()) === 4 && !/Erro interno/.test(await f.main.innerText()), 'a leitura que falha não derruba a lista, nem mostra a frase de dentro');
    S.falha = null;
    await botao(aviso, 'Tentar de novo').click();
    ok((await sumiu(aviso)) && (await ate(async () => /Galaxy A54/.test(await f.main.innerText()))), '"Tentar de novo" lê os celulares');
    await fim(f, 'Pessoas com a falha');
  }
  {
    const r = await abrir(1280, servidor(), '/mister?parte=resumo', '#mister-aplicativo');
    const cartao = r.main.getByRole('region', { name: 'Aplicativo do Mister' });
    ok(await chega(cartao, ['2 de 3 pessoas ligadas usam o aplicativo.']), 'o cartão conta quem usa entre quem tem o WhatsApp ligado');
    await botao(cartao, 'Ver os celulares').click();
    ok(await ate(async () => /Quem fala com o Mister/.test(await r.main.innerText())), '"Ver os celulares" abre Pessoas');
    await fim(r, 'o cartão do Resumo');
  }

  // ── o console ──
  {
    const S = servidor();
    const c = await noConsole(1280, S);
    await chega(c.main, ['Empresas com o aplicativo: 1.', '3 pessoas em 4 celulares; 2 pessoas abriram nos últimos 7 dias.', 'Liberada em 02/01/2027, por Pessoa da DMS.', 'Sem motivo escrito.']);
    await c.page.getByLabel('Buscar empresa').fill('pizzaria');
    await c.page.getByRole('button', { name: 'Buscar', exact: true }).click();
    const nova = naEmpresa(c.page, SEM.nome);
    await nova.waitFor({ timeout: 15000 });
    ok(S.leituras.at(-1) === '/distribuicao/app-do-mister?busca=pizzaria' && /sem o aplicativo/.test(await nova.innerText()), 'a busca acha a empresa que não tem o aplicativo');
    const pergunta = alerta(c.page, `Liberar o aplicativo para ${SEM.nome}?`);
    await nova.getByRole('button').click();
    await botao(pergunta, 'Liberar').click();
    ok((await sumiu(pergunta)) && JSON.stringify(S.envios) === '[["POST /distribuicao/app-do-mister/empresas/e2",{"liberado":true,"visto":false}]]', `liberar leva o que a tela mostrava (${JSON.stringify(S.envios)})`);
    ok((await chega(nova, ['com o aplicativo', 'Ninguém entrou ainda.'])) && (await chega(c.main, ['Quem já tem o WhatsApp ligado ao Mister pode entrar.'])), 'e a linha muda na hora');
    S.mudou = true;
    const antes = S.leituras.length;
    await nova.getByRole('button').click();
    await botao(alerta(c.page, `Tirar o aplicativo de ${SEM.nome}?`), 'Tirar o aplicativo').click();
    ok((await chega(c.main, ['Esta empresa mudou desde que você abriu a tela.'])) && (await ate(() => S.leituras.length > antes)), 'o que mudou no meio é recusado, e a lista se lê de novo');
    await fim(c, 'console');

    const d = await noConsole(1280, servidor({ ligado: false, empresas: [], denuncias: [] }));
    ok(await chega(d.main, ['O aplicativo está desligado no servidor (APP_DO_MISTER).', 'Nenhuma empresa tem o aplicativo.', 'Nenhuma até agora.']), 'desligado no servidor e sem nenhuma empresa: a tela diz os dois');
    await fim(d, 'console vazio');

    const t = await abrir(1280, servidor({ perfil: 'tecnico' }), '/distribuicao', 'nav button:has-text("Frota")');
    ok((await t.page.locator('nav').getByRole('button', { name: 'App do Mister', exact: true }).count()) === 0, 'a aba é só da Diretoria');
    await fim(t, 'console do Técnico');
  }
}
