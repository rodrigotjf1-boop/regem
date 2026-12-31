// O SERVIDOR SIMULADO e o palco do roteiro das avaliações com resposta (`avaliacoes-resposta.mjs`; mig 647 —
// `mockups/regem-avaliacoes-e-clientes.html`, fases RC1 e RC2).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `avaliacoes-resposta-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela
// `avaliacoes-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). Um filtro, um texto a conferir ou uma
// avaliação que a spec não gravou é uma resposta que este servidor não tem, e a parte reprova. Nomes, textos e números são inventados.
import { readFileSync } from 'node:fs';
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { corpoDo, provas } from './cozinha.mjs';
import { ate, conferencias, dormir, painel, relogioEm } from './medidas.mjs';

export const R = JSON.parse(readFileSync(new URL('./avaliacoes-resposta-respostas.json', import.meta.url), 'utf8'));
/** A falha de dentro do servidor: a frase dela nunca chega à pessoa. */
export const FALHA = { status: 500, corpo: { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' } };
/** O instante em que a spec gravou as respostas. */
const AGORA = Date.parse('2027-01-14T10:00:00-03:00');

const BASE = '/avaliacoes';
export const TELA = `GET ${BASE}`;
export const UMA = `GET ${BASE}/:id`;
export const O_PIN = `GET ${BASE}/aprovacao`;
export const CONFERIR = `POST ${BASE}/:id/conferir`;
export const ESCREVER = `POST ${BASE}/:id/escrever`;
export const PUBLICAR = `POST ${BASE}/:id/publicar`;
export const DEIXAR = `POST ${BASE}/:id/nao-responder`;
export const DECIDIR = `POST ${BASE}/motivos/decidir`;
export const LER = `POST ${BASE}/ler`;
export const LIGAR = `POST ${BASE}/google/ligar`;
export const CONCLUIR = `POST ${BASE}/google/concluir`;
export const PERFIS = `GET ${BASE}/google/perfis`;
export const ESCOLHER = `POST ${BASE}/google/escolher`;
export const DESLIGAR = `POST ${BASE}/google/desligar`;
export const CRIAR_O_PIN = 'PATCH /mister/pin-de-aprovacao';
export const MODULOS = 'GET /modulos/meus';
export const DO_CARDAPIO = 'GET /delivery/avaliacoes';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** As do desenho, pelo apelido da spec: i1 a i6 (iFood), g1 e g2 (Google), r1 a r5 (Regem). */
export const DO_DESENHO = R.gavetas;
export const A_PARTE = R['à parte'];
const porId = (gavetas) => Object.fromEntries(Object.values(gavetas).map((g) => [g.id, g]));
/** O que o servidor devolveu ao publicar cada uma: duas saíram, uma o iFood não respondeu e a outra ficou sem a confirmação dele. */
export const AO_PUBLICAR = porId([R['publicada · iFood'], R['publicada · Google'], R['não saiu · iFood'], R['conferindo · iFood']]);
export const LOJAS = R.telas[''].lojas;

/** A lista gravada para esta consulta. A comprida existe com dois limites; as outras, só com o primeiro. */
function lista(S, consulta) {
  const filtro = [...consulta]
    .filter(([campo]) => campo !== 'limite')
    .map((par) => par.join('='))
    .join('&');
  return consulta.get('limite') === '50' ? S.telas[filtro] : S.maisLinhas[`${filtro}|${consulta.get('limite')}`];
}
/** A avaliação que uma gravação devolveu passa a ser a que a próxima leitura traz. */
const guardar = (S, a) => (a ? (S.gavetas[a.id] = a) : null);

/** O que cada rota responde quando a parte não pede outra coisa. O que o `depois` mudou já entrou: a resposta é a de agora. */
const DE_SEMPRE = {
  [TELA]: (S, { consulta }) => lista(S, consulta),
  [UMA]: (S, { id }) => S.gavetas[id],
  [O_PIN]: (S) => S.pin,
  [CONFERIR]: (S, { id, corpo }) => R[S.gavetas[id]?.lugar === 'google' ? 'conferido · Google' : 'conferido · iFood'][corpo.texto],
  [ESCREVER]: (S, { id }) => (R.escrita.id === id ? guardar(S, R.escrita) : null),
  [PUBLICAR]: (S, { id }) => guardar(S, AO_PUBLICAR[id]),
  [DEIXAR]: (S, { id }) => (R['não responder'].id === id ? guardar(S, R['não responder']) : null),
  [DECIDIR]: (_, { corpo }) => R[corpo.decisao === 'avisada' ? 'motivo · o recado vai' : 'motivo · agora não'],
  [LER]: (_, { corpo }) => R[corpo.lugar === 'google' ? 'ler · o Google' : 'ler · o iFood'],
  [LIGAR]: () => R['google · o endereço'],
  [CONCLUIR]: (S) => S.volta,
  [PERFIS]: (S) => S.perfis,
  [ESCOLHER]: () => R['google · escolhido'],
  [DESLIGAR]: () => R['google · desligado'],
};
/** O resto do app, que tem os roteiros dele: só o que a tela precisa para abrir. */
const DO_APP = {
  [MODULOS]: (S) => S.modulos,
  // A tela de sempre, com o que ela lê (o roteiro dela é o `avaliacoes.mjs`).
  [DO_CARDAPIO]: () => ({
    periodo: '7', ajustes: { ativa: true, casoAte: 2, prazoDias: 7 }, kpis: { avaliacoes: 3, media: 4.3, entregues: 12, notas: { 1: 0, 2: 0, 3: 1, 4: 0, 5: 2 } }, lista: [], mais: false,
  }),
  [CRIAR_O_PIN]: () => ({ disponivel: true, criadoEm: '2027-01-14T13:00:00Z', trocadoEm: '2027-01-14T13:00:00Z' }),
};

const PERM = { delivery: true, loja: { ver: true, criar: true, editar: true, excluir: true } };
const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Helena Prado', perm: PERM },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: LOJAS[0].id, perm: PERM },
  supervisao: { cat: 'supervisao', perfil: 'supervisao', nome: 'Rafael Nunes', uni: LOJAS[0].id, perm: PERM },
};

export const servidor = (mudou = {}) => ({
  quem: 'presidente',
  modulos: { avaliacoes_com_resposta: true },
  /** A lista de cada filtro, como a tela pede: "sit=responder", "busca=batata". */
  telas: R.telas,
  /** "filtro|limite" → a lista maior, depois do "Mostrar mais". */
  maisLinhas: {},
  gavetas: { ...porId(DO_DESENHO), ...porId(A_PARTE) },
  pin: R['pin · com o PIN'],
  volta: R['google · voltou ligada'],
  perfis: R['google · os perfis'],
  /** Cada chamada que chegou, com `:id` no lugar do id; a leitura, com a consulta. */
  pedidos: [],
  /** Cada envio que chegou: a rota, o id do caminho e o corpo campo a campo. */
  envios: [],
  /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
  desconhecidos: [],
  /** rota → as respostas das próximas chamadas, no lugar das de sempre: `{ status, corpo }` gravada ou 'queda' (a resposta se perde). */
  proximas: {},
  /** rota → o que muda neste servidor a cada gravação que dá certo. */
  depois: {},
  /** rota → a promessa que a PRÓXIMA chamada espera (`segurar`). */
  portoes: {},
  ...mudou,
});
/** O mesmo servidor, com uma lista só: a sem filtro. */
export const comATela = (nome, mudou = {}) => servidor({ telas: { '': R[nome] }, ...mudou });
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
/** As consultas da lista, na ordem, sem o limite de sempre. */
export const consultas = (S) => S.pedidos.filter((p) => p === TELA || p.startsWith(`${TELA}?`)).map((p) => decodeURIComponent(p.slice(TELA.length + 1).replace(/\+/g, ' ')).replace(/&?limite=50$/, ''));
export const vezes = (S, rota) => S.pedidos.filter((r) => r === rota || r.startsWith(`${rota}?`)).length;

async function atender(route, S) {
  const req = route.request();
  const metodo = req.method();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  const id = p.match(UUID)?.[0] ?? null;
  const rota = `${metodo} ${p.replace(UUID, ':id')}`;
  const deSempre = DE_SEMPRE[rota] ?? DO_APP[rota];
  if (!deSempre) {
    // Uma gravação que a parte não espera também não pode passar calada.
    if (p.startsWith(BASE) || /^(POST|PUT|PATCH|DELETE) \/(delivery|atendimento|integracoes|chamados)/.test(rota)) S.desconhecidos.push(rota);
    return responder(route, metodo === 'GET' ? [] : {});
  }

  S.pedidos.push(`${rota}${metodo === 'GET' ? u.search : ''}`);
  const corpo = metodo === 'GET' ? null : corpoDo(req);
  if (corpo) S.envios.push({ rota, id, corpo });
  // A resposta é decidida na chegada: a que ficou presa volta como era, também depois de uma leitura mais nova.
  const proxima = S.proximas[rota]?.shift();
  if (!proxima) Object.assign(S, S.depois[rota]?.shift());
  const resposta = proxima ?? { status: 200, corpo: deSempre(S, { id, corpo, consulta: u.searchParams }) };
  if (S.portoes[rota]) {
    const portao = S.portoes[rota];
    delete S.portoes[rota];
    await portao;
  }
  if (resposta === 'queda') return route.abort('connectionreset');
  if (resposta.corpo === undefined || resposta.corpo === null) {
    S.desconhecidos.push(`${rota}: nada gravado para ${umaLinha(JSON.stringify(corpo ?? u.search), 200)}`);
    return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
  }
  return responder(route, resposta.corpo, resposta.status);
}

export const TITULO = '#avaliacoes-de-todos-titulo';
/** A página do Google em que o presidente autoriza: aqui, só um título. Nada sai desta máquina. */
export const NO_GOOGLE = 'O Google de mentira';

/** Abrir a tela, os painéis, a foto e o fim de cada parte. */
export function palco({ nav, base, ok, foto }) {
  const { conferir, esc } = conferencias(ok);
  const p = provas(ok);
  const alturaDe = (w) => (w < 700 ? 820 : 900);

  async function abrir(w, { S = servidor(), caminho = '/delivery/avaliacoes', espera = TITULO } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await relogioEm(ctx, AGORA);
    await comALojaEscolhida(ctx, LOJAS[0].id);
    await ctx.addInitScript((jwt) => {
      if (!localStorage.getItem('regen_token')) localStorage.setItem('regen_token', jwt);
    }, tokenFalso(PESSOAS[S.quem]));
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    // O que a tela diz no console só interessa quando ela não abre.
    const noConsole = [];
    page.on('console', (m) => m.type() === 'error' && noConsole.push(m.text()));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('https://accounts.google.com/**', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<title>${NO_GOOGLE}</title><h1>${NO_GOOGLE}</h1>` }));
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
  /** O fim de cada parte: nenhum erro na página, a tela de pé e nada pedido fora do que o servidor tem. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!(await page.getByText('Algo deu errado', { exact: true }).count()), `${onde}: a tela não caiu`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 400)})` : ''}`);
    await page.close();
    await ctx.close();
  }
  /** Uma parte do roteiro: a que para é uma falha, e as outras seguem. */
  async function parte(fazer) {
    try {
      await fazer();
    } catch (e) {
      const linha = /avaliacoes-resposta\.mjs:(\d+)/.exec(String(e?.stack))?.[1];
      ok(false, `a parte parou${linha ? ` na linha ${linha}` : ''}: ${umaLinha(e?.message, 900)}`);
      for (const ctx of nav.contexts()) await ctx.close().catch(() => {});
    }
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
  /** A tela sem nenhum painel, com o cursor de volta no título ou no botão que abriu. */
  const semPainel = (page) => ate(async () => (await page.locator('[role="dialog"], [role="alertdialog"]').count()) === 0);
  return { abrir, fim, parte, abrirPainel, tirar, conferir, esc, semPainel, ...p };
}

/** No celular, a barra de baixo fica por cima do fim da página: a peça vem para o meio, como a pessoa faz, e só então o toque. */
export async function tocar(loc) {
  await loc.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await loc.click();
}
