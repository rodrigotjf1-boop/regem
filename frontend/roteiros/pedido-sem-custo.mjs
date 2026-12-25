// Roteiro de tela do PEDIDO SEM CUSTO (pedido do dono, 25/12/2026: "se escolher retirada é só selecionar o resgate, a nota sai zerada,
// sem custo… e como não tem custo, não tem forma de pagamento; só se ele adicionar algo à parte"). Antes, a Retirada mostrava "A pagar"
// e pedia a forma e o caixa aberto para receber R$ 0,00, e o "Finalizar" do Painel abria a conferência. A API simulada, com o corpo do
// servidor (`delivery.service.ts`: `listar` e `listarRetirada`). Confere:
//  • a Retirada, em cada largura: o pedido que o prêmio cobriu diz "Sem custo", sem forma nenhuma, e o botão é "Entregar"; o que tem
//    algo à parte diz "A pagar" e "Cobrar e entregar"; nada rola para o lado, nenhum texto vaza;
//  • "Entregar" com o caixa FECHADO: nenhuma cobrança abre, a chamada vai sem forma, e a tela avisa; quem está esperando ("Cheguei") tem
//    o mesmo botão; o que tem algo à parte continua abrindo a cobrança;
//  • a gaveta do pedido: "Sem custo: nada a cobrar" e o desconto com o nome que o dono deu, "Desconto plano fidelidade";
//  • o Painel: a prévia com "Sem custo" e o nome do desconto; o "FINALIZAR" dos marcados conclui sem a conferência; com um recusado, a
//    tela diz quantos finalizaram e qual não, com o motivo;
//  • nenhum erro de script, nem a tela "Algo deu errado" do app (a mensagem diz que leitura ficou sem resposta simulada).
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';

const TOKEN = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: { delivery: { ver: true, editar: true }, pedidos: { ver: true } } });
const ha = (min) => new Date(Date.now() - min * 60_000).toISOString();

const PREMIO = 'Desconto plano fidelidade';
const item = (descricao, precoUnitario) => ({ descricao, quantidade: 1, precoUnitario, complementos: [] });
/** O pedido como o servidor o devolve: os valores do banco em texto, o detalhe do desconto e as linhas prontas para mostrar. */
const pedido = (id, numero, cliente, extra = {}) => ({
  id, numero, displayId: String(numero), canal: 'cardapio', grupoCanal: 'regem', tipo: 'retirada', retiradaTipo: 'retirada', status: 'pronto',
  criadoEm: ha(18), clienteNome: cliente, clientePedidosCount: 11, clienteTelefone: null, observacao: null, comandaId: `com-${id}`,
  pago: false, statusPagamento: 'na_entrega', formaPagamento: 'a_combinar', formaPagamentoLabel: 'A combinar', trocoPara: null,
  total: '0.00', taxaEntrega: '0.00', desconto: '42.90',
  descontos: [{ origem: 'fidelidade', quemBanca: 'loja', rotulo: PREMIO, valor: 42.9 }],
  descontoLinhas: [{ rotulo: PREMIO, valor: 42.9 }],
  pagamentos: [{ rotulo: 'a_combinar', valor: 0, prepago: false }],
  itens: [item('TRIO X-Tudo', 42.9)], chegada: null, senha: numero, senhaPrefixo: 'D', codigoRetirada: null, logistica: null, ...extra,
});
/** O mesmo prêmio com uma batata à parte: aí tem o que pagar, e a forma volta. */
const comABatata = (id, numero, cliente, extra = {}) =>
  pedido(id, numero, cliente, {
    total: '24.90', formaPagamento: 'pix', formaPagamentoLabel: 'Pix', pagamentos: [{ rotulo: 'pix', valor: 24.9, prepago: false }],
    itens: [item('TRIO X-Tudo', 42.9), item('Batata rústica', 24.9)], ...extra,
  });

