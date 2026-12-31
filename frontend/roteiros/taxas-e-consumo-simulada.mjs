// O SERVIDOR SIMULADO e o palco do roteiro "Vale e maquininha" e "Contas de consumo" (`taxas-e-consumo.mjs`; mig 659 —
// `mockups/regem-lucro-do-prato-e-taxas.html`, LP-9 a LP-13).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `taxas-e-consumo-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela
// `taxas-e-consumo-roteiro-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). Cada gravação leva à leitura
// gravada depois dela (`DEPOIS_DE`). O resto de Formas de pagamento e do Financeiro vem dos servidores simulados que já existem. Tudo é inventado.
import { readFileSync } from 'node:fs';
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import * as CONCILIACAO from './conciliacao-simulada.mjs';
import * as CONTAS from './contas-simuladas.mjs';
import { corpoDo, provas } from './cozinha.mjs';
import { ate, conferencias, dormir, igual, painel, PAINEIS, relogioEm, valoresPartidos } from './medidas.mjs';

const lerJson = (arquivo) => JSON.parse(readFileSync(new URL(`./${arquivo}`, import.meta.url), 'utf8'));
export const R = lerJson('taxas-e-consumo-respostas.json');
/** Os ajustes são os do lucro de cada prato: a mesma gaveta, gravada pela spec dele. */
export const DE_FABRICA = lerJson('lucro-do-prato-respostas.json').ajustes;

const BASE = '/lucro-do-prato';
export const LIGADO = `GET ${BASE}/disponivel`;
export const CONSUMO_LIGADO = `GET ${BASE}/consumo/disponivel`;
export const TAXAS = `GET ${BASE}/taxas`;
export const PROVA = `GET ${BASE}/taxas/prova`;
export const PREVIA = `POST ${BASE}/taxas/perguntas/previa`;
export const ENVIAR = `POST ${BASE}/taxas/perguntas/:id/enviar`;
export const RESOLVER = `POST ${BASE}/taxas/perguntas/:id/resolver`;
export const POR_FORA = `POST ${BASE}/taxas/perguntas/:id/por-fora`;
export const DESFECHO = `POST ${BASE}/taxas/perguntas/:id/desfecho`;
export const CONSUMO = `GET ${BASE}/consumo`;
export const ILUMINACAO = `POST ${BASE}/consumo/iluminacao`;
export const INTERNET = `POST ${BASE}/consumo/internet`;
export const PEDIR = `POST ${BASE}/consumo/relogio`;
export const FOTO = `POST ${BASE}/consumo/relogio/:id/foto`;
export const FECHOU = `POST ${BASE}/consumo/relogio/:id/fechou`;
export const ABRIU = `POST ${BASE}/consumo/relogio/:id/abriu`;
export const CANCELAR = `POST ${BASE}/consumo/relogio/:id/cancelar`;
export const RESOLVI = `POST ${BASE}/consumo/relogio/:id/resolver`;
export const AJUSTES = `GET ${BASE}/ajustes`;
export const SALVAR = `PUT ${BASE}/ajustes`;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** O que as telas passam a ler depois de cada resposta. Só o que a spec gravou nesta ordem. */
const DEPOIS_DE = {
  'prévia · para copiar': { vale: 'vale · a mensagem vista' },
  'prévia · Vale Verde, para copiar': { vale: 'vale · a mensagem da Vale Verde vista' },
  'prévia · esperando a leitura': { vale: 'vale · esperando a leitura' },
  'enviar · mandada': { vale: 'vale · mandada' },
  'enviar · não sei se foi': { vale: 'vale · não sei se foi' },
  'resolver · não chegou': { vale: 'vale · não chegou' },
  'por fora': { vale: 'vale · mandada por fora' },
  'desfecho · resolveu': { vale: 'vale · resolveu' },
  'desfecho · não resolveu': { vale: 'vale · não resolveu' },
  'desfecho · desfeito': { vale: 'vale · mandada' },
  'iluminação · a de antes': { consumo: 'consumo · com a iluminação de antes' },
  'iluminação · a de agora': { consumo: 'consumo · com a iluminação' },
  'internet · guardada': { consumo: 'consumo · com o contrato novo' },
  'relógio · pedido': { consumo: 'relógio · a tela com o pedido' },
  'relógio · a primeira foto': { consumo: 'relógio · a gerente à espera de amanhã' },
  'relógio · resolvido': { consumo: 'relógio · a tela depois de resolvido' },
  'relógio · cancelado': { consumo: 'relógio · antes do pedido' },
};
const DO_DESFECHO = { resolveu: 'desfecho · resolveu', nao_resolveu: 'desfecho · não resolveu', null: 'desfecho · desfeito' };

