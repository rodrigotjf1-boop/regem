// Roteiro de tela das LISTAS LARGAS que rolavam para o lado (V45, como o ERR-430): Formas de pagamento (`/formas-pagamento`,
// tabela de 720 px), Relatórios de entrega (`/delivery/relatorios`, tabela por entregador de 640 px) e o Relatório das
// Ordens de produção (`/ordens-producao`, tabela de 520 px). A API simulada.
// Confere: em cada largura, nenhuma barra lateral e nada fora da janela; a tabela na tela larga e os cartões no celular;
// nos cartões, "Editar" abre a forma e "N bairro(s)" abre os bairros do entregador. Em volta da largura em que a tabela vira
// cartões, 1 px por vez: nenhuma barra, nem de 1 px (ERR-2031).
import { responder, tokenFalso } from './comum.mjs';

// `ver_financeiro`: a coluna "Ganhos" de Relatórios de entrega só aparece com "Ver valores em R$" (REL-R1-L2) — com ela, a
// tabela mais larga (640 px), a que este roteiro mede.
const TOKEN = tokenFalso({ cat: 'presidente', perfil: 'presidente', perm: { formas_pagamento: { ver: true, editar: true }, delivery: { ver: true }, ver_financeiro: true } });

const FORMAS = [
  { id: 'f1', nome: 'Dinheiro', tipo: 'dinheiro', ativo: true, cardapio: true, tiposPedido: ['delivery', 'retirada', 'balcao'], taxaExtra: null, obs: null, bandeiras: [] },
  { id: 'f2', nome: 'Cartão de crédito na entrega (maquininha do entregador)', tipo: 'credito', ativo: true, cardapio: true, tiposPedido: ['delivery'], taxaExtra: 1.5, obs: 'Levar a maquininha carregada; aceita aproximação', bandeiras: ['Visa', 'Mastercard', 'Elo', 'Amex', 'Hipercard'] },
  { id: 'f3', nome: 'Pix', tipo: 'pix', ativo: false, cardapio: false, tiposPedido: ['balcao'], taxaExtra: null, obs: null, bandeiras: [] },
  // As bandeiras (protótipo `regem-bandeiras-pagamento.html`, 03/12/2026): o Vale com a lista dele e uma bandeira escrita pela loja;
  // o Débito sem lista ("— (não informado)").
  { id: 'f4', nome: 'Vale alimentação', tipo: 'vr', ativo: true, cardapio: false, tiposPedido: ['delivery', 'retirada'], taxaExtra: null, obs: null, bandeiras: ['Alelo', 'Ticket', 'Vale Goodcard comprido demais'] },
  { id: 'f5', nome: 'Débito', tipo: 'debito', ativo: true, cardapio: false, tiposPedido: ['delivery', 'retirada', 'balcao'], taxaExtra: null, obs: null, bandeiras: [] },
];
// Como o servidor responde (`relatorioEntregadores`): os totais com a contagem de entregadores e o `verFinanceiro`.
const RELATORIO = {
  periodo: { inicio: '2026-11-15', fim: '2026-11-15' },
  verFinanceiro: true,
  totais: { entregadores: 2, entregas: 31, tempoMedioSeg: 1500, ganhosCentavos: 41250 },
  entregadores: [
    { colaboradorId: 'e1', nome: 'Rogério Santos de Albuquerque Filho', entregas: 18, dias: 1, tempoMedioSeg: 1380, ganhosCentavos: 23400, bairros: [{ bairro: 'Penha', n: 7 }, { bairro: 'Olaria', n: 6 }, { bairro: 'Vila da Penha', n: 5 }] },
    { colaboradorId: 'e2', nome: 'Juca', entregas: 13, dias: 1, tempoMedioSeg: 1680, ganhosCentavos: 17850, bairros: [] },
  ],
};
// A parte "Pedidos" (AE-15) num dia sem pedidos — o roteiro mede a lista da parte "Por entregador", que vem depois.
const PEDIDOS_VAZIO = () => ({
  periodo: {
    tipo: 'hoje',
    dia: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()),
    inicio: null,
    fim: null,
    turno: null,
  },
  turnos: [],
  entregadores: [],
  contagem: { todos: 0, na_loja: 0, em_rota: 0, entregue: 0, finalizado: 0, cancelado: 0 },
  soma: { formas: [], total: { pedidos: 0, valor: 0 } },
  total: 0,
  pedidos: [],
  emAberto: null,
  verFinanceiro: true,
});
const POR_ENTREGADOR = '[aria-label="Partes do relatório"] button:has-text("Por entregador")';

