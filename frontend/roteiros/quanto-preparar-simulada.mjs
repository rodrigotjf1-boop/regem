// O SERVIDOR SIMULADO e o palco do roteiro do quanto preparar (`quanto-preparar.mjs`; mig 653 — `mockups/regem-quanto-preparar.html`,
// QP-1 a QP-7).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `quanto-preparar-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela
// `preparo-roteiro-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). Só a ordem aberta com a quantidade
// da pessoa e o ajuste salvo são refeitos aqui, com o que a tela mandou, e a primeira parte do roteiro prova que saem iguais aos gravados.
// Nomes e números são inventados.
import { readFileSync } from 'node:fs';
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { corpoDo, provas } from './cozinha.mjs';
import { conferencias, dormir, painel, PAINEIS } from './medidas.mjs';

const gravadas = (nome) => JSON.parse(readFileSync(new URL(`./${nome}`, import.meta.url), 'utf8'));
export const R = gravadas('quanto-preparar-respostas.json');
/** O grupo "O lixo" dos ajustes é de outra porta, gravada pela spec dela (`lixo-roteiro-pg.spec.ts`). */
export const DO_LIXO = gravadas('o-lixo-respostas.json');

const BASE = '/quanto-preparar';
export const LIGADO = `GET ${BASE}/disponivel`;
export const LISTA = `GET ${BASE}`;
export const ITEM = `GET ${BASE}/item`;
export const PREVISTO = `GET ${BASE}/previsto-e-real`;
export const ABRIR = `POST ${BASE}/ordens`;
export const ABRIR_UMA = `POST ${BASE}/ordem`;
export const TEM = `POST ${BASE}/tem`;
export const MUDAR = `PUT ${BASE}/item`;
export const DIA = `POST ${BASE}/dias`;
export const DESFAZER = `DELETE ${BASE}/dias/:id`;
export const AJUSTES = `GET ${BASE}/ajustes`;
export const SALVAR = `PUT ${BASE}/ajustes`;
export const AJUSTES_DO_LIXO = 'GET /lixo/ajustes';
export const SALVAR_O_LIXO = 'PUT /lixo/ajustes';
export const ORDENS = 'GET /ordens-producao';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** O item de cada linha da lista do desenho, pelo nome e pela loja. */
export const [CENTRO, NORTE] = R['lista · presidente'].lojas;
export const daLista = (nome, loja, lista = R['lista · presidente']) => lista.itens.find((i) => i.nome.startsWith(nome) && i.loja === loja.id);

/** As ordens como a porta as devolve, com a quantidade que a tela mandou e a unidade da ficha ("unidade"), que não é a do estoque ("un"). */
const aberta = (S, { loja, item, quantidade }) => {
  const { nome, unidade } = S.lista.itens.find((i) => i.loja === loja && i.item === item);
  return { loja, item, nome, quantidade, unidade: unidade === 'un' ? 'unidade' : unidade };
};
export const ordensDe = (S, { itens }) => ({ abertas: itens.map((i) => aberta(S, i)), jaEstavam: [], naoAbriu: [] });
export const ordemDe = (S, corpo) => ({ aberta: aberta(S, corpo), anotado: corpo.soHoje ? true : null });
/** Os ajustes com o que a tela mandou: só os campos que vieram mudam. */
export const comOsAjustes = (antes, corpo) => ({ ...antes, valores: { ...antes.valores, ...corpo } });
/** A gaveta de um item: a que a parte pediu, ou a primeira que a spec gravou para ele. */
const doItem = (S, consulta) => {
  const [loja, item] = [consulta.get('loja'), consulta.get('item')];
  const gravada = Object.entries(R).find(([nome, r]) => nome.startsWith('item · ') && r.linha.loja === loja && r.linha.item === item)?.[1];
  return S.vistas[`${item}|${loja}`] ?? gravada;
};

/** O que cada rota responde quando a parte não pede outra coisa. O que o `depois` mudou já entrou: a resposta é a de agora. */
const DE_SEMPRE = {
  [LIGADO]: (S) => S.ligado,
  [LISTA]: (S) => S.lista,
  [ITEM]: (S, { consulta }) => doItem(S, consulta),
  [PREVISTO]: (S) => S.previsto,
  [ABRIR]: (S, { corpo }) => ordensDe(S, corpo),
  [ABRIR_UMA]: (S, { corpo }) => ordemDe(S, corpo),
  [TEM]: (_, { corpo }) => ({ quanto: corpo.quanto }),
  [MUDAR]: () => R['item mudado'],
  [DIA]: (_, { corpo }) => R[corpo.tipo === 'contar' ? 'dia · contar a data' : 'dia · anotado'],
  [DESFAZER]: () => R['dia · desfeito'],
  [AJUSTES]: (S) => S.ajustes,
  [SALVAR]: (S, { corpo }) => ({ valores: (S.ajustes = comOsAjustes(S.ajustes, corpo)).valores }),
  [AJUSTES_DO_LIXO]: (S) => S.doLixo,
  [SALVAR_O_LIXO]: (S, { corpo }) => ({ valores: (S.doLixo = comOsAjustes(S.doLixo, corpo)).valores }),
};

