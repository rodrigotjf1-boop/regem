// Roteiro de tela — COMPRAS E FORNECEDORES, fase F1 (mig 623 — `mockups/regem-compras-e-fornecedores.html`, CF-1 a CF-15): Estoque ›
// Pedidos com os "Prontos para mandar" e a gaveta com a conta de cada quantidade, Estoque › Preços, Configurações › Compras e "Quando
// entrega" no cadastro do fornecedor. Nesta fase nada sai do Regem, e com a chave desligada tudo é como antes.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `pedidos-prontos-respostas.json` e `precos-respostas.json` guardam o que a API devolveu num banco de
// teste, gravados pela `compras-prontas-pg.spec.ts` e pela `precos-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprovam se um campo mudar
// (V47, ERR-1919). Nomes e números são inventados. Só duas listas são montadas aqui, a partir das gravadas (`DE_DUAS_LOJAS` e `MUITOS`).
//
//  • Em cada largura, com CADA peça ABERTA: a lista com a faixa e a gaveta do pedido, as quantidades (com o erro e com tudo em zero), o pedido
//    que mudou enquanto a pessoa olhava, a marca que falta, o que já virou pedido e a mensagem ao fornecedor; a conta que não saiu, nada a
//    pedir, a leitura que falhou e a primeira vez; os preços, a gaveta de cada situação e o preço público; os ajustes, os dias de entrega e a
//    tela do gerente, sem valores.
//  • Numa largura: o corpo de cada envio, campo a campo (V100, V158); o que a pessoa escreveu não se perde (V141); o toque duplo (V149); a
//    falha que não vira "nada a pedir" (V37); o que cada perfil vê; e a chave desligada, em que só uma pergunta sai.
import { readFileSync } from 'node:fs';
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { ate, avisou, botao, chega, conferencias, espacos, focoEm, igual, painel, relogioEm, semAvisos, sumiu } from './medidas.mjs';

const respostas = (nome) => JSON.parse(readFileSync(new URL(`./${nome}-respostas.json`, import.meta.url), 'utf8'));
const P = respostas('pedidos-prontos');
const V = respostas('precos');
/** O relógio do navegador fica na manhã das respostas: "hoje" e o atraso de cada pedido saem dele. */
const AGORA = Date.parse('2027-01-12T07:40:00-03:00');
const LARGURAS_DA_FOTO = [320, 375, 1440];
const alturaDe = (w) => (w < 700 ? 820 : 900);

const [LITORAL, HORTI] = P.lista.pedidos;
const CENTRO = LITORAL.loja;
const NORTE = { id: '00000000-0000-4000-8000-0000000000aa', nome: 'Norte' };
/** Duas lojas, um pedido que passou da hora e um produto sem preço de nota: o que nenhuma resposta gravada junta. */
const DE_DUAS_LOJAS = {
  ...P.lista,
  pedidos: P.lista.pedidos.map((p) => (p === HORTI ? { ...p, loja: NORTE, semPreco: 1, limite: { ...p.limite, hora: '07:00', passou: true, texto: 'Era para mandar até hoje, 07:00' } } : p)),
};
const MUITOS = { ...P.lista, pedidos: Array.from({ length: 7 }, (_, i) => ({ ...LITORAL, id: LITORAL.id.replace(/..$/, `b${i}`), numero: 10 + i })) };
const sem = (lista, id) => ({ ...lista, pedidos: lista.pedidos.filter((p) => p.id !== id) });
const item = (pedido, nome) => pedido.itens.find((i) => i.nome === nome).itemId;
const REFRI = item(P['pedido · litoral'], 'Refrigerante em lata');
const MUCARELA = V['insumo · mucarela'].itemId;
const fornecedor = (nome) => P.fornecedores.find((f) => f.nome === nome);

const PERM = { estoque: { ver: true, criar: true, editar: true, excluir: true }, cadastros: { ver: true, criar: true, editar: true }, ver_financeiro: true };
const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Renata Exemplo', perm: PERM });
const daLoja = (cat, perm = { ...PERM, ver_financeiro: false }) => tokenFalso({ cat, perfil: cat, nome: 'Rui Exemplo', uni: CENTRO.id, perm });

// ── o servidor simulado ─────────────────────────────────────────────────────────────────────────�
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const DISPONIVEL = 'GET /compras-prontas/disponivel';
const LISTA = 'GET /compras-prontas/pedidos';
const PEDIDO = 'GET /compras-prontas/pedidos/:id';
const REFAZER = 'POST /compras-prontas/pedidos/refazer';
const QUANTIDADES = 'POST /compras-prontas/pedidos/:id/quantidades';
const VOLTAR = 'POST /compras-prontas/pedidos/:id/voltar';
const ABRIR = 'POST /compras-prontas/pedidos/:id/abrir';
const PRECOS = 'GET /compras-prontas/precos';
const PRECO = 'GET /compras-prontas/precos/:id';
const PROCURAR = 'GET /compras-prontas/precos/:id/mercado';
const MERCADO = 'POST /compras-prontas/precos/:id/mercado';
const DE_PROPOSITO = 'POST /compras-prontas/precos/:id/de-proposito';
const LER_AJUSTES = 'GET /compras-prontas/ajustes';
const AJUSTES = 'POST /compras-prontas/ajustes';
const LER_ENTREGA = 'GET /compras-prontas/fornecedores/:id/entrega';
const ENTREGA = 'POST /compras-prontas/fornecedores/:id/entrega';
const NAO_ACHEI = { status: 404, message: 'Pedido não encontrado.', code: 'RASCUNHO_NAO_ENCONTRADO' };

