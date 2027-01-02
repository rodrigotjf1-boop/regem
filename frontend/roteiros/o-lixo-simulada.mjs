// O SERVIDOR SIMULADO e o palco do roteiro do lixo (`o-lixo.mjs`; mig 673 — `mockups/regem-quanto-preparar.html`, aba "O lixo", QP-8 a QP-12).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `o-lixo-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela `lixo-roteiro-pg.spec.ts`
// (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). Só a resposta da pergunta do fim do dia e o ajuste salvo são refeitos
// aqui, com o que a tela mandou, e a primeira parte do roteiro prova que saem iguais aos gravados. Nomes e números são inventados.
import { readFileSync } from 'node:fs';
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { corpoDo, provas } from './cozinha.mjs';
import { conferencias, dormir, painel, PAINEIS, relogioEm } from './medidas.mjs';

const lerJson = (nome) => JSON.parse(readFileSync(new URL(`./${nome}`, import.meta.url), 'utf8'));
export const R = lerJson('o-lixo-respostas.json');

export const MES = 'GET /lixo';
export const ITEM = 'GET /lixo/item';
export const VENCE = 'GET /lixo/vencendo';
export const PRATOS = 'GET /lixo/pratos';
export const TESTAR = 'POST /lixo/mudancas';
export const DECIDIR = 'POST /lixo/mudancas/:id';
export const MOTIVO = 'POST /lixo/motivo';
export const PRIMEIRO = 'POST /lixo/usar-primeiro';
export const AJUSTES = 'GET /lixo/ajustes';
export const SALVAR = 'PUT /lixo/ajustes';
export const SOBRA = 'GET /sobra-do-dia';
export const RESPONDER = 'POST /sobra-do-dia';
export const NADA = 'POST /sobra-do-dia/nada';
export const DOACOES = 'GET /doacoes';
export const LOTES = 'GET /doacoes/lotes';
export const DOAR = 'POST /doacoes';
export const MODULOS = 'GET /modulos/meus';
export const REGISTROS = 'GET /desperdicios';
export const REGISTRAR = 'POST /desperdicios';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
/** As 22h30 do dia do desenho: a hora em que a tela pergunta o que sobrou. */
export const AGORA = new Date('2027-06-11T22:30:00-03:00').getTime();
export const [CENTRO, NORTE] = R['mes · presidente'].lojas;
export const doMes = (nome, loja, mes = R['mes · presidente']) => mes.linhas.find((l) => l.nome.startsWith(nome) && l.loja === (loja?.id ?? null));
export const doLote = (nome, vence = R['vence · presidente']) => vence.lotes.find((l) => l.nome.startsWith(nome));
/** O item da pergunta do fim do dia, na loja dele. */
export const daPergunta = (nome, sobra = R['sobra · na hora']) => sobra.lojas.flatMap((l) => l.itens).find((i) => i.nome.startsWith(nome));

/** Os ajustes com o que a tela mandou: só os campos que vieram mudam. */
export const comOsAjustes = (antes, corpo) => ({ ...antes, valores: { ...antes.valores, ...corpo } });
export const respostaDe = (corpo) => ({ fim: corpo.fim, quanto: corpo.quanto ?? null, repetida: false });
/** A tela depois da resposta: a do item, e a loja inteira quando não falta nenhum. O que foi para o lixo sai do palpite: não se anota duas vezes. */
export const comAResposta = (sobra, corpo) => ({
  ...sobra,
  lojas: sobra.lojas.map((l) => {
    if (l.loja !== corpo.loja) return l;
    const itens = l.itens.map((i) => (i.item === corpo.item ? { ...i, palpite: corpo.fim === 'lixo' ? Math.max(0, i.palpite - corpo.quanto) : i.palpite, resposta: { fim: corpo.fim, quanto: corpo.quanto ?? null } } : i));
    return { ...l, itens, respondida: l.nada || itens.every((i) => i.resposta) };
  }),
});

