// O SERVIDOR SIMULADO e o palco dos roteiros do entregador de fora (`entregador-de-fora.mjs` e `lalamove.mjs`; migs 656 e 669 —
// `mockups/regem-entregador-de-fora.html`, EF-1 a EF-13).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `entregador-de-fora-respostas.json` guarda o que a API devolveu num banco de teste, com os dois serviços simulados,
// gravado pela `entregador-de-fora-respostas-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). O que as
// telas de sempre do Delivery leem vem do roteiro do acerto. Nomes, números e valores são inventados, e nenhum serviço de entrega é chamado.
import { readFileSync } from 'node:fs';
import { A_RECEBER, CONFIG_PAGAMENTO, FECHAMENTO, PARA_DESPACHO, PEDIDOS_DO_PAINEL, relatorioPedidos, RESUMO } from './acerto-entregador.mjs';
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { corpoDo, provas } from './cozinha.mjs';
import { conferencias, dormir, painel, PAINEIS } from './medidas.mjs';

export const R = JSON.parse(readFileSync(new URL('./entregador-de-fora-respostas.json', import.meta.url), 'utf8'));

const BASE = '/entregador-de-fora';
export const LIGADO = `GET ${BASE}/disponivel`;
export const LISTA = `GET ${BASE}`;
export const PRECOS = `POST ${BASE}/precos`;
export const CHAMAR = `POST ${BASE}/chamar`;
export const PEDIR = `POST ${BASE}/pedir`;
export const FECHAR = `POST ${BASE}/recado/fechar`;
export const ESPERAR = `POST ${BASE}/esperar`;
export const PIX = `POST ${BASE}/pix`;
export const CEP = `POST ${BASE}/cep`;
export const FRASE = `GET ${BASE}/frase`;
export const CORRIDAS = `GET ${BASE}/corridas`;
export const MOTIVOS = `GET ${BASE}/corridas/:id/motivos`;
export const CANCELAR = `POST ${BASE}/corridas/:id/cancelar`;
export const CONFERIR = `POST ${BASE}/corridas/:id/conferir`;
export const CUSTO = `GET ${BASE}/quanto-custa`;
export const AJUSTES = `GET ${BASE}/ajustes`;
export const SALVAR = `PUT ${BASE}/ajustes`;
export const LIGAR = `POST ${BASE}/servicos/ifood/conferir`;
export const DESLIGAR = `POST ${BASE}/servicos/ifood/desligar`;
export const LIGAR_LALAMOVE = `POST ${BASE}/servicos/lalamove/conferir`;
export const DESLIGAR_LALAMOVE = `POST ${BASE}/servicos/lalamove/desligar`;
export const PAGINA = 'GET /rastreio/tk310';
/** O console da DMS: a chave da Lalamove de cada loja. */
export const NO_CONSOLE = `GET /distribuicao${BASE}`;
export const GUARDAR = `POST /distribuicao${BASE}/lojas/:id/lalamove`;
export const TIRAR = `POST /distribuicao${BASE}/lojas/:id/lalamove/tirar`;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
/** O pedido de uma lista e a corrida de um período, pelo número. */
export const oPedido = (numero, lista = R['lista · presidente']) => lista.pedidos.find((p) => p.numero === numero);
export const aCorrida = (numero, r = R['corridas · presidente']) => r.corridas.find((c) => c.pedidos[0].numero === numero);

/** O pior caso de tamanho: a mesma resposta, com nomes e números que uma rede de verdade tem. */
const COMPRIDOS = [
  ['Loja Centro', 'Loja da Avenida das Palmeiras, esquina com a praça da estação'],
  ['Loja Norte', 'Loja do Shopping Metropolitano, terceiro piso'],
  ['Jardim Velho', 'Conjunto Residencial Nossa Senhora da Conceição Aparecida'],
  ['"Rita"', '"Maria Aparecida Conceição dos Santos Albuquerque"'],
  ['"Jorge"', '"Jorge Washington Nascimento de Vasconcelos"'],
  ['"318"', '"118318"'],
  ['"283"', '"118283"'],
];
export const comprida = (r) => COMPRIDOS.reduce((t, [de, por]) => t.replaceAll(de, por), JSON.stringify(r));
export const comNomesCompridos = (r) => JSON.parse(comprida(r));
/** Os valores em centavos, mil vezes maiores: "R$ 390.400,00". */
const EM_CENTAVOS = new Set(['centavos', 'separados', 'medio', 'taxa', 'pos', 'porEntrega', 'diaria', 'gasto', 'resta', 'tetoDia', 'tetoPedido']);
export const comMilhares = (r) => JSON.parse(JSON.stringify(r), (k, v) => (EM_CENTAVOS.has(k) && typeof v === 'number' ? v * 1000 : v));

