// Peças comuns dos roteiros de COMPRAS E FORNECEDORES (mig 623): `compras-prontas` (o pedido pronto, os preços e os dias de entrega),
// `compras-envio` (mandar pelo Regem), `compras-cotacao` (a cotação), `compras-diferencas` (o que chegou diferente) e `compras-fornecedores` (o
// cadastro). O `destilado` (a entrada da bebida e a suspeita) usa o mesmo servidor. Aqui ficam ele e os passos que abrem cada peça.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: os `*-respostas.json` guardam o que a API devolveu num banco de teste, gravados pelas specs do
// `compras-prontas` (GRAVAR_RESPOSTAS=1), que também reprovam se um campo mudar (V47, ERR-1919). Nomes e números são inventados. Cada
// arquivo numera os ids por conta própria: o roteiro usa as listas do arquivo dele, e troca o id do que pegar emprestado de outro.
import { readFileSync } from 'node:fs';
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { corpoDo, fotoDoVisor } from './cozinha.mjs';
import { ate, botao, chega, conferencias, espacos, igual, painel, relogioEm } from './medidas.mjs';

export const respostas = (nome) => JSON.parse(readFileSync(new URL(`./${nome}-respostas.json`, import.meta.url), 'utf8'));
export const P = respostas('pedidos-prontos');
export const V = respostas('precos');
/** O PIN, a prévia e o que deu uma mensagem: os mesmos no pedido e na cotação. */
export const E = respostas('envio-do-pedido');
export const C = respostas('cotacao');
export const F = respostas('fornecedores');
export const D = respostas('diferencas');
/** O relógio do navegador fica na manhã das respostas: "hoje" e o atraso de cada pedido saem dele. */
export const AGORA = Date.parse('2027-01-12T07:40:00-03:00');
const LARGURAS_DA_FOTO = [320, 375, 1440];
export const alturaDe = (w) => (w < 700 ? 820 : 900);

export const CENTRO = P.lista.pedidos[0].loja;
export const NORTE = { id: '00000000-0000-4000-8000-0000000000aa', nome: 'Norte' };
export const PERM = { estoque: { ver: true, criar: true, editar: true, excluir: true }, cadastros: { ver: true, criar: true, editar: true }, ver_financeiro: true };
export const SEM_VALORES = { ...PERM, ver_financeiro: false };
export const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Renata Exemplo', perm: PERM });
export const daLoja = (cat, perm = SEM_VALORES, loja = CENTRO) => tokenFalso({ cat, perfil: cat, nome: 'Rui Exemplo', uni: loja.id, perm });
/** Onde moram as fotos das respostas gravadas. */
export const ARMAZEM = 'https://armazem.exemplo';
/** Um PIN qualquer: quem confere é o servidor, e aqui ele é simulado. */
export const PIN = '135790';