const DE_GRACA = 'Ana Prêmio de Teste';
const A_PAGAR = 'Bruno Batata de Teste';
const ESPERANDO = 'Clara Chegou de Teste';
const DA_RETIRADA = [
  pedido('r1', 301, DE_GRACA),
  comABatata('r2', 302, A_PAGAR),
  pedido('r3', 303, ESPERANDO, { chegada: { onde: 'balcao', obs: null, chegouEm: ha(3), deNovoEm: null } }),
];
// No Painel, "em andamento" é a entrega que saiu: de graça, só com o frete grátis junto.
const entrega = (id, numero, cliente, extra = {}) => ({
  ...pedido(id, numero, cliente, { tipo: 'delivery', retiradaTipo: null, status: 'entregue', endereco: 'Rua das Flores, 12 — Centro' }), ...extra,
});
const DO_PAINEL = [
  entrega('p1', 311, 'Davi Grátis de Teste'),
  entrega('p2', 312, 'Elisa Grátis de Teste'),
  entrega('p3', 313, 'Fábio Pago de Teste', {
    pago: true, statusPagamento: 'aprovado', formaPagamento: 'pix', formaPagamentoLabel: 'Pix', total: '30.90', desconto: '0.00', descontos: [], descontoLinhas: [],
    pagamentos: [{ rotulo: 'pix', valor: 30.9, prepago: true }],
  }),
];
const RECUSA = 'Este pedido mudou de situação. Atualize a lista e tente de novo.';

const limpo = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
      if (!el.closest('main') || el.closest('.sr-only') || el.clientWidth <= 1) continue;
      if (cs.overflowX === 'visible' && cs.display !== 'inline' && el.scrollWidth > el.clientWidth + 1)
        achados.push(`vaza "${(el.textContent ?? '').trim().slice(0, 40)}" ${el.scrollWidth}>${el.clientWidth}`);
    }
    return achados;
  });

