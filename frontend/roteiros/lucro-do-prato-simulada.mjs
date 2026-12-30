// O SERVIDOR SIMULADO e o palco do roteiro do lucro de cada prato (`lucro-do-prato.mjs`; mig 645 —
// `mockups/regem-lucro-do-prato-e-taxas.html`, LP-1 a LP-8 e LP-14).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `lucro-do-prato-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela
// `lucro-roteiro-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). A conta de um preço só existe para
// os preços que a spec pediu; a de outro preço é uma rota que este servidor não conhece. Nomes e números são inventados.
import { readFileSync } from 'node:fs';
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { corpoDo, provas } from './cozinha.mjs';
import { ate, conferencias, dormir, igual, painel, PAINEIS, valoresPartidos } from './medidas.mjs';

export const R = JSON.parse(readFileSync(new URL('./lucro-do-prato-respostas.json', import.meta.url), 'utf8'));
/** As respostas gravadas cujo nome começa assim, na ordem em que foram gravadas. */
const gravadas = (comeco) => Object.entries(R).filter(([nome]) => nome.startsWith(comeco)).map(([, r]) => r);

const BASE = '/lucro-do-prato';
export const LIGADO = `GET ${BASE}/disponivel`;
export const TELA = `GET ${BASE}`;
export const CONFERIR = `POST ${BASE}/notas/conferir`;
export const DEIXAR = `POST ${BASE}/deixar`;
export const PREVIA = `POST ${BASE}/previa`;
export const MUDAR = `POST ${BASE}/mudancas`;
export const LISTA = `GET ${BASE}/mudancas`;
export const UMA = `GET ${BASE}/mudancas/:id`;
export const PREVIA_DA_VOLTA = `POST ${BASE}/mudancas/:id/volta/previa`;
export const VOLTAR = `POST ${BASE}/mudancas/:id/volta`;
export const REAJUSTE = `GET ${BASE}/reajuste`;
export const O_PIN = `GET ${BASE}/pin`;
export const AJUSTES = `GET ${BASE}/ajustes`;
export const SALVAR = `PUT ${BASE}/ajustes`;
export const CRIAR_O_PIN = 'PATCH /mister/pin-de-aprovacao';
export const PRODUTO = 'PATCH /produtos/:id';
export const NO_TOTEM = 'POST /integracoes/publicar/totem';
export const TAXAS = 'GET /catalogo/taxas';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** Os mesmos preços, seja qual for a ordem: prato, lugar, de e para. */
const emLinha = (precos, comDe = true) => precos.map((x) => [x.prato, x.lugar, ...(comDe ? [x.de] : []), x.para].join(' ')).sort();
/** A conta gravada destes preços. A do escondidinho existe com dois preços de hoje: vale a do preço que a tela mostra. */
function previaDe(S, { mudancas }) {
  const hoje = (prato, lugar) => S.tela.pratos.find((p) => p.id === prato)?.lugares.find((l) => l.lugar === lugar)?.preco;
  return gravadas('prévia · ').find((r) => {
    const precos = r.pratos.flatMap((p) => p.gravar);
    return igual(emLinha(precos, false), emLinha(mudancas, false)) && precos.every((x) => x.de === hoje(x.prato, x.lugar));
  });
}
/** A mudança gravada com estes preços: a primeira que a spec guardou, com o preço ainda a caminho do aplicativo. */
const mudancaDe = ({ mudancas }) => gravadas('mudança · ').find((r) => igual(emLinha(r.precos), emLinha(mudancas)));
/** Os ajustes com o que a tela mandou: só os campos que vieram mudam. */
export const comOsAjustes = (antes, corpo) => ({ ...antes, valores: { ...antes.valores, ...corpo } });
/** As duas partes da lista das mudanças: a segunda começa depois da última da primeira. */
function daLista(S, antes) {
  if (!antes) return S.lista;
  return S.lista.mudancas.at(-1)?.id === antes ? R['mudanças · a segunda parte'] : null;
}