const ehDo = (r, consulta) => r.loja === consulta.get('loja') && r.item === consulta.get('item');
/** A gaveta de um item: a que a parte pediu, ou a primeira que a spec gravou para ele. */
const doItem = (S, consulta) => {
  const gravada = Object.entries(R).find(([nome, r]) => nome.startsWith('item · ') && ehDo(r, consulta))?.[1];
  return S.vistas[`${consulta.get('item')}|${consulta.get('loja')}`] ?? gravada;
};

/** O que cada rota responde quando a parte não pede outra coisa. O que o `depois` mudou já entrou: a resposta é a de agora. */
const DE_SEMPRE = {
  [MES]: (S) => S.mes,
  [ITEM]: (S, { consulta }) => doItem(S, consulta),
  [VENCE]: (S) => S.vence,
  [PRATOS]: (S, { consulta }) => S.pratos[consulta.get('item')] ?? R['pratos · nenhum'],
  [TESTAR]: () => R['teste · gravado'],
  [DECIDIR]: (_, { corpo }) => R[`decidiu · ${corpo.fim}`],
  [MOTIVO]: () => R['motivo · anotado'],
  [PRIMEIRO]: (_, { corpo }) => R[corpo.vale ? 'primeiro · avisou' : 'primeiro · voltou'],
  [AJUSTES]: (S) => S.ajustes,
  [SALVAR]: (S, { corpo }) => ({ valores: (S.ajustes = comOsAjustes(S.ajustes, corpo)).valores }),
  [SOBRA]: (S) => S.sobra,
  [RESPONDER]: (S, { corpo }) => {
    S.sobra = comAResposta(S.sobra, corpo);
    return respostaDe(corpo);
  },
  [NADA]: (S, { corpo }) => {
    S.sobra = { ...S.sobra, lojas: S.sobra.lojas.map((l) => (l.loja === corpo.loja ? { ...l, respondida: true, nada: true } : l)) };
    return R['nada · anotado'];
  },
  [DOACOES]: (S) => S.doacoes,
  [LOTES]: (S, { consulta }) => S.lotes[consulta.get('item')] ?? R['lotes · sem lote'],
  [DOAR]: () => R['doou · feita'],
};

/** Um produto do estoque, no formato de `GET /estoque/itens`: aqui basta o que os seletores usam. */
const produto = (id, nome, unidade, loja = null) => ({
  id, nome, unidadeMedida: unidade, unidadeLista: null, unidadeId: loja, saldo: 10, custoMedio: '10', ativo: true, estoqueMinimo: null, categoriaId: null, nomeComercial: null,
});
/** Os registros de sempre, no formato de `GET /desperdicios`. A sobra do dia vem como "Outro", com a origem dela. */
const registro = (id, descricao, quantidade, motivo, origem = null) => ({
  id, descricao, quantidade: String(quantidade), unidadeMedida: 'kg', motivo, origem, custoUnitario: '14.8', itemId: 'x', baixouEstoque: true, data: '2027-06-08', createdAt: '2027-06-09T01:10:00.000Z', fotoRef: null,
  pontoNome: null, registradoPorNome: 'Téo Ramos',
});
const DO_ESTOQUE = [
  produto(doLote('Filé').item, 'Filé de frango marinado', 'kg'), produto(doLote('Queijo').item, 'Queijo prato fatiado', 'kg'), produto(daPergunta('Cebola').item, 'Cebola caramelizada', 'kg'),
  produto(daPergunta('Molho').item, 'Molho da casa', 'kg'), produto('00000000-0000-4000-9000-000000000001', 'Farinha da Norte', 'kg', NORTE.id),
];
const DO_APP = {
  [MODULOS]: (S) => S.modulos,
  'GET /estoque/itens': () => DO_ESTOQUE,
  'GET /estoque/categorias': () => [],
  'GET /fornecedores': () => [],
  'GET /cardapio/auto-pausa': () => ({ ativo: true }),
  [REGISTROS]: () => [registro('d1', 'Molho da casa', 1.8, 'Outro', 'sobra_do_dia'), registro('d2', 'Alface americana', 2.6, 'Validade')],
  'GET /desperdicios/motivos': () => ({ motivos: ['Validade', 'Preparo', 'Queda', 'Armazenagem', 'Devolução', 'Outro'] }),
  'GET /desperdicios/hoje': () => ({ hoje: '2027-06-11' }),
  [REGISTRAR]: () => ({ id: '00000000-0000-4000-9000-0000000000d3' }),
};