// ── o servidor simulado ──────────────────────────────────────────────────────────────────────────
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
export const DISPONIVEL = 'GET /compras-prontas/disponivel';
export const LISTA = 'GET /compras-prontas/pedidos';
export const PEDIDO = 'GET /compras-prontas/pedidos/:id';
export const REFAZER = 'POST /compras-prontas/pedidos/refazer';
export const QUANTIDADES = 'POST /compras-prontas/pedidos/:id/quantidades';
export const VOLTAR = 'POST /compras-prontas/pedidos/:id/voltar';
export const ABRIR = 'POST /compras-prontas/pedidos/:id/abrir';
export const PEDIR_AO_PRESIDENTE = 'POST /compras-prontas/pedidos/:id/pedir-ao-presidente';
export const PRECOS = 'GET /compras-prontas/precos';
export const PRECO = 'GET /compras-prontas/precos/:id';
export const PROCURAR = 'GET /compras-prontas/precos/:id/mercado';
export const MERCADO = 'POST /compras-prontas/precos/:id/mercado';
export const DE_PROPOSITO = 'POST /compras-prontas/precos/:id/de-proposito';
export const LER_AJUSTES = 'GET /compras-prontas/ajustes';
export const AJUSTES = 'POST /compras-prontas/ajustes';
export const LER_ENTREGA = 'GET /compras-prontas/fornecedores/:id/entrega';
export const ENTREGA = 'POST /compras-prontas/fornecedores/:id/entrega';
export const ACEITE = 'POST /compras-prontas/fornecedores/:id/aceite';
export const LER_PIN = 'GET /compras-prontas/pin';
export const PREVIA = 'POST /compras-prontas/envios/previa';
export const ENVIAR = 'POST /compras-prontas/envios';
export const RESOLVER = 'POST /compras-prontas/envios/:id/resolver';
export const RESPOSTA = 'POST /compras-prontas/envios/:id/resposta';
export const LER_MODELO = 'GET /compras-prontas/modelo';
export const MODELO = 'POST /compras-prontas/modelo';
export const COTACOES = 'GET /compras-prontas/cotacoes';
export const COTAR = 'POST /compras-prontas/cotacoes';
export const PREPARAR = 'GET /compras-prontas/cotacoes/preparar/:id';
export const COTACAO = 'GET /compras-prontas/cotacoes/:id';
export const LER_RESPOSTA = 'POST /compras-prontas/cotacoes/:id/propostas/:id/ler';
export const ANOTAR = 'POST /compras-prontas/cotacoes/:id/propostas/:id';
export const PEDIR_COM = 'POST /compras-prontas/cotacoes/:id/pedir';
export const ENCERRAR = 'POST /compras-prontas/cotacoes/:id/encerrar';
export const FORNECEDOR = 'POST /fornecedores';
export const FORNECEDORES = 'GET /compras-prontas/fornecedores';
export const DO_FORNECEDOR = 'GET /compras-prontas/fornecedores/:id';
export const FICHA = 'POST /compras-prontas/fornecedores/:id/ficha';
export const LICENCA = 'POST /compras-prontas/fornecedores/:id/licenca';
export const TIRAR_LICENCA = 'POST /compras-prontas/fornecedores/:id/licenca/tirar';
export const RECADO = 'POST /compras-prontas/fornecedores/:id/recado';
export const CONTATO = 'POST /compras-prontas/fornecedores/:id/contato';
export const DIFERENCAS = 'GET /compras-prontas/diferencas';
export const DIFERENCA = 'GET /compras-prontas/diferencas/:id';
export const CONFERIR = 'POST /compras-prontas/diferencas/:id/conferir';
export const FOTO_DA_DIFERENCA = 'POST /compras-prontas/diferencas/:id/foto';
export const FALO = 'POST /compras-prontas/diferencas/:id/falo';
export const DIZ = 'POST /compras-prontas/diferencas/:id/resposta';
export const ACERTAR = 'POST /compras-prontas/diferencas/:id/acertar';
export const REABRIR = 'POST /compras-prontas/diferencas/:id/reabrir';
export const ABATER = 'POST /compras-prontas/diferencas/:id/abater';
export const DESFAZER_ABATE = 'POST /compras-prontas/diferencas/:id/desfazer-abate';
export const SUBIR_FOTO = 'POST /midia/upload';
const NAO_ACHEI = { status: 404, message: 'Pedido não encontrado.', code: 'RASCUNHO_NAO_ENCONTRADO' };

const sem = (lista, id) => ({ ...lista, pedidos: lista.pedidos.filter((p) => p.id !== id) });
const naoExiste = (code, message) => ({ status: 404, code, message });

/** A gaveta de cada fornecedor do arquivo dele, pelo nome. */
export const GAVETAS = new Map(['horti', 'mesa', 'litoral', 'irmaos', 'serra', 'claro', 'queijos'].map((n) => [F[`fornecedor · ${n}`].nome, F[`fornecedor · ${n}`]]));
const EM_DIA = 'Queijos da Serra';
/** O cadastro de outro arquivo com o que as compras sabem de cada um: a linha e a gaveta vêm do arquivo dos fornecedores, com o id daqui. */
function comAsCompras(cadastro) {
  const comoAqui = (achar) => ({ id, nome }) => ({ ...(achar(nome) ?? achar(EM_DIA)), id, nome });
  const linha = comoAqui((nome) => F.lista.itens.find((i) => i.nome === nome));
  const gaveta = comoAqui((nome) => GAVETAS.get(nome));
  return { cadastro, fornecedores: { ...F.lista, itens: cadastro.map(linha) }, gavetas: new Map(cadastro.map((c) => [c.id, gaveta(c)])) };
}

