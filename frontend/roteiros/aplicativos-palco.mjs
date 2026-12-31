// O PALCO dos roteiros da peça "A loja certa em todos os aplicativos" (`mockups/regem-lojas-nos-aplicativos.html`): quem atende as rotas com as
// respostas gravadas, e o abrir, medir e fechar de cada parte. Cada roteiro traz as respostas, as rotas e as pessoas dele:
// `lojas-nos-aplicativos`, `cancelamentos-para-contestar` e `bebida-pela-internet`. O `quem-teve-problema`, de outra peça, usa o mesmo palco.
//
// Aqui nada decide o que o servidor responde: cada parte diz quais respostas gravadas vêm, na ordem (`S.proximas`), e uma gravação que ela não
// esperava reprova (`S.desconhecidos`).
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { corpoDo, provas } from './cozinha.mjs';
import { ate, conferencias, dormir, painel, PAINEIS, valoresPartidos } from './medidas.mjs';

// ── o servidor simulado ──────────────────────────────────────────────────────────────────────────

/** O que todo servidor simulado anota, e o que a parte manda responder. */
export const doServidor = () => ({
  /** Cada chamada que chegou. */
  pedidos: [],
  /** Cada leitura que chegou, com o que veio depois do "?". */
  consultas: [],
  /** Cada envio que chegou: a rota, o corpo campo a campo e, na rota de um registro, qual. */
  envios: [],
  /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
  desconhecidos: [],
  /** rota → as próximas respostas: o nome de uma gravada, a própria resposta, ou 'queda' (ela se perde no caminho). */
  proximas: {},
  /** rota → a promessa que a PRÓXIMA chamada espera (`segurar`). */
  portoes: {},
});
/** A próxima chamada da rota fica sem resposta até o `soltar()`. */
export function segurar(S, rota) {
  let soltar;
  S.portoes[rota] = new Promise((r) => {
    soltar = r;
  });
  return soltar;
}
/** Os corpos mandados nesta rota, na ordem. */
export const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
/** De quais registros foram os envios desta rota (`…/:id/…`), na ordem. */
export const deQuais = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.id);
export const vezes = (S, rota) => S.pedidos.filter((r) => r === rota).length;

const UM_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** Uma gravação destas que a parte não espera também não pode passar calada. */
const GRAVACAO = /^(POST|PUT|PATCH|DELETE) \/(produtos|catalogo|integracoes|delivery|estoque|lucro|atendimento)/;

/**
 * Quem responde às chamadas da tela. `respostas`: as gravadas; `raiz`: o começo das rotas da peça, ou a lista deles; `deSempre` e `doApp`:
 * rota → o que ela devolve quando a parte não pede outra coisa; `daParte`: as que só respondem com o que a parte mandou; `guardar(S, gravada,
 * id, rota)`: o que a leitura seguinte mostra depois desta resposta; `corpoDe(gravada)`: o que vai à tela (sem ela, a gravada inteira).
 * A rota de um registro se escreve com `:id`.
 */
export function quemAtende({ respostas, raiz, deSempre, doApp = {}, daParte = [], guardar = () => {}, corpoDe = (r) => r, semRota = () => undefined }) {
  const daPeca = (p) => [raiz].flat().some((r) => p.startsWith(r));
  /** A resposta que a parte pediu: a recusa gravada traz o status; o resto é 200. */
  function aPedida(proxima) {
    const r = typeof proxima === 'string' ? respostas[proxima] : proxima;
    if (r === undefined) throw new Error(`nada gravado com o nome "${proxima}"`);
    return typeof r?.status === 'number' ? r : { status: 200, corpo: corpoDe(r), gravada: r };
  }
  return async function atender(route, S) {
    const req = route.request();
    const metodo = req.method();
    const u = new URL(req.url());
    const p = u.pathname.replace(/^.*\/api\/v1/, '');
    const id = daPeca(p) ? (UM_ID.exec(p)?.[0] ?? null) : null;
    const rota = `${metodo} ${id ? p.replace(id, ':id') : p}`;
    const responde = deSempre[rota] ?? doApp[rota];
    const soDaParte = daParte.includes(rota);
    if (!responde && !soDaParte) {
      if (daPeca(p) || GRAVACAO.test(rota)) S.desconhecidos.push(rota);
      const outra = semRota(rota);
      return outra ? responder(route, outra.corpo, outra.status) : responder(route, metodo === 'GET' ? [] : {});
    }

    S.pedidos.push(rota);
    if (metodo === 'GET') S.consultas.push({ rota, busca: u.search });
    const corpo = metodo === 'GET' ? null : corpoDo(req);
    if (corpo) S.envios.push(id ? { rota, corpo, id } : { rota, corpo });
    // A resposta é decidida na chegada: a que ficou presa volta como era, também depois de uma leitura mais nova.
    const proxima = S.proximas[rota]?.shift();
    if (!proxima && soDaParte) {
      S.desconhecidos.push(`${rota}: a parte não disse o que responder a ${umaLinha(JSON.stringify(corpo), 200)}`);
      return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
    }
    let resposta = null;
    if (proxima) resposta = proxima === 'queda' ? null : aPedida(proxima);
    else {
      const r = responde(S, { corpo, id, consulta: u.searchParams });
      resposta = typeof r?.status === 'number' ? r : { status: 200, corpo: r, gravada: r };
    }
    if (resposta?.gravada) guardar(S, resposta.gravada, id, rota);
    if (S.portoes[rota]) {
      const portao = S.portoes[rota];
      delete S.portoes[rota];
      await portao;
    }
    return resposta ? responder(route, resposta.corpo, resposta.status) : route.abort('connectionreset');
  };
}