const ORDENS = {
  // Os totais por unidade (EST-R2-24): três grandezas que não se somam — cada cartão de total mostra uma linha por unidade.
  resumo: {
    ordens: 3,
    totais: [
      { unidade: 'kg', ordens: 1, planejado: 10, produzido: 10, quebra: 0, aderencia: 100 },
      { unidade: 'litro', ordens: 1, planejado: 12, produzido: 11.5, quebra: 0.5, aderencia: 95.8 },
      { unidade: 'unidade', ordens: 1, planejado: 20, produzido: 18, quebra: 2, aderencia: 90 },
    ],
    unidadeTotal: null,
    planejadoTotal: null,
    produzidoTotal: null,
    quebraTotal: null,
    aderenciaMedia: null,
  },
  itens: [
    { id: 'o1', fichaNome: 'Molho especial da casa com páprica defumada', dataProducao: '2026-11-14', planejada: 12, produzida: 11.5, quebra: 0.5, unidade: 'L' },
    { id: 'o2', fichaNome: 'Pão de hambúrguer', dataProducao: '2026-11-14', planejada: 20, produzida: 18, quebra: 2, unidade: 'un' },
    { id: 'o3', fichaNome: 'Cebola caramelizada', dataProducao: '2026-11-13', planejada: 10, produzida: 10, quebra: 0, unidade: 'kg' },
  ],
};

/** As mesmas ordens com a medida comprida: a tabela pede mais espaço que a da janela de 1280 px, e a virada é pela largura dela. */
const ORDENS_COMPRIDAS = { ...ORDENS, itens: ORDENS.itens.map((o) => ({ ...o, unidade: 'caixas de 24 pacotes de 500 gramas', planejada: 123456.5, produzida: 123456.5, quebra: 1234.5 })) };

/** Dois quadros depois: a lista está em tabela? E que caixas rolam para o lado, nem que seja 1 px? */
export const formaDaLista = (page) =>
  page.evaluate(
    () =>
      new Promise((pronto) => {
        const ver = () =>
          pronto({
            tabela: !!document.querySelector('main table'),
            rolam: [...document.querySelectorAll('main *')]
              .filter((el) => el.scrollWidth > el.clientWidth && ['auto', 'scroll'].includes(getComputedStyle(el).overflowX))
              .map((el) => `${el.tagName.toLowerCase()} ${el.scrollWidth}>${el.clientWidth}`),
          });
        requestAnimationFrame(() => requestAnimationFrame(ver));
      }),
  );

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) {
        // A faixa de partes desliza sem barra à mostra abaixo de 640 px (o desenho do `Partes` e a regra do dono de
        // 07/10/2026, como no roteiro do Mister): vale, desde que a barra dela fique escondida de verdade.
        if (el.classList.contains('faixa-abas') && window.innerWidth < 640 && el.offsetHeight === el.clientHeight + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0)) continue;
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    for (const el of document.querySelectorAll('main button, main a, main input, main select, main h1, main h2')) {
      // Os botões da faixa de partes que deslizou para o lado ficam fora da janela de propósito (a faixa os rola).
      if (el.closest('.faixa-abas') && window.innerWidth < 640) continue;
      if (!el.getClientRects().length) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.right > window.innerWidth + 1) achados.push(`passa ${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 20)}" ${Math.round(r.right)}>${window.innerWidth}`);
    }
    return achados;
  });

