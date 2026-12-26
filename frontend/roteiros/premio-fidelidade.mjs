// Roteiro de tela do PRÊMIO DA FIDELIDADE no cardápio digital — ERR-1977, ERR-1978 e ERR-1979, 25/12/2026: o cliente lia "100% OFF em
// produtos selecionados" sem saber quais, a sacola zerava todos os trios com um prêmio que dá um, o fechamento prometia pontos pelo valor
// do pedido ("35 pontos a caminho", quando cada pedido soma UM) e o pedido que o prêmio zerava pedia um Pix de R$ 0,00. Um cardápio de
// EXEMPLO (loja de demonstração) e a API simulada, com o corpo que o servidor devolve (`cardapio.service.ts`). Confere:
//  • em cada largura (modelo "fluxo") e em quatro nos outros três modelos: a vitrine diz o prêmio que o cliente tem; a sacola mostra os
//    trios para escolher um ("Ver todos os 5", sem o esgotado); um toque põe na sacola, e sai UM trio por conta da loja; o pagamento diz
//    quanto o prêmio tirou, o pedido leva o que a tela mostrou, e a confirmação diz o ponto que o servidor somou — sem barra para o lado
//    e sem texto vazando da própria caixa;
//  • o prêmio ganho e ainda não usado: "Usar agora" (dois toques, um pedido só ao servidor) e o "Usar" de Sua conta › Benefícios;
//  • o trio que pede escolha e tem adicional pago, dois trios (só um sai), dois prêmios, nenhum trio à venda;
//  • o desconto com o nome que o dono deu, "Desconto plano fidelidade", e o trio que saiu;
//  • a entrega abaixo do pedido mínimo, o cupom que não soma com o prêmio, o pedido sem nada a pagar e o total que mudou (409);
//  • a linha do ponto: soma, completa o plano, falta o item, pontuou há pouco, sem o cliente; e a confirmação com o plano completo, com o
//    pedido que não somou e com o Pix a pagar;
//  • nenhum erro de script.
import { responder, umaLinha } from './comum.mjs';
import { MENU as MENU_BASE } from './cardapio-para-voce.mjs';

const TOKEN = 'loja-demo-premio';
const uuid = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const COMBO = uuid(1);
const X_TUDO = uuid(11);
const X_BACON = uuid(12);
const X_SALADA = uuid(13);
const COSTELA = uuid(14);
const FRANGO = uuid(15);
const VEGETARIANO = uuid(16);
const BATATA = uuid(21);
const PLANO = uuid(90);
const RESGATE = uuid(91);
const OUTRO_RESGATE = uuid(92);
const BAIRRO = uuid(95);

const opcao = (id, nome, precoDelta = 0) => ({ id, nome, precoDelta, informativa: false, padraoMarcada: false, imagemRef: null });
const etapa = (id, nome, regra, opcoes, extra = {}) => ({ id, nome, tipo: 'adicionar', min: 0, max: null, obrigatorio: false, regra, opcoes, ...extra });
const produto = (id, nome, categoriaId, precoVenda, extra = {}) => ({
  id, nome, descricao: `${nome} da casa, feito na hora.`, precoVenda, precoDe: null, categoriaId, imagemRef: null, selos: [],
  alergenos: null, duracaoMin: null, destaque: false, atacado: [], esgotado: false, variacoes: [], grupos: [], ...extra,
});
const PRODUTOS = [
  produto(COMBO, 'Combo da casa', 'cat-c', 45),
  produto(X_TUDO, 'TRIO X-Tudo', 'cat-t', 42.9),
  produto(X_BACON, 'TRIO X-Bacon', 'cat-t', 44.9, {
    grupos: [
      etapa('bebida', 'Bebida', 'uma', [opcao('o-coca', 'Coca-Cola lata'), opcao('o-guarana', 'Guaraná lata')], { max: 1, min: 1, obrigatorio: true }),
      etapa('molhos', 'Molhos', 'varias_com_repeticao', [opcao('o-verde', 'Molho verde', 1.5)], { max: 3 }),
    ],
  }),
  produto(X_SALADA, 'TRIO X-Salada', 'cat-t', 39.9),
  produto(COSTELA, 'TRIO Costela com cheddar cremoso e cebola caramelizada', 'cat-t', 49.9),
  produto(FRANGO, 'TRIO Frango', 'cat-t', 37.9),
  produto(VEGETARIANO, 'TRIO Vegetariano', 'cat-t', 41.9, { esgotado: true }),
  produto(BATATA, 'Batata rústica', 'cat-p', 24.9),
];
const CATEGORIAS = [
  { id: 'cat-c', nome: 'Combos', descricao: null, imagemRef: null },
  { id: 'cat-t', nome: 'Trios', descricao: null, imagemRef: null },
  { id: 'cat-p', nome: 'Porções', descricao: null, imagemRef: null },
];
const TAXA = 6;
// A caixinha das ofertas como o servidor a manda (`frasesPromocoes`, promocoes-cardapio.ts): a frase e o apoio, nunca um objeto vazio.
const OFERTAS = {
  frase: 'Receber promoções de Loja de demonstração pelo WhatsApp',
  apoio: 'Desmarque se não quiser. Para sair depois, responda SAIR ou desligue no seu Perfil.',
};

// O plano como a loja o escreve: o nome é a regra inteira (comprido demais para título) e um dos marcados saiu do cardápio.
const NOME_DO_PLANO = 'A cada 10 pedidos com um combo, o próximo trio é por nossa conta';
const RECOMPENSA = '1 trio à sua escolha, por nossa conta';
const DO_PREMIO = [X_TUDO, X_BACON, X_SALADA, COSTELA, FRANGO, VEGETARIANO, uuid(77)];
const NOMES_DO_PREMIO = PRODUTOS.filter((p) => DO_PREMIO.includes(p.id)).map((p) => p.nome);
const UM_TRIO = { recompensaTipo: 'percentual_produtos', recompensaValor: 100, recompensaProdutos: DO_PREMIO };
const CINCO_REAIS = { recompensaTipo: 'valor_fixo', recompensaValor: 5, recompensaProdutos: [] };
const resgate = (status, extra = {}) => ({
  id: RESGATE, plano: NOME_DO_PLANO, recompensa: RECOMPENSA, produtosDoPremio: NOMES_DO_PREMIO, premio: UM_TRIO, status,
  ganhoEm: '2026-12-25T23:30:00.000Z', prazoEm: '2027-01-25T02:59:59.000Z', ...extra, // 24/01 às 23:59 na loja
});
const GANHO = resgate('disponivel');
const PRONTO = resgate('resgatado');

