// O SERVIDOR SIMULADO e o palco do roteiro de "Arrumar nos aplicativos" (`lojas-nos-aplicativos.mjs`; mig 646 —
// `mockups/regem-lojas-nos-aplicativos.html`, AP-1 a AP-6, AP-14 e AP-15).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `lojas-nos-aplicativos-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela
// `aplicativos-roteiro-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). Aqui nada decide o que um
// aplicativo respondeu: cada parte diz quais respostas gravadas vêm, na ordem, e o quadro da resposta passa a ser o que a leitura devolve.
// Nomes, números e horários são inventados.
import { readFileSync } from 'node:fs';
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { corpoDo, fotoDoVisor, provas } from './cozinha.mjs';
import { ate, conferencias, dormir, painel, PAINEIS, valoresPartidos } from './medidas.mjs';

export const R = JSON.parse(readFileSync(new URL('./lojas-nos-aplicativos-respostas.json', import.meta.url), 'utf8'));

const BASE = '/lojas-nos-aplicativos';
export const LIGADO = `GET ${BASE}/disponivel`;
export const QUADRO = `GET ${BASE}`;
export const RELER = `POST ${BASE}/reler`;
export const ARRUMAR = `POST ${BASE}/arrumar`;
export const ACOMPANHAR = `POST ${BASE}/acompanhar`;
export const ACERTAR = `POST ${BASE}/acertar`;
export const FOTO = `POST ${BASE}/foto`;
export const DE_PROPOSITO = `POST ${BASE}/de-proposito`;
export const VOLTAR_A_AVISAR = `POST ${BASE}/voltar-a-avisar`;
export const HOJE_NAO_ABRE = `POST ${BASE}/hoje-nao-abre`;
export const JA_MUDEI = `POST ${BASE}/ja-mudei`;
export const PAUSAR_A_LOJA = `POST ${BASE}/pausar-loja`;
export const REABRIR = `POST ${BASE}/reabrir-loja`;
export const O_PIN = `GET ${BASE}/pin`;
export const AJUSTES = `GET ${BASE}/ajustes`;
export const SALVAR = `PUT ${BASE}/ajustes`;
export const CRIAR_O_PIN = 'PATCH /mister/pin-de-aprovacao';
/** As que só respondem com o que a parte mandou responder. */
const DA_PARTE = [ARRUMAR, ACERTAR, FOTO, DE_PROPOSITO, VOLTAR_A_AVISAR, HOJE_NAO_ABRE, JA_MUDEI, PAUSAR_A_LOJA, REABRIR];

/** A foto que "subiu": no armazenamento do Regem, com o endereço que a tela sabe ler. */
export const FOTO_GUARDADA = 'https://exemplo.supabase.co/storage/v1/object/public/fotos/prato.png';
export const A_FOTO = fotoDoVisor('prato.png');

/** O aplicativo ainda não respondeu: a tela pergunta de novo pelos mesmos. */
const aindaIndo = (ids) => ({ ...R['abrir · ainda indo'], resultado: { ...R['abrir · ainda indo'].resultado, acompanhar: ids } });
const comOsAjustes = (antes, corpo) => ({ ...antes, valores: { ...antes.valores, ...corpo } });

/** O que cada rota responde quando a parte não pede outra coisa. */
const DE_SEMPRE = {
  [LIGADO]: (S) => S.ligado,
  [QUADRO]: (S) => S.quadro,
  [RELER]: (S) => S.quadro,
  [ACOMPANHAR]: (_, { corpo }) => aindaIndo(corpo.ids),
  [O_PIN]: (S) => S.pin,
  [AJUSTES]: (S) => S.ajustes,
  [SALVAR]: (S, { corpo }) => (S.ajustes = comOsAjustes(S.ajustes, corpo)),
};
/** O resto da Gestão do catálogo e do Mister, que têm os roteiros deles: só o que a tela precisa para abrir. */
const DO_APP = {
  'GET /modulos/meus': () => ({ mister: true }),
  'GET /integracoes/publicar/canais': () => ({ totem: false, tv: false, semConexao: false }),
  'GET /produtos': (S) => produtosDe(S),
  'GET /produtos/categorias': () => [],
  'GET /produtos/ifood-pelo-orzuni': () => ({ ligado: true }),
  'GET /produtos/precos-na-99': () => ({ ligado: true }),
  'GET /catalogo/conferencia/ligada': (S) => ({ ligada: S.comAsOutras }),
  'GET /lucro-do-prato/disponivel': (S) => ({ ligado: S.comAsOutras }),
  'POST /midia/upload': (S) => {
    S.fotoDoCadastro = FOTO_GUARDADA;
    return { url: FOTO_GUARDADA, path: 'fotos/prato.png' };
  },
  [CRIAR_O_PIN]: () => ({ disponivel: true, criadoEm: '2026-12-30T12:00:00Z', trocadoEm: '2026-12-30T12:00:00Z' }),
  'GET /mister/avisos': () => ({ destinos: [{ id: 'presidente', nome: 'WhatsApp do presidente' }], avisos: [] }),
  'GET /mister/relatorios': () => ({ relatorios: [] }),
  // O gerente não tem "Avisos e relatórios": para ele, o Mister abre em "Para você", que cai se a leitura vier sem os campos.
  'GET /mister/para-voce': (S) => ({ nivel: S.quem, nome: PESSOAS[S.quem].nome, lidoEm: new Date().toISOString(), lojas: [], whatsapp: { ligado: true, pausadoEm: null }, contagens: { espera: 0, andamento: 0, feita: 0, guardado: 0, vencida: 0 }, areas: [], itens: [], cortado: false }),
  'GET /mister/para-voce/faz': () => ({ tarefas: [], obrigatorios: [], iaDoMesUsd: 0 }),
  'GET /mister/para-voce/contagem': () => ({ espera: 0 }),
  'GET /mister/conversa': () => ({}),
  'GET /marketing/liame/cartao': () => ({}),
};
/** Os produtos do cadastro, pelas linhas do quadro da loja do desenho. A foto só o pernil ganha, e só depois que ela sobe. */
const produtosDe = (S) =>
  R['quadro · presidente'].linhas
    .filter((l) => l.produtoId)
    .map((l, i) => ({
      id: l.produtoId, nome: l.nome, codigo: `P${i + 1}`, categoriaId: null, tipo: 'simples', precoVenda: '29.90', precoIfood: '29.90', preco99: '29.90', noIfood: true, na99: true, canaisPausados: [],
      disponivelBalcao: true, disponivelCardapio: true, ativo: true, pausadoEstoque: false, destaque: false, imagemRef: l.assunto === 'foto' ? S.fotoDoCadastro : null,
    }));

