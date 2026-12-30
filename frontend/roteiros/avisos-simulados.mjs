// O SERVIDOR SIMULADO e as peças comuns dos dois roteiros dos avisos ao cliente (fase S2 da "Segurança dos alimentos", mig 628 —
// `mockups/regem-seguranca-dos-alimentos.html`, SA-7 a SA-9): `avisos-ao-cliente.mjs` (Cadastros › Cardápio e o cardápio do cliente) e
// `rotulo-e-etiqueta.mjs` (Estoque › Produtos e Estoque › Etiquetas).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `avisos-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela
// `avisos-roteiro-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). O que uma gravação muda também é
// resposta gravada: cada parte diz qual vem depois (`depois`). Nomes e números são inventados.
import { readFileSync } from 'node:fs';
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { corpoDo, fotoDoVisor, provas } from './cozinha.mjs';
import { ate, conferencias, dormir, igual, painel, relogioEm } from './medidas.mjs';

export const R = JSON.parse(readFileSync(new URL('./avisos-respostas.json', import.meta.url), 'utf8'));
/** Os dois dias das respostas: o cardápio, 13 dias antes da regra de São Paulo, e as etiquetas, com ela valendo. */
export const EM_JANEIRO = Date.parse('2027-01-19T10:40:00-03:00');
export const EM_FEVEREIRO = Date.parse('2027-02-02T10:00:00-03:00');

export const AVISOS = 'GET /produtos/alergenos';
export const DO_PRATO = 'GET /produtos/:id/alergenos';
export const MUDAR_PRATO = 'PATCH /produtos/:id';
export const FOTO = 'POST /rotulos/foto';
export const ROTULO = 'POST /estoque/itens/:id/rotulo';
export const PACOTE = 'GET /pacote-da-entrega';
export const TESTE = 'POST /pacote-da-entrega/teste';
export const PRAZOS = 'GET /etiquetas-validade/prazos';
export const PRAZO = 'PUT /etiquetas-validade/prazos/produto/:id';
export const PRAZO_DA_FICHA = 'PUT /etiquetas-validade/prazos/ficha/:id';
export const ETIQUETAS = 'GET /etiquetas-validade';
export const GERAR = 'POST /etiquetas-validade';
export const ITENS = 'GET /estoque/itens';
export const NOVO_ITEM = 'POST /estoque/itens';
export const MUDAR_ITEM = 'PATCH /estoque/itens/:id';
/** O endereço do cardápio online (`/c/<token>`). */
export const TOKEN = 'loja-demo-avisos';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const NORTE = R['pacote · as duas ligadas'].lojas.find((l) => l.nome === 'Loja Norte').id;

/** O que cada rota responde quando a parte não pede outra coisa. A mudança do `depois` já entrou: a resposta é a de agora. */
const DE_SEMPRE = {
  [AVISOS]: (S) => S.avisos,
  [DO_PRATO]: (S, id) => ({ ...S.avisos, faixa: null, produtos: S.avisos.produtos.filter((p) => p.id === id) }),
  [MUDAR_PRATO]: () => R['produto · guardado'],
  [FOTO]: () => R['foto · lida'],
  [ROTULO]: (_, id) => ({ ...R['rótulo · guardado'], id }),
  [PACOTE]: (S) => S.pacote,
  [TESTE]: (_, __, corpo) => R[corpo.lojaId === NORTE ? 'teste · na etiqueta' : 'teste · na via'],
  [PRAZOS]: (S) => S.prazos,
  [PRAZO]: (S) => S.prazos,
  [PRAZO_DA_FICHA]: (S) => S.prazos,
  [ETIQUETAS]: () => R['etiquetas · lista'],
  [GERAR]: () => R['etiquetas · geradas'],
  'GET /etiquetas-validade/fontes': () => R['etiquetas · fontes'],
  'GET /etiquetas-validade/template': () => R['etiquetas · modelo'],
  [ITENS]: (S) => S.itens,
  [NOVO_ITEM]: () => R['estoque · salvo'],
  [MUDAR_ITEM]: () => R['estoque · salvo'],
  'GET /produtos': (S) => S.produtos,
  'GET /produtos/categorias': () => R['produtos · categorias'],
  'GET /produtos/:id': () => R['produto · X-salada'],
};
/** O resto do app, vazio. */
const DO_APP = {
  'GET /modulos/meus': {},
  'GET /cardapio-papel': { folhas: [] },
  'GET /cardapio/auto-pausa': { ativo: false },
  'GET /produtos/ifood-pelo-orzuni': { ligado: false },
  'GET /produtos/precos-na-99': { ligado: false },
  'GET /estoque/unidades-medida': { unidades: ['unidade', 'kg', 'g', 'litro', 'ml', 'pacote', 'caixa'], apelidos: {} },
};
/** Uma rota destas que não está na lista de cima nunca pode ser chamada. */
const DESTA_FRENTE = /^\S+ \/(produtos\/(?:[^/]+\/)?alergenos|rotulos|pacote-da-entrega|etiquetas-validade|estoque\/itens)(\/|$)/;