/** O mês e a loja da consulta decidem a leitura das taxas, como no serviço. */
function asTaxas(S, q) {
  if (S.quem === 'gerente') return 'vale · do gerente';
  if (q.get('mes') === CONCILIACAO.NOVEMBRO) return 'vale · novembro';
  return q.get('loja') === CONCILIACAO.NORTE ? 'vale · a Loja Norte' : S.vale;
}
/** A loja da consulta ou a escolhida no topo (o cabeçalho): a Norte tem a leitura dela, e a de sempre traz as duas. */
const oConsumo = (S, q, noTopo) => ((q.get('loja') ?? noTopo) === NORTE ? 'consumo · a Loja Norte' : S.consumo);
export const comOsAjustes = (antes, corpo) => ({ ...antes, valores: { ...antes.valores, ...corpo } });

/** O NOME da resposta gravada de cada rota, ou a resposta inteira quando ela não vem da spec daqui. Sem nada: a rota não é conhecida. */
const DE_SEMPRE = {
  [LIGADO]: (S) => ({ ligado: S.ligado }),
  [CONSUMO_LIGADO]: (S) => ({ ligado: S.ligado }),
  [TAXAS]: (S, { consulta }) => asTaxas(S, consulta),
  [PROVA]: (S) => S.prova,
  [`GET ${BASE}/taxas/pin`]: () => 'pin',
  [PREVIA]: (S, { corpo }) => S.previas[corpo.operadora],
  [ENVIAR]: (S) => S.enviada,
  [RESOLVER]: (_, { corpo }) => (corpo.recebeu ? undefined : 'resolver · não chegou'),
  [POR_FORA]: () => 'por fora',
  [DESFECHO]: (_, { corpo }) => DO_DESFECHO[corpo.desfecho],
  [CONSUMO]: (S, { consulta, noTopo }) => oConsumo(S, consulta, noTopo),
  [ILUMINACAO]: (_, { corpo }) => (corpo.mes === '2026-12' ? 'iluminação · a de agora' : 'iluminação · a de antes'),
  [INTERNET]: () => 'internet · guardada',
  [PEDIR]: (S) => (S.jaPedido ? 'relógio · pedido de novo' : 'relógio · pedido'),
  [FOTO]: (S) => S.foto,
  [FECHOU]: () => 'relógio · a primeira foto',
  [ABRIU]: () => 'relógio · a noite medida',
  [CANCELAR]: () => 'relógio · cancelado',
  [RESOLVI]: () => 'relógio · resolvido',
  [AJUSTES]: (S) => S.ajustes,
  [SALVAR]: (S, { corpo }) => (S.ajustes = comOsAjustes(S.ajustes, corpo)),
};

export const [CENTRO, NORTE] = ['Loja Centro', 'Loja Norte'].map((nome) => R.consumo.lojas.find((l) => l.nome === nome).id);
/** O perfil de fábrica do gerente: sem a permissão "financeiro", ele vê só as contas de consumo, pelo item próprio do menu. */
const GERENTE_DE_FABRICA = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Marina Exemplo', uni: CENTRO, perm: { formas_pagamento: { ver: true } } });