/** O que cada rota devolve: o corpo pronto, ou a conta dele (com a loja do seletor em `loja`). O roteiro põe as dele por cima (`servidor({ respostas })`). */
const DE_SEMPRE = {
  [DISPONIVEL]: ({ S }) => ({ ligado: S.ligado }),
  [LISTA]: ({ S }) => S.prontos,
  [REFAZER]: ({ S }) => (S.prontos = P['lista · refeita']),
  [PEDIDO]: ({ S, id }) => S.rascunhos.get(id) ?? NAO_ACHEI,
  [QUANTIDADES]: ({ S, id, corpo }) => {
    if (!corpo.itens.every((i) => i.embalagens === 0)) return P['pedido · mudado'];
    S.prontos = sem(S.prontos, id);
    return P['pedido · não pede'];
  },
  [VOLTAR]: () => P['pedido · de volta à conta'],
  [ABRIR]: ({ S }) => {
    S.prontos = P['lista · depois de abrir'];
    S.listas = P['listas · depois de abrir'];
    return P.abrir;
  },
  [PRECOS]: ({ S }) => S.precos,
  [PRECO]: ({ S, id }) => S.insumos.get(id) ?? { status: 404, message: 'Insumo não encontrado.', code: 'INSUMO_NAO_ENCONTRADO' },
  [PROCURAR]: ({ u }) => V[u.searchParams.get('busca') === 'carne' ? 'procura' : 'procura · nada'],
  [MERCADO]: ({ corpo }) => V[`insumo · ${corpo.fonte === null ? 'a confirmar' : corpo.fonte === 'nenhum' ? 'sem preço público' : 'mucarela'}`],
  [DE_PROPOSITO]: ({ corpo }) => V[corpo.vale ? 'insumo · de propósito' : 'insumo · mucarela'],
  [LER_AJUSTES]: ({ S }) => S.ajustes,
  // O PIN autoriza o teto: não é ajuste, e não volta.
  [AJUSTES]: ({ S, corpo: { pin: _, ...mudou } }) => (S.ajustes = { ...S.ajustes, valores: { ...S.ajustes.valores, ...mudou } }),
  [LER_ENTREGA]: ({ S }) => S.entrega,
  [ENTREGA]: () => P['entrega · guardada'],
  [LER_MODELO]: ({ S, u }) => (u.searchParams.get('qual') === 'cobranca' ? S.modeloDaCobranca : S.modelo),
  [COTACOES]: ({ S }) => S.cotacoes,
  'GET /compras/listas': ({ S }) => S.listas,
  'GET /compras/listas/:id/envio': () => P['pedido para enviar'],
  'GET /fornecedores': ({ S }) => S.cadastro,
  [FORNECEDORES]: ({ S }) => S.fornecedores,
  [DO_FORNECEDOR]: ({ S, id }) => S.gavetas.get(id) ?? naoExiste('FORNECEDOR_NAO_ENCONTRADO', 'Fornecedor não encontrado.'),
  [DIFERENCAS]: ({ S }) => S.diferencas,
  [DIFERENCA]: ({ S, id }) => S.umaDiferenca.get(id) ?? naoExiste('DIFERENCA_NAO_ENCONTRADA', 'Diferença não encontrada.'),
  'GET /unidades': ({ S }) => [{ ...S.loja, tipo: 'matriz' }, { ...NORTE, tipo: 'filial' }],
  'GET /modulos/meus': ({ S }) => ({ compras_prontas: S.ligado }),
  // O cartão do alto do Estoque, em toda aba.
  'GET /cardapio/auto-pausa': () => ({ ativo: false }),
};