export default async function roteiroPedidoSemCusto({ nav, base, ok, foto, larguras }) {
  /** `S.chamadas`: cada POST em `/delivery/pedidos/:id/…` ([id, ação, corpo]). `S.recusar`: os ids que o servidor recusa ao finalizar. */
  async function abrir(caminho, w, S) {
    S.chamadas = [];
    const saiu = new Set();
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), TOKEN);
    await comALojaEscolhida(ctx);
    const page = await ctx.newPage();
    const erros = [];
    const semResposta = new Set();
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const p = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
      const acao = p.match(/^\/delivery\/pedidos\/([^/]+)\/([^/]+)$/);
      if (acao && req.method() === 'POST') {
        const [, id, qual] = acao;
        S.chamadas.push([id, qual, JSON.parse(req.postData() || '{}')]);
        if (S.recusar?.includes(id)) return responder(route, { statusCode: 409, message: RECUSA }, 409);
        saiu.add(id);
        const dele = [...DA_RETIRADA, ...DO_PAINEL].find((x) => x.id === id);
        return responder(route, { ...dele, status: 'concluido', pago: true, statusPagamento: 'aprovado' });
      }
      if (/^\/delivery\/pedidos\/[^/]+\/linha-do-tempo$/.test(p)) return responder(route, { pedido: { criadoEm: ha(18) }, envios: [] });
      // O pedido que nunca foi alterado, como `alteracoesDoPedido` o devolve: o detalhe lê o histórico para saber se há algo esperando.
      if (/^\/delivery\/pedidos\/[^/]+\/alteracoes$/.test(p))
        return responder(route, { alteracoes: [], impressoras: {}, cozinha: { pendente: false, vistoEm: null, vistoPor: null }, devolucoes: {} });
      if (p === '/delivery/pedidos') return responder(route, DO_PAINEL.filter((x) => !saiu.has(x.id)));
      if (p === '/delivery/retirada')
        return responder(route, {
          pedidos: DA_RETIRADA.filter((x) => !saiu.has(x.id)), origensEmUso: { regem: true }, totemAposPagamento: false, totemConcluiAoFicarPronto: false,
          totemAlertaMinutos: 10, cheguei: { ativo: true, deNovoMin: 5 }, fusosDasLojas: { u1: 'America/Sao_Paulo' },
        });
      if (p === '/delivery/config') return responder(route, { prepBalcaoMax: 25, prepDeliveryMax: 55 });
      if (p === '/financeiro/caixa') return responder(route, null); // o caixa FECHADO: o pedido sem custo não precisa dele
      if (p === '/financeiro/formas-pagamento' || p === '/delivery/entregadores' || p === '/atendimento' || p === '/delivery/integracoes') return responder(route, []);
      if (p === '/delivery/entregadores-ao-vivo/fila') return responder(route, { entregadores: [] });
      if (p === '/cardapio/config') return responder(route, { ativo: true, roboAtivo: false });
      if (p === '/delivery/recados-da-entrega') return responder(route, { lido: true, recados: [] });
      semResposta.add(p);
      return responder(route, {});
    });
    await page.goto(base + caminho);
    /** O que quebrou, ou nada: os erros de script e a tela de erro do app (ela pega o erro, e o `pageerror` não vê). */
    const quebrou = async () => {
      const telaDeErro = (await page.getByRole('heading', { name: 'Algo deu errado' }).count()) > 0;
      return telaDeErro ? [...erros, `a tela "Algo deu errado"; sem resposta simulada: ${[...semResposta].join(' ')}`] : erros;
    };
    return { ctx, page, quebrou };
  }
  const aviso = (page, texto) =>
    page
      .getByText(texto)
      .first()
      .waitFor({ timeout: 6000 })
      .then(() => true, () => false);
  /** O cartão do pedido na Retirada (o `Card` inteiro é um botão que abre o detalhe). */
  const cartao = (page, nome) => page.locator('main [role="button"][title="Ver detalhes do pedido"]', { hasText: nome }).first();
  const textoDo = async (loc) => limpo(await loc.innerText().catch(() => ''));
  /** A cobrança da Retirada ("Cobrar retirada #301") ou a conferência do Painel, abertas. */
  const cobrancaAberta = (page) => page.getByText(/^Cobrar retirada|^Conferência do recebimento/).count();

  // ── a Retirada (PDV · Balcão) ──────────────────────────────────────────────────────────────────────────────────────────
  for (const w of larguras) {
    const S = {};
    const { ctx, page, quebrou } = await abrir('/pdv/retirada', w, S);
    await cartao(page, DE_GRACA).waitFor({ timeout: 20000 });
    const gratis = await textoDo(cartao(page, DE_GRACA));
    ok(/R\$ 0,00 Sem custo/.test(gratis), `retirada ${w}: o pedido que o prêmio cobriu diz "Sem custo" (${gratis.slice(0, 160)})`);
    ok(!/A pagar|A combinar|Pago online|Cobrar/.test(gratis), `retirada ${w}: sem forma nem cobrança no pedido sem custo (${gratis.slice(0, 160)})`);
    ok(await cartao(page, DE_GRACA).getByRole('button', { name: 'Entregar', exact: true }).isVisible(), `retirada ${w}: o botão é "Entregar"`);
    const aPagar = await textoDo(cartao(page, A_PAGAR));
    ok(/R\$ 24,90 A pagar Pix/.test(aPagar) && /Cobrar e entregar/.test(aPagar), `retirada ${w}: com algo à parte, "A pagar" e "Cobrar e entregar" (${aPagar.slice(0, 180)})`);
    const quadro = page.locator('section[aria-labelledby="t-clientes-esperando"]');
    ok(/Entregar ao cliente/.test(await textoDo(quadro)), `retirada ${w}: quem está esperando com o pedido sem custo: "Entregar ao cliente"`);
    const m = await medir(page);
    ok(m.length === 0, `retirada ${w}: nada rola para o lado e nenhum texto vaza ${m.slice(0, 3).join(' | ')}`);
    if (w === 320 || w === 375 || w === 1280) await page.screenshot({ path: foto(`retirada-${w}.png`), fullPage: true });

    // A gaveta do pedido.
    await cartao(page, DE_GRACA).getByText(DE_GRACA).click();
    const nada = page.getByText('Sem custo: nada a cobrar');
    await nada.waitFor({ timeout: 8000 }).catch(() => {});
    const noDetalhe = await quebrou();
    ok(noDetalhe.length === 0, `retirada ${w}: o detalhe abre sem erro (${noDetalhe.join(' | ')})`);
    ok(await nada.isVisible(), `retirada ${w}: o detalhe diz "Sem custo: nada a cobrar"`);
    const linha = page.locator('div', { hasText: new RegExp(`^${PREMIO}- R\\$\\s42,90$`) }).first();
    ok(await linha.isVisible().catch(() => false), `retirada ${w}: o detalhe chama o desconto de "${PREMIO}"`);
    ok((await page.getByText('a_combinar').count()) === 0, `retirada ${w}: nenhum nome interno de forma na tela`);
    const md = await medir(page);
    ok(md.length === 0, `retirada ${w}: com o detalhe aberto, nada rola para o lado e nenhum texto vaza ${md.slice(0, 3).join(' | ')}`);
    if (w === 320 || w === 1280) await page.screenshot({ path: foto(`detalhe-${w}.png`) });
    await page.getByRole('button', { name: 'Fechar', exact: true }).last().click();

    // "Entregar" com o caixa fechado: vai direto, sem forma.
    await cartao(page, DE_GRACA).getByRole('button', { name: 'Entregar', exact: true }).click();
    ok(await aviso(page, 'Pedido entregue.'), `retirada ${w}: com o caixa fechado, o pedido sem custo é entregue`);
    ok((await cobrancaAberta(page)) === 0, `retirada ${w}: nenhuma cobrança abriu`);
    ok(JSON.stringify(S.chamadas) === '[["r1","entregar",{}]]', `retirada ${w}: uma chamada só, sem forma nenhuma (${JSON.stringify(S.chamadas)})`);
    const erros = await quebrou();
    ok(erros.length === 0, `retirada ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  for (const w of [375, 1280]) {
    const S = {};
    const { ctx, page, quebrou } = await abrir('/pdv/retirada', w, S);
    const quadro = page.locator('section[aria-labelledby="t-clientes-esperando"]');
    await quadro.waitFor({ timeout: 20000 });
    await quadro.getByRole('button', { name: 'Entregar ao cliente' }).click();
    ok(await aviso(page, 'Pedido entregue.'), `esperando ${w}: o pedido sem custo de quem chegou é entregue direto`);
    ok(JSON.stringify(S.chamadas) === '[["r3","entregar",{}]]', `esperando ${w}: sem forma nenhuma (${JSON.stringify(S.chamadas)})`);
    // O que tem algo à parte continua abrindo a cobrança — e nada vai ao servidor antes dela.
    await cartao(page, A_PAGAR).getByRole('button', { name: 'Cobrar e entregar' }).click();
    await page.getByText(/^Cobrar retirada/).first().waitFor({ timeout: 6000 }).catch(() => {});
    ok((await cobrancaAberta(page)) > 0 && S.chamadas.length === 1, `esperando ${w}: com algo à parte, a cobrança abre antes de entregar`);
    const erros = await quebrou();
    ok(erros.length === 0, `esperando ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── o Painel do Delivery ───────────────────────────────────────────────────────────────────────────────────────────────
  const noPainel = async (page, w, nome) => {
    if ((await page.locator('[data-pedido-cartao]').count()) > 0)
      await page.locator('[data-pedido-cartao]', { hasText: nome }).first().click({ position: { x: 200, y: 12 } });
    else await page.locator('main table tbody tr', { hasText: nome }).first().click();
  };
  for (const w of [320, 375, 1280, 1920]) {
    const S = {};
    const { ctx, page, quebrou } = await abrir('/delivery', w, S);
    await page.getByText('Davi Grátis de Teste').first().waitFor({ timeout: 20000 });
    await noPainel(page, w, 'Davi Grátis de Teste');
    // A prévia: a situação do pagamento e o nome do desconto.
    const previa = page.locator('main div', { hasText: 'Ver / editar detalhes completos →' }).last().locator('xpath=ancestor::*[contains(., "Sem custo") or contains(., "A pagar")][1]');
    const texto = await textoDo(previa);
    ok(/Sem custo/.test(texto) && !/A pagar|Pago online/.test(texto), `painel ${w}: a prévia diz "Sem custo" (${umaLinha(texto, 200)})`);
    ok(new RegExp(`${PREMIO} - R\\$ 42,90`).test(texto), `painel ${w}: a prévia chama o desconto de "${PREMIO}" (${umaLinha(texto, 260)})`);
    // Os três marcados: dois sem custo e um pago; o servidor recusa um deles.
    S.recusar = ['p2'];
    for (const n of [311, 312, 313]) await page.getByLabel(`Selecionar pedido ${n}`).first().check();
    await page.locator('main button:has-text("FINALIZAR (3)")').first().click();
    ok(await aviso(page, '2 pedido(s) finalizado(s).'), `painel ${w}: a tela conta só os que finalizaram`);
    ok(await aviso(page, `O pedido #312 não foi finalizado: ${RECUSA}`), `painel ${w}: o recusado aparece com o motivo`);
    ok((await cobrancaAberta(page)) === 0, `painel ${w}: nenhuma conferência de recebimento abriu`);
    const saidas = JSON.stringify(S.chamadas.map(([id, qual, corpo]) => [id, qual, Object.keys(corpo).length]).sort());
    ok(saidas === '[["p1","finalizar",0],["p2","finalizar",0],["p3","finalizar",0]]', `painel ${w}: cada um finalizado uma vez, sem forma (${saidas})`);
    const m = await medir(page);
    ok(m.length === 0, `painel ${w}: nada rola para o lado e nenhum texto vaza ${m.slice(0, 3).join(' | ')}`);
    if (w === 375 || w === 1280) await page.screenshot({ path: foto(`painel-${w}.png`), fullPage: true });
    const erros = await quebrou();
    ok(erros.length === 0, `painel ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
}