const VE_E_MUDA = { ver: true, criar: true, editar: true, excluir: true };
const TUDO = { loja: VE_E_MUDA, estoque: VE_E_MUDA, desperdicio: VE_E_MUDA };
const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Helena Prado', perm: TUDO },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: NORTE, perm: TUDO },
  /** Vê o estoque, e não muda. */
  semEditar: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: NORTE, perm: { ...TUDO, estoque: { ver: true } } },
  supervisao: { cat: 'supervisao', perfil: 'supervisao', nome: 'Rafael Nunes', uni: NORTE, perm: TUDO },
  /** Muda o cadastro do estoque, e não cria nem exclui. */
  soEdita: { cat: 'supervisao', perfil: 'supervisao', nome: 'Rafael Nunes', uni: NORTE, perm: { ...TUDO, estoque: { ver: true, editar: true } } },
  equipe: { cat: 'execucao', perfil: 'execucao', nome: 'Bruna Dias', uni: NORTE, perm: { estoque: { ver: true }, desperdicio: VE_E_MUDA } },
};

export const servidor = (mudou = {}) => ({
  quem: 'gerente',
  avisos: R['avisos · Loja Centro'],
  pacote: R['pacote · Loja Centro'],
  prazos: R['prazos · Loja Centro'],
  itens: R['estoque · itens'],
  produtos: R['produtos · lista'],
  cardapio: R['cardápio · Loja Norte'],
  /** Cada chamada que chegou, com `:id` no lugar do id. */
  pedidos: [],
  /** Cada envio que chegou: a rota, o id do caminho e o corpo campo a campo. */
  envios: [],
  /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
  desconhecidos: [],
  /** rota → as respostas das próximas chamadas, no lugar das de sempre: uma recusa gravada, 'falha' (500 sem motivo) ou 'queda' (sem rede). */
  proximas: {},
  /** rota → o que muda neste servidor a cada gravação que dá certo. */
  depois: {},
  /** rota → a promessa que a PRÓXIMA chamada espera (`segurar`). */
  portoes: {},
  ...mudou,
});
/** A próxima chamada da rota fica sem resposta até o `soltar()`. */
export function segurar(S, rota) {
  let soltar;
  S.portoes[rota] = new Promise((r) => {
    soltar = r;
  });
  return soltar;
}
/** O que foi mandado nesta rota: [id do caminho, corpo], na ordem. */
export const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => [e.id, e.corpo]);
export const vezes = (S, rota) => S.pedidos.filter((r) => r === rota).length;

async function atender(route, S) {
  const req = route.request();
  const metodo = req.method();
  const p = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
  const id = p.match(UUID)?.[0] ?? null;
  const rota = `${metodo} ${p.replace(UUID, ':id')}`;
  // O cardápio do cliente; o resto do endereço dele (para você, promoções, a visita) é de outros roteiros.
  if (p.startsWith('/publico/')) return responder(route, p === `/publico/cardapio/${TOKEN}` ? S.cardapio : metodo === 'GET' ? {} : { ok: true });
  const deSempre = DE_SEMPRE[rota];
  if (!deSempre) {
    // Uma gravação que a parte não espera também não pode passar calada.
    if (DESTA_FRENTE.test(rota) || /^(POST|PUT|PATCH|DELETE) \/(produtos|estoque)/.test(rota)) S.desconhecidos.push(rota);
    return responder(route, DO_APP[rota] ?? (metodo === 'GET' ? [] : {}));
  }

  S.pedidos.push(rota);
  const corpo = metodo === 'GET' ? null : corpoDo(req);
  if (corpo) S.envios.push({ rota, id, corpo });
  // A resposta é decidida na chegada: a que ficou presa volta como era, também depois de uma leitura mais nova.
  const proxima = S.proximas[rota]?.shift();
  const recusou = proxima === 'queda' || proxima === 'falha' || typeof proxima?.status === 'number';
  if (!recusou) Object.assign(S, S.depois[rota]?.shift());
  const resposta = proxima ?? deSempre(S, id, corpo);
  const portao = S.portoes[rota];
  if (portao) {
    delete S.portoes[rota];
    await portao;
  }
  if (resposta === 'queda') return route.abort('connectionreset');
  if (resposta === 'falha') return responder(route, { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }, 500);
  if (recusou) {
    const { status, ...recusa } = resposta;
    return responder(route, { statusCode: status, ...recusa }, status);
  }
  return responder(route, resposta, metodo === 'POST' ? 201 : 200);
}