/** Os ajustes com o que a tela mandou: só os campos que vieram mudam. */
export const comOsAjustes = (antes, corpo) => ({ ...antes, valores: { ...antes.valores, ...corpo } });
const comServico = (ajustes, loja, servico) => ({
  ...ajustes,
  lojas: ajustes.lojas.map((l) => (l.id === loja ? { ...l, servico: l.servico.id === servico.id ? servico : l.servico, servicos: l.servicos.map((s) => (s.id === servico.id ? servico : s)) } : l)),
});
/** Ligar e desligar um serviço: a loja passa a ler o que o servidor respondeu. */
const respondeu = (nome) => (S, { corpo }) => {
  S.ajustes = comServico(S.ajustes, corpo.unidadeId, R[nome].servico);
  return R[nome];
};
/** O console com a loja que o servidor devolveu no lugar da que estava. */
const noConsole = (nome) => (S, { id }) => {
  const loja = { ...R[nome].loja, id };
  S.console = { ...S.console, lojas: S.console.lojas.map((l) => (l.id === id ? loja : l)) };
  return { loja };
};

/** O que cada rota responde quando a parte não pede outra coisa. O que o `depois` mudou já entrou: a resposta é a de agora. */
const DE_SEMPRE = {
  [LIGADO]: (S) => S.ligado,
  [LISTA]: (S) => S.lista,
  [PRECOS]: (S) => ({ perguntou: 0, lista: S.lista }),
  [CHAMAR]: () => R['chamar · feito'],
  [PEDIR]: () => R['pedir · feito'],
  [FECHAR]: () => R['recado · fechado'],
  [ESPERAR]: (_, { corpo }) => R[corpo.avisarCliente ? 'esperar · avisou' : 'esperar · sem aviso'],
  [PIX]: () => R['pix · saiu'],
  [CEP]: () => R['cep · guardado'],
  [FRASE]: (S) => S.frase,
  [CORRIDAS]: (S, { consulta }) => ({ ...S.corridas, dias: Number(consulta.get('dias')) }),
  [MOTIVOS]: (S, { id }) => R[S.corridas.corridas.find((c) => c.id === id)?.horas.aceitou ? 'motivos · já aceitou' : 'motivos · ninguém aceitou'],
  [CANCELAR]: () => R['cancelar · pedido'],
  [CONFERIR]: (_, { corpo }) => R[corpo.foi === 'sim' || corpo.foi === 'nao' ? 'conferir · está lá' : 'conferir · entregue'],
  [CUSTO]: (S, { consulta }) => S.custo ?? R[`quanto · ${consulta.get('semanas')} semanas`],
  [AJUSTES]: (S) => S.ajustes,
  [SALVAR]: (S, { corpo }) => ({ valores: (S.ajustes = comOsAjustes(S.ajustes, corpo)).valores }),
  [LIGAR]: respondeu('servico · ligado'),
  [DESLIGAR]: respondeu('servico · desligado'),
  [LIGAR_LALAMOVE]: respondeu('servico · a Lalamove ligada'),
  [DESLIGAR_LALAMOVE]: respondeu('servico · a Lalamove desligada'),
  [NO_CONSOLE]: (S, { consulta }) => ({ ...S.console, busca: consulta.get('busca') ?? '' }),
  [GUARDAR]: noConsole('console · guardada'),
  [TIRAR]: noConsole('console · tirada'),
};