export const servidor = (mudou = {}) => ({
  quem: 'presidente',
  /** `LUCRO_DO_PRATO=1`. */
  ligado: true,
  /** `CONCILIACAO=1`: de onde vêm o relatório do vale e o da maquininha. */
  conciliacao: true,
  /** O item "Contas de consumo" do menu (`GET /modulos/meus`). */
  noMenu: false,
  /** O gerente com a permissão "financeiro", que vê as abas, ou o de fábrica, sem ela. */
  comFinanceiro: true,
  vale: 'vale',
  consumo: 'consumo',
  /** Que mensagem fica pronta para cada operadora. */
  previas: { 'Vale Sol': 'prévia · para mandar', 'Vale Verde': 'prévia · esperando a leitura' },
  enviada: 'enviar · mandada',
  prova: 'prova · por lote',
  foto: 'foto · lida',
  jaPedido: false,
  ajustes: DE_FABRICA,
  /** Cada chamada que chegou, com `:id` no lugar do id; a leitura, com a consulta. */
  pedidos: [],
  /** Cada envio que chegou: a rota, o id do caminho e o corpo campo a campo. */
  envios: [],
  /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
  desconhecidos: [],
  /** rota → as respostas das próximas chamadas, no lugar das de sempre: `{ status, corpo }` gravada ou 'queda' (a resposta se perde). */
  proximas: {},
  ...mudou,
});
export const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
/** As consultas de uma leitura, em ordem: {}, { mes: '2026-12' }… */
export const consultas = (S, rota) => S.pedidos.filter((x) => x === rota || x.startsWith(`${rota}?`)).map((x) => Object.fromEntries(new URLSearchParams(x.slice(rota.length))));

async function atender(route, S) {
  const req = route.request();
  const metodo = req.method();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  if (metodo === 'GET' && p === '/modulos/meus' && S.noMenu) return responder(route, { contas_consumo: true });
  // As lojas da pessoa são as das contas de consumo: o endereço de um aviso troca a loja escolhida.
  if (metodo === 'GET' && p === '/unidades' && S.noFinanceiro) return responder(route, R.consumo.lojas.map((l) => ({ ...l, cidade: null, endereco: null })));
  if (!p.startsWith(BASE)) return route.fallback();

  const rota = `${metodo} ${p.replace(UUID, ':id')}`;
  const deSempre = DE_SEMPRE[rota];
  S.pedidos.push(`${rota}${metodo === 'GET' ? u.search : ''}`);
  const corpo = metodo === 'GET' ? null : corpoDo(req);
  if (corpo) S.envios.push({ rota, id: p.match(UUID)?.[0] ?? null, corpo });
  const proxima = S.proximas[rota]?.shift();
  if (proxima === 'queda') return route.abort('connectionreset');
  if (proxima) return responder(route, proxima.corpo, proxima.status);
  const achada = deSempre?.(S, { corpo, consulta: u.searchParams, noTopo: req.headers()['x-unidade-id'] });
  const resposta = typeof achada === 'string' ? R[achada] : achada;
  if (!resposta) {
    S.desconhecidos.push(`${rota}: nada gravado para ${umaLinha(JSON.stringify(corpo ?? u.search), 200)}`);
    return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
  }
  // A que tinha um nome de passagem leva à leitura seguinte.
  if (typeof achada === 'string') Object.assign(S, DEPOIS_DE[achada]);
  return responder(route, resposta, metodo === 'GET' ? 200 : 201);
}

/** As duas telas, com o dia do desenho. */
export const NAS_TAXAS = '/formas-pagamento?aba=taxas';
export const NO_CONSUMO = '/financeiro?consumo=contas';
export const HOJE = new Date(`${R.vale.hoje}T15:00:00-03:00`);

