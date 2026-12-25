// Roteiro de tela do "PEÇA DE NOVO" (vitrine) e do "PEDIR DE NOVO" (Sua conta) no cardápio digital — ERR-1917, 24/12/2026: o
// pedido antigo ia para a sacola com o preço daquele dia e sem as escolhas, e o do Anota AI, do iFood e da 99 ia sem o produto
// (erro 500 no fechamento). Um cardápio de EXEMPLO (loja de demonstração) e a API simulada: o pedido antigo chega no formato do
// servidor (`ItemDeNovo` de `backend/src/modules/cardapio/pedir-de-novo.ts`). Confere:
//  • em cada largura (modelo "fluxo") e em quatro nos outros três modelos: o cartão só com o que dá para repetir; um toque põe na
//    sacola o que está pronto e abre o que pede escolha, com o resto já marcado; o aviso NA FRENTE da tela do produto, deixando
//    passar o toque para a opção que está atrás; a sacola com o preço de HOJE; nenhuma barra para o lado, nada fora da janela;
//  • o pedido que dá para repetir igual: o total de hoje no cartão, dois toques põem um pedido só, e o fechamento manda cada item
//    com o produto e as escolhas;
//  • dois itens que pedem escolha: um por vez, a tela nasce de novo mesmo sendo o mesmo produto, e fechar diz o que ficou de fora;
//  • nada à venda: sem cartão, e Sua conta diz o motivo sem fechar; a recusa do servidor com a frase dele;
//  • nenhum erro de script.
import { responder, umaLinha } from './comum.mjs';
import { MENU as MENU_BASE } from './cardapio-para-voce.mjs';

const TOKEN = 'loja-demo-de-novo';
const ANTIGO = 'aaaaaaaa-0000-4000-8000-000000000001';
const X_BACON = '11111111-1111-4111-8111-111111111111';
const TRIO = '22222222-2222-4222-8222-222222222222';
const BATATA = '33333333-3333-4333-8333-333333333333';
const PUDIM = '44444444-4444-4444-8444-444444444444';

const opcao = (id, nome, precoDelta = 0) => ({ id, nome, precoDelta, informativa: false, padraoMarcada: false, imagemRef: null });
const etapa = (id, nome, regra, opcoes, extra = {}) => ({ id, nome, tipo: 'adicionar', min: 0, max: null, obrigatorio: false, regra, opcoes, ...extra });
const produto = (id, nome, categoriaId, precoVenda, extra = {}) => ({
  id, nome, descricao: `${nome} da casa, feito na hora.`, precoVenda, precoDe: null, categoriaId, imagemRef: null, selos: [],
  alergenos: null, duracaoMin: null, destaque: false, atacado: [], esgotado: false, variacoes: [], grupos: [], ...extra,
});
const MENU = {
  ...MENU_BASE,
  loja: { ...MENU_BASE.loja, interesse: false, pagamentos: ['pix'] },
  tipos: { delivery: false, retirada: true, local: false },
  abertoPorTipo: { retirada: true },
  produtos: [
    produto(X_BACON, 'X-Bacon da casa', 'cat-b', 32.9, {
      grupos: [etapa('adicionais', 'Adicionais', 'varias_sem_repeticao', [opcao('o-bacon', 'Bacon extra', 4), opcao('o-ovo', 'Ovo', 2.5)], { max: 3 })],
    }),
    produto(TRIO, 'TRIO X-Bacon', 'cat-b', 44.9, {
      grupos: [
        etapa('molhos', 'Molhos', 'varias_com_repeticao', [opcao('o-verde', 'Molho verde', 1.5), opcao('o-barb', 'Barbecue', 1.5)], { max: 3 }),
        etapa('bebida', 'Bebida', 'uma', [opcao('o-coca', 'Coca-Cola lata'), opcao('o-guarana', 'Guaraná lata')], { max: 1, min: 1, obrigatorio: true }),
      ],
    }),
    produto(BATATA, 'Batata rústica', 'cat-p', 24.9),
    produto(PUDIM, 'Pudim de leite', 'cat-s', 14.9, { esgotado: true }),
  ],
};