/** Uma ordem da parte "Ordens", no formato de `GET /ordens-producao`. A tela tem o roteiro dela: aqui basta haver o que contar. */
const ordem = (id, fichaNome, status, horaInicio) => ({
  id, fichaNome, status, quantidadePlanejada: 10, quantidadeProduzida: null, unidade: 'kg', dataProducao: '2027-06-11', horaInicio, setorNome: 'Cozinha', colaboradorNome: null, motivo: null,
});
const DO_APP = {
  'GET /modulos/meus': () => ({}),
  [ORDENS]: (_, { consulta }) => (consulta.get('situacao') === 'abertas' ? [ordem('o1', 'Molho da casa', 'liberada', '16:10:00'), ordem('o2', 'Batata cortada', 'liberada', '16:45:00')] : []),
};

const PERM = { producao_kds: { ver: true, criar: true, editar: true } };
export const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Helena Prado', perm: PERM },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: NORTE.id, perm: PERM },
  cozinha: { cat: 'execucao', perfil: 'execucao', nome: 'Rafael Nunes', uni: NORTE.id, perm: PERM },
  /** Sem Pedidos de produção no perfil. */
  deFora: { cat: 'execucao', perfil: 'execucao', nome: 'Téo Ramos', uni: NORTE.id, perm: {} },
};

export const servidor = (mudou = {}) => ({
  quem: 'presidente',
  ligado: R.ligado,
  lista: R['lista · presidente'],
  /** "item|loja" → a gaveta que este servidor devolve, quando não é a primeira gravada. */
  vistas: {},
  previsto: R['previsto · presidente'],
  ajustes: R['ajustes · presidente'],
  doLixo: DO_LIXO['ajustes · presidente'],
  /** Cada chamada que chegou, com `:id` no lugar do id do caminho; a leitura, com a consulta. */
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
/** Como cada pessoa vê a mesma loja: o gerente e a cozinha, só a deles. */
export const visto = (quem, mudou = {}) => servidor({ quem, lista: R[`lista · ${quem}`], previsto: R['previsto · gerente'], ajustes: R['ajustes · gerente'], doLixo: DO_LIXO['ajustes · gerente'], ...mudou });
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
    if (p.startsWith(BASE) || p.startsWith('/lixo') || /^(POST|PUT|PATCH|DELETE) \/(ordens-producao|tarefas|insumos)/.test(rota)) S.desconhecidos.push(rota);
    return responder(route, metodo === 'GET' ? [] : {});
  }

  S.pedidos.push(`${rota}${metodo === 'GET' ? u.search : ''}`);
  const corpo = metodo === 'GET' ? null : corpoDo(req);
  if (corpo) S.envios.push({ rota, id, corpo });
  // A resposta é decidida na chegada: a que ficou presa volta como era, também depois de uma leitura mais nova.
  const proxima = S.proximas[rota]?.shift();
  const resposta = proxima ?? { status: 200, corpo: deSempre(S, { id, corpo, consulta: u.searchParams }) };
  if (!proxima) Object.assign(S, S.depois[rota]?.shift());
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
  return responder(route, resposta.corpo, resposta.status ?? 200);
}

/** Abrir a tela, os painéis, a foto e o fim de cada parte. */
export function palco({ nav, base, ok, foto }) {
  const { conferir, esc } = conferencias(ok);
  const p = provas(ok);
  const alturaDe = (w) => (w < 700 ? 820 : 900);

  async function abrir(w, { S = servidor(), caminho = '/ordens-producao?aba=preparo', espera = '#preparo-titulo' } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx);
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
    await page.close();
    await ctx.close();
  }
  /** Uma parte do roteiro: a que para é uma falha, e as outras seguem. */
  async function parte(fazer) {
    try {
      await fazer();
    } catch (e) {
      const linha = /quanto-preparar\.mjs:(\d+)/.exec(String(e?.stack))?.[1];
      ok(false, `a parte parou${linha ? ` na linha ${linha}` : ''}: ${umaLinha(e?.message, 900)}`);
      for (const ctx of nav.contexts()) await ctx.close().catch(() => {});
    }
  }
  /** Toca no botão, espera o painel com os trechos e mede com ele aberto. O diálogo de cima pode ter o nome do de baixo: vale o último. */
  async function abrirPainel(page, alvo, nome, rotulo, trechos = [], qual = painel) {
    await tocar(alvo);
    const g = qual(page, nome).last();
    await p.mostra(g, trechos, `${rotulo}: o que está escrito`);
    await conferir(page, rotulo, g, PAINEIS);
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