/** As peças que os dois roteiros usam: abrir a tela, os painéis, a foto e o fim de cada parte. */
export function palco({ nav, base, ok, foto }) {
  const { conferir, esc } = conferencias(ok);
  const p = provas(ok);
  const alturaDe = (w) => (w < 700 ? 820 : 900);

  async function abrir(w, { S = servidor(), caminho, espera, agora = EM_JANEIRO }) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await relogioEm(ctx, agora);
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    await ctx.addInitScript((jwt) => {
      if (!localStorage.getItem('regen_token')) localStorage.setItem('regen_token', jwt);
    }, tokenFalso(PESSOAS[S.quem]));
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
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
        const motivos = umaLinha([...erros, ...S.desconhecidos].join(' | '), 300);
        throw new Error(`a tela não abriu (${caminho}, em ${w} px, esperando ${espera}). Na tela: ${naTela || 'nada'}. Erros: ${motivos || 'nenhum'}.`, { cause: e });
      });
    return { ctx, page, erros, S, main: page.locator('main') };
  }
  /** O fim de cada parte: nenhum erro na página e nada pedido fora do que o servidor tem. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 300)})` : ''}`);
    await page.close();
    await ctx.close();
  }
  /** Toca no botão, espera o painel com os trechos e mede com ele aberto. */
  async function abrirPainel(page, alvo, nome, rotulo, trechos = []) {
    await tocar(alvo);
    const g = painel(page, nome);
    await p.mostra(g, trechos, `${rotulo}: o que está escrito`);
    await conferir(page, rotulo, g);
    return g;
  }
  /** Escolhe a foto pela vaga da tela, como a pessoa faz. */
  async function escolherFoto(page, d, vaga, nome = 'rotulo.png') {
    const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 8000 }), d.locator('label', { hasText: vaga }).click()]);
    await fc.setFiles([fotoDoVisor(nome)]);
  }
  /** A foto da tela, nas três larguras de sempre; `altura` para o que rola. */
  async function tirar(page, w, nome, altura) {
    if (![320, 375, 1440].includes(w)) return;
    if (altura) await page.setViewportSize({ width: w, height: altura });
    await dormir(350); // a peça termina de entrar
    await page.screenshot({ path: foto(`${nome}-${w}.png`) });
    if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
  }
  /** O que a tela lê é exatamente isto, até o prazo: a leitura pode ser assíncrona. */
  async function fica(ler, esperado, rotulo) {
    let veio = null;
    const certo = await ate(async () => igual((veio = await ler()), esperado), 5000);
    ok(certo, `${rotulo}${certo ? '' : ` (foi: ${umaLinha(JSON.stringify(veio), 420)})`}`);
  }
  return { abrir, fim, abrirPainel, escolherFoto, tirar, conferir, esc, fica, ...p };
}

/** No celular, a barra de baixo fica por cima do fim da página: a peça vem para o meio, como a pessoa faz, e só então o toque. */
export async function tocar(loc) {
  await loc.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await loc.click();
}
/** Os botões ligados de um pedaço da tela: "✓ Trigo (glúten)". */
export const ligados = (loc) => loc.locator('button[aria-pressed="true"]').evaluateAll((l) => l.map((b) => b.textContent.trim()).sort());

// O título é procurado a partir da seção: por isso ele sai da página, e não da gaveta (que nunca está dentro da seção).
export const secao = (g, nome) => g.locator('section', { has: g.page().getByRole('heading', { name: nome, exact: true }) });
/** Uma escolha de "sim ou não" pelo nome dela. */
export const escolha = (g, pergunta, resposta) => g.getByRole('radiogroup', { name: pergunta, exact: true }).getByLabel(resposta, { exact: true });
/** O insumo do cadastro, pelo nome. */
export const doCadastro = (nome) => R['estoque · itens'].find((i) => i.nome === nome);