export const servidor = ({ respostas: porCima = {}, ...mudou } = {}) => ({
  ligado: true,
  loja: CENTRO,
  /** Cada chamada, com a consulta: "GET /compras/listas?dias=30". */
  pedidos: [],
  /** Cada envio: a rota (com `:id`), os ids e o corpo, campo a campo. */
  envios: [],
  /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
  desconhecidos: [],
  prontos: P.lista,
  listas: P.listas,
  rascunhos: new Map(['litoral', 'horti', 'mesa'].map((n) => [P[`pedido · ${n}`].id, P[`pedido · ${n}`]])),
  precos: V.lista,
  insumos: new Map(['mucarela', 'oleo', 'gin', 'alface', 'agua'].map((n) => [V[`insumo · ${n}`].itemId, V[`insumo · ${n}`]])),
  ajustes: P.ajustes,
  entrega: P.entrega,
  modelo: E['modelo · dispensa'],
  modeloDaCobranca: { ...E['modelo da cobrança · falta'], situacao: 'dispensa', podeMandar: false },
  ...comAsCompras(P.fornecedores),
  diferencas: D['lista · vazia'],
  /** id → a gaveta da diferença. */
  umaDiferenca: new Map(),
  cotacoes: C['lista · vazia'],
  /** rota → a promessa que a PRÓXIMA chamada espera (`segurar`). */
  portoes: {},
  /** rota → quantas vezes ainda responde 500. */
  falhas: {},
  /** rota → quantas vezes ainda o pedido chega e a resposta se perde no caminho. */
  perdidas: {},
  /** rota → as recusas que as próximas chamadas devolvem. */
  recusas: {},
  ...mudou,
  respostas: { ...DE_SEMPRE, ...porCima },
});
/** A próxima chamada da rota fica sem resposta até o `soltar()`. */
export function segurar(S, rota) {
  let soltar;
  S.portoes[rota] = new Promise((r) => {
    soltar = r;
  });
  return soltar;
}
/** A recusa leva a situação dela; o resto é 200. */
function devolver(route, r) {
  if (!r.code) return responder(route, r);
  const { status, ...corpo } = r;
  return responder(route, { statusCode: status, ...corpo }, status);
}

async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  const metodo = req.method();
  const rota = `${metodo} ${p.replace(UUID, ':id')}`;
  const ids = p.match(UUID) ?? [];
  const [id] = ids;
  S.pedidos.push(`${metodo} ${p}${u.search}`);
  const corpo = metodo === 'GET' ? null : corpoDo(req);
  if (corpo) S.envios.push({ rota, id, ids, corpo });
  if (S.portoes[rota]) {
    const portao = S.portoes[rota];
    delete S.portoes[rota];
    await portao;
  }
  if (S.perdidas[rota] > 0) {
    S.perdidas[rota]--;
    return route.abort('connectionreset');
  }
  if (S.falhas[rota] > 0) {
    S.falhas[rota]--;
    return responder(route, { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }, 500);
  }
  if (S.recusas[rota]?.length) return devolver(route, S.recusas[rota].shift());

  const r = S.respostas[rota];
  if (r) return devolver(route, typeof r === 'function' ? r({ S, id, ids, corpo, u, loja: req.headers()['x-unidade-id'] ?? null }) : r);
  if (p.startsWith('/compras-prontas')) {
    S.desconhecidos.push(rota);
    return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
  }
  return responder(route, metodo === 'GET' ? [] : {});
}

export const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
export const vezes = (S, rota) => S.pedidos.filter((x) => x.split('?')[0].replace(UUID, ':id') === rota).length;
export const dasCompras = (S) => S.pedidos.filter((x) => x.includes('/compras-prontas'));

export const aba = (page, nome) => botao(page.getByRole('group', { name: 'Seções do estoque', exact: true }), nome);
export const situacao = (page, rotulo) => page.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: new RegExp(`^${rotulo}\\s*\\d+$`) });
export const quantos = async (loc) => Number(/\d+$/.exec(espacos(await loc.textContent().catch(() => '')))?.[0] ?? -1);
/** O campo que está com o foco, pelo rótulo dele. */
export const focoNo = (page, rotulo) => ate(async () => espacos(await page.evaluate(() => document.activeElement?.labels?.[0]?.textContent ?? '')) === rotulo, 3000);
/** O foco está no que começa com esta frase: a faixa, ou o botão. */
export const focoNaFaixa = (page, frase) => ate(async () => espacos(await page.evaluate(() => document.activeElement?.textContent ?? '')).startsWith(frase), 3000);
export const campo = (g, nome) => g.getByLabel(nome, { exact: true });