/** O que cada rota responde quando a parte não pede outra coisa. O que o `depois` mudou já entrou: a resposta é a de agora. */
const DE_SEMPRE = {
  [LIGADO]: (S) => S.ligado,
  [TELA]: (S) => S.tela,
  [CONFERIR]: (_, { corpo }) => ({ ...R['nota · conferida'], ...corpo }),
  [DEIXAR]: (_, { corpo }) => ({ ...R.deixar, ...corpo }),
  [PREVIA]: (S, { corpo }) => previaDe(S, corpo),
  [MUDAR]: (_, { corpo }) => mudancaDe(corpo),
  [LISTA]: (S, { consulta }) => daLista(S, consulta.get('antes')),
  [UMA]: (S, { id }) => S.vistas[id] ?? gravadas('mudança · ').findLast((r) => r.id === id),
  [PREVIA_DA_VOLTA]: (S, { id }) => S.voltas[id],
  [VOLTAR]: (_, { corpo }) => mudancaDe(corpo),
  [REAJUSTE]: (S) => S.reajuste,
  [O_PIN]: (S) => S.pin,
  [AJUSTES]: (S) => S.ajustes,
  [SALVAR]: (S, { corpo }) => (S.ajustes = comOsAjustes(S.ajustes, corpo)),
};
/** O resto da Gestão do catálogo e do Mister, que têm os roteiros deles: só o que a tela precisa para abrir. */
const DO_APP = {
  'GET /modulos/meus': () => ({ mister: true }),
  'GET /integracoes/publicar/canais': (S) => ({ totem: S.comTotem, tv: S.comTv, semConexao: false }),
  [NO_TOTEM]: () => ({ publicado: true, frase: 'Publicado no totem.', semConexao: false }),
  'GET /produtos': (S) => produtosDe(S.tela),
  'GET /produtos/categorias': (S) => [...new Map((S.tela.pratos ?? []).filter((p) => p.grupoId).map((p) => [p.grupoId, { id: p.grupoId, nome: p.grupo, ordem: 0 }])).values()],
  'GET /produtos/ifood-pelo-orzuni': () => ({ ligado: true }),
  'GET /produtos/precos-na-99': () => ({ ligado: true }),
  'GET /catalogo/conferencia/ligada': (S) => ({ ligada: S.comConferencia }),
  [TAXAS]: () => R['catálogo · as taxas'],
  [PRODUTO]: () => ({}),
  [CRIAR_O_PIN]: () => ({ disponivel: true, criadoEm: '2027-01-05T12:00:00Z', trocadoEm: '2027-01-05T12:00:00Z' }),
  'GET /mister/avisos': () => ({ destinos: [{ id: 'presidente', nome: 'WhatsApp do presidente' }], avisos: [] }),
  'GET /mister/relatorios': () => ({ relatorios: [] }),
  // O gerente não tem "Avisos e relatórios": para ele, o Mister abre em "Para você", que cai se a leitura vier sem os campos.
  'GET /mister/para-voce': (S) => ({ nivel: S.quem, nome: PESSOAS[S.quem].nome, lidoEm: new Date().toISOString(), lojas: [], whatsapp: { ligado: true, pausadoEm: null }, contagens: { espera: 0, andamento: 0, feita: 0, guardado: 0, vencida: 0 }, areas: [], itens: [], cortado: false }),
  'GET /mister/para-voce/faz': () => ({ tarefas: [], obrigatorios: [], iaDoMesUsd: 0 }),
  'GET /mister/para-voce/contagem': () => ({ espera: 0 }),
  'GET /mister/conversa': () => ({}),
  'GET /marketing/liame/cartao': () => ({}),
};
/** Os produtos do cadastro, pelos pratos da tela: é neles que "Ver em Produtos e preços" cai. */
const produtosDe = (tela) =>
  [...new Map((tela.pratos ?? []).map((p) => [p.produtoId, p])).values()].map((p, i) => {
    const em = (lugar) => p.lugares.find((l) => l.lugar === lugar)?.preco;
    const reais = (c) => (c === undefined ? null : (c / 100).toFixed(2));
    return {
      id: p.produtoId, nome: p.nome, codigo: `P${i + 1}`, categoriaId: p.grupoId, tipo: p.variacao ? 'variavel' : 'simples', precoVenda: reais(em('balcao') ?? 0), precoIfood: reais(em('ifood')), preco99: reais(em('99food')),
      noIfood: em('ifood') !== undefined, na99: em('99food') !== undefined, canaisPausados: [], disponivelBalcao: true, disponivelCardapio: true, ativo: true, pausadoEstoque: false, destaque: p.destaque,
    };
  });

const PERM = { delivery: true, loja: { ver: true, criar: true, editar: true, excluir: true } };
const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Helena Prado', perm: PERM },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: R['tela · presidente'].lojas[0].id, perm: PERM },
  supervisao: { cat: 'supervisao', perfil: 'supervisao', nome: 'Rafael Nunes', uni: R['tela · presidente'].lojas[0].id, perm: PERM },
};

/** O id de cada mudança gravada, para achar a volta dela. */
export const [DO_ESCONDIDINHO, DO_REAJUSTE, DOS_CINCO] = ['mudança · o escondidinho, indo', 'mudança · o reajuste', 'mudança · os cinco'].map((nome) => R[nome].id);

export const servidor = (mudou = {}) => ({
  quem: 'presidente',
  /** O que `GET disponivel` devolve. */
  ligado: R['disponível'],
  tela: R['tela · presidente'],
  lista: R['mudanças · uma'],
  /** A situação de cada mudança, quando não é a última que a spec gravou. */
  vistas: {},
  voltas: { [DO_ESCONDIDINHO]: R['volta · prévia do escondidinho'], [DO_REAJUSTE]: R['volta · prévia do reajuste'], [DOS_CINCO]: R['volta · prévia dos cinco'] },
  reajuste: R['reajuste · os três'],
  pin: R['pin · com o PIN'],
  ajustes: R.ajustes,
  comTotem: false,
  comTv: false,
  comConferencia: false,
  /** Cada chamada que chegou, com `:id` no lugar do id; a leitura, com a consulta: "GET /lucro-do-prato/mudancas?antes=…". */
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
    if (p.startsWith(BASE) || /^(POST|PUT|PATCH|DELETE) \/(produtos|catalogo|integracoes)/.test(rota)) S.desconhecidos.push(rota);
    if (rota.startsWith('GET /catalogo/conferencia/')) return responder(route, { message: 'sem conferência' }, 404);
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

/** Abrir a tela, os painéis, a foto e o fim de cada parte. */
export function palco({ nav, base, ok, foto }) {
  const { conferir: medida, esc } = conferencias(ok);
  const p = provas(ok);
  const alturaDe = (w) => (w < 700 ? 820 : 900);

  async function abrir(w, { S = servidor(), caminho = '/catalogo?aba=lucro', espera = '#lucro-titulo' } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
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
      const linha = /lucro-do-prato\.mjs:(\d+)/.exec(String(e?.stack))?.[1];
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
  async function abrirPainel(page, alvo, nome, rotulo, trechos = [], qual = painel) {
    await tocar(alvo);
    const g = qual(page, nome);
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