export default async function roteiroListasLargas({ nav, base, ok, foto, larguras }) {
  async function abrir(w, caminho, esperar, ordens = ORDENS) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), TOKEN);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p === '/financeiro/formas-pagamento') return responder(route, FORMAS);
      if (p === '/entregador/relatorio') return responder(route, RELATORIO);
      // A parte "Pedidos" dos Relatórios de entrega (AE-15) abre primeiro e lê esta rota: vazia, como num dia sem pedidos.
      if (p === '/delivery/relatorio/pedidos') return responder(route, PEDIDOS_VAZIO());
      if (p === '/ordens-producao/relatorio') return responder(route, ordens);
      if (p === '/ordens-producao') return responder(route, []);
      return responder(route, {});
    });
    await page.goto(base + caminho);
    await page.waitForSelector(esperar, { timeout: 20000 });
    await page.waitForTimeout(300);
    return { ctx, page, erros };
  }

  const TELAS = [
    { nome: 'formas', caminho: '/formas-pagamento', esperar: 'text=Cartão de crédito na entrega', cartoes: '[data-formas-cartoes]' },
    // Relatórios de entrega: a parte "Pedidos" (AE-15) abre primeiro; a lista dos entregadores é a parte "Por entregador".
    {
      nome: 'entregas',
      caminho: '/delivery/relatorios',
      esperar: POR_ENTREGADOR,
      antes: async (page) => {
        await page.click(POR_ENTREGADOR);
        await page.waitForSelector('text=Rogério Santos', { timeout: 10000 });
      },
      cartoes: '[data-entregadores-cartoes]',
    },
    // Ordens de produção › Relatório: a lista do modelo do Estoque (cartões = a `ul` com a legenda).
    {
      nome: 'ordens',
      caminho: '/ordens-producao',
      // O botão da aba, dentro do grupo da página: "button:has-text" sozinho pegava o "Relatórios" do menu lateral,
      // escondido no celular, e o clique esperava ele aparecer.
      esperar: '[aria-label="Partes de Ordens de produção"] button:has-text("Relatório")',
      antes: async (page) => {
        await page.click('[aria-label="Partes de Ordens de produção"] button:has-text("Relatório")');
        await page.waitForSelector('text=Pão de hambúrguer', { timeout: 10000 });
      },
      cartoes: 'ul[aria-label="Planejado e produzido por ordem"]',
    },
  ];
  for (const t of TELAS) {
    for (const w of larguras) {
      const { ctx, page, erros } = await abrir(w, t.caminho, t.esperar);
      if (t.antes) await t.antes(page);
      const m = await medir(page);
      ok(m.length === 0, `${t.nome} ${w}: nenhuma barra lateral e nada fora da janela ${m.slice(0, 3).join(' | ')}`);
      const emCartoes = (await page.locator(t.cartoes).count()) > 0;
      if (w <= 414) ok(emCartoes, `${t.nome} ${w}: no celular a lista vira cartões`);
      if (w >= 1920) ok(!emCartoes && (await page.locator('main table').count()) > 0, `${t.nome} ${w}: na tela larga a lista é tabela`);
      if (w === 375 || w === 1920) await page.screenshot({ path: foto(`${t.nome}-${w}.png`), fullPage: true });
      ok(erros.length === 0, `${t.nome} ${w}: sem erro (${erros.join(' | ')})`);
      await ctx.close();
    }
  }

  // ── a virada da tabela para os cartões, 1 px por vez (ERR-2031): a barra de 1 a 3 px só aparecia em 3 larguras, sempre fora das 16 ──
  for (const t of TELAS) {
    const { ctx, page, erros } = await abrir(1720, t.caminho, t.esperar, ORDENS_COMPRIDAS);
    if (t.antes) await t.antes(page);
    const rolaram = [];
    const em = async (w) => {
      await page.setViewportSize({ width: w, height: 900 });
      let f = await formaDaLista(page);
      // A barra do instante antes da medida não conta: ela tem de sumir.
      for (let i = 0; i < 20 && f.rolam.length; i++) {
        await page.waitForTimeout(25);
        f = await formaDaLista(page);
      }
      if (f.rolam.length) rolaram.push(`${w}: ${f.rolam[0]}`);
      return f.tabela;
    };
    const viradas = [];
    let antes = await em(1720);
    for (let w = 1712; w >= 648; w -= 8) {
      const agora = await em(w);
      if (agora !== antes) viradas.push(w);
      antes = agora;
    }
    for (const v of viradas) for (let w = v + 10; w >= v - 2; w--) await em(w);
    ok(viradas.some((v) => t.nome !== 'ordens' || v > 1288), `${t.nome}: a lista muda de forma pela largura da tabela (em ${viradas.join(', ') || 'nenhuma'})`);
    ok(!rolaram.length, `${t.nome}: em volta da mudança, 1 px por vez, nenhuma barra ${rolaram.slice(0, 5).join(' | ')}`);
    ok(erros.length === 0, `${t.nome}, na mudança: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── Ordens › Relatório (EST-R2-24 e EST-R1-97 da rodada 2): os totais por unidade em linhas separadas (nunca um número que
  // mistura kg, litro e unidade) e o período pedido como `dias=30` — o servidor resolve no dia da loja, a tela não manda datas ──
  for (const w of [320, 375, 1280]) {
    const pedidos = [];
    const { ctx, page, erros } = await abrir(w, '/ordens-producao', '[aria-label="Partes de Ordens de produção"] button:has-text("Relatório")');
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.pathname.endsWith('/ordens-producao/relatorio')) pedidos.push(u.search);
    });
    await page.click('[aria-label="Partes de Ordens de produção"] button:has-text("Relatório")');
    await page.waitForSelector('text=Pão de hambúrguer', { timeout: 10000 });
    // Só o bloco dos totais: no estreito a lista vira cartões, e cada cartão tem o seu "Planejado" por ordem.
    const linhasDo = (rotulo) =>
      page.locator('dl[aria-label="Totais do período"] > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${rotulo}$`) }) }).locator('dd span').allInnerTexts();
    const planejado = await linhasDo('Planejado');
    ok(JSON.stringify(planejado) === JSON.stringify(['10 kg', '12 litro', '20 unidade']), `ordens ${w}: Planejado por unidade, em linhas (${planejado.join(' | ')})`);
    const aderencia = await linhasDo('Aderência');
    ok(JSON.stringify(aderencia) === JSON.stringify(['100% · kg', '95,8% · litro', '90% · unidade']), `ordens ${w}: Aderência por unidade (${aderencia.join(' | ')})`);
    ok(pedidos.length > 0 && pedidos.every((s) => s === '?dias=30'), `ordens ${w}: o relatório pede ?dias=30, sem datas (${pedidos.join(' | ')})`);
    const m = await medir(page);
    ok(m.length === 0, `ordens ${w}: com os totais em várias linhas, nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    ok(erros.length === 0, `ordens ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── Ordens › Relatório (EST-R3-14 da rodada 3; V64): 90 dias e logo 7, a resposta de 7 chega primeiro e a de 90 depois — a de 90
  // trocava os totais (oito ordens sob "últimos 7 dias"); falhando, o erro dela apagava a leitura boa. Agora só a mais nova pinta ──
  {
    const ordensDe = (n, dias) => ({
      resumo: {
        ordens: n,
        totais: [{ unidade: 'kg', ordens: n, planejado: n, produzido: n, quebra: 0, aderencia: 100 }],
        unidadeTotal: 'kg',
        planejadoTotal: n,
        produzidoTotal: n,
        quebraTotal: 0,
        aderenciaMedia: 100,
      },
      itens: Array.from({ length: n }, (_, i) => ({ id: `o${dias}-${i}`, fichaNome: `Ficha de ${dias} dias ${i + 1}`, dataProducao: '2026-11-14', planejada: 1, produzida: 1, quebra: 0, unidade: 'kg' })),
    });
    const { ctx, page, erros } = await abrir(1280, '/ordens-producao', '[aria-label="Partes de Ordens de produção"] button:has-text("Relatório")');
    let soltar90 = null; // a resposta de 90 dias fica segura até a de 7 pintar a tela
    let falhar90 = false;
    // Registrada depois da do `abrir`, esta responde primeiro; o resto segue para a de sempre (V47: casa pelas partes da URL).
    await page.route('**/api/v1/**', async (route) => {
      const u = new URL(route.request().url());
      if (!u.pathname.endsWith('/ordens-producao/relatorio')) return route.fallback();
      const dias = u.searchParams.get('dias');
      if (dias === '90') {
        await new Promise((r) => (soltar90 = r));
        return falhar90 ? responder(route, { statusCode: 500, message: 'Falha simulada da leitura de 90 dias' }, 500) : responder(route, ordensDe(8, 90));
      }
      if (dias === '7') return responder(route, ordensDe(7, 7));
      return responder(route, ORDENS);
    });
    await page.click('[aria-label="Partes de Ordens de produção"] button:has-text("Relatório")');
    await page.waitForSelector('text=Pão de hambúrguer', { timeout: 10000 });
    const secao = page.locator('section[aria-labelledby="relatorio-titulo"]');
    const status = secao.locator('p[role="status"]');
    const planejado = () =>
      page.locator('dl[aria-label="Totais do período"] > div').filter({ has: page.locator('dt', { hasText: /^Planejado$/ }) }).locator('dd span').allInnerTexts();
    for (const falha of [false, true]) {
      const caso = falha ? 'a leitura de 90 dias falha depois' : 'a resposta de 90 dias chega depois';
      falhar90 = falha;
      soltar90 = null;
      await page.selectOption('#relatorio-periodo', '30');
      await page.waitForFunction(() => /últimos 30 dias/.test(document.querySelector('section[aria-labelledby="relatorio-titulo"] p[role="status"]')?.textContent ?? ''), null, { timeout: 10000 });
      await page.selectOption('#relatorio-periodo', '90');
      for (let i = 0; i < 200 && !soltar90; i++) await page.waitForTimeout(25); // o pedido de 90 dias já saiu e está seguro
      await page.selectOption('#relatorio-periodo', '7');
      await page.waitForSelector('text=Ficha de 7 dias 1', { timeout: 10000 });
      const chegou90 = page.waitForResponse((r) => new URL(r.url()).searchParams.get('dias') === '90', { timeout: 10000 });
      soltar90?.();
      await chegou90;
      await page.waitForTimeout(400); // o tempo de a resposta velha (se valesse) pintar a tela
      const texto = (await status.innerText()).trim();
      ok(texto === '7 ordens concluídas · últimos 7 dias', `ordens (${caso}): o rótulo e a contagem seguem os de 7 dias ("${texto}")`);
      const linhas = await planejado();
      ok(JSON.stringify(linhas) === JSON.stringify(['7 kg']), `ordens (${caso}): os totais seguem os de 7 dias (${linhas.join(' | ')})`);
      ok((await page.locator('text=Ficha de 90 dias').count()) === 0, `ordens (${caso}): nenhuma ordem da leitura de 90 dias na tabela`);
      ok((await secao.locator('[role="alert"]').count()) === 0, `ordens (${caso}): nenhum erro por cima da leitura boa`);
      ok((await page.locator('#relatorio-periodo').inputValue()) === '7', `ordens (${caso}): o seletor continua em 7 dias`);
    }
    ok(erros.length === 0, `ordens (respostas fora de ordem): sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── Ordens › Relatório (EST-R3-15 da rodada 3): 0,4 g planejados e 0,2 g feitos (somados em kg pelo servidor) apareciam "0 kg" e
  // "0 kg" com 50%; agora em grama, e nenhum valor diferente de zero vira "0" ──
  {
    const MINIMO = {
      resumo: {
        ordens: 2,
        totais: [
          { unidade: 'kg', ordens: 1, planejado: 0.0004, produzido: 0.0002, quebra: 0.0002, aderencia: 50 },
          { unidade: 'litro', ordens: 1, planejado: 0.25, produzido: 0.2, quebra: 0.05, aderencia: 80 },
        ],
        unidadeTotal: null,
        planejadoTotal: null,
        produzidoTotal: null,
        quebraTotal: null,
        aderenciaMedia: null,
      },
      itens: [
        { id: 'm1', fichaNome: 'Açafrão moído', dataProducao: '2026-11-14', planejada: 0.0004, produzida: 0.0002, quebra: 0.0002, unidade: 'kg' },
        { id: 'm2', fichaNome: 'Essência de baunilha', dataProducao: '2026-11-14', planejada: 250, produzida: 200, quebra: 50, unidade: 'ml' },
      ],
    };
    const { ctx, page, erros } = await abrir(1280, '/ordens-producao', '[aria-label="Partes de Ordens de produção"] button:has-text("Relatório")');
    await page.route('**/api/v1/**', async (route) => {
      const u = new URL(route.request().url());
      if (!u.pathname.endsWith('/ordens-producao/relatorio')) return route.fallback();
      return responder(route, MINIMO);
    });
    await page.click('[aria-label="Partes de Ordens de produção"] button:has-text("Relatório")');
    await page.waitForSelector('text=Açafrão moído', { timeout: 10000 });
    const linhasDo = (rotulo) =>
      page.locator('dl[aria-label="Totais do período"] > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${rotulo}$`) }) }).locator('dd span').allInnerTexts();
    const plan = await linhasDo('Planejado');
    const prod = await linhasDo('Produzido');
    ok(JSON.stringify(plan) === JSON.stringify(['0,4 grama', '250 ml']), `ordens (massa pequena): Planejado em grama e ml (${plan.join(' | ')})`);
    ok(JSON.stringify(prod) === JSON.stringify(['0,2 grama', '200 ml']), `ordens (massa pequena): Produzido em grama e ml (${prod.join(' | ')})`);
    // A linha da tabela ou o cartão (a lista decide pelo espaço — V45): o texto da ordem nos dois.
    const linha = (await page.locator('main tr, main li').filter({ hasText: 'Açafrão moído' }).first().innerText()).replace(/\s+/g, ' ');
    ok(/0,0004 kg/.test(linha) && /0,0002 kg/.test(linha) && !/\b0 kg/.test(linha), `ordens (massa pequena): a linha da ordem não vira "0 kg" (${linha})`);
    ok(erros.length === 0, `ordens (massa pequena): sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── nos cartões: "Editar" abre a forma; "N bairro(s)" abre os bairros ──
  {
    const { ctx, page, erros } = await abrir(375, '/formas-pagamento', 'text=Cartão de crédito na entrega');
    await page.locator('[data-formas-cartoes] li').nth(1).locator('button:has-text("Editar")').click();
    // O diálogo é o comum (`Dialogo`, FIN-R6-07): achado pelo papel e pelo nome — o título é o `h2` dele, não mais um `h3` à mão.
    const dialogo = page.getByRole('dialog', { name: 'Editar forma' });
    await dialogo.waitFor({ timeout: 5000 }).catch(() => null);
    const valores = await dialogo.locator('input').evaluateAll((els) => els.map((e) => e.value));
    ok(
      (await dialogo.isVisible()) && valores.includes('Cartão de crédito na entrega (maquininha do entregador)'),
      'formas: "Editar" no cartão abre a forma certa',
    );
    // O foco entra no Nome da forma aberta (`data-foco-inicial`), não no fundo.
    ok(
      (await page.evaluate(() => (document.activeElement instanceof HTMLInputElement ? document.activeElement.value : ''))) === 'Cartão de crédito na entrega (maquininha do entregador)',
      'formas: o foco entra no nome da forma aberta',
    );
    const m = await medir(page);
    ok(m.length === 0, `formas: com o diálogo aberto, nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    ok(erros.length === 0, `formas: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  // ── as bandeiras do Vale (protótipo das bandeiras, 03/12/2026): a lista do vale, a outra bandeira com o ✕, a repetida recusada,
  // o "＋ Outra bandeira" e a dica; a coluna "— (não informado)" no Débito sem lista; nada fora da janela com a janela aberta ──
  for (const w of [320, 375, 768, 1280]) {
    const { ctx, page, erros } = await abrir(w, '/formas-pagamento', 'text=Cartão de crédito na entrega');
    ok((await page.locator('main >> text=— (não informado)').count()) >= 1, `bandeiras ${w}: o Débito sem lista mostra "— (não informado)"`);
    // Cartões ou tabela, pelo espaço da peça (`useModoDaLista`): a quarta linha é o Vale.
    const emCartoes = (await page.locator('[data-formas-cartoes]').count()) > 0;
    const linhaDoVale = emCartoes ? page.locator('[data-formas-cartoes] li').nth(3) : page.locator('main table tbody tr').nth(3);
    await linhaDoVale.locator('button:has-text("Editar")').click();
    const dialogo = page.getByRole('dialog', { name: 'Editar forma' });
    await dialogo.waitFor({ timeout: 5000 }).catch(() => null);
    const grupo = dialogo.getByRole('group', { name: 'Bandeiras aceitas' });
    ok((await grupo.count()) === 1, `bandeiras ${w}: o Vale tem "Bandeiras aceitas"`);
    ok((await grupo.getByRole('button', { name: 'Alelo', exact: true }).getAttribute('aria-pressed')) === 'true', `bandeiras ${w}: Alelo marcada`);
    ok((await grupo.getByRole('button', { name: 'Caju', exact: true }).getAttribute('aria-pressed')) === 'false', `bandeiras ${w}: Caju desmarcada`);
    ok((await grupo.getByRole('button', { name: 'Tirar Vale Goodcard comprido demais' }).count()) === 1, `bandeiras ${w}: a bandeira escrita pela loja com o ✕`);
    ok(await dialogo.locator('text=O atendente do WhatsApp usa esta lista para responder se a bandeira passa.').isVisible(), `bandeiras ${w}: a dica do atendente`);
    const outra = dialogo.getByLabel('＋ Outra bandeira');
    await outra.fill('alelo');
    await dialogo.getByRole('button', { name: 'Adicionar' }).click();
    ok(await dialogo.locator('text=Essa bandeira já está na lista.').isVisible(), `bandeiras ${w}: a repetida é recusada (sem maiúscula)`);
    ok((await outra.getAttribute('aria-invalid')) === 'true', `bandeiras ${w}: o campo marca o erro`);
    await outra.fill('Up Brasil');
    await outra.press('Enter');
    ok((await grupo.getByRole('button', { name: 'Tirar Up Brasil' }).count()) === 1, `bandeiras ${w}: "Up Brasil" entra como chip com o ✕`);
    ok((await outra.inputValue()) === '', `bandeiras ${w}: o campo limpa depois de pôr`);
    await grupo.getByRole('button', { name: 'Tirar Up Brasil' }).click();
    ok((await grupo.getByRole('button', { name: 'Tirar Up Brasil' }).count()) === 0, `bandeiras ${w}: o ✕ tira a bandeira`);
    const m = await medir(page);
    ok(m.length === 0, `bandeiras ${w}: com a janela do Vale aberta, nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    if (w === 375) await page.screenshot({ path: foto(`formas-bandeiras-vale-${w}.png`), fullPage: true });
    ok(erros.length === 0, `bandeiras ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros } = await abrir(375, '/delivery/relatorios', POR_ENTREGADOR);
    await page.click(POR_ENTREGADOR);
    await page.waitForSelector('text=Rogério Santos', { timeout: 10000 });
    const botao = page.locator('[data-entregadores-cartoes] button:has-text("3 bairro(s)")');
    await botao.click();
    ok((await page.locator('[data-entregadores-cartoes] button[aria-expanded="true"]').count()) === 1 && (await page.locator('[data-entregadores-cartoes] >> text=Vila da Penha').isVisible()), 'entregas: "3 bairro(s)" abre os bairros no cartão');
    const m = await medir(page);
    ok(m.length === 0, `entregas: com os bairros abertos, nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    ok(erros.length === 0, `entregas: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
}