const escolha = (id, nome, vezes = 1) => ({ id, nome, vezes });
// O preço gravado é o daquele dia (R$ 9): não pode aparecer em lugar nenhum da tela.
const item = (produtoId, nome, extra = {}) => ({
  produtoId, variacaoId: null, escolhas: [], nome, descricao: nome, imagemRef: null, quantidade: 1, observacao: null, precoUnitario: 9, ...extra,
});
const X_BACON_DUPLO = item(X_BACON, 'X-Bacon da casa', { escolhas: [escolha('o-bacon', 'Bacon extra')], quantidade: 2, observacao: 'bem passado' });
const TRIO_SEM_BEBIDA = item(TRIO, 'TRIO X-Bacon', { escolhas: [escolha(null, 'Guaravita'), escolha('o-verde', 'Molho verde', 2)] });
const MISTURADO = [X_BACON_DUPLO, TRIO_SEM_BEBIDA, item(PUDIM, 'Pudim de leite')];
const PRONTO = [X_BACON_DUPLO, item(BATATA, 'Batata rústica')];
const NADA = [item(PUDIM, 'Pudim de leite'), item(null, 'Combo antigo')];

const reais = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ');
const limpo = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('.hs')) continue; // as fileiras que deslizam de propósito (abas, carrosséis)
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
      // O texto que vaza da própria caixa (V45, ERR-1748): o cartão e o aviso.
      if (el.closest('.g-re, .f-re, .p-toast') && el.scrollWidth > el.clientWidth + 1 && cs.overflowX === 'visible' && el.clientWidth > 0)
        achados.push(`vaza ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    return achados;
  });

// O aviso: inteiro na janela, pintado na frente de tudo, e o toque passa para o que está atrás.
const aviso = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('.p-toast');
    if (!el) return { texto: '', naFrente: false, deixaPassar: false, inteiro: false };
    const c = el.getBoundingClientRect();
    const noCentro = () => document.elementFromPoint(c.x + c.width / 2, c.y + c.height / 2);
    const atras = noCentro();
    el.style.pointerEvents = 'auto'; // só durante a medida: diz o que está pintado na frente
    const naFrente = el.contains(noCentro());
    el.style.pointerEvents = '';
    return {
      texto: el.textContent.replace(/\s+/g, ' ').trim(),
      naFrente,
      deixaPassar: !!atras && !el.contains(atras),
      inteiro: c.left >= 0 && c.right <= innerWidth && c.top >= 0 && c.bottom <= innerHeight,
    };
  });
const avisoDiz = (page, texto) =>
  page
    .waitForFunction((t) => document.querySelector('.p-toast')?.textContent.replace(/\s+/g, ' ').trim() === t, texto, { timeout: 8000 })
    .then(() => true, () => false);

export default async function roteiroPedirDeNovo({ nav, base, ok, foto, larguras }) {
  // `recusa`: { status, message } do "Pedir de novo". `espera`: quanto a resposta dele demora.
  async function abrir(w, tema, itens, { recusa = null, espera = 0 } = {}) {
    const pedidos = [];
    let repetidos = 0;
    const ctx = await nav.newContext({ viewport: { width: w, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((t) => localStorage.setItem(`regem_loja_clientetoken_${t}`, 'ct-falso-do-roteiro'), TOKEN);
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    const historico = [
      {
        id: ANTIGO, numero: 88, status: 'concluido', tipo: 'retirada', formaPagamento: 'pix', total: 60, criadoEm: '2026-12-20T23:10:00.000Z',
        itens: itens.map((i) => ({ descricao: i.descricao, quantidade: i.quantidade, precoUnitario: i.precoUnitario })),
      },
    ];
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '').replace(`/publico/cardapio/${TOKEN}`, '');
      const post = route.request().method() === 'POST';
      if (!p) return responder(route, MENU);
      if (p === '/cliente') return responder(route, { cliente: { id: 'c1', nome: 'Ana Souza', telefone: '21900000000' }, enderecos: [], historico });
      if (p === '/ultimo-pedido') return responder(route, { id: ANTIGO, displayId: '88', total: 60, criadoEm: '2026-12-20T23:10:00.000Z', itens });
      if (p === `/cliente/pedir-de-novo/${ANTIGO}`) {
        repetidos++;
        if (espera) await new Promise((r) => setTimeout(r, espera));
        return recusa ? responder(route, { message: recusa.message }, recusa.status) : responder(route, { itens });
      }
      if (p === '/pedido' && post) {
        pedidos.push(route.request().postDataJSON());
        return responder(route, { pedidoId: 'ped-novo', displayId: '101', total: 98.7 });
      }
      if (p === '/pedido/ped-novo') return responder(route, { id: 'ped-novo', displayId: '101', status: 'novo', total: 98.7, itens: [] });
      return responder(route, post ? { ok: true } : {});
    });
    const lido = page.waitForResponse((r) => r.url().includes('/ultimo-pedido'), { timeout: 30000 }).catch(() => null);
    await page.goto(`${base}/c/${TOKEN}?tema=${tema}`);
    await page.waitForSelector('text=Burgers', { timeout: 30000 });
    await lido;
    return { ctx, page, erros, pedidos, quantosRepetidos: () => repetidos };
  }

  const cartao = (page) => page.locator('.g-re, .f-re');
  const telaDo = (page, nome) => page.locator(`[role="dialog"][aria-label="${nome}"]`);
  const rodape = async (page, nome) => limpo(await telaDo(page, nome).locator('.p-foot .p-btn').innerText());
  async function lerSacola(page) {
    await page.getByRole('button', { name: /Ver sacola/ }).first().click();
    const sacola = telaDo(page, 'Sua sacola');
    await sacola.waitFor({ timeout: 8000 });
    return (await sacola.locator('.c-item').allInnerTexts()).map(limpo);
  }
  async function caso(nome, w, tema, itens, opcoes, passos) {
    const aberto = await abrir(w, tema, itens, opcoes);
    const onde = `${tema} ${w}px · ${nome}`;
    try {
      await passos({ ...aberto, onde });
      ok(aberto.erros.length === 0, `${onde} · nenhum erro de script${aberto.erros.length ? ` (${umaLinha(aberto.erros.join(' | '))})` : ''}`);
    } catch (e) {
      ok(false, `${onde} · a tela respondeu até o fim (${umaLinha(String(e?.message ?? e))})`);
      await aberto.page.screenshot({ path: foto(`${tema}-${w}-erro.png`) }).catch(() => {});
    } finally {
      await aberto.ctx.close();
    }
  }

  // ── O pedido misturado: um item pronto, um que pede a bebida e um que esgotou ─────────────────────────────────────────
  const AVISO = 'X-Bacon da casa está na sacola. Escolha o que falta em TRIO X-Bacon. Agora não tem: Guaravita, Pudim de leite';
  const outros = ['galeria', 'balcao', 'oferta'].flatMap((tema) => [320, 375, 768, 1280].map((w) => [tema, w]));
  for (const [tema, w] of [...larguras.map((w) => ['fluxo', w]), ...outros]) {
    await caso('pedido misturado', w, tema, MISTURADO, {}, async ({ page, onde }) => {
      await cartao(page).waitFor({ timeout: 15000 });
      const texto = limpo(await cartao(page).innerText());
      ok(
        /^Peça de novo X-Bacon da casa TRIO X-Bacon Adicionar$/i.test(texto),
        `${onde} · o cartão só com o que dá para repetir, sem preço enquanto falta escolher (${texto})`,
      );
      let achados = await medir(page);
      ok(!achados.length, `${onde} · a vitrine sem barra para o lado (${umaLinha(achados.join(' | '))})`);

      await cartao(page).locator('button').click();
      const trio = telaDo(page, 'TRIO X-Bacon');
      await trio.waitFor({ timeout: 8000 });
      ok(await avisoDiz(page, AVISO), `${onde} · o aviso diz o que entrou, o que falta e o que não tem`);
      await page.waitForTimeout(350); // a entrada do aviso e da folha
      const a = await aviso(page);
      ok(a.naFrente && a.inteiro, `${onde} · o aviso na frente da tela do produto e inteiro na janela (${JSON.stringify(a)})`);
      ok(a.deixaPassar, `${onde} · o toque passa pelo aviso`);
      achados = await medir(page);
      ok(!achados.length, `${onde} · a tela do produto com o aviso, sem barra para o lado (${umaLinha(achados.join(' | '))})`);
      if (w === 375) await page.screenshot({ path: foto(`${tema}-${w}-falta-escolher.png`) });

      // As escolhas antigas: 2x Molho verde marcado; no "fluxo" os opcionais abrem recolhidos, com a contagem escrita.
      const molhos = trio.locator('[data-campo="g-molhos"]');
      if (tema === 'fluxo') {
        const resumo = limpo(await molhos.innerText());
        ok(resumo.includes('2 escolhidos'), `${onde} · os molhos recolhidos dizem quantos vieram marcados (${resumo})`);
        await molhos.locator('.pg-h').click();
      }
      const marcado = limpo(await molhos.locator('.po.on').innerText());
      ok(/^Molho verde \+ R\$ 1,50 2$/.test(marcado), `${onde} · o molho do pedido antigo volta duas vezes (${marcado})`);
      const antes = await rodape(page, 'TRIO X-Bacon');
      ok(antes === (tema === 'fluxo' ? 'Escolha: Bebida' : 'Escolha as opções'), `${onde} · sem a bebida não entra na sacola (${antes})`);
      await trio.getByRole('button', { name: /Coca-Cola lata/ }).click();
      const depois = await rodape(page, 'TRIO X-Bacon');
      ok(depois === `Adicionar ${reais(47.9)}`, `${onde} · com a bebida, o preço de hoje com os molhos (${depois})`);
      await trio.locator('.p-foot .p-btn').click();
      await trio.waitFor({ state: 'detached', timeout: 8000 });

      const linhas = await lerSacola(page);
      ok(
        linhas.length === 2 &&
          linhas[0].startsWith(`X-Bacon da casa Bacon extra · Obs.: bem passado ${reais(73.8)}`) &&
          linhas[1].startsWith(`TRIO X-Bacon 2x Molho verde · Coca-Cola lata ${reais(47.9)}`),
        `${onde} · a sacola com as escolhas e o preço de hoje (${linhas.join(' | ')})`,
      );
      achados = await medir(page);
      ok(!achados.length, `${onde} · a sacola sem barra para o lado (${umaLinha(achados.join(' | '))})`);
    });
  }

  // ── O pedido que dá para repetir igual, até o que vai para o servidor ─────────────────────────────────────────────────
  for (const [tema, w] of [['galeria', 375], ['fluxo', 375], ['fluxo', 1280]]) {
    await caso('pedido igual', w, tema, PRONTO, { espera: 500 }, async ({ page, onde, pedidos, quantosRepetidos }) => {
      await cartao(page).waitFor({ timeout: 15000 });
      const texto = limpo(await cartao(page).innerText());
      if (tema === 'galeria') ok(texto.endsWith(reais(98.7)), `${onde} · o cartão com o total de hoje (${texto})`);
      const botao = cartao(page).locator('button');
      const lugar = await botao.boundingBox();
      await botao.click();
      await page.mouse.click(lugar.x + lugar.width / 2, lugar.y + lugar.height / 2); // o segundo toque, com a resposta a caminho
      const esperando = limpo(await botao.innerText());
      ok(/^adicionando…$/i.test(esperando) && (await botao.isDisabled()), `${onde} · com a resposta a caminho, o botão espera (${esperando})`);
      ok(await avisoDiz(page, '2 itens na sacola'), `${onde} · o aviso diz quantos entraram`);
      ok(quantosRepetidos() === 1, `${onde} · dois toques, um pedido só ao servidor (${quantosRepetidos()})`);
      ok((await page.locator('.p-root [role="dialog"]').count()) === 0, `${onde} · nada para escolher, nenhuma tela aberta`);
      const linhas = await lerSacola(page);
      ok(
        linhas.length === 2 && linhas[0].includes(reais(73.8)) && linhas[1].startsWith(`Batata rústica ${reais(24.9)}`),
        `${onde} · cada item uma vez, com o preço de hoje (${linhas.join(' | ')})`,
      );
      if (tema !== 'fluxo') return;
      // O pedido expresso (cliente reconhecido): sacola → revisar → pedir.
      await page.locator('.p-foot .p-btn').click();
      await telaDo(page, 'Revisar e pedir').waitFor({ timeout: 8000 });
      await page.locator('.p-foot .p-btn').click();
      await page.waitForFunction(() => /senha\s+101/i.test(document.body.innerText), null, { timeout: 10000 });
      ok(
        JSON.stringify(pedidos.map((x) => x.itens)) ===
          JSON.stringify([
            [
              { produtoId: X_BACON, complementos: ['o-bacon'], quantidade: 2, observacao: 'bem passado' },
              { produtoId: BATATA, complementos: [], quantidade: 1 },
            ],
          ]),
        `${onde} · o fechamento manda cada item com o produto e as escolhas (${umaLinha(JSON.stringify(pedidos.map((x) => x.itens)), 400)})`,
      );
    });
  }

  // ── Dois que pedem escolha (o mesmo produto): um por vez; fechar o segundo diz o que ficou de fora ────────────────────
  for (const tema of ['fluxo', 'balcao']) {
    await caso('dois para escolher', 375, tema, [TRIO_SEM_BEBIDA, item(TRIO, 'TRIO X-Bacon')], {}, async ({ page, onde }) => {
      await cartao(page).waitFor({ timeout: 15000 });
      await cartao(page).locator('button').click();
      const trio = telaDo(page, 'TRIO X-Bacon');
      await trio.waitFor({ timeout: 8000 });
      await trio.getByRole('button', { name: /Guaraná lata/ }).click();
      await trio.locator('.p-foot .p-btn').click();
      ok(await avisoDiz(page, 'TRIO X-Bacon está na sacola. Escolha o que falta em TRIO X-Bacon'), `${onde} · o primeiro entra e o segundo abre no lugar`);
      const marcadas = await trio.locator('.po[aria-pressed="true"], .po.on').count();
      ok((await trio.count()) === 1 && marcadas === 0, `${onde} · o segundo abre sem as escolhas do primeiro (${marcadas} marcadas)`);
      await trio.getByRole('button', { name: tema === 'balcao' ? 'Voltar' : 'Fechar', exact: true }).click();
      ok(await avisoDiz(page, 'Ficou de fora: TRIO X-Bacon'), `${onde} · fechou sem escolher: diz o que ficou de fora`);
      const linhas = await lerSacola(page);
      ok(linhas.length === 1 && linhas[0].includes('Guaraná lata'), `${onde} · só o primeiro na sacola (${linhas.join(' | ')})`);
    });
  }

  // ── Sua conta: nada à venda diz o motivo sem fechar; o que dá para repetir fecha a conta e vai para a sacola ──────────
  const abrirNaConta = async (page) => {
    await page.getByRole('button', { name: 'Sua conta' }).first().click();
    await page.getByRole('button', { name: 'Ver detalhes e pedir de novo' }).click();
    const detalhe = telaDo(page, 'Detalhes do pedido');
    await detalhe.getByRole('button', { name: 'Pedir de novo' }).click();
    return detalhe;
  };
  for (const w of [320, 375, 1280]) {
    await caso('nada à venda', w, 'fluxo', NADA, {}, async ({ page, onde }) => {
      await page.waitForTimeout(300); // o último pedido já respondeu: o cartão teria aparecido
      ok((await cartao(page).count()) === 0, `${onde} · sem cartão na vitrine`);
      const detalhe = await abrirNaConta(page);
      const motivo = detalhe.locator('.c-msg.err[role="alert"]');
      await motivo.waitFor({ timeout: 8000 });
      const frase = limpo(await motivo.innerText());
      ok(frase === 'Nada deste pedido está à venda agora: Pudim de leite, Combo antigo.', `${onde} · Sua conta diz o motivo sem fechar (${frase})`);
      ok((await page.getByRole('button', { name: /Ver sacola/ }).count()) === 0, `${onde} · a sacola continua vazia`);
      const achados = await medir(page);
      ok(!achados.length, `${onde} · o motivo sem barra para o lado (${umaLinha(achados.join(' | '))})`);
      if (w === 375) await page.screenshot({ path: foto(`conta-${w}-nada-a-venda.png`) });
    });
  }
  await caso('pela Sua conta', 375, 'fluxo', PRONTO, {}, async ({ page, onde }) => {
    await abrirNaConta(page);
    ok(await avisoDiz(page, '2 itens na sacola'), `${onde} · o aviso depois do toque`);
    ok((await telaDo(page, 'Sua conta').count()) === 0, `${onde} · a conta fecha`);
    const linhas = await lerSacola(page);
    ok(linhas.length === 2, `${onde} · os itens na sacola (${linhas.join(' | ')})`);
  });

  // ── A recusa do servidor ──────────────────────────────────────────────────────────────────────────────────────────────
  const PREMIO = 'Este pedido foi um resgate de fidelidade e você não tem pontos para um novo resgate.';
  for (const [recusa, frase] of [
    [{ status: 400, message: PREMIO }, PREMIO],
    [{ status: 500, message: 'Internal server error' }, 'Não foi possível repetir o pedido agora.'],
  ]) {
    await caso(`recusa ${recusa.status}`, 375, 'fluxo', PRONTO, { recusa }, async ({ page, onde }) => {
      await cartao(page).waitFor({ timeout: 15000 });
      await cartao(page).locator('button').click();
      ok(await avisoDiz(page, frase), `${onde} · a tela diz: ${frase}`);
      const botao = limpo(await cartao(page).locator('button').innerText());
      ok(botao === 'Adicionar' || /R\$/.test(botao), `${onde} · o botão volta a valer (${botao})`);
    });
  }
}