// ── o palco ──────────────────────────────────────────────────────────────────────────

/**
 * Abrir a tela, os painéis, a foto e o fim de cada parte. `arquivo`: o do roteiro, para dizer em que linha a parte parou; `servidor()`: o estado
 * de fábrica; `naPagina(page, S)`: o que mais a página precisa, antes de abrir.
 */
export function palco({ nav, base, ok, foto }, { arquivo, atender, pessoas, servidor, caminho: deFabrica, espera: oTitulo, naPagina = async () => {} }) {
  const { conferir: medida, esc } = conferencias(ok);
  const p = provas(ok);
  const alturaDe = (w) => (w < 700 ? 820 : 900);

  async function abrir(w, { S = servidor(), caminho = deFabrica, espera = oTitulo } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => {
      if (jwt && !localStorage.getItem('regen_token')) localStorage.setItem('regen_token', jwt);
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => void (window.copiado = t) } });
    }, S.quem ? tokenFalso(pessoas[S.quem]) : null);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    // O que a tela diz no console só interessa quando ela não abre.
    const noConsole = [];
    page.on('console', (m) => m.type() === 'error' && noConsole.push(m.text()));
    await page.route('**/socket.io/**', (r) => r.abort());
    await naPagina(page, S);
    // Um erro aqui dentro deixaria a tela esperando para sempre: ele aparece no fim da parte.
    await page.route('**/api/v1/**', (route) =>
      atender(route, S).catch((e) => {
        if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 120));
      }),
    );
    await page.goto(base + caminho);
    await page
      .locator(espera)
      .first()
      .waitFor({ state: 'visible', timeout: 20000 })
      .catch(async (e) => {
        const naTela = umaLinha(await page.locator('body').innerText().catch(() => ''), 300);
        const motivos = umaLinha([...erros, ...S.desconhecidos, ...noConsole].join(' | '), 600);
        throw new Error(`a tela não abriu (${caminho}, em ${w} px, esperando ${espera}). Na tela: ${naTela || 'nada'}. Erros: ${motivos || 'nenhum'}.`, { cause: e });
      });
    return { ctx, page, erros, S, main: page.locator('main') };
  }
  /** O fim de cada parte: nenhum erro na página e nada pedido fora do que o servidor tem. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!(await page.getByText('Algo deu errado', { exact: true }).count()), `${onde}: a tela não caiu`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 400)})` : ''}`);
    const sobrou = Object.entries(S.proximas).filter(([, l]) => l.length).map(([rota]) => rota);
    ok(!sobrou.length, `${onde}: cada resposta preparada foi pedida${sobrou.length ? ` (sobrou em ${sobrou.join(', ')})` : ''}`);
    await page.close();
    await ctx.close();
  }
  /** Uma parte do roteiro: a que para é uma falha, e as outras seguem. */
  async function parte(fazer) {
    try {
      await fazer();
    } catch (e) {
      const linha = String(e?.stack).split(`${arquivo}:`)[1]?.match(/^\d+/)?.[0];
      ok(false, `a parte parou${linha ? ` na linha ${linha}` : ''}: ${umaLinha(e?.message, 900)}`);
      for (const ctx of nav.contexts()) await ctx.close().catch(() => {});
    }
  }
  /** A peça aberta e inteira, e nenhum valor em reais partido em duas linhas. */
  async function conferir(page, rotulo, peca, sel = PAINEIS) {
    await medida(page, rotulo, peca, sel);
    let partidos = [];
    await ate(async () => !(partidos = await valoresPartidos(page, sel)).length, 2000);
    ok(!partidos.length, `${rotulo}: nenhum valor partido${partidos.length ? ` (${umaLinha(partidos.join('; '), 300)})` : ''}`);
  }
  /** Toca no botão, espera o painel com os trechos e mede com ele aberto. */
  async function abrirPainel(page, alvo, nome, rotulo, trechos = []) {
    await tocar(alvo);
    const g = painel(page, nome);
    await p.mostra(g, trechos, `${rotulo}: o que está escrito`);
    await conferir(page, rotulo, g);
    return g;
  }
  /** A foto da tela, no estreito e no largo; `altura` para o que rola. */
  async function tirar(page, w, nome, altura) {
    if (![375, 1280].includes(w)) return;
    if (altura) await page.setViewportSize({ width: w, height: altura });
    await dormir(350); // a peça termina de entrar
    await page.screenshot({ path: foto(`${nome}-${w}.png`) });
    if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
  }
  return { abrir, fim, parte, abrirPainel, tirar, conferir, esc, ...p };
}

/** No celular, a barra de baixo fica por cima do fim da página: a peça vem para o meio, como a pessoa faz, e só então o toque. */
export async function tocar(loc) {
  await loc.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await loc.click();
}

/** A pessoa foi a outra aba do navegador e voltou: a tela lê de novo na volta. */
export const voltouAAba = (page) =>
  page.evaluate(() => {
    for (const estado of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => estado });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