/** As telas de sempre do Delivery, com o que elas leem ao abrir. */
const DO_APP = {
  'GET /modulos/meus': () => ({}),
  'GET /delivery/pedidos': () => PEDIDOS_DO_PAINEL(),
  'GET /delivery/config': () => ({ prepBalcaoMax: 25, prepDeliveryMax: 55 }),
  'GET /delivery/entregadores': () => [{ id: 'e1', nome: 'Carlos' }, { id: 'e2', nome: 'Jonas' }],
  'GET /delivery/entregadores-ao-vivo': () => ({ habilitado: false }),
  'GET /delivery/entregadores-ao-vivo/fila': () => ({ entregadores: [] }),
  'GET /delivery/entregadores-para-despacho': () => PARA_DESPACHO(),
  'GET /delivery/despacho/a-receber': () => A_RECEBER,
  'GET /delivery/recados-da-entrega': () => ({ lido: true, recados: [] }),
  'GET /delivery/pausas': () => ({ canais: [] }),
  'GET /delivery/acerto/resumo': () => RESUMO,
  'GET /delivery/relatorio/pedidos': (_, { consulta }) => relatorioPedidos(Object.fromEntries(consulta)),
  'GET /entregador/relatorio': () => ({ periodo: { inicio: '2027-09-17', fim: '2027-09-17' }, totais: { entregas: 0, tempoMedioSeg: 0, ganhosCentavos: 0 }, entregadores: [], verFinanceiro: true }),
  'GET /entregador/pagamento/fechamento': () => FECHAMENTO,
  'GET /entregador/pagamento/config': () => CONFIG_PAGAMENTO,
  'GET /entregador/pagamento/perfis': () => ({ entregadores: [] }),
  'GET /financeiro/caixa': () => null,
  'GET /financeiro/caixa/pendencias': () => ({ total: 0, pedidos: [] }),
  'GET /cardapio/config': () => ({ id: 'c1', ativo: true, roboAtivo: false, horarios: [], modo: 'delivery' }),
  'GET /tempo-estimado/agora': () => null,
  'GET /distribuicao/me': (S) => ({ sub: 'u1', nome: 'Suporte do Teste', perfil: S.doConsole }),
  // A página do cliente: o pedido na rua, com quem traz.
  [PAGINA]: (S) => ({
    numero: 310, status: 'despachado', statusLabel: 'saiu para entrega', entregador: null, destino: null, parada: null, etaMin: null, codigoEntrega: null, rota: null, deFora: S.pagina, ...(S.volta ? { volta: S.volta, statusLabel: 'voltou para a loja' } : {}),
  }),
};

const PERM = { delivery: { ver: true, criar: true, editar: true }, pedidos: { ver: true }, financeiro: { ver: true, editar: true }, ver_financeiro: true };
const NORTE = R['lista · gerente'].lojas[0];
const gerente = (o = {}) => ({ cat: 'gerente', perfil: 'gerente', nome: 'Marcos Lima', uni: NORTE.id, perm: PERM, ...o });
export const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Helena Prado', perm: PERM },
  gerente: gerente(),
  /** Sem "Ver valores em R$". */
  semValores: gerente({ nome: 'Bruna Sá', perm: { ...PERM, ver_financeiro: false } }),
  /** Quem despacha, mas não chama nem pede um de fora. */
  supervisao: { cat: 'supervisao', perfil: 'supervisao', nome: 'Téo Ramos', uni: NORTE.id, perm: PERM },
};