/** O diálogo de mandar, que é o mesmo no pedido e na cotação, e o passo em que ele está. */
export const oMandar = (page) => page.getByRole('dialog').filter({ has: page.locator('[data-mandar]') });
export const noPasso = (page, passo) => ate(() => page.locator(`[data-mandar="${passo}"]`).isVisible(), 8000);
/** O campo da frase: `n` é "4", ou "7, 8 e 9". */
export const fraseDe = (d, n) => campo(d, `Para mandar, digite enviar ${n}`);
export const oPin = (d) => campo(d, 'Digite o seu PIN de aprovação');
/** O aparelho ocupado: o quadro seguinte chega antes de a tela mostrar a mudança. Quem pede o foco nele perde o que acabou de nascer (ERR-1993). */
export async function comOAparelhoOcupado(page, fazer) {
  await page.evaluate(() => {
    window.quadroDeVerdade = window.requestAnimationFrame;
    window.requestAnimationFrame = (f) => {
      f(performance.now());
      return 0;
    };
  });
  await fazer();
  await page.evaluate(() => {
    window.requestAnimationFrame = window.quadroDeVerdade;
  });
}

// ── os passos que abrem cada peça, e o que se confere nelas ──────────────────────────────────────
export function passosDasCompras({ nav, base, ok, foto }) {
  const { conferir, esc } = conferencias(ok);
  /** Os trechos na tela, até o prazo. */
  const mostra = async (loc, trechos, rotulo, prazo) => {
    const r = await chega(loc, trechos, prazo);
    ok(r.ok, `${rotulo}${r.ok ? '' : ` (falta: ${umaLinha(r.faltam.join(' | '), 300)})`}`);
  };
  /** O corpo de um envio, campo a campo. */
  const foi = (veio, esperado, rotulo) => ok(igual(veio, esperado), `${rotulo}${igual(veio, esperado) ? '' : ` (foi: ${umaLinha(JSON.stringify(veio), 420)})`}`);
  const naoDiz = async (loc, trechos, rotulo) => {
    const t = espacos(await loc.textContent().catch(() => ''));
    const achou = trechos.filter((x) => t.includes(x));
    ok(t && !achou.length, `${rotulo}${achou.length ? ` (apareceu: ${achou.join(', ')})` : ''}`);
  };

  /** Vai ao endereço e espera a tela dele. A que não vem para o roteiro com o que ficou no lugar: "tempo estourado" não conta nada. */
  async function irA({ page, S, erros }, caminho, espera) {
    await page.goto(base + caminho);
    const veio = await page
      .locator(espera)
      .first()
      .waitFor({ state: 'visible', timeout: 20000 })
      .then(() => true, () => false);
    if (veio) return;
    const ficou = umaLinha(await page.locator('body').innerText().catch((e) => e?.message), 400);
    throw new Error(`${caminho} não abriu. Na tela: ${ficou}. Últimos pedidos: ${S.pedidos.slice(-5).join(', ')}. Erros: ${umaLinha(erros.join(' | '), 200) || 'nenhum'}`);
  }

  async function abrir(w, { S = servidor(), token = PRESIDENTE, caminho = '/operacao?aba=compras', espera = '#compras-titulo' } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx, S.loja.id);
    await relogioEm(ctx, AGORA);
    await ctx.addInitScript((jwt) => {
      localStorage.setItem('regen_token', jwt);
      // Quem ainda não sabe se a mensagem foi pergunta de novo a cada 2,5 s: aqui a espera é curta, e as perguntas são as mesmas.
      const esperar = window.setTimeout.bind(window);
      window.setTimeout = (f, ms, ...resto) => esperar(f, ms === 2500 ? 40 : ms, ...resto);
    }, token);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route(`${ARMAZEM}/**`, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: fotoDoVisor().buffer }));
    // Um erro aqui dentro deixaria a tela esperando para sempre: ele aparece no fim da parte.
    await page.route('**/api/v1/**', (route) =>
      atender(route, S).catch((e) => {
        if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 120));
      }),
    );
    await irA({ page, S, erros }, caminho, espera);
    return { ctx, page, erros, S, main: page.locator('main') };
  }
  /** O fim de cada parte: nenhum erro na página e nada pedido fora do que o servidor tem. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 300)})` : ''}`);
    await page.close();
    await ctx.close();
  }

  /** A aba de novo, com outra resposta do servidor: trocar de aba remonta a tela e relê. */
  async function deNovo({ page, S }, qual, mudou) {
    const [outra, espera] = qual === 'Pedidos' ? ['Preços', '#compras-titulo'] : ['Pedidos', 'main'];
    await aba(page, outra).click();
    Object.assign(S, mudou);
    await aba(page, qual).click();
    await page.locator(espera).first().waitFor({ state: 'visible', timeout: 8000 });
  }
  async function abrirPedido(page, nome = 'Bebidas Litoral') {
    await botao(page.locator('main'), `Abrir: ${nome}`).click();
    const g = painel(page, nome);
    await g.locator('[data-pedido-pronto]').waitFor({ state: 'visible', timeout: 8000 });
    return g;
  }
  async function abrirPreco(page, nome) {
    await botao(page.locator('main'), `Abrir: ${nome}`).click();
    const g = painel(page, nome);
    await g.locator('[data-preco]').waitFor({ state: 'visible', timeout: 8000 });
    return g;
  }
  /** Começa a mudar: o foco vai ao primeiro campo, e escrever antes disso cairia no campo errado. */
  async function mudar(page, g) {
    await botao(g, 'Mudar as quantidades').click();
    await ate(() => page.evaluate(() => !!document.activeElement?.closest('[data-pedido-pronto="mudando"]')), 3000);
  }
  /** A gaveta do fornecedor, em Cadastros › Fornecedores. */
  async function abrirFornecedor(page, nome) {
    await botao(page.locator('main'), `Abrir: ${nome}`).click();
    const g = painel(page, nome);
    await g.locator('[data-fornecedor]').waitFor({ state: 'visible', timeout: 8000 });
    return g;
  }
  /** Os dias de entrega abrem por cima da gaveta do fornecedor, que fica aberta. */
  async function abrirEntrega(page, nome = 'Bebidas Litoral') {
    const embaixo = painel(page, nome);
    if (!(await embaixo.count())) await abrirFornecedor(page, nome);
    await botao(embaixo, 'Quando entrega').click();
    const g = painel(page, `Quando entrega: ${nome}`);
    await g.getByRole('heading', { name: 'Como fica', exact: true }).waitFor({ state: 'visible', timeout: 8000 });
    return g;
  }
  /** Toca em "Mandar" na gaveta e espera o diálogo chegar ao passo: a gaveta fica embaixo dele. */
  async function tocarEmMandar(page, g, passo = 'conferir') {
    await botao(g, 'Mandar').click();
    if (!(await noPasso(page, passo))) throw new Error(`"Mandar" não chegou em "${passo}": ${umaLinha(await oMandar(page).innerText().catch(() => 'sem o diálogo'), 300)}`);
    return oMandar(page);
  }
  /** As fotos de uma largura: só em três delas, e com a altura que a peça pede. */
  const fotosDe = (w, daPagina) => async (nome, altura, page = daPagina) => {
    if (!LARGURAS_DA_FOTO.includes(w)) return;
    if (altura) await page.setViewportSize({ width: w, height: altura });
    await page.screenshot({ path: foto(`${nome}-${w}.png`) });
    if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
  };

  return { conferir, esc, mostra, foi, naoDiz, irA, abrir, fim, deNovo, abrirPedido, abrirPreco, mudar, abrirFornecedor, abrirEntrega, tocarEmMandar, fotosDe };
}