const PERM = { delivery: true, loja: { ver: true, criar: true, editar: true, excluir: true } };
const A_LOJA = R['quadro · presidente'].agora[0].id;
const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Helena Prado', perm: PERM },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: A_LOJA, perm: PERM },
  supervisao: { cat: 'supervisao', perfil: 'supervisao', nome: 'Rafael Nunes', uni: A_LOJA, perm: PERM },
};

export const servidor = (mudou = {}) => ({
  quem: 'presidente',
  /** O que `GET disponivel` devolve. */
  ligado: R['disponível'],
  quadro: R['quadro · presidente'],
  pin: R['pin · com o PIN'],
  ajustes: R.ajustes,
  /** As abas "Conferir com os apps" e "Lucro de cada prato" também ligadas. */
  comAsOutras: false,
  fotoDoCadastro: null,
  /** Cada chamada que chegou. */
  pedidos: [],
  /** Cada envio que chegou: a rota e o corpo campo a campo. */
  envios: [],
  /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
  desconhecidos: [],
  /** rota → as próximas respostas: o nome de uma gravada, a própria resposta, ou 'queda' (ela se perde no caminho). */
  proximas: {},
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
export const vezes = (S, rota) => S.pedidos.filter((r) => r === rota).length;

/** A resposta que a parte pediu: a recusa gravada traz o status; o resto é 200. */
function aPedida(proxima) {
  const r = typeof proxima === 'string' ? R[proxima] : proxima;
  if (r === undefined) throw new Error(`nada gravado com o nome "${proxima}"`);
  return typeof r?.status === 'number' ? r : { status: 200, corpo: r };
}

async function atender(route, S) {
  const req = route.request();
  const metodo = req.method();
  const p = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
  const rota = `${metodo} ${p}`;
  const deSempre = DE_SEMPRE[rota] ?? DO_APP[rota];
  const daParte = DA_PARTE.includes(rota);
  if (!deSempre && !daParte) {
    // Uma gravação que a parte não espera também não pode passar calada.
    if (p.startsWith(BASE) || /^(POST|PUT|PATCH|DELETE) \/(produtos|catalogo|integracoes|delivery|estoque|lucro)/.test(rota)) S.desconhecidos.push(rota);
    if (rota.startsWith('GET /catalogo/conferencia/')) return responder(route, { message: 'sem conferência' }, 404);
    return responder(route, metodo === 'GET' ? [] : {});
  }

  S.pedidos.push(rota);
  const corpo = metodo === 'GET' ? null : corpoDo(req);
  if (corpo) S.envios.push({ rota, corpo });
  // A resposta é decidida na chegada: a que ficou presa volta como era, também depois de uma leitura mais nova.
  const proxima = S.proximas[rota]?.shift();
  if (!proxima && daParte) {
    S.desconhecidos.push(`${rota}: a parte não disse o que responder a ${umaLinha(JSON.stringify(corpo), 200)}`);
    return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
  }
  const resposta = proxima === 'queda' ? null : proxima ? aPedida(proxima) : { status: 200, corpo: deSempre(S, { corpo }) };
  // O que a gravação devolveu é o que a leitura seguinte mostra.
  const novo = resposta?.corpo?.quadro ?? (resposta?.corpo?.linhas ? resposta.corpo : null);
  if (novo) S.quadro = novo;
  if (S.portoes[rota]) {
    const portao = S.portoes[rota];
    delete S.portoes[rota];
    await portao;
  }
  return resposta ? responder(route, resposta.corpo, resposta.status) : route.abort('connectionreset');
}

/** Abrir a tela, os painéis, a foto e o fim de cada parte. */
export function palco({ nav, base, ok, foto }) {
  const { conferir: medida, esc } = conferencias(ok);
  const p = provas(ok);
  const alturaDe = (w) => (w < 700 ? 820 : 900);

  async function abrir(w, { S = servidor(), caminho = '/catalogo?aba=aplicativos', espera = '#aplicativos-titulo' } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => {
      if (!localStorage.getItem('regen_token')) localStorage.setItem('regen_token', jwt);
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => void (window.copiado = t) } });
    }, tokenFalso(PESSOAS[S.quem]));
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    // O que a tela diz no console só interessa quando ela não abre.
    const noConsole = [];
    page.on('console', (m) => m.type() === 'error' && noConsole.push(m.text()));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route(FOTO_GUARDADA, (r) => r.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: A_FOTO.buffer }));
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
      const linha = /lojas-nos-aplicativos\.mjs:(\d+)/.exec(String(e?.stack))?.[1];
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