const servidor = (mudou = {}) => ({
  ligado: true,
  /** Cada chamada, com a consulta: "GET /compras/listas?dias=30". */
  pedidos: [],
  /** Cada envio: a rota (com `:id`), o id e o corpo, campo a campo. */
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
  /** rota → a promessa que a PRÓXIMA chamada espera (`segurar`). */
  portoes: {},
  /** rota → quantas vezes ainda responde 500. */
  falhas: {},
  /** rota → as recusas que as próximas chamadas devolvem. */
  recusas: {},
  ...mudou,
});
/** A próxima chamada da rota fica sem resposta até o `soltar()`. */
function segurar(S, rota) {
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
  const id = p.match(UUID)?.[0];
  S.pedidos.push(`${metodo} ${p}${u.search}`);
  const corpo = metodo === 'GET' ? null : (req.postDataJSON() ?? {});
  if (corpo) S.envios.push({ rota, id, corpo });
  if (S.portoes[rota]) {
    const portao = S.portoes[rota];
    delete S.portoes[rota];
    await portao;
  }
  if (S.falhas[rota] > 0) {
    S.falhas[rota]--;
    return responder(route, { statusCode: 500, message: 'Internal server error' }, 500);
  }
  if (S.recusas[rota]?.length) return devolver(route, S.recusas[rota].shift());

  switch (rota) {
    case DISPONIVEL:
      return responder(route, { ligado: S.ligado });
    case LISTA:
      return responder(route, S.prontos);
    case REFAZER:
      S.prontos = P['lista · refeita'];
      return responder(route, S.prontos);
    case PEDIDO:
      return devolver(route, S.rascunhos.get(id) ?? NAO_ACHEI);
    case QUANTIDADES:
      if (corpo.itens.every((i) => i.embalagens === 0)) {
        S.prontos = sem(S.prontos, id);
        return responder(route, P['pedido · não pede']);
      }
      return responder(route, P['pedido · mudado']);
    case VOLTAR:
      return responder(route, P['pedido · de volta à conta']);
    case ABRIR:
      S.prontos = P['lista · depois de abrir'];
      S.listas = P['listas · depois de abrir'];
      return responder(route, P.abrir);
    case PRECOS:
      return responder(route, S.precos);
    case PRECO:
      return devolver(route, S.insumos.get(id) ?? { status: 404, message: 'Insumo não encontrado.', code: 'INSUMO_NAO_ENCONTRADO' });
    case PROCURAR:
      return responder(route, V[u.searchParams.get('busca') === 'carne' ? 'procura' : 'procura · nada']);
    case MERCADO:
      return responder(route, V[`insumo · ${corpo.fonte === null ? 'a confirmar' : corpo.fonte === 'nenhum' ? 'sem preço público' : 'mucarela'}`]);
    case DE_PROPOSITO:
      return responder(route, V[corpo.vale ? 'insumo · de propósito' : 'insumo · mucarela']);
    case LER_AJUSTES:
      return responder(route, S.ajustes);
    case AJUSTES:
      S.ajustes = { ...S.ajustes, valores: { ...S.ajustes.valores, ...corpo } };
      return responder(route, S.ajustes);
    case LER_ENTREGA:
      return responder(route, S.entrega);
    case ENTREGA:
      return responder(route, P['entrega · guardada']);
    case 'GET /compras/listas':
      return responder(route, S.listas);
    case 'GET /compras/listas/:id/envio':
      return responder(route, P['pedido para enviar']);
    case 'GET /fornecedores':
      return responder(route, P.fornecedores);
    case 'GET /unidades':
      return responder(route, [{ ...CENTRO, tipo: 'matriz' }, { ...NORTE, tipo: 'filial' }]);
    case 'GET /modulos/meus':
      return responder(route, { compras_prontas: S.ligado });
    // O cartão do alto do Estoque, em toda aba.
    case 'GET /cardapio/auto-pausa':
      return responder(route, { ativo: false });
  }
  if (p.startsWith('/compras-prontas')) {
    S.desconhecidos.push(rota);
    return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
  }
  return responder(route, metodo === 'GET' ? [] : {});
}

const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
const vezes = (S, rota) => S.pedidos.filter((x) => x.split('?')[0].replace(UUID, ':id') === rota).length;
const dasCompras = (S) => S.pedidos.filter((x) => x.includes('/compras-prontas'));

const aba = (page, nome) => botao(page.getByRole('group', { name: 'Seções do estoque', exact: true }), nome);
const situacao = (page, rotulo) => page.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: new RegExp(`^${rotulo}\\s*\\d+$`) });
const quantos = async (loc) => Number(/\d+$/.exec(espacos(await loc.textContent().catch(() => '')))?.[0] ?? -1);
/** O campo que está com o foco, pelo rótulo dele. */
const focoNo = (page, rotulo) => ate(async () => espacos(await page.evaluate(() => document.activeElement?.labels?.[0]?.textContent ?? '')) === rotulo, 3000);
/** O foco está na faixa que começa com esta frase. */
const focoNaFaixa = (page, frase) => ate(async () => espacos(await page.evaluate(() => document.activeElement?.textContent ?? '')).startsWith(frase), 3000);
const campo = (g, nome) => g.getByLabel(nome, { exact: true });
/** O aparelho ocupado: o quadro seguinte chega antes de a tela mostrar a mudança. Quem pede o foco nele perde o que acabou de nascer (ERR-1993). */
async function comOAparelhoOcupado(page, fazer) {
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
/** O texto que passa da borda do próprio botão: a medida comum pula o botão que tem ícone (ERR-1986). */
const botoesApertados = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main button, [role="dialog"] button')]
      .filter((b) => b.getClientRects().length && b.scrollWidth > b.clientWidth + 1)
      .map((b) => `${(b.textContent ?? '').trim().slice(0, 30)} ${b.scrollWidth}>${b.clientWidth}`),
  );