const reais = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ');
const limpo = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
// O estilo pode pôr em maiúsculas: a comparação é do texto, não da caixa.
const igual = (a, b) => limpo(a).toLowerCase() === limpo(b).toLowerCase();

// ── O servidor simulado: as contas que ele faz ao gravar ─────────────────────────────────────────────────────────────
const precoDe = new Map(PRODUTOS.map((p) => [p.id, p.precoVenda]));
const extraDe = new Map(PRODUTOS.flatMap((p) => p.grupos.flatMap((g) => g.opcoes.map((o) => [o.id, o.precoDelta]))));
const emReais = (v) => Math.round(v * 100) / 100;
function pedidoGravado(corpo) {
  const subtotal = corpo.itens.reduce((s, i) => s + (precoDe.get(i.produtoId) + i.complementos.reduce((a, o) => a + extraDe.get(o), 0)) * i.quantidade, 0);
  const premio = corpo.premioMostrado ?? 0;
  const desconto = emReais(Math.min(subtotal, premio + (corpo.cupom ? 10 : 0)));
  const taxaEntrega = corpo.tipo === 'entrega' ? TAXA : 0;
  return {
    ok: true, modo: corpo.tipo, pedidoId: 'ped-novo', displayId: '101', total: emReais(subtotal - desconto + taxaEntrega), taxaEntrega, desconto,
    pagamentoOnline: false, orcamento: false, agendamento: null, sinal: null, pontos: 1,
    fidelidade: { pontosGanhos: 1, premios: [], aguardeIntervalo: false },
    premioAplicado: premio > 0 ? { plano: NOME_DO_PLANO, desconto: premio, produto: null } : null,
    avisos: [], clienteToken: 'ct-falso-do-roteiro',
  };
}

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
      if (!el.closest('.c-card, .c-upr, .c-fid, .c-msg, .c-cb, .c-note, .c-pts, .c-sum, .c-chk, .g-fid')) continue;
      // O texto que vaza da própria caixa (V45, ERR-1748) e a palavra partida ao meio numa coluna espremida (ERR-1822).
      if (el.scrollWidth > el.clientWidth + 1 && cs.overflowX === 'visible' && el.clientWidth > 0)
        achados.push(`vaza ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
      if (el.children.length === 0 && el.textContent.trim().length > 20 && el.getBoundingClientRect().width < 90)
        achados.push(`esmaga ${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 30)}" em ${Math.round(el.getBoundingClientRect().width)} px`);
    }
    return achados;
  });

/** Espera um elemento de `sel` dizer exatamente `texto` e devolve o que eles dizem (para a mensagem da conferência). */
async function dizem(page, sel, texto, prazo = 8000) {
  await page
    .waitForFunction(
      ([s, t]) => [...document.querySelectorAll(s)].some((e) => e.innerText.replace(/\s+/g, ' ').trim().toLowerCase() === t),
      [sel, limpo(texto).toLowerCase()],
      { timeout: prazo },
    )
    .catch(() => {});
  return page.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.innerText.replace(/\s+/g, ' ').trim()), sel);
}
const ha = (lista, texto) => lista.some((x) => igual(x, texto));