export const servidor = (mudou = {}) => ({
  quem: 'presidente',
  ligado: R.ligado,
  lista: R['lista · presidente'],
  frase: R.frase,
  corridas: R['corridas · presidente'],
  /** Nula: a gravada para o período que a tela pediu. */
  custo: null,
  ajustes: R['ajustes · ligado'],
  pagina: R['pagina · com o de fora'],
  console: R['console · com uma loja'],
  /** O perfil de quem abre o console da DMS. */
  doConsole: 'tecnico',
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
/** Como o gerente vê a mesma noite: só a loja dele, e quem chama é o presidente. */
export const doGerente = (mudou = {}) =>
  servidor({ quem: 'gerente', ligado: R['ligado · gerente'], lista: R['lista · gerente'], corridas: R['corridas · gerente'], custo: R['quanto · gerente'], ajustes: R['ajustes · gerente'], ...mudou });
export const semValores = (mudou = {}) => doGerente({ quem: 'semValores', lista: R['lista · sem valores'], corridas: R['corridas · sem valores'], custo: R['quanto · sem valores'], ...mudou });

/** A próxima chamada da rota fica sem resposta até o `soltar()`. */
export function segurar(S, rota) {
  let soltar;
  S.portoes[rota] = new Promise((r) => {
    soltar = r;
  });
  return soltar;
}
export const gravada = (corpo) => ({ status: 200, corpo });
/** Os corpos mandados nesta rota, na ordem. */
export const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
/** O mesmo, com o id do caminho. */
export const enviosDe = (S, rota) => S.envios.filter((e) => e.rota === rota).map(({ id, corpo }) => ({ id, ...corpo }));
export const vezes = (S, rota) => S.pedidos.filter((r) => r === rota || r.startsWith(`${rota}?`)).length;
/** Tudo o que se pediu a esta peça, menos a pergunta "está ligado?". */
export const daPeca = (S) => S.pedidos.filter((r) => r.includes(BASE) && r !== LIGADO);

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
    if (p.startsWith(BASE) || metodo !== 'GET') S.desconhecidos.push(rota);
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
  if (resposta.corpo === undefined) {
    S.desconhecidos.push(`${rota}: nada gravado para ${umaLinha(JSON.stringify(corpo ?? u.search), 200)}`);
    return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
  }
  return responder(route, resposta.corpo, resposta.status ?? 200);
}

export const QUEM_LEVA = { caminho: '/delivery/quem-leva', espera: '#defora-pedidos' };
export const DE_FORA = { caminho: '/delivery/entregadores?parte=defora', espera: '#defora-corridas' };
export const QUANTO = { caminho: '/delivery/relatorios?parte=defora', espera: '[data-topo]' };
export const NOS_AJUSTES = { caminho: '/delivery/configuracoes?aba=defora', espera: '#defora-ajustes-titulo' };

/** Abrir a tela, os painéis, a foto e o fim de cada parte. */
export function palco({ nav, base, ok, foto }) {
  const { conferir, esc } = conferencias(ok);
  const p = provas(ok);
  const alturaDe = (w) => (w < 700 ? 820 : 900);

  async function abrir(w, { S = servidor(), caminho = QUEM_LEVA.caminho, espera = QUEM_LEVA.espera } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    await comALojaEscolhida(ctx);
    await ctx.addInitScript((jwt) => {
      if (!localStorage.getItem('regen_token')) localStorage.setItem('regen_token', jwt);
    }, tokenFalso(PESSOAS[S.quem]));
    await ctx.addInitScript((jwt) => localStorage.setItem('regem_dist_token', jwt), tokenFalso({ escopo: 'distribuicao', perfil: S.doConsole, nome: 'Suporte do Teste' }));
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    // O que a tela diz no console só interessa quando ela não abre.
    const noConsole = [];
    page.on('console', (m) => m.type() === 'error' && noConsole.push(m.text()));
    await page.route('**/socket.io/**', (r) => r.abort());
    // O desenho do mapa vem de fora, e não é desta prova.
    await page.route((u) => /(^|\.)openstreetmap\.org$/.test(u.hostname), (r) => r.abort());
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
      const linha = /(?:entregador-de-fora|lalamove)\.mjs:(\d+)/.exec(String(e?.stack))?.[1];
      ok(false, `a parte parou${linha ? ` na linha ${linha}` : ''}: ${umaLinha(e?.message, 900)}`);
      for (const ctx of nav.contexts()) await ctx.close().catch(() => {});
    }
  }
  /** Toca no botão, espera o painel com os trechos e mede com ele aberto. */
  async function abrirPainel(page, alvo, nome, rotulo, trechos = []) {
    await tocar(alvo);
    const g = painel(page, nome).last();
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