export default async function roteiroComprasProntas({ nav, base, ok, foto, larguras }) {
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
    await comALojaEscolhida(ctx, CENTRO.id);
    await relogioEm(ctx, AGORA);
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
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
  async function abrirEntrega(page, nome = 'Bebidas Litoral') {
    await botao(page.locator('main'), `Quando entrega: ${nome}`).click();
    const g = painel(page, `Quando entrega: ${nome}`);
    await g.getByRole('heading', { name: 'Como fica', exact: true }).waitFor({ state: 'visible', timeout: 8000 });
    return g;
  }

  // ── em cada largura, cada peça aberta ──
  for (const w of larguras) {
    const t = await abrir(w);
    const { page, S, main } = t;
    const tirar = async (nome, altura, naPagina = page) => {
      if (!LARGURAS_DA_FOTO.includes(w)) return;
      if (altura) await naPagina.setViewportSize({ width: w, height: altura });
      await naPagina.screenshot({ path: foto(`${nome}-${w}.png`) });
      if (altura) await naPagina.setViewportSize({ width: w, height: alturaDe(w) });
    };
    const naTela = (rotulo, frase) => conferir(page, `${w}: ${rotulo}`, main.getByText(frase, { exact: true }).first(), 'main');

    // os pedidos prontos, na faixa e na lista de sempre
    await mostra(
      main,
      [
        '7 pedidos', 'R$ 2.479,00 a receber', '3 pedidos prontos · R$ 5.162,90', 'Bebidas Litoral: mande até hoje, 15:00.', 'Distribuidora Boa Mesa: mande até amanhã, 13/01, 12:00.',
        'Sem dia de entrega no cadastro: Adega Porto Novo. Os pedidos dele seguem como hoje.', 'Rascunho 4 · Cerveja long neck e Refrigerante em lata', 'às 09:00', 'Sem conferente', 'R$ 1.835,40',
        'pelos preços da última nota', 'pronto para mandar', 'Mande até hoje, 15:00', 'Carne para sexta', '1 dia de atraso',
      ],
      `${w}: a lista com os prontos em cima e os pedidos de sempre`,
    );
    let [cartoes, tabela] = [0, 0];
    const umaForma = await ate(async () => {
      cartoes = await main.locator('ul[aria-label="Pedidos de compra"]').count();
      tabela = await main.locator('table caption', { hasText: 'Pedidos de compra' }).count();
      return w < 1280 ? cartoes === 1 && !tabela : cartoes + tabela === 1;
    }, 3000);
    ok(umaForma, `${w}: a lista está numa forma só (cartões ${cartoes}, tabela ${tabela})`);
    await naTela('a lista dos pedidos', '3 pedidos prontos · R$ 5.162,90');
    const apertados = await botoesApertados(page);
    ok(!apertados.length, `${w}: o texto de cada botão da lista cabe nele${apertados.length ? ` (${umaLinha(apertados.join('; '), 300)})` : ''}`);
    await tirar('pedidos', w < 700 ? 3600 : 1300);

    // a gaveta do pedido, com a conta de cada quantidade
    let g = await abrirPedido(page);
    await mostra(
      g,
      [
        'Rascunho 4 · Centro', 'Mande até hoje, 15:00', 'Chega em quarta, 13/01, às 09:00. A entrega seguinte é em quarta, 20/01.', '7 caixas', 'Caixa de 24 garrafas, 168 garrafas ao todo', 'R$ 890,40',
        '25 fardos', 'Acaba em quinta, 14/01.', 'mais 40 do jogo, tem 96, mínimo 48 → 296, em fardo de 12: 300.', 'Pelos preços da última nota', 'Ficou de fora', 'Tem 140 garrafas. Dura 11 dias.',
        'Domingo, 17/01, tem jogo (Azulão x Estrela). Pelos dias parecidos, somei 60 garrafas e 40 latas.', 'Quem atende', 'Caio', 'litoral@exemplo.test', 'Quem manda é você.', 'Conta feita hoje, às 07:00.',
      ],
      `${w}: a gaveta com a conta, o que ficou de fora e para quem vai`,
    );
    await conferir(page, `${w}: a gaveta do pedido`, g);
    await tirar('pedido', w < 700 ? 1900 : 1500);

    // as quantidades: o erro no campo certo, e tudo em zero
    await botao(g, 'Mudar as quantidades').click();
    ok(await focoNo(page, 'Água sem gás'), `${w}: o foco vai ao primeiro produto`);
    await campo(g, 'Cerveja long neck').fill('2,5');
    await botao(g, 'Guardar as quantidades').click();
    await mostra(g, ['Aqui só vai número inteiro.'], `${w}: a quantidade errada tem o recado no campo`);
    ok((await focoNo(page, 'Cerveja long neck')) && !envios(S, QUANTIDADES).length, `${w}: o foco volta ao campo, e nada foi mandado`);
    await conferir(page, `${w}: as quantidades, com o erro`, g);
    for (const nome of ['Cerveja long neck', 'Refrigerante em lata']) await campo(g, nome).fill('0');
    await mostra(g, ['Com tudo em zero, este pedido não sai desta vez.', 'O próximo vem com a entrega seguinte.', 'Não pedir desta vez'], `${w}: tudo em zero é não pedir desta vez`);
    await conferir(page, `${w}: as quantidades em zero`, g);
    await tirar('quantidades', w < 700 ? 1300 : undefined);
    await botao(g, 'Cancelar').click();
    ok(await focoNaFaixa(page, 'Mande até hoje, 15:00'), `${w}: cancelar volta ao pedido, com o foco no alto dele`);

    // o pedido que mudou enquanto a pessoa olhava
    S.recusas[ABRIR] = [P['recusa · mudou']];
    await botao(g, 'Abrir no meu WhatsApp').click();
    await mostra(g, ['O pedido mudou enquanto você olhava. Confira as quantidades de agora.', '28 fardos', 'Quantidade mudada por Bruna. A conta pede 25.', 'Voltar à conta do Regem'], `${w}: a recusa mostra o pedido de agora`);
    await conferir(page, `${w}: o pedido que mudou`, g);
    await esc(page, g, null, `${w}: o pedido que mudou`);

    // a marca que falta
    S.rascunhos.set(LITORAL.id, P['pedido · com marcas']);
    g = await abrirPedido(page);
    await botao(g, 'Abrir no meu WhatsApp').click();
    await mostra(g, ['Falta escolher a marca de um produto.', 'Marca de Refrigerante em lata'], `${w}: sem a marca, o recado diz o que falta`);
    ok(await focoNo(page, 'Marca de Refrigerante em lata'), `${w}: o foco vai à marca`);
    await conferir(page, `${w}: a marca que falta`, g);
    await esc(page, g, null, `${w}: a marca que falta`);

    // o que já virou pedido, e a mensagem ao fornecedor
    S.rascunhos.set(LITORAL.id, P['pedido · virou pedido']);
    g = await abrirPedido(page);
    await mostra(g, ['Este pedido pronto não está mais aberto.', 'Já virou pedido: quem abriu foi Renata. Ele está em Estoque › Pedidos.'], `${w}: o pedido que já foi feito diz quem abriu`);
    await conferir(page, `${w}: o pedido que já foi feito`, g);
    await botao(g, 'Ver a mensagem ao fornecedor').click();
    const envio = painel(page, 'Enviar ao fornecedor');
    await mostra(envio, ['Bebidas Litoral', '336 lata — Refrigerante em lata', 'é você quem toca em enviar'], `${w}: a mensagem ao fornecedor, para a pessoa mandar`);
    await conferir(page, `${w}: a mensagem ao fornecedor`, envio);
    await esc(page, envio, null, `${w}: a mensagem ao fornecedor`);

    // os outros estados da faixa
    await deNovo(t, 'Pedidos', { prontos: DE_DUAS_LOJAS });
    await mostra(
      main,
      [
        '3 pedidos prontos · R$ 5.162,90, fora 1 produto sem preço de nota', 'Hortifrúti Vale Verde, Norte: era para mandar até hoje, 07:00.', 'Bebidas Litoral, Centro: mande até hoje, 15:00.',
        'Rascunho 5 · Norte · Alface, Cebola e Tomate', '1 produto sem preço',
      ],
      `${w}: duas lojas, um pedido que passou da hora e um produto sem preço`,
    );
    await naTela('duas lojas na lista', '1 produto sem preço');
    await deNovo(t, 'Pedidos', { prontos: P['lista · a conta falhou'] });
    await mostra(main, ['A conta de agora não saiu.', 'Aparecem os pedidos da conta feita hoje, às 07:00.', 'Refazer a conta agora', '3 pedidos prontos'], `${w}: a conta que falhou é dita, e os pedidos de antes ficam`);
    await naTela('a conta que falhou', 'A conta de agora não saiu.');
    await deNovo(t, 'Pedidos', { prontos: P['lista · nada a pedir'] });
    await mostra(main, ['Nada a pedir hoje', 'Nenhum pedido precisa sair nos próximos dois dias. Refaço a conta hoje, às 15:00.', 'Carne para sexta'], `${w}: nada a pedir`);
    await naTela('nada a pedir', 'Nada a pedir hoje');
    await deNovo(t, 'Pedidos', { falhas: { [LISTA]: 1 }, prontos: P.lista });
    await mostra(main, ['Não consegui carregar os pedidos prontos agora.', 'Nada foi mandado, e os pedidos já feitos continuam na lista. Tente de novo em instantes.', 'Carne para sexta'], `${w}: a leitura que falhou não vira "nada a pedir"`);
    await naTela('a leitura que falhou', 'Não consegui carregar os pedidos prontos agora.');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['3 pedidos prontos · R$ 5.162,90'], `${w}: "Tentar de novo" traz os pedidos`);
    await deNovo(t, 'Pedidos', { prontos: P['lista · primeira vez'], listas: [] });
    await mostra(
      main,
      [
        'Faltam três coisas para ele montar o pedido', 'Sem elas, os pedidos continuam como hoje: você escolhe o produto e a quantidade.', 'O dia de entrega de 1 fornecedor', 'Em Cadastros › Fornecedores', 'O mínimo de 1 insumo',
        'Em Estoque › Produtos', 'A ficha técnica de 1 produto', 'É dela que sai o consumo por dia',
      ],
      `${w}: a primeira vez diz o que falta preencher`,
    );
    await naTela('a primeira vez', 'Faltam três coisas para ele montar o pedido');
    await tirar('primeira-vez');

    // os preços
    await deNovo(t, 'Preços', { prontos: P.lista, listas: P.listas });
    await mostra(
      main,
      [
        '15 insumos', 'pela última nota de cada um', '3 preços pedem um olhar', 'Muçarela: subiu 12% em uma nota. 9 pontos acima do mercado.', 'R$ 39,90', 'o kg, 07/01', 'Subiu 12%', 'Antes, R$ 35,60', 'Subiu 3%',
        'preço de 08/01', 'Subiu demais', 'Um fornecedor só', 'Barato demais', 'Sem preço público',
      ],
      `${w}: o preço de cada insumo, com o de antes e o do mercado`,
    );
    await naTela('os preços', '3 preços pedem um olhar');
    await tirar('precos', w < 700 ? 5200 : 1800);
    const gavetaDoPreco = async (nome, resposta, trechos, rotulo) => {
      if (resposta) S.insumos.set(V[resposta].itemId, V[resposta]);
      const gp = await abrirPreco(page, nome);
      await mostra(gp, trechos, `${w}: ${rotulo}`);
      await conferir(page, `${w}: ${rotulo}`, gp);
      return gp;
    };
    g = await gavetaDoPreco(
      'Muçarela', null,
      [
        'Distribuidora Boa Mesa · Preço do kg', 'Subiu 12% em uma nota', 'No mercado do Rio de Janeiro, subiu 3% no mesmo período. Diferença de 9 pontos.', 'As últimas notas', 'A caixa de 4 kg sai a R$ 159,60.', 'Queijo mussarela',
        'Confirmado por Renata em 12/01.', 'R$ 31,10 o kg', 'de 25/12', 'O que pesa no prato', 'Pelo preço e pela embalagem do balcão.', 'X-bacon especial', 'A mais por mês', 'R$ 541,80', 'Peso no gasto com insumos', '16%', 'Só Distribuidora Boa Mesa',
      ],
      'a gaveta do preço que subiu',
    );
    await tirar('preco', w < 700 ? 2700 : 2000);
    await esc(page, g, null, `${w}: a gaveta do preço`);
    g = await gavetaDoPreco('Muçarela', 'insumo · a confirmar', ['Qual é este produto na Conab?', 'Só com a sua resposta ele entra na conta.', 'Queijo mussarela', 'R$ 32,00 o kg, 08/01', 'Não é nenhum destes? Procure pelo nome'], 'qual é o produto na Conab');
    await campo(g, 'Não é nenhum destes? Procure pelo nome').fill('carne');
    await botao(g, 'Procurar').click();
    await mostra(g, ['Carne bovina dianteiro', 'R$ 30,10 o kg, 08/01'], `${w}: a procura mostra o que a Conab publica`);
    await conferir(page, `${w}: a procura na Conab`, g);
    await tirar('conab', w < 700 ? 1700 : undefined);
    await esc(page, g, null, `${w}: a procura na Conab`);
    for (const [nome, resposta, trechos, rotulo] of [
      ['Muçarela', 'insumo · sem preço público', ['Marcado por Renata em 12/01. Ele não tem preço público, e comparo só com as suas notas.', 'Assim, aviso a partir de 10%.'], 'o insumo sem preço público'],
      ['Muçarela', 'insumo · de propósito', ['Um fornecedor só, por escolha da loja. Anotado por Renata em 12/01. Volto a perguntar em 12/07.', 'Voltar a avisar'], 'o fornecedor só de propósito'],
      ['Gin nacional', null, ['Metade do que a loja pagava', 'Confira o produto e a nota antes de comprar de novo.'], 'o preço barato demais'],
      ['Água sem gás', null, ['Primeira nota', 'O preço começa a ser comparado na segunda.', 'A última nota'], 'a primeira nota'],
    ])
      await esc(page, await gavetaDoPreco(nome, resposta, trechos, rotulo), null, `${w}: ${rotulo}`);

    // os outros estados dos preços
    for (const [resposta, titulo, texto] of [
      ['lista · sem preço novo', 'A Conab não publicou preço novo', 'O último é de 11/01. Até sair outro, comparo só com as suas notas e aviso a partir de 10%.'],
      ['lista · sem estado', 'Sem o preço público para comparar', 'Falta o estado da loja: é por ele que a Conab publica os preços. Preencha em Configurações › Loja.'],
      ['lista · vazia', 'Ainda não há o que comparar', 'O preço de cada insumo aparece quando uma nota com valor entra no estoque, e a comparação começa na segunda.'],
    ]) {
      await deNovo(t, 'Preços', { precos: V[resposta] });
      await mostra(main, [titulo, texto], `${w}: ${titulo}`);
      await naTela(titulo, titulo);
    }
    await deNovo(t, 'Preços', { precos: V.lista, falhas: { [PRECOS]: 1 } });
    await mostra(main, ['Não consegui carregar os preços agora.', 'As notas continuam guardadas. Tente de novo em instantes.'], `${w}: a leitura dos preços que falhou é dita`);
    await naTela('a leitura dos preços que falhou', 'Não consegui carregar os preços agora.');

    // os ajustes, com a barra de alterações
    await irA(t, '/compras-config', '#compras-ajustes-titulo');
    await mostra(
      main,
      ['Ajustes de compras', '6 ajustes em 2 grupos', 'Deixar o pedido pronto', 'Contar jogo e feriado', '🔒 Nunca fecha sozinho', 'O aviso aparece em Estoque › Preços, para quem vê valores.', 'Avisar altas pequenas seguidas'],
      `${w}: os ajustes de compras`,
    );
    await page.locator('#compras-ajustes-janelaSemanas').selectOption('8');
    await page.locator('#compras-ajustes-avisarAcimaPontos').selectOption('10');
    await mostra(main, ['2 alterações ainda não salvas'], `${w}: a barra conta o que falta salvar`);
    await naTela('os ajustes com a barra', 'Descartar');
    await tirar('ajustes', w < 700 ? 1500 : undefined);
    await botao(main, 'Descartar').click();
    ok(await sumiu(botao(main, 'Descartar')), `${w}: descartar tira a barra`);

    // os dias de entrega, no cadastro do fornecedor
    await irA(t, '/cadastros?secao=fornecedor', 'main button[aria-label="Quando entrega: Bebidas Litoral"]');
    await conferir(page, `${w}: o cadastro com "Quando entrega"`, botao(main, 'Quando entrega: Bebidas Litoral'), 'main');
    g = await abrirEntrega(page);
    await mostra(g, ['Em que dias ele entrega', 'Quarta, às 09:00. O pedido vai até a véspera, às 15:00.'], `${w}: os dias de entrega do fornecedor`);
    await conferir(page, `${w}: os dias de entrega`, g);
    await tirar('entrega');
    await botao(g, 'quarta').click();
    await botao(g, 'Guardar').click();
    await mostra(g, ['Marque pelo menos um dia, ou apague as horas.', 'Sem dia de entrega: o pedido dele não sai pronto.'], `${w}: as horas sem nenhum dia são recusadas na tela`);
    await conferir(page, `${w}: os dias de entrega, com o erro`, g);
    S.recusas[ENTREGA] = [P['recusa · entrega mudou']];
    for (const dia of ['quarta', 'sexta']) await botao(g, dia).click();
    await botao(g, 'Guardar').click();
    await mostra(g, ['Os dias de entrega mudaram enquanto você olhava. Confira os de agora e salve de novo.', 'Estes são os dias de agora.'], `${w}: os dias que outra pessoa mudou`);
    await conferir(page, `${w}: os dias que outra pessoa mudou`, g);
    await esc(page, g, null, `${w}: os dias de entrega`);
    await fim(t, `${w}`);

    // a tela do gerente, sem nenhum valor
    const doGerente = { prontos: P['lista · gerente'], listas: P['listas · gerente'], rascunhos: new Map([[LITORAL.id, P['pedido · litoral · gerente']]]) };
    const tg = await abrir(w, { S: servidor(doGerente), token: daLoja('gerente') });
    await mostra(tg.main, ['7 pedidos', '3 pedidos prontos', 'Rascunho 4', 'Mande até hoje, 15:00'], `${w}: o gerente vê os pedidos prontos da loja dele`);
    await naoDiz(tg.main, ['R$', 'última nota', 'a receber'], `${w}: o gerente sem valores não vê nenhum`);
    ok(!(await aba(tg.page, 'Preços').count()), `${w}: a aba Preços não aparece para quem não vê valores`);
    await conferir(tg.page, `${w}: a lista do gerente`, tg.main.getByText('3 pedidos prontos', { exact: true }), 'main');
    const gg = await abrirPedido(tg.page);
    await mostra(gg, ['25 fardos', 'Conta feita hoje, às 07:00.'], `${w}: a gaveta do gerente, com a conta`);
    await naoDiz(gg, ['R$', 'Total', 'última nota'], `${w}: a gaveta do gerente não tem valor`);
    await conferir(tg.page, `${w}: a gaveta do gerente`, gg);
    await fim(tg, `${w}, gerente`);
  }

  // ── numa largura, o que cada toque manda ──
  const W = 1280;
  {
    // mudar, guardar e voltar à conta
    const t = await abrir(W);
    const { page, S, main } = t;
    let g = await abrirPedido(page);
    await mudar(page, g);
    await campo(g, 'Refrigerante em lata').fill('30');
    await botao(g, 'Guardar as quantidades').click();
    ok(await avisou(page, 'Quantidades guardadas.'), 'guardar avisa');
    foi(envios(S, QUANTIDADES), [{ versao: 1, itens: [{ itemId: REFRI, embalagens: 30 }] }], 'guardar manda a versão da tela e só o que mudou');
    await mostra(g, ['30 fardos', 'Quantidade mudada por Renata. A conta pede 25.', 'Quantidades mudadas por Renata, hoje, às 07:33.'], 'a gaveta diz quem mudou, e o que a conta pede');
    ok(await focoNaFaixa(page, 'Mande até hoje, 15:00'), 'o foco volta ao alto do pedido');
    await botao(g, 'Voltar à conta do Regem').click();
    ok(await avisou(page, 'As quantidades voltaram à conta do Regem.'), 'voltar à conta avisa');
    foi(envios(S, VOLTAR), [{ versao: 2 }], 'voltar à conta leva a versão de agora');
    await mostra(g, ['25 fardos'], 'a quantidade da conta volta');
    ok(await ate(() => vezes(S, LISTA) === 3), `cada mudança relê a lista (foram ${vezes(S, LISTA)} leituras)`);

    // o que a pessoa escreveu não se perde quando o pedido muda no meio
    S.recusas[QUANTIDADES] = [P['recusa · mudou']];
    await semAvisos(page);
    await mudar(page, g);
    await campo(g, 'Refrigerante em lata').fill('30');
    await comOAparelhoOcupado(page, async () => {
      await botao(g, 'Guardar as quantidades').click();
      await mostra(g, ['O pedido mudou enquanto você olhava. Confira as quantidades de agora.'], 'a recusa diz que o pedido mudou');
      ok(await focoNaFaixa(page, 'O pedido mudou enquanto você olhava.'), 'o foco vai ao recado que acabou de aparecer');
    });
    ok((await campo(g, 'Refrigerante em lata').inputValue()) === '30', 'o que a pessoa escreveu continua no campo');
    await botao(g, 'Guardar as quantidades').click();
    await sumiu(g.locator('[data-pedido-pronto="mudando"]'));
    foi(envios(S, QUANTIDADES).slice(1), [{ versao: 3, itens: [{ itemId: REFRI, embalagens: 30 }] }, { versao: 4, itens: [{ itemId: REFRI, embalagens: 30 }] }], 'guardar de novo leva a versão que a pessoa acabou de ver');

    // guardar sem mudar nada não manda nada
    await mudar(page, g);
    await botao(g, 'Guardar as quantidades').click();
    ok((await ate(() => g.locator('[data-pedido-pronto="lendo"]').isVisible())) && envios(S, QUANTIDADES).length === 3, 'sem nada mudado, nada é mandado');
    await page.keyboard.press('Escape');
    await sumiu(g);

    // tudo em zero: não pedir desta vez
    g = await abrirPedido(page, 'Hortifrúti Vale Verde');
    await mudar(page, g);
    for (const nome of ['Alface', 'Cebola', 'Tomate']) await campo(g, nome).fill('0');
    await botao(g, 'Não pedir desta vez').click();
    ok((await avisou(page, 'Certo: este pedido não sai desta vez.')) && (await sumiu(g)), 'não pedir desta vez avisa e fecha a gaveta');
    const doHorti = P['pedido · horti'];
    foi(envios(S, QUANTIDADES).at(-1), { versao: 1, itens: ['Alface', 'Cebola', 'Tomate'].map((n) => ({ itemId: item(doHorti, n), embalagens: 0 })) }, 'não pedir manda os três em zero, e não o que já estava');
    await mostra(main, ['2 pedidos prontos'], 'o pedido sai da lista');
    ok(await focoEm(page, 'compras-titulo'), 'a linha saiu: o foco vai ao título da lista');
    await fim(t, 'mudar as quantidades');
  }
  {
    // fazer o pedido: um toque só, a mensagem pronta, e nada mandado pelo Regem
    const t = await abrir(W);
    const { page, S, main } = t;
    let g = await abrirPedido(page);
    const soltar = segurar(S, ABRIR);
    await botao(g, 'Abrir no meu WhatsApp').click();
    await botao(g, 'Abrindo…').click({ force: true });
    soltar();
    const envio = painel(page, 'Enviar ao fornecedor');
    await mostra(envio, ['Bebidas Litoral', '(a/c Caio)', '336 lata — Refrigerante em lata'], 'abrir faz o pedido e traz a mensagem pronta');
    foi(envios(S, ABRIR), [{ versao: 1 }], 'dois toques, um pedido só, com a versão da tela');
    const links = await envio.locator('a[href]').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
    ok(links.length === 2 && links.includes(P['pedido para enviar'].whatsapp) && links.includes(P['pedido para enviar'].email), 'o WhatsApp e o e-mail abrem com o texto, e quem manda é a pessoa');
    await botao(envio, 'Agora não').click();
    await mostra(main, ['2 pedidos prontos', 'Bebidas Litoral, 13/01 (nº 4)'], 'o pronto sai da faixa, e o pedido entra na lista');
    ok((await quantos(situacao(page, 'Prontos para mandar'))) === 2 && (await quantos(situacao(page, 'Aguardando'))) === 3, 'as situações contam o pedido novo em "Aguardando"');
    ok(await focoEm(page, 'compras-titulo'), 'a linha saiu: o foco vai ao título da lista');
    ok(!S.envios.some((e) => /enviado|marcar/.test(e.rota)), 'nada foi marcado como enviado sem a pessoa dizer');

    // a marca: a escolhida vai no corpo, e a que o cadastro ganhou agora aparece para escolher
    S.prontos = P.lista;
    S.rascunhos.set(LITORAL.id, P['pedido · litoral']);
    S.recusas[ABRIR] = [P['recusa · marca']];
    await deNovo(t, 'Pedidos', {});
    g = await abrirPedido(page);
    await comOAparelhoOcupado(page, async () => {
      await botao(g, 'Abrir no meu WhatsApp').click();
      await mostra(g, ['Falta escolher a marca de um produto.', 'Marca de Refrigerante em lata'], 'a marca cadastrada depois de a gaveta abrir aparece para escolher');
      ok(await focoNo(page, 'Marca de Refrigerante em lata'), 'o foco vai à marca que acabou de aparecer');
    });
    foi(await campo(g, 'Marca de Refrigerante em lata').locator('option').allTextContents(), ['Escolha a marca', 'Azul', 'Verde'], 'as marcas são as do cadastro de agora');
    await botao(g, 'Abrir no meu WhatsApp').click();
    ok((await focoNo(page, 'Marca de Refrigerante em lata')) && envios(S, ABRIR).length === 2, 'sem escolher, o foco volta à marca, e nada mais é mandado');
    await campo(g, 'Marca de Refrigerante em lata').selectOption('Azul');
    await botao(g, 'Abrir no meu WhatsApp').click();
    await envio.waitFor({ state: 'visible', timeout: 8000 });
    foi(envios(S, ABRIR).at(-1), { versao: 1, marcas: [{ itemId: REFRI, marca: 'Azul' }] }, 'a marca escolhida vai com o produto dela');
    await page.keyboard.press('Escape');
    await fim(t, 'fazer o pedido');
  }
  {
    // a lista: carregando, os filtros, a busca, a conta refeita e o pedido que sumiu
    const S = servidor();
    const soltar = segurar(S, LISTA);
    const t = await abrir(W, { S });
    const { page, main } = t;
    await mostra(main, ['4 pedidos', 'Lendo os pedidos prontos…', 'Carne para sexta'], 'enquanto os prontos carregam, os pedidos de sempre já aparecem');
    ok(!(await situacao(page, 'Prontos para mandar').count()), 'a situação nova só entra quando a leitura chega');
    soltar();
    await mostra(main, ['7 pedidos', '3 pedidos prontos'], 'os prontos entram na mesma lista');
    foi(
      await Promise.all(['Todas', 'Prontos para mandar', 'Aguardando', 'Atrasados', 'Validade pendente', 'Recebidos', 'Com falta'].map((s) => quantos(situacao(page, s)))),
      [7, 3, 2, 1, 0, 2, 1],
      'cada situação com a contagem dela, e o pronto não conta como aguardando',
    );
    await situacao(page, 'Prontos para mandar').click();
    await mostra(main, ['3 de 7 pedidos'], 'a situação filtra');
    ok(!(await botao(main, 'Ver itens: Carne para sexta').count()), 'os outros pedidos saem da vista');
    await page.locator('#compras-busca').fill('tomate');
    await mostra(main, ['1 de 7 pedidos', 'Alface, Cebola e Tomate'], 'a busca acha o pedido pelo produto');
    await page.locator('#compras-busca').fill('rascunho 6');
    ok(await ate(() => botao(main, 'Abrir: Distribuidora Boa Mesa').isVisible()), 'a busca acha pelo número do rascunho');
    await page.locator('#compras-busca').fill('nada disso');
    await mostra(main, ['Nada com esses filtros.'], 'sem resultado, a tela diz e oferece limpar');
    await botao(main, 'Limpar filtros').click();
    await mostra(main, ['7 pedidos'], 'limpar traz todos de volta');

    // o Esc devolve o foco a quem abriu
    const g = await abrirPedido(page);
    await page.keyboard.press('Escape');
    await sumiu(g);
    ok(await ate(async () => (await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'Abrir: Bebidas Litoral'), 'fechar devolve o foco ao botão que abriu');

    // o pedido que não existe mais, e a falha de passagem
    S.rascunhos.delete(LITORAL.id);
    await botao(main, 'Abrir: Bebidas Litoral').click();
    const sumido = painel(page, 'Pedido pronto');
    await mostra(sumido, ['Pedido não encontrado.'], 'o pedido que não existe mais é dito');
    ok(!(await botao(sumido, 'Tentar de novo').count()), 'e não se oferece tentar de novo o que não volta');
    await page.keyboard.press('Escape');
    await sumiu(sumido);
    S.falhas[PEDIDO] = 1;
    await botao(main, 'Abrir: Hortifrúti Vale Verde').click();
    await mostra(sumido, ['Não consegui abrir este pedido agora.'], 'a falha de passagem é outra frase');
    await botao(sumido, 'Tentar de novo').click();
    await mostra(painel(page, 'Hortifrúti Vale Verde'), ['Rascunho 5 · Centro', 'Limão'], '"Tentar de novo" abre o pedido');
    await page.keyboard.press('Escape');

    // refazer a conta que falhou
    await deNovo(t, 'Pedidos', { prontos: P['lista · a conta falhou'] });
    await botao(main, 'Refazer a conta agora').click();
    ok(await avisou(page, 'Conta refeita agora.'), 'refazer a conta avisa');
    foi(envios(S, REFAZER), [{}], 'refazer não leva nada no corpo');
    ok(await sumiu(main.getByText('A conta de agora não saiu.')), 'a faixa da falha sai');
    await deNovo(t, 'Pedidos', { prontos: MUITOS });
    await mostra(main, ['7 pedidos prontos', 'E mais 2 na lista.'], 'com muitos prontos, a faixa mostra cinco e diz quantos faltam');

    // a atualização que falha guarda a última leitura
    await deNovo(t, 'Pedidos', { prontos: P.lista });
    await mostra(main, ['3 pedidos prontos'], 'a lista de antes');
    S.rascunhos.set(LITORAL.id, P['pedido · litoral']);
    const g2 = await abrirPedido(page);
    await mudar(page, g2);
    await campo(g2, 'Refrigerante em lata').fill('30');
    S.falhas[LISTA] = 1;
    await botao(g2, 'Guardar as quantidades').click();
    await mostra(main, ['Não consegui atualizar os pedidos prontos.', 'Aparecem os da última leitura.', '3 pedidos prontos'], 'a atualização que falha guarda a última lista e avisa');
    await fim(t, 'a lista dos pedidos');
  }
  {
    // "Preencher" leva a cada lugar
    const S = servidor({ prontos: P['lista · primeira vez'], listas: [] });
    const t = await abrir(W, { S });
    const { page, main } = t;
    await botao(main, 'Preencher: O mínimo de 1 insumo').click();
    ok(await ate(async () => (await aba(page, 'Produtos').getAttribute('aria-pressed')) === 'true'), 'o mínimo se preenche na aba Produtos');
    await aba(page, 'Pedidos').click();
    await botao(main, 'Preencher: O dia de entrega de 1 fornecedor').click();
    await page.waitForURL('**/cadastros?secao=fornecedor', { timeout: 15000 });
    ok(await ate(() => botao(main, 'Quando entrega: Adega Porto Novo').isVisible(), 15000), 'o dia de entrega se preenche no cadastro do fornecedor, já aberto');
    await page.goto(`${base}/operacao?aba=compras`);
    await botao(main, 'Preencher: A ficha técnica de 1 produto').click();
    await page.waitForURL('**/fichas', { timeout: 15000 });
    ok(true, 'a ficha se preenche em Fichas técnicas');
    await fim(t, 'o que falta preencher');
  }
  {
    // os preços: o que cada resposta manda
    const S = servidor({ precos: V['lista · a confirmar'] });
    S.insumos.set(MUCARELA, V['insumo · a confirmar']);
    const t = await abrir(W, { S, caminho: '/operacao?aba=precos', espera: '#precos-titulo' });
    const { page, main } = t;
    await mostra(main, ['Falta confirmar', 'Queijo mussarela?'], 'a proposta aparece na lista, com a pergunta');
    foi(
      await Promise.all(['Todas', 'Subiu demais', 'Subindo aos poucos', 'Barato demais', 'Um fornecedor só', 'Sem novidade'].map((s) => quantos(situacao(page, s)))),
      [15, 1, 1, 1, 1, 12],
      'cada situação com a contagem dela',
    );
    await situacao(page, 'Barato demais').click();
    await mostra(main, ['1 de 15 insumos', 'Gin nacional'], 'a situação filtra');
    await page.locator('#precos-busca').fill('serra');
    await mostra(main, ['Nada com esses filtros.'], 'sem resultado, a tela diz e oferece limpar');
    await botao(main, 'Limpar filtros').click();
    await page.locator('#precos-busca').fill('hortifruti');
    await mostra(main, ['de 15 insumos', 'Alface', 'Tomate'], 'a busca acha pelo fornecedor, sem acento');
    await page.locator('#precos-busca').fill('');

    const g = await abrirPreco(page, 'Muçarela');
    await campo(g, 'Não é nenhum destes? Procure pelo nome').fill('xisto');
    await botao(g, 'Procurar').click();
    await mostra(g, ['A Conab não publica preço com esse nome no estado da loja. Tente outro nome.'], 'nada achado é dito');
    S.falhas[PROCURAR] = 1;
    await botao(g, 'Procurar').click();
    await mostra(g, ['Não consegui procurar agora. Tente de novo.'], 'a procura que falha não vira "não achei"');
    foi(S.pedidos.filter((x) => x.includes('/mercado?')).map((x) => x.split('?')[1]), ['busca=xisto', 'busca=xisto'], 'a procura leva só o que a pessoa escreveu');
    await esc(page, g, null, 'a procura');
    const responde = async (nome, aviso, corpo, rota, trecho) => {
      await botao(g, nome).click();
      ok(await avisou(page, aviso), `"${nome}" avisa: ${aviso}`);
      foi(envios(S, rota).at(-1), corpo, `"${nome}" manda só a resposta`);
      await mostra(g, [trecho], `"${nome}" mostra a conta de agora`);
      // Antes de fechar o aviso: o clique nele leva o foco embora.
      ok(await ate(() => page.evaluate(() => (document.activeElement?.id ?? '').endsWith('-topo')), 3000), `"${nome}": o foco vai ao alto da gaveta`);
      await semAvisos(page);
    };
    await abrirPreco(page, 'Muçarela');
    await responde('É este: Queijo mussarela', 'Produto confirmado. O preço público entrou na conta.', { fonte: 'semanal', chave: 'queijo mussarela' }, MERCADO, 'Diferença de 9 pontos.');
    await responde('Desfazer: não é este produto na Conab', 'Desfeito.', { fonte: null }, MERCADO, 'Qual é este produto na Conab?');
    await responde('Não tem preço público', 'Anotado: ele não tem preço público.', { fonte: 'nenhum' }, MERCADO, 'Ele não tem preço público, e comparo só com as suas notas.');
    await responde('Desfazer: ele tem preço público', 'Desfeito.', { fonte: null }, MERCADO, 'Qual é este produto na Conab?');
    await responde('É de propósito', 'Anotado: um fornecedor só, por escolha da loja.', { vale: true }, DE_PROPOSITO, 'Volto a perguntar em 12/07.');
    ok(!(await botao(g, 'É de propósito').count()), 'depois de responder, a pergunta sai');
    await responde('Voltar a avisar', 'Certo: volto a avisar.', { vale: false }, DE_PROPOSITO, 'Só Distribuidora Boa Mesa');
    ok(await ate(() => vezes(S, PRECOS) === 7), `cada resposta relê a lista (foram ${vezes(S, PRECOS)} leituras)`);
    S.falhas[DE_PROPOSITO] = 1;
    await botao(g, 'É de propósito').click();
    ok(await avisou(page, 'Não consegui guardar agora. Nada mudou.'), 'a resposta que não foi guardada é dita');
    await fim(t, 'os preços');
  }
  {
    // quem vê os preços e não muda: sem nenhuma pergunta
    const S = servidor();
    S.insumos.set(MUCARELA, V['insumo · a confirmar']);
    const t = await abrir(W, { S, token: daLoja('gerente', { ...PERM, estoque: { ver: true } }), caminho: '/operacao?aba=precos', espera: '#precos-titulo' });
    const g = await abrirPreco(t.page, 'Muçarela');
    await mostra(g, ['Ninguém disse ainda qual é este produto na Conab.'], 'quem só vê lê que ninguém respondeu');
    ok(!(await g.getByRole('button', { name: /É este|Procurar|propósito|Não tem preço/ }).count()), 'e não tem o que responder');
    await t.page.keyboard.press('Escape');
    await aba(t.page, 'Pedidos').click();
    const gp = await abrirPedido(t.page);
    ok(!(await gp.getByRole('button', { name: /Mudar|Abrir no|Voltar à conta/ }).count()), 'no pedido, quem só vê também não muda nem abre');
    await fim(t, 'quem só vê');
  }
  {
    // os ajustes
    const S = servidor();
    const t = await abrir(W, { S, caminho: '/compras-config', espera: '#compras-ajustes-titulo' });
    const { page, main } = t;
    const muda = (chave) => page.locator(`#compras-ajustes-${chave}`);
    await muda('janelaSemanas').selectOption('8');
    await muda('avisarAcimaPontos').selectOption('10');
    S.falhas[AJUSTES] = 1;
    await botao(main, 'Salvar alterações').click();
    await mostra(main, ['Não foi possível salvar: tente de novo.', '2 alterações ainda não salvas'], 'o que não salvou continua na tela');
    await botao(main, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'salvar avisa');
    foi(envios(S, AJUSTES).at(-1), { janelaSemanas: 8, avisarAcimaPontos: 10 }, 'só o que mudou vai à porta, em número');
    ok((await sumiu(botao(main, 'Salvar alterações'))) && (await focoEm(page, 'compras-ajustes-titulo')), 'a barra sai, e o foco vai ao título');
    foi(await Promise.all([muda('janelaSemanas').inputValue(), muda('avisarAcimaPontos').inputValue(), muda('altasSeguidas').inputValue()]), ['8', '10', '3'], 'a tela fica com o que foi gravado');
    await muda('deixarPronto').click();
    await botao(main, 'Salvar alterações').click();
    ok(await ate(() => envios(S, AJUSTES).length === 3), 'desligar também se salva');
    foi(envios(S, AJUSTES).at(-1), { deixarPronto: false }, 'desligar vai como verdadeiro ou falso, e sozinho');
    await fim(t, 'os ajustes');
  }
  {
    // os dias de entrega
    const S = servidor();
    const t = await abrir(W, { S, caminho: '/cadastros?secao=fornecedor', espera: 'main button[aria-label^="Quando entrega:"]' });
    const { page } = t;
    let g = await abrirEntrega(page);
    ok(!(await botao(g, 'Guardar').isEnabled()), 'sem nada mudado, não há o que guardar');
    await botao(g, 'sexta').click();
    await campo(g, 'Entrega às').fill('09:30');
    await campo(g, 'Pede até').fill('');
    await mostra(g, ['Quarta e sexta, às 09:30. O pedido vai até a véspera.'], 'a frase diz como fica, antes de guardar');
    S.recusas[ENTREGA] = [P['recusa · entrega mudou']];
    await botao(g, 'Guardar').click();
    await mostra(g, ['Estes são os dias de agora.'], 'a recusa traz os dias de agora');
    const deAgora = P['recusa · entrega mudou'].details.entrega;
    foi(envios(S, ENTREGA).at(-1), { versao: P.entrega.versao, dias: [3, 5], entregaAs: '09:30', pedeAte: null }, 'guardar manda os quatro campos, com a versão da tela');
    await campo(g, 'Entrega às').fill('10:15');
    await botao(g, 'Guardar').click();
    ok((await avisou(page, 'Dias de entrega guardados. O próximo pedido pronto já usa.')) && (await sumiu(painel(page, 'Quando entrega: Bebidas Litoral'))), 'guardar avisa e fecha');
    foi(envios(S, ENTREGA).at(-1), { versao: deAgora.versao, dias: deAgora.dias, entregaAs: '10:15', pedeAte: deAgora.pedeAte }, 'guardar de novo parte dos dias que a pessoa acabou de ver');
    S.entrega = P['entrega · vazia'];
    g = await abrirEntrega(page, 'Adega Porto Novo');
    await mostra(g, ['Sem dia de entrega: o pedido dele não sai pronto.'], 'o fornecedor sem dia de entrega diz o que isso faz');
    ok(S.pedidos.some((x) => x.includes(`/fornecedores/${fornecedor('Adega Porto Novo').id}/entrega`)), 'a leitura é a do fornecedor que a pessoa abriu');
    await fim(t, 'os dias de entrega');
  }

  // ── a chave de ligar, e quem vê o quê ──
  /** Quantas vezes "Compras" está no menu, com o grupo aberto. */
  const noMenu = async (page) => {
    const menu = page.locator('aside[aria-label="Navegação principal"]');
    const grupo = menu.getByRole('button', { name: 'Configurações', exact: true });
    if ((await grupo.getAttribute('aria-expanded')) !== 'true') await grupo.click();
    await menu.locator('a[href="/impressao"]').waitFor({ state: 'visible', timeout: 5000 });
    return menu.locator('a[href="/compras-config"]').count();
  };
  {
    const t = await abrir(W);
    ok((await noMenu(t.page)) === 1, 'com a chave ligada, Configurações › Compras está no menu do presidente');
    await fim(t, 'a chave ligada');
  }
  for (const [rotulo, S] of [
    ['a chave desligada', servidor({ ligado: false })],
    ['a pergunta que falhou', servidor({ falhas: { [DISPONIVEL]: 9 } })],
  ]) {
    const t = await abrir(W, { S });
    const { page, main } = t;
    await mostra(main, ['4 pedidos', 'Carne para sexta'], `${rotulo}: os pedidos são os de sempre`);
    await naoDiz(main, ['pronto para mandar', 'Prontos para mandar', 'pedidos prontos', 'Rascunho'], `${rotulo}: nada do pedido pronto aparece`);
    ok(!(await aba(page, 'Preços').count()), `${rotulo}: sem a aba Preços`);
    if (!S.ligado) ok((await noMenu(page)) === 0, `${rotulo}: sem Configurações › Compras no menu`);
    await page.goto(`${base}/operacao?aba=precos`);
    ok(await ate(async () => (await aba(page, 'Painel').getAttribute('aria-pressed')) === 'true', 15000), `${rotulo}: o endereço da aba Preços fica no Painel`);
    await page.goto(`${base}/cadastros?secao=fornecedor`);
    await main.getByText('Bebidas Litoral').first().waitFor({ state: 'visible', timeout: 15000 });
    ok(!(await main.getByRole('button', { name: /^Quando entrega/ }).count()), `${rotulo}: o cadastro do fornecedor é o de sempre`);
    await page.goto(`${base}/compras-config`);
    await mostra(
      main,
      [S.ligado ? 'Não foi possível carregar os ajustes de compras.' : 'O pedido pronto não está ligado nesta conta'],
      S.ligado ? `${rotulo}: a página dos ajustes diz que não carregou, e não que está desligado` : `${rotulo}: a página dos ajustes diz que não está ligado`,
      15000,
    );
    ok(dasCompras(S).every((x) => x === DISPONIVEL), `${rotulo}: só a pergunta sai, e mais nada (${umaLinha([...new Set(dasCompras(S))].join(', '))})`);
    await fim(t, rotulo);
  }
  {
    // a supervisão pede, e não mexe no cadastro do fornecedor; a execução nem pergunta
    const S = servidor({ prontos: P['lista · primeira vez'], listas: P['listas · gerente'] });
    const t = await abrir(W, { S, token: daLoja('supervisao') });
    await mostra(t.main, ['Faltam três coisas para ele montar o pedido'], 'a supervisão vê o que falta');
    ok(!(await botao(t.main, 'Preencher: O dia de entrega de 1 fornecedor').count()) && (await botao(t.main, 'Preencher: O mínimo de 1 insumo').count()) === 1, 'e só tem o botão do que ela pode preencher');
    await t.page.goto(`${base}/compras-config`);
    await mostra(t.main, ['Estes ajustes são do presidente'], 'os ajustes são só do presidente', 15000);
    await fim(t, 'a supervisão');

    const te = await abrir(W, { S: servidor({ listas: P['listas · gerente'] }), token: daLoja('execucao', { estoque: { ver: true } }) });
    await mostra(te.main, ['4 pedidos'], 'a execução vê a lista de sempre');
    ok(!dasCompras(te.S).length, 'e a tela dela nem pergunta pelos prontos');
    await fim(te, 'a execução');
  }
}