export default async function roteiroPremioFidelidade({ nav, base, ok, foto, larguras }) {
  /**
   * `resgates`: os prêmios do cliente (o servidor muda a situação deles). `respostas`: o que o servidor responde a cada "Enviar pedido", na
   * ordem — `{ status, corpo }` recusa, `{ extra }` grava com o que muda no corpo; sem nada, grava. `entrega`: a loja também entrega.
   */
  async function abrir(w, tema, cenario = {}) {
    const { identificado = true, historico = true, pontos = 7, proximoPontoEm = null, loja = {}, entrega = false, produtos = PRODUTOS } = cenario;
    let resgates = (cenario.resgates ?? []).map((r) => ({ ...r }));
    const respostas = [...(cenario.respostas ?? [])];
    const pedidos = [];
    const resgatados = [];
    const menu = {
      ...MENU_BASE,
      loja: { ...MENU_BASE.loja, interesse: false, pagamentos: ['pix'], promocoes: OFERTAS, fidelidadeAtiva: true, cupomNaoSomaComPremio: true, ...loja },
      tipos: { delivery: entrega, retirada: true, local: false },
      abertoPorTipo: { entrega, retirada: true, local: false },
      bairros: entrega ? [{ id: BAIRRO, nome: 'Centro', taxa: TAXA }] : [],
      categorias: CATEGORIAS,
      produtos,
    };
    const ctx = await nav.newContext({ viewport: { width: w, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    if (identificado) await ctx.addInitScript((t) => localStorage.setItem(`regem_loja_clientetoken_${t}`, 'ct-falso-do-roteiro'), TOKEN);
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const u = new URL(route.request().url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '').replace(`/publico/cardapio/${TOKEN}`, '');
      const post = route.request().method() === 'POST';
      const corpo = post ? (route.request().postDataJSON() ?? {}) : {};
      const comProva = !!u.searchParams.get('ct');
      if (!p) return responder(route, menu);
      if (p === '/cliente')
        return responder(route, {
          cliente: { id: 'c1', nome: 'Ana Souza', telefone: '21900000000' },
          enderecos: [],
          historico: historico
            ? [{ id: 'ped-antigo', numero: 88, status: 'concluido', tipo: 'retirada', formaPagamento: 'pix', total: 24.9, criadoEm: '2026-12-20T23:10:00.000Z', itens: [{ descricao: 'Batata rústica', quantidade: 1, precoUnitario: 24.9 }] }]
            : [],
        });
      if (p === '/ultimo-pedido') return responder(route, null);
      if (p === '/peca-tambem' || p === '/cupons-disponiveis') return responder(route, []);
      if (p === '/cashback') return responder(route, { valor: 0, valorVenceEm: null, pontos: 0, planos: [], vales: [] });
      if (p === '/promos')
        return responder(route, {
          fidelidadeAtiva: true,
          planos: [{ id: PLANO, nome: NOME_DO_PLANO, pontosMeta: 10, recompensa: RECOMPENSA, produtosDoPremio: NOMES_DO_PREMIO, pontua: { tipo: 'categoria', ids: ['cat-c'] } }],
          cupons: [],
        });
      if (p === '/pontos')
        return responder(
          route,
          comProva
            ? {
                ativo: true,
                proximoPontoEm,
                planos: [{ id: PLANO, nome: NOME_DO_PLANO, pontos, pontosMeta: 10, recompensa: RECOMPENSA, produtosDoPremio: NOMES_DO_PREMIO, ativo: true }],
                resgates,
              }
            : { ativo: true, planos: [], resgates: [] },
        );
      if (p === '/fidelidade/premios')
        return responder(
          route,
          comProva
            ? resgates
                .filter((r) => r.status === 'resgatado')
                .map((r) => ({ id: r.id, plano: r.plano, recompensa: r.recompensa, produtosDoPremio: r.produtosDoPremio, ...r.premio }))
            : [],
        );
      if (p === '/fidelidade/resgatar') {
        resgatados.push(corpo.resgateId);
        await new Promise((r) => setTimeout(r, 400)); // o segundo toque chega com a resposta a caminho
        const r = resgates.find((x) => x.id === corpo.resgateId);
        if (r?.status !== 'disponivel') return responder(route, { statusCode: 400, message: 'Prêmio já resgatado.' }, 400);
        resgates = resgates.map((x) => (x === r ? { ...x, status: 'resgatado' } : x));
        return responder(route, { ok: true });
      }
      if (p === '/cupom')
        return responder(
          route,
          corpo.codigo === 'DEZ'
            ? { valido: true, desconto: 10, freteGratis: false, codigo: 'DEZ', tipo: 'valor', valor: 10, cupomId: uuid(80) }
            : { valido: false, desconto: 0, freteGratis: false, motivo: 'Cupom não encontrado.' },
        );
      if (p === '/pedido' && post) {
        pedidos.push(corpo);
        const r = respostas.shift() ?? {};
        if (r.status) {
          if (r.corpo.details?.premioSaiu) resgates = resgates.filter((x) => x.id !== corpo.resgateId); // venceu, ou foi usado noutro aparelho
          return responder(route, r.corpo, r.status);
        }
        resgates = resgates.filter((x) => x.id !== corpo.resgateId);
        return responder(route, { ...pedidoGravado(corpo), ...r.extra });
      }
      if (p === '/pedido/ped-novo/pagar')
        return responder(route, { ok: true, statusPagamento: 'aguardando', pix: { qrCode: '00020126-codigo-de-exemplo', qrCodeBase64: null, ticketUrl: null } });
      if (p === '/pedido/ped-novo')
        return responder(route, { id: 'ped-novo', displayId: '101', status: 'novo', statusPagamento: null, tipo: 'retirada', total: 24.9, taxaEntrega: 0, desconto: 0, itens: [] });
      return responder(route, post ? { ok: true } : {});
    });
    const lido = page.waitForResponse((r) => r.url().includes(identificado ? '/pontos' : '/promos'), { timeout: 30000 }).catch(() => null);
    await page.goto(`${base}/c/${TOKEN}?tema=${tema}`);
    await page.waitForSelector('text=Batata rústica', { timeout: 30000 });
    await lido;
    return { ctx, page, erros, pedidos, resgatados };
  }

  const telaDo = (page, nome) => page.locator(`[role="dialog"][aria-label="${nome}"]`);
  const REVISAR = 'Revisar e pedir';
  const PAGAMENTO = 'Pagamento';
  /** O último passo do fechamento: a revisão no pedido expresso (modelo "fluxo", cliente com pedido antigo), senão o pagamento. */
  const fimDo = (tema, expresso = true) => (tema === 'fluxo' && expresso ? REVISAR : PAGAMENTO);

  async function porNaSacola(page, nome) {
    await page.getByText(nome, { exact: true }).first().click();
    const p = telaDo(page, nome);
    await p.waitFor();
    await p.locator('.p-foot .p-btn').click();
    await p.waitFor({ state: 'detached' });
  }
  async function abrirSacola(page) {
    await page.getByRole('button', { name: /Ver sacola/ }).first().click();
    const sacola = telaDo(page, 'Sua sacola');
    await sacola.waitFor();
    return sacola;
  }
  const telaAberta = (page) => page.evaluate(() => [...document.querySelectorAll('.p-root [role="dialog"]')].at(-1)?.getAttribute('aria-label') ?? '');
  /** Avança pelo botão do rodapé até a tela pedida. */
  async function irAte(page, alvo) {
    for (let passo = 0; passo < 5; passo++) {
      const agora = await telaAberta(page);
      if (agora === alvo) return telaDo(page, alvo);
      await telaDo(page, agora).locator('.p-foot .p-btn').click();
      await page.waitForFunction((a) => [...document.querySelectorAll('.p-root [role="dialog"]')].at(-1)?.getAttribute('aria-label') !== a, agora);
    }
    throw new Error(`não chegou em "${alvo}" (parou em "${await telaAberta(page)}")`);
  }
  const itensDa = async (tela) => (await tela.locator('.c-item').allInnerTexts()).map(limpo);
  const resumoDa = async (tela) => limpo(await tela.locator('.c-sum').innerText());
  const enviar = async (page, tela) => {
    await tela.locator('.p-foot .p-btn').click();
    await page.waitForFunction(() => /senha\s+101/i.test(document.body.innerText), null, { timeout: 10000 });
  };
  /** O que do prêmio e do pagamento foi no corpo do pedido. */
  const doCorpo = (c) => ({ resgateId: c.resgateId, premioMostrado: c.premioMostrado, nadaAPagar: c.nadaAPagar, formaPagamento: c.formaPagamento, cupom: c.cupom });
  const mandou = (c, esperado) => !!c && JSON.stringify(doCorpo(c)) === JSON.stringify(doCorpo(esperado));

  async function caso(nome, w, tema, cenario, passos) {
    const onde = `${tema} ${w}px · ${nome}`;
    const aberto = await abrir(w, tema, cenario);
    const semBarra = async (parte) => {
      const achados = await medir(aberto.page);
      ok(!achados.length, `${onde} · ${parte}: nada para o lado nem vazando (${umaLinha(achados.join(' | '), 300)})`);
    };
    const retrato = (parte) => aberto.page.screenshot({ path: foto(`${tema}-${w}-${parte}.png`) });
    try {
      await passos({ ...aberto, onde, semBarra, retrato });
      ok(aberto.erros.length === 0, `${onde} · nenhum erro de script${aberto.erros.length ? ` (${umaLinha(aberto.erros.join(' | '))})` : ''}`);
    } catch (e) {
      ok(false, `${onde} · a tela respondeu até o fim (${umaLinha(String(e?.message ?? e), 300)})`);
      await aberto.page.screenshot({ path: foto(`${tema}-${w}-erro.png`) }).catch(() => {});
    } finally {
      await aberto.ctx.close();
    }
  }

  // ── O prêmio pronto, da vitrine à confirmação ─────────────────────────────────────────────────────────────────────────
  const outros = ['galeria', 'balcao', 'oferta'].flatMap((tema) => [320, 375, 768, 1280].map((w) => [tema, w]));
  for (const [tema, w] of [...larguras.map((w) => ['fluxo', w]), ...outros]) {
    await caso('prêmio pronto', w, tema, { resgates: [PRONTO] }, async ({ page, onde, semBarra, retrato, pedidos }) => {
      if (tema === 'fluxo' || tema === 'galeria') {
        const chips = await dizem(page, tema === 'fluxo' ? '.f-strip span.g' : '.g-fid', `Você tem ${RECOMPENSA}`);
        ok(ha(chips, `Você tem ${RECOMPENSA}`), `${onde} · a vitrine diz o prêmio que o cliente tem (${chips.join(' | ')})`);
      }
      await semBarra('vitrine');

      await porNaSacola(page, 'Batata rústica');
      const sacola = await abrirSacola(page);
      const lista = sacola.locator('.c-sec').filter({ hasText: 'Toque para pôr o seu no pedido:' });
      await lista.waitFor();
      ok(igual(await lista.locator('h3').innerText(), `Seu prêmio: ${RECOMPENSA}`), `${onde} · a sacola diz o prêmio (${limpo(await lista.locator('h3').innerText())})`);
      const quatro = (await lista.locator('.c-upr').allInnerTexts()).map(limpo);
      ok(quatro.length === 4 && igual(quatro[0], `TRIO X-Tudo Por nossa conta · vale ${reais(42.9)}`), `${onde} · os trios para escolher, com o preço que ele vale (${quatro.join(' | ')})`);
      await semBarra('sacola com os trios do prêmio');
      if (w <= 375 || w === 1280) await retrato('sacola-escolher');
      await lista.getByRole('button', { name: 'Ver todos os 5' }).click();
      const cinco = (await lista.locator('.c-upr').allInnerTexts()).map(limpo);
      ok(cinco.length === 5 && !cinco.some((x) => x.includes('Vegetariano')), `${onde} · "Ver todos": os cinco à venda, sem o esgotado (${cinco.length})`);
      await semBarra('sacola com todos os trios');

      await lista.getByRole('button', { name: /TRIO X-Tudo/ }).click();
      await lista.waitFor({ state: 'detached' });
      const itens = await itensDa(sacola);
      ok(itens.length === 2 && itens[1].startsWith(`TRIO X-Tudo ${reais(42.9)}`), `${onde} · um toque põe o trio na sacola (${itens.join(' | ')})`);
      const naSacola = await resumoDa(sacola);
      ok(naSacola === `Subtotal ${reais(67.8)} Desconto plano fidelidade · TRIO X-Tudo − ${reais(42.9)} Total ${reais(24.9)}`, `${onde} · o trio sai por conta da loja (${naSacola})`);
      await semBarra('sacola com o prêmio usado');

      const fim = await irAte(page, fimDo(tema));
      const usar = fim.getByRole('button', { name: `Usar o prêmio: ${RECOMPENSA}` });
      ok((await usar.getAttribute('aria-pressed')) === 'true', `${onde} · o prêmio já vem marcado no fechamento`);
      const ditos = await dizem(page, '.c-msg.ok', `TRIO X-Tudo por nossa conta: − ${reais(42.9)}.`);
      ok(ha(ditos, `TRIO X-Tudo por nossa conta: − ${reais(42.9)}.`), `${onde} · o fechamento diz quanto o prêmio tirou (${ditos.join(' | ')})`);
      await usar.scrollIntoViewIfNeeded();
      await semBarra('fechamento');
      if (w <= 375 || w === 1280) await retrato('fechamento');

      await enviar(page, fim);
      ok(
        pedidos.length === 1 && mandou(pedidos[0], { resgateId: RESGATE, premioMostrado: 42.9, formaPagamento: 'pix' }),
        `${onde} · o pedido leva o prêmio e o que a tela mostrou (${JSON.stringify(pedidos.map(doCorpo))})`,
      );
      const pontos = await dizem(page, '.p-conf .c-pts', 'Este pedido somou 1 ponto na fidelidade.');
      ok(ha(pontos, 'Este pedido somou 1 ponto na fidelidade.'), `${onde} · a confirmação diz o ponto que entrou (${pontos.join(' | ')})`);
      await semBarra('confirmação');
      if (w === 375) await retrato('confirmacao');
    });
  }

  // ── O prêmio ganho e ainda não usado: "Usar agora" na sacola ──────────────────────────────────────────────────────────
  for (const [tema, w] of [['fluxo', 320], ['fluxo', 375], ['fluxo', 1280], ['balcao', 375]]) {
    await caso('prêmio ganho', w, tema, { resgates: [GANHO] }, async ({ page, onde, semBarra, retrato, resgatados }) => {
      await porNaSacola(page, 'Batata rústica');
      const sacola = await abrirSacola(page);
      const cartao = sacola.locator('.c-card.cup').filter({ hasText: 'Você ganhou' });
      await cartao.waitFor();
      const texto = limpo(await cartao.innerText());
      ok(igual(texto, `Você ganhou ${RECOMPENSA} Vale até 24/01 Usar agora`), `${onde} · o prêmio, até quando vale e o botão (${texto})`);
      await semBarra('sacola com o prêmio ganho');
      await retrato('ganhou');
      const botao = cartao.locator('button');
      const lugar = await botao.boundingBox();
      await botao.click();
      await page.mouse.click(lugar.x + lugar.width / 2, lugar.y + lugar.height / 2); // o segundo toque, com a resposta a caminho
      await sacola.getByText('Toque para pôr o seu no pedido:').waitFor();
      ok(resgatados.length === 1 && resgatados[0] === RESGATE, `${onde} · dois toques, um pedido só ao servidor (${resgatados.length})`);
      await sacola.getByRole('button', { name: /TRIO X-Salada/ }).click();
      const esperado = `Subtotal ${reais(64.8)} Desconto plano fidelidade · TRIO X-Salada − ${reais(39.9)} Total ${reais(24.9)}`;
      const resumo = await dizem(page, '.c-sum', esperado);
      ok(ha(resumo, esperado), `${onde} · e o trio escolhido sai por conta da loja (${resumo.join(' | ')})`);
    });
  }

  // ── O trio que pede escolha e tem adicional pago: o adicional continua no total ───────────────────────────────────────
  for (const [tema, w] of [['fluxo', 375], ['galeria', 1280]]) {
    await caso('trio com adicional', w, tema, { resgates: [PRONTO] }, async ({ page, onde, pedidos }) => {
      await porNaSacola(page, 'Batata rústica');
      const sacola = await abrirSacola(page);
      await sacola.getByRole('button', { name: /TRIO X-Bacon/ }).click();
      const trio = telaDo(page, 'TRIO X-Bacon');
      await trio.waitFor();
      await trio.getByRole('button', { name: /Coca-Cola lata/ }).click();
      const molhos = trio.locator('[data-campo="g-molhos"]');
      if (tema === 'fluxo') await molhos.locator('.pg-h').click(); // os opcionais abrem recolhidos
      await molhos.getByRole('button', { name: 'Pôr Molho verde' }).click();
      await molhos.getByRole('button', { name: 'Pôr Molho verde' }).click();
      await trio.locator('.p-foot .p-btn').click();
      await trio.waitFor({ state: 'detached' });
      const resumo = `Subtotal ${reais(72.8)} Desconto plano fidelidade · TRIO X-Bacon − ${reais(44.9)} Total ${reais(27.9)}`;
      const lidos = await dizem(page, '.c-sum', resumo);
      ok(ha(lidos, resumo), `${onde} · sai o trio, e os dois molhos continuam no total (${lidos.join(' | ')})`);
      const fim = await irAte(page, fimDo(tema));
      const frase = `TRIO X-Bacon por nossa conta: − ${reais(44.9)}. Os adicionais continuam no total.`;
      const ditos = await dizem(page, '.c-msg.ok', frase);
      ok(ha(ditos, frase), `${onde} · e o fechamento diz isso (${ditos.join(' | ')})`);
      await enviar(page, fim);
      ok(mandou(pedidos[0], { resgateId: RESGATE, premioMostrado: 44.9, formaPagamento: 'pix' }), `${onde} · o corpo do pedido (${JSON.stringify(pedidos.map(doCorpo))})`);
    });
  }

  // ── A entrega abaixo do pedido mínimo: a tela diz quanto falta; a retirada e o segundo trio resolvem (e só UM sai) ─────
  for (const w of [320, 375, 1280]) {
    const cenario = { resgates: [PRONTO], entrega: true, historico: false, loja: { pedidoMinimo: 50 } };
    await caso('entrega abaixo do mínimo', w, 'fluxo', cenario, async ({ page, onde, semBarra, retrato }) => {
      await porNaSacola(page, 'TRIO X-Tudo');
      const sacola = await abrirSacola(page);
      const frase = `Na entrega, o prêmio pede ${reais(50)} em itens: faltam ${reais(7.1)}. Na retirada, ele entra já.`;
      const ditos = await dizem(page, '.c-msg', frase);
      ok(ha(ditos, frase), `${onde} · a sacola diz quanto falta (${ditos.join(' | ')})`);
      ok((await resumoDa(sacola)) === `Subtotal ${reais(42.9)} Total ${reais(42.9)}`, `${onde} · e não mostra um desconto que o servidor não dá (${await resumoDa(sacola)})`);
      await semBarra('sacola com o mínimo');
      await retrato('minimo');

      await sacola.locator('.c-item').getByRole('button', { name: 'Aumentar' }).click();
      const doisTrios = `Subtotal ${reais(85.8)} Desconto plano fidelidade · TRIO X-Tudo − ${reais(42.9)} Total ${reais(42.9)}`;
      const comDois = await dizem(page, '.c-sum', doisTrios);
      ok(ha(comDois, doisTrios), `${onde} · com dois trios o mínimo fecha, e só um sai por conta da loja (${comDois.join(' | ')})`);
      await sacola.locator('.c-item').getByRole('button', { name: 'Diminuir' }).click();

      const entrega = await irAte(page, 'Entrega e contato');
      await entrega.locator('[data-campo="tipo"] button', { hasText: 'Retirada' }).click();
      const pagamento = await irAte(page, PAGAMENTO);
      const naRetirada = await dizem(page, '.c-msg.ok', `TRIO X-Tudo por nossa conta: − ${reais(42.9)}.`);
      ok(ha(naRetirada, `TRIO X-Tudo por nossa conta: − ${reais(42.9)}.`), `${onde} · na retirada ele entra sem mínimo (${naRetirada.join(' | ')})`);
      ok((await resumoDa(pagamento)).endsWith(`Total ${reais(0)}`), `${onde} · e o total fica em zero (${await resumoDa(pagamento)})`);
    });
  }

  // ── A taxa de entrega é cobrada sempre: o prêmio maior que os itens não come a taxa ───────────────────────────────────
  await caso('entrega com a taxa', 375, 'galeria', { resgates: [PRONTO], entrega: true, historico: false }, async ({ page, onde, pedidos }) => {
    await porNaSacola(page, 'TRIO X-Tudo');
    await abrirSacola(page);
    const entrega = await irAte(page, 'Entrega e contato');
    await entrega.locator('#lp-bairro').selectOption(BAIRRO);
    await entrega.locator('[data-campo="rua"]').first().fill('Rua de Exemplo');
    await entrega.locator('#lp-num').fill('45'); // a rua sozinha não basta mais: número ou complemento (ERR-2008)
    const pagamento = await irAte(page, PAGAMENTO);
    const resumo = await resumoDa(pagamento);
    ok(resumo.endsWith(`Total ${reais(TAXA)}`), `${onde} · o trio sai e a taxa fica (${resumo})`);
    ok((await pagamento.locator('.c-pay').count()) === 1, `${onde} · com a taxa a pagar, a forma de pagamento é pedida`);
    await pagamento.locator('.c-opt').first().click();
    await enviar(page, pagamento);
    ok(mandou(pedidos[0], { resgateId: RESGATE, premioMostrado: 42.9, formaPagamento: 'pix' }), `${onde} · o corpo do pedido (${JSON.stringify(pedidos.map(doCorpo))})`);
  });

  // ── O cupom que não soma com o prêmio ─────────────────────────────────────────────────────────────────────────────────
  const naoSoma = 'O cupom DEZ não soma com o prêmio, e este pedido usa o prêmio. Para usar o cupom, desmarque o prêmio em “Seus benefícios”.';
  for (const [w, comPremio] of [[320, true], [375, true], [375, false]]) {
    await caso(comPremio ? 'cupom com o prêmio' : 'cupom no lugar do prêmio', w, 'fluxo', { resgates: [PRONTO] }, async ({ page, onde, semBarra, retrato, pedidos }) => {
      await porNaSacola(page, 'Batata rústica');
      await porNaSacola(page, 'TRIO X-Tudo');
      await abrirSacola(page);
      const fim = await irAte(page, REVISAR);
      await fim.getByRole('button', { name: 'Tenho um cupom' }).click();
      await fim.locator('#lp-cupom').fill('DEZ');
      await fim.getByRole('button', { name: 'Aplicar', exact: true }).click();
      const parado = await dizem(page, '.c-msg', naoSoma);
      ok(ha(parado, naoSoma), `${onde} · a tela diz que os dois não somam (${parado.join(' | ')})`);
      ok((await resumoDa(fim)).endsWith(`Total ${reais(24.9)}`), `${onde} · e o total conta só o prêmio (${await resumoDa(fim)})`);
      await semBarra('fechamento com o cupom parado');
      await retrato('cupom-parado');
      const usar = fim.getByRole('button', { name: `Usar o prêmio: ${RECOMPENSA}` });
      await usar.click();
      const entrou = await dizem(page, '.c-msg.ok', `Cupom DEZ aplicado: − ${reais(10)}.`);
      ok(ha(entrou, `Cupom DEZ aplicado: − ${reais(10)}.`), `${onde} · sem o prêmio, o cupom entra (${entrou.join(' | ')})`);
      ok((await resumoDa(fim)).endsWith(`Total ${reais(57.8)}`), `${onde} · com o desconto dele (${await resumoDa(fim)})`);
      if (comPremio) await usar.click(); // volta ao prêmio
      await enviar(page, fim);
      const esperado = comPremio ? { resgateId: RESGATE, premioMostrado: 42.9, formaPagamento: 'pix' } : { cupom: 'DEZ', formaPagamento: 'pix' };
      ok(mandou(pedidos[0], esperado), `${onde} · vai só o que a tela mostrou (${JSON.stringify(pedidos.map(doCorpo))})`);
    });
  }

  // ── Nada a pagar: o prêmio cobriu o pedido, e a tela não pede a forma nem mostra Pix ───────────────────────────────────
  for (const [tema, w] of [['fluxo', 320], ['fluxo', 375], ['fluxo', 1280], ['galeria', 375], ['balcao', 375], ['oferta', 375]]) {
    await caso('nada a pagar', w, tema, { resgates: [PRONTO] }, async ({ page, onde, semBarra, retrato, pedidos }) => {
      await porNaSacola(page, 'TRIO X-Tudo');
      await abrirSacola(page);
      const fim = await irAte(page, fimDo(tema));
      await fim.getByText('Nada a pagar', { exact: true }).waitFor();
      ok((await fim.locator('.c-pay').count()) === 0 && !/pix/i.test(await fim.innerText()), `${onde} · sem a forma de pagamento`);
      ok((await resumoDa(fim)).endsWith(`Total ${reais(0)}`), `${onde} · o total em zero (${await resumoDa(fim)})`);
      await semBarra('fechamento sem nada a pagar');
      await retrato('nada-a-pagar');
      await enviar(page, fim);
      ok(mandou(pedidos[0], { resgateId: RESGATE, premioMostrado: 42.9, nadaAPagar: true }), `${onde} · o pedido diz que não há nada a pagar (${JSON.stringify(pedidos.map(doCorpo))})`);
      const topo = limpo(await page.locator('.p-conf .ok-top').innerText());
      ok(topo.includes(`total ${reais(0)}`) && (await page.locator('.p-conf .ok-pix').count()) === 0, `${onde} · a confirmação sem Pix (${topo})`);
    });
  }

  // ── O total mudou no servidor (409): nada foi gravado, a tela diz o motivo e volta a pedir a forma ─────────────────────
  const MUDOU = 'O seu prêmio não vale mais neste pedido. O total agora é R$ 42,90: confira e envie de novo.';
  for (const [tema, w] of [['fluxo', 320], ['fluxo', 375], ['galeria', 375]]) {
    const recusa = { status: 409, corpo: { statusCode: 409, code: 'TOTAL_MUDOU', message: MUDOU, details: { premioSaiu: true, total: 42.9 } } };
    await caso('o total mudou', w, tema, { resgates: [PRONTO], respostas: [recusa] }, async ({ page, onde, semBarra, retrato, pedidos }) => {
      await porNaSacola(page, 'TRIO X-Tudo');
      await abrirSacola(page);
      const fim = await irAte(page, fimDo(tema));
      await fim.getByText('Nada a pagar', { exact: true }).waitFor();
      await fim.locator('.p-foot .p-btn').click();
      const alerta = await dizem(page, '.p-erro', MUDOU);
      ok(ha(alerta, MUDOU), `${onde} · a tela diz o motivo e o total novo (${alerta.join(' | ')})`);
      await fim.getByText('Nada a pagar', { exact: true }).waitFor({ state: 'detached' });
      const resumo = await resumoDa(fim);
      ok(resumo.endsWith(`Total ${reais(42.9)}`) && !resumo.includes('Prêmio'), `${onde} · o prêmio sai da conta (${resumo})`);
      ok(/pix/i.test(await fim.innerText()), `${onde} · a forma de pagamento volta`);
      await semBarra('fechamento com a recusa');
      await retrato('total-mudou');
      await enviar(page, fim);
      ok(pedidos.length === 2 && mandou(pedidos[1], { formaPagamento: 'pix' }), `${onde} · o segundo envio vai sem o prêmio e com a forma (${JSON.stringify(pedidos.map(doCorpo))})`);
    });
  }

  // ── A linha do ponto: um ponto por pedido, e o motivo quando não soma ─────────────────────────────────────────────────
  const daqui2h = new Date(Date.now() + 2 * 3600_000).toISOString();
  for (const [nome, itens, cenario, frase, contagem] of [
    ['o pedido soma', ['Combo da casa'], { pontos: 7 }, `Este pedido soma 1 ponto. Faltam 2 pontos para você ganhar ${RECOMPENSA}.`, '8/10 pontos'],
    ['completa o plano', ['Combo da casa'], { pontos: 9 }, `Com este pedido você completa o plano e ganha ${RECOMPENSA}.`, '10/10 pontos'],
    ['falta o item', ['Batata rústica'], { pontos: 7 }, `Para somar 1 ponto, ponha no pedido um item de Combos. Faltam 3 pontos para você ganhar ${RECOMPENSA}.`, '7/10 pontos'],
    ['pontuou há pouco', ['Combo da casa'], { pontos: 7, proximoPontoEm: daqui2h }, null, '7/10 pontos'],
  ]) {
    for (const w of nome === 'falta o item' ? [320, 375] : [375]) {
      await caso(`ponto: ${nome}`, w, 'fluxo', cenario, async ({ page, onde, semBarra, retrato }) => {
        for (const item of itens) await porNaSacola(page, item);
        await abrirSacola(page);
        const fim = await irAte(page, REVISAR);
        const quadro = fim.locator('.c-fid');
        await quadro.waitFor();
        await quadro.scrollIntoViewIfNeeded();
        const texto = limpo(await quadro.innerText());
        const certo = frase
          ? igual(texto, `Fidelidade ${contagem} ${frase}`)
          : /^Fidelidade 7\/10 pontos Você pontuou há pouco: pedidos a partir (das \d\d:\d\d|de \d\d\/\d\d\D+\d\d:\d\d) voltam a somar\. Faltam 3 pontos para você ganhar /i.test(texto);
        ok(certo, `${onde} (${texto})`);
        await semBarra('fechamento');
        await retrato(`ponto-${nome.replace(/\s/g, '-')}`);
      });
    }
  }
  // Sem saber quem é, a tela não promete o ponto (o intervalo da loja é por cliente): com o item no pedido ela diz a regra; sem ele, o que falta.
  for (const [nome, item, frase] of [
    ['sem o cliente', 'Combo da casa', 'Cada pedido com um item de Combos soma 1 ponto.'],
    ['sem o cliente nem o item', 'Batata rústica', 'Para somar 1 ponto, ponha no pedido um item de Combos.'],
  ]) {
    await caso(`ponto: ${nome}`, 375, 'fluxo', { identificado: false }, async ({ page, onde, semBarra }) => {
      const chips = await dizem(page, '.f-strip span.g', `Com 10 pontos, você ganha ${RECOMPENSA}`);
      ok(ha(chips, `Com 10 pontos, você ganha ${RECOMPENSA}`), `${onde} · a vitrine diz a regra e o prêmio (${chips.join(' | ')})`);
      await porNaSacola(page, item);
      await abrirSacola(page);
      const contato = await irAte(page, 'Retirada e contato');
      await contato.locator('#lp-nome').fill('Cliente de Exemplo');
      await contato.locator('#lp-tel').fill('21900000001');
      await semBarra('contato, com a caixinha das ofertas');
      const pagamento = await irAte(page, PAGAMENTO);
      const texto = limpo(await pagamento.locator('.c-fid').innerText());
      ok(igual(texto, `Fidelidade ${frase} Com 10 pontos, você ganha ${RECOMPENSA}.`), `${onde} · o fechamento não promete o ponto (${texto})`);
    });
  }

  // ── A vitrine de quem ainda junta pontos ──────────────────────────────────────────────────────────────────────────────
  for (const [tema, sel, frase] of [
    ['fluxo', '.f-strip span.g', '7/10 pontos'],
    ['galeria', '.g-fid', `Com 10 pontos, você ganha ${RECOMPENSA} 7/10 pontos`],
  ]) {
    await caso('vitrine com o saldo', 375, tema, {}, async ({ page, onde, retrato }) => {
      const chips = await dizem(page, sel, frase);
      ok(ha(chips, frase), `${onde} (${chips.join(' | ')})`);
      await retrato('vitrine-pontos');
    });
  }

  // ── A confirmação: o plano completo, o pedido que não somou e o Pix a pagar ───────────────────────────────────────────
  const completou = { fidelidade: { pontosGanhos: 1, premios: [{ plano: NOME_DO_PLANO, recompensa: RECOMPENSA, produtosDoPremio: NOMES_DO_PREMIO, resgateId: OUTRO_RESGATE }], aguardeIntervalo: false } };
  const naoSomou = { pontos: 0, fidelidade: { pontosGanhos: 0, premios: [], aguardeIntervalo: true, intervaloHoras: 3 } };
  for (const [nome, extra, frase] of [
    ['completou o plano', completou, `Você completou o plano e ganhou ${RECOMPENSA}. Está guardado em Sua conta › Benefícios.`],
    ['não somou', naoSomou, null],
    ['Pix a pagar', { pagamentoOnline: true }, null],
  ]) {
    await caso(`confirmação: ${nome}`, 375, 'fluxo', { pontos: 9, respostas: [{ extra }] }, async ({ page, onde, semBarra, retrato }) => {
      await porNaSacola(page, 'Combo da casa');
      await abrirSacola(page);
      await enviar(page, await irAte(page, REVISAR));
      if (nome === 'Pix a pagar') await page.locator('.p-conf .ok-pix').waitFor();
      const linhas = frase ? await dizem(page, '.p-conf .c-pts', frase) : (await page.locator('.p-conf .c-pts').allInnerTexts()).map(limpo);
      ok(frase ? ha(linhas, frase) : linhas.length === 0, `${onde} · ${frase ? 'diz o que ganhou e onde está' : 'não promete ponto'} (${linhas.join(' | ')})`);
      ok(!/pontos a caminho/i.test(await page.locator('.p-conf').innerText()), `${onde} · nenhum ponto pelo valor do pedido`);
      await semBarra('confirmação');
      if (frase) await retrato('completou');
    });
  }

  // ── Sua conta › Benefícios: usar o prêmio, escolher o trio e o progresso com a regra ──────────────────────────────────
  for (const w of [320, 375, 768, 1280]) {
    await caso('Sua conta', w, 'fluxo', { resgates: [GANHO] }, async ({ page, onde, semBarra, retrato, resgatados }) => {
      await page.getByRole('button', { name: 'Sua conta' }).first().click();
      const conta = telaDo(page, 'Sua conta');
      await conta.getByRole('button', { name: 'Benefícios' }).click();
      const cartao = conta.locator('.c-card.cup').filter({ hasText: 'Você ganhou' });
      await cartao.waitFor();
      ok(igual(await cartao.innerText(), `Você ganhou ${RECOMPENSA} Vale até 24/01 Usar`), `${onde} · o prêmio ganho (${limpo(await cartao.innerText())})`);
      const progresso = `Fidelidade 7/10 pontos Faltam 3 pontos para você ganhar ${RECOMPENSA}. Cada pedido com um item de Combos soma 1 ponto.`;
      const quadros = await dizem(page, '.c-fid', progresso);
      ok(ha(quadros, progresso), `${onde} · o progresso com a regra do ponto (${quadros.join(' | ')})`);
      await semBarra('benefícios');
      await retrato('conta-ganhou');

      await cartao.getByRole('button', { name: 'Usar' }).click();
      const avisos = await dizem(page, '.p-toast', 'Prêmio pronto: ele entra no seu próximo pedido.');
      ok(ha(avisos, 'Prêmio pronto: ele entra no seu próximo pedido.') && resgatados.length === 1, `${onde} · o aviso depois de usar (${avisos.join(' | ')})`);
      const pronto = `Pronto para usar: ${RECOMPENSA}. Entra no seu próximo pedido.`;
      const linhas = await dizem(page, '.c-cb', pronto);
      ok(ha(linhas, pronto), `${onde} · o prêmio pronto (${linhas.join(' | ')})`);
      await conta.getByText('Toque para pôr o seu na sacola:').waitFor();
      ok((await conta.locator('.c-upr').count()) === 4 && (await conta.getByRole('button', { name: 'Ver todos os 5' }).count()) === 1, `${onde} · e os trios para escolher`);
      await semBarra('benefícios com o prêmio pronto');
      await retrato('conta-pronto');

      await conta.getByRole('button', { name: /TRIO X-Salada/ }).click();
      const posto = await dizem(page, '.p-toast', 'TRIO X-Salada está na sacola');
      ok(ha(posto, 'TRIO X-Salada está na sacola'), `${onde} · o toque diz que o trio foi para a sacola (${posto.join(' | ')})`);
      await conta.getByRole('button', { name: 'Voltar ao cardápio' }).click();
      const sacola = await abrirSacola(page);
      const resumo = `Subtotal ${reais(39.9)} Desconto plano fidelidade · TRIO X-Salada − ${reais(39.9)} Total ${reais(0)}`;
      const lidos = await dizem(page, '.c-sum', resumo);
      ok(ha(lidos, resumo) && (await itensDa(sacola)).length === 1, `${onde} · e ele já sai por conta da loja (${lidos.join(' | ')})`);
    });
  }

  // ── Dois prêmios: a pessoa escolhe qual; nenhum trio à venda: o prêmio fica guardado ───────────────────────────────────
  const cinco = resgate('resgatado', { id: OUTRO_RESGATE, recompensa: 'R$ 5,00 de desconto no próximo pedido', produtosDoPremio: [], premio: CINCO_REAIS });
  await caso('dois prêmios', 375, 'fluxo', { resgates: [PRONTO, cinco] }, async ({ page, onde, semBarra, retrato, pedidos }) => {
    await porNaSacola(page, 'Batata rústica');
    await abrirSacola(page);
    const fim = await irAte(page, REVISAR);
    const escolha = fim.locator('#lp-premio');
    const opcoes = (await escolha.locator('option').allInnerTexts()).map(limpo);
    ok(JSON.stringify(opcoes) === JSON.stringify(['Não usar prêmio agora', RECOMPENSA, 'R$ 5,00 de desconto']), `${onde} · os dois na lista, como cada plano dá (${opcoes.join(' | ')})`);
    await escolha.selectOption(OUTRO_RESGATE);
    const frase = `Desconto de ${reais(5)} neste pedido.`;
    const ditos = await dizem(page, '.c-msg.ok', frase);
    ok(ha(ditos, frase) && (await resumoDa(fim)).includes(`Desconto plano fidelidade − ${reais(5)}`), `${onde} · o de valor fixo entra na hora (${ditos.join(' | ')} · ${await resumoDa(fim)})`);
    await semBarra('fechamento com dois prêmios');
    await retrato('dois-premios');
    await enviar(page, fim);
    ok(mandou(pedidos[0], { resgateId: OUTRO_RESGATE, premioMostrado: 5, formaPagamento: 'pix' }), `${onde} · vai o escolhido (${JSON.stringify(pedidos.map(doCorpo))})`);
  });
  const semTrios = PRODUTOS.map((p) => (p.categoriaId === 'cat-t' ? { ...p, esgotado: true } : p));
  await caso('nenhum trio à venda', 375, 'fluxo', { resgates: [PRONTO], produtos: semTrios }, async ({ page, onde, semBarra, pedidos }) => {
    await porNaSacola(page, 'Batata rústica');
    await abrirSacola(page);
    const frase = 'Nenhum dos produtos do prêmio está à venda agora. Ele continua guardado para outro pedido.';
    const ditos = await dizem(page, '.c-note', frase);
    ok(ha(ditos, frase), `${onde} · a tela diz por que ele espera (${ditos.join(' | ')})`);
    await semBarra('sacola');
    await enviar(page, await irAte(page, REVISAR));
    ok(mandou(pedidos[0], { formaPagamento: 'pix' }), `${onde} · e o pedido vai sem gastar o prêmio (${JSON.stringify(pedidos.map(doCorpo))})`);
  });
}