/** Abrir a tela, os painéis, a foto e o fim de cada parte. */
export function palco({ nav, base, ok, foto }) {
  const { conferir: medida, esc } = conferencias(ok);
  const p = provas(ok);
  const alturaDe = (w) => (w < 700 ? 820 : 900);

  /** `espera`: o que diz que a tela abriu. Sem ela, o título do vale ou o das contas de consumo. */
  async function abrir(w, { S = servidor(), caminho = NAS_TAXAS, espera, agora = HOJE } = {}) {
    const noFinanceiro = caminho.startsWith('/financeiro');
    const deBaixo = noFinanceiro ? CONTAS : CONCILIACAO;
    const gerente = S.quem === 'gerente';
    S.noFinanceiro = noFinanceiro;
    const B = (gerente ? deBaixo.doGerente : deBaixo.servidor)(noFinanceiro ? { veValores: !gerente } : { ligada: S.conciliacao, veValores: true });
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900, acceptDownloads: true });
    await comALojaEscolhida(ctx, noFinanceiro ? CENTRO : CONCILIACAO.CENTRO);
    await relogioEm(ctx, agora);
    await ctx.addInitScript((jwt) => {
      localStorage.setItem('regen_token', jwt);
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => void (window.copiado = t) } });
    }, !gerente ? deBaixo.PRESIDENTE : !S.comFinanceiro ? GERENTE_DE_FABRICA : noFinanceiro ? CONTAS.GERENTE_SEM_VALORES : CONCILIACAO.GERENTE);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    const noConsole = [];
    page.on('console', (m) => m.type() === 'error' && noConsole.push(m.text()));
    await deBaixo.ligarServidor(page, B);
    // Um erro aqui dentro deixaria a tela esperando para sempre: ele aparece no fim da parte.
    await page.route('**/api/v1/**', (route) =>
      atender(route, S).catch((e) => {
        if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 120));
      }),
    );
    await page.goto(base + caminho);
    const alvo = espera ?? (noFinanceiro ? '[data-parte="contas-de-consumo"]' : '[data-parte="vale-e-maquininha"]');
    await page
      .locator(alvo)
      .first()
      .waitFor({ state: 'visible', timeout: 20000 })
      .catch(async (e) => {
        const naTela = umaLinha(await page.locator('body').innerText().catch(() => ''), 300);
        const motivos = umaLinha([...erros, ...S.desconhecidos, ...noConsole].join(' | '), 600);
        throw new Error(`a tela não abriu (${caminho}, em ${w} px, esperando ${alvo}). Na tela: ${naTela || 'nada'}. Erros: ${motivos || 'nenhum'}.`, { cause: e });
      });
    return { ctx, page, erros, S, B, main: page.locator('main') };
  }
  /** O fim de cada parte: nenhum erro na página, nada pedido fora do que o servidor tem, e a falha de dentro nunca com o texto dela. */
  async function fim({ ctx, page, erros, S, B }, onde) {
    const fora = [...S.desconhecidos, ...(B.desconhecidos ?? [])];
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!(await page.getByText('Algo deu errado', { exact: true }).count()), `${onde}: a tela não caiu`);
    ok(!(await page.getByText(R['falha · de dentro'].corpo.message).count()), `${onde}: a falha de dentro não aparece com o texto dela`);
    ok(!fora.length, `${onde}: nada pedido fora das rotas${fora.length ? ` (${umaLinha(fora.join(', '), 400)})` : ''}`);
    await page.close();
    await ctx.close();
  }
  /** Uma parte do roteiro: a que para é uma falha, e as outras seguem. */
  async function parte(fazer) {
    try {
      await fazer();
    } catch (e) {
      const linha = /taxas-e-consumo\.mjs:(\d+)/.exec(String(e?.stack))?.[1];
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
  /** O que foi mandado nesta rota, na ordem, campo a campo. */
  async function mandou(S, rota, esperado, rotulo) {
    await ate(() => envios(S, rota).length >= esperado.length, 4000);
    const foi = envios(S, rota);
    const certo = igual(foi, esperado);
    ok(certo, `${rotulo}${certo ? '' : ` (foi: ${umaLinha(JSON.stringify(foi), 420)})`}`);
  }
  /** A foto da tela, no estreito e no largo; `altura` para o que rola. */
  async function tirar(page, w, nome, altura) {
    if (![375, 1280].includes(w)) return;
    if (altura) await page.setViewportSize({ width: w, height: altura });
    await dormir(350); // a peça termina de entrar
    await page.screenshot({ path: foto(`${nome}-${w}.png`) });
    if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
  }
  return { abrir, fim, parte, abrirPainel, tirar, conferir, esc, ...p, mandou };
}

/** No celular, a barra de baixo fica por cima do fim da página: a peça vem para o meio, como a pessoa faz, e só então o toque. */
export async function tocar(loc) {
  await loc.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await loc.click();
}