const TUDO = { ver: true, criar: true, editar: true };
const PERM = { estoque: TUDO, desperdicio: TUDO, producao_kds: TUDO, pedidos: TUDO };
export const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Helena Prado', perm: PERM },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: NORTE.id, perm: PERM },
  cozinha: { cat: 'execucao', perfil: 'execucao', nome: 'Rafael Nunes', uni: CENTRO.id, perm: { estoque: { ver: true }, desperdicio: TUDO } },
};

export const servidor = (mudou = {}) => ({
  quem: 'presidente',
  modulos: { o_lixo: true, sobra_do_dia: true },
  mes: R['mes · presidente'],
  /** "item|loja" → a gaveta que este servidor devolve, quando não é a primeira gravada. */
  vistas: {},
  vence: R['vence · presidente'],
  /** item → os pratos que o levam, e os lotes que se podem doar. */
  pratos: { [doLote('Filé').item]: R['pratos · frango'] },
  lotes: { [doLote('Filé').item]: R['lotes · frango'], [doLote('Queijo').item]: R['lotes · queijo'] },
  sobra: R['sobra · de manhã'],
  doacoes: R['doacoes · presidente'],
  ajustes: R['ajustes · presidente'],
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
/** Como o gerente da Norte e a cozinha da Centro veem: só a loja deles, e a cozinha sem a análise. */
export const visto = (quem, mudou = {}) =>
  servidor({
    quem,
    ...(quem === 'gerente'
      ? { mes: R['mes · gerente'], vence: R['vence · gerente'], doacoes: R['doacoes · gerente'], ajustes: R['ajustes · gerente'], sobra: soDaLoja(R['sobra · de manhã'], NORTE.id) }
      : { modulos: { sobra_do_dia: true }, sobra: R['sobra · a cozinha da Centro'] }),
    ...mudou,
  });
const soDaLoja = (sobra, loja) => ({ ...sobra, lojas: sobra.lojas.filter((l) => l.loja === loja) });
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
/** Nenhuma rota da peça foi pedida. */
export const nadaDaPeca = (S) => !S.pedidos.some((r) => /^\w+ \/(lixo|sobra-do-dia|doacoes)/.test(r));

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
    if (/^\/(lixo|sobra-do-dia|doacoes)/.test(p) || /^(POST|PUT|PATCH|DELETE) \/(desperdicios|estoque|lotes|produtos)/.test(rota)) S.desconhecidos.push(rota);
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

  async function abrir(w, { S = servidor(), caminho = '/operacao?aba=desperdicio', espera = '#lixo-titulo' } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx);
    await relogioEm(ctx, AGORA);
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
      const linha = /o-lixo\.mjs:(\d+)/.exec(String(e?.stack))?.[1];
      ok(false, `a parte parou${linha ? ` na linha ${linha}` : ''}: ${umaLinha(e?.message, 900)}`);
      for (const ctx of nav.contexts()) await ctx.close().catch(() => {});
    }
  }
  /** Toca no botão, espera o painel com os trechos e mede com ele aberto. O diálogo de cima pode ter o nome do de baixo: vale o último. */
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
    await page.screenshot({ path: foto(`lixo-${nome}-${w}.png`) });
    if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
  }
  return { abrir, fim, parte, abrirPainel, tirar, conferir, esc, ...p };
}

/** No celular, a barra de baixo fica por cima do fim da página: a peça vem para o meio, como a pessoa faz, e só então o toque. */
export async function tocar(loc) {
  await loc.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await loc.click();
}
