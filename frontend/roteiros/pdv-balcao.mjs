// Roteiro de tela do PDV · BALCÃO (pedido do dono, 17/11/2026): "melhorar a tela onde estão os cards — um card moderno, mais
// fácil de identificar o produto pela foto e pelo nome; não mexer no pedido; a janela que abre com as etapas mais retangular
// na horizontal (hoje gera barra de rolagem); com foto no cadastro, a foto ao lado do nome". A API simulada. Confere:
//  • o cartão: a foto do cadastro em cima (ou o ícone, sem foto), o nome inteiro legível, o preço; a contagem no pedido;
//  • a janela das etapas: larga (no monitor, a largura do diálogo grande), as opções em grade (várias por linha), a foto de
//    cada opção ao lado do nome, e o combo de três etapas SEM rolagem no monitor de 1080 px de altura;
//  • em cada largura: nenhuma barra de rolagem para o lado (a página, a grade e a janela aberta), a janela inteira na tela;
//  • o ícone do totem a pagar no cabeçalho do Balcão;
//  • o TAMANHO dos cartões (17/11, "a primeira tela parece não ter mudado"): grande é o padrão (foto 4:3, nome de 17 px);
//    "Compactos" encolhe na hora, grava nas preferências da pessoa e a tela reabre compacta;
//  • MESA e VIAGEM e os botões maiores (pedido do dono, 22/12/2026: "tem um botão de viagem, adicionar outro de mesa… os
//    botões estão pequenos… formas de pagamento, está muito pequeno para selecionar"): Mesa e Viagem com 44 px e letra de 16;
//    cada forma de pagamento com 56 px, letra de 16 em negrito e o nome dentro; o − e o + da linha do pedido com 44 px e o
//    nome com 16; o Receber com 56; o texto secundário no tom legível (#5B6B7B); nada para o lado com um item e o Dinheiro;
//    Mesa e Viagem um ou outro; sem o módulo de mesas a venda vai com `consumo: 'local'` e sem número, e o comprovante diz
//    "Comer na loja · Mesa"; com o módulo, o Mesa pede o número e a venda leva os dois.
import { fotoDoComoFaco, responder, tokenFalso, umaLinha } from './comum.mjs';
import { avisou } from './medidas.mjs';

const TOKEN = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Rodrigo' });

// Uma "foto" de lanche desenhada (SVG), para a tela ter imagem sem rede.
const foto = (cor) =>
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100"><rect width="160" height="100" fill="#f4efe6"/>` +
      `<ellipse cx="80" cy="42" rx="46" ry="20" fill="${cor}"/><rect x="34" y="52" width="92" height="10" rx="5" fill="#7a3b12"/>` +
      `<rect x="36" y="62" width="88" height="14" rx="7" fill="#e2a340"/></svg>`,
  );

const CATS = [
  { id: 'c1', nome: 'BURGUER + BATATA + REFRI', parentId: null, ordem: 1 },
  { id: 'c2', nome: 'BEBIDAS', parentId: null, ordem: 2 },
];
const PRODUTOS = [
  ...Array.from({ length: 18 }, (_, i) => ({
    id: `p${i + 1}`,
    nome: i === 4 ? 'TRIO MUSSARELA COM BACON E CHEDDAR CREMOSO' : `TRIO ${String(i + 1).padStart(2, '0')}`,
    codigo: i === 6 ? 'cw4620854' : String(69 + i),
    precoVenda: 20 + i * 1.5,
    categoriaId: 'c1',
    ativo: true,
    // dois sem foto: o cartão fica do mesmo tamanho, com o ícone
    imagemRef: i === 2 || i === 9 ? null : foto(['#c9772b', '#b5651d', '#d18b47'][i % 3]),
    tipo: 'simples',
  })),
  { id: 'b1', nome: 'Coca-Cola lata', codigo: '201', precoVenda: 6, categoriaId: 'c2', ativo: true, imagemRef: foto('#b00020'), tipo: 'simples' },
  { id: 'b2', nome: 'Suco natural', codigo: '202', precoVenda: 9, categoriaId: 'c2', ativo: true, imagemRef: null, tipo: 'variavel' },
];
const opcao = (id, nome, delta = 0, comFoto = true) => ({ id, nome, precoDelta: delta, codigoPdv: id, imagemRef: comFoto ? foto('#3a7d44') : null });
// O combo: três etapas (a batata, a bebida, os adicionais), 15 opções — o caso que rolava na janela estreita.
const DETALHE_COMBO = {
  ...PRODUTOS[0],
  variacoes: [],
  complementos: [
    { id: 'g1', nome: 'Escolha a batata', tipo: 'escolha', min: 1, max: 1, obrigatorio: true, regra: 'uma', opcoes: [opcao('o1', 'Batata frita'), opcao('o2', 'Batata rústica', 2), opcao('o3', 'Batata com cheddar e bacon', 6), opcao('o4', 'Sem batata', 0, false)] },
    { id: 'g2', nome: 'Escolha a bebida', tipo: 'escolha', min: 1, max: 1, obrigatorio: true, regra: 'uma', opcoes: [opcao('o5', 'Coca-Cola lata'), opcao('o6', 'Coca-Cola Zero lata'), opcao('o7', 'Guaraná Antarctica lata'), opcao('o8', 'Fanta laranja lata'), opcao('o9', 'Água sem gás'), opcao('o10', 'Suco natural', 4)] },
    { id: 'g3', nome: 'Adicionais', tipo: 'adicionar', min: 0, max: 5, regra: 'varias_com_repeticao', opcoes: [opcao('o11', 'Bacon', 5), opcao('o12', 'Cheddar', 4), opcao('o13', 'Ovo', 3, false), opcao('o14', 'Cebola caramelizada', 4), opcao('o15', 'Hambúrguer extra', 9)] },
  ],
};

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    const d = document.querySelector('[role="dialog"]');
    if (d) {
      const r = d.getBoundingClientRect();
      if (r.left < -1 || r.right > window.innerWidth + 1 || r.top < -1 || r.bottom > window.innerHeight + 1)
        achados.push(`janela fora da tela ${Math.round(r.left)}..${Math.round(r.right)} x ${Math.round(r.top)}..${Math.round(r.bottom)}`);
    }
    return achados;
  });

// As medidas do pedido (22/12/2026): a altura e a letra de Mesa e Viagem, das formas de pagamento, dos botões da linha do
// pedido, do Receber e do total; o texto que vaza da própria caixa; a cor do texto secundário do Balcão.
const medidasDoPedido = (page) =>
  page.evaluate(() => {
    const caixa = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return { altura: Math.round(r.height), largura: Math.round(r.width), letra: parseFloat(cs.fontSize), peso: Number(cs.fontWeight), vaza: el.scrollWidth > el.clientWidth + 1 };
    };
    const linha = document.querySelector('[data-linha]');
    const cinza = document.querySelector('#pedido-balcao label .text-muted-foreground');
    return {
      mesa: caixa(document.querySelector('[data-teste="consumo-mesa"]')),
      viagem: caixa(document.querySelector('[data-teste="consumo-viagem"]')),
      formas: [...document.querySelectorAll('[data-forma]')].map((el) => ({ id: el.getAttribute('data-forma'), ...caixa(el) })),
      notas: [...document.querySelectorAll('[data-nota]')].map(caixa),
      menos: caixa(linha?.querySelector('button[aria-label^="Diminuir"]')),
      mais: caixa(linha?.querySelector('button[aria-label^="Aumentar"]')),
      tirar: caixa(linha?.querySelector('button[aria-label^="Tirar"]')),
      nome: caixa(linha?.querySelector('button[title="Escolhas e observação"] > span')),
      receber: caixa(document.querySelector('[data-teste="receber"]')),
      total: caixa(document.querySelector('[data-teste="total"]')),
      cinza: cinza ? getComputedStyle(cinza).color : null,
    };
  });

// O cartão de cada produto: a foto (ou o ícone), o nome sem estourar o cartão, o preço.
const cartoes = (page) =>
  page.$$eval('[data-produto]', (els) =>
    els.map((b) => {
      const r = b.getBoundingClientRect();
      const img = b.querySelector('img');
      const nome = b.querySelector('.line-clamp-2');
      const nr = nome?.getBoundingClientRect();
      return {
        id: b.getAttribute('data-produto'),
        largura: r.width,
        foto: img ? { w: img.getBoundingClientRect().width, h: img.getBoundingClientRect().height } : null,
        icone: !!b.querySelector('svg'),
        nome: nome?.textContent ?? '',
        nomeDentro: !!nr && nr.left >= r.left - 0.5 && nr.right <= r.right + 0.5,
        letra: nome ? parseFloat(getComputedStyle(nome).fontSize) : 0,
        tamanho: b.getAttribute('data-tamanho'),
        topo: Math.round(r.top),
      };
    }),
  );

export default async function roteiroPdvBalcao({ nav, base, ok, foto: arquivoFoto, larguras }) {
  async function abrir(w, h, prefs = {}, o = {}) {
    const gravadas = [];
    const vendas = []; // o corpo de cada venda que a tela mandou
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => {
      localStorage.setItem('regen_token', jwt);
      localStorage.setItem('regem_terminal', JSON.stringify({ id: 'term-1', nome: 'Caixa 1' }));
    }, TOKEN);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p === '/produtos') return responder(route, PRODUTOS);
      if (p === '/produtos/categorias') return responder(route, CATS);
      if (p === '/produtos/p1') return responder(route, DETALHE_COMBO);
      if (p.startsWith('/produtos/')) return responder(route, { ...PRODUTOS.find((x) => `/produtos/${x.id}` === p), variacoes: [], complementos: [] });
      if (p === '/financeiro/caixa')
        return responder(route, o.caixaFechado ? null : { id: 'cx-1', status: 'aberta', origem: 'pdv', turnoNumero: 3, abertaEm: new Date().toISOString(), operadorNome: 'Rodrigo', horasAberto: 1 });
      if (p === '/financeiro/caixa/pendencias') return responder(route, { total: 0, pedidos: [] });
      if (p === '/financeiro/formas-pagamento')
        return responder(route, [
          { id: 'f1', nome: 'Dinheiro', tipo: 'dinheiro', ativo: true },
          { id: 'f2', nome: 'Pix', tipo: 'pix', ativo: true },
        ]);
      if (p === '/tef/config') return responder(route, { ativo: false });
      if (p === '/delivery/totem/aguardando-pagamento')
        return responder(route, { ativo: true, aposPagamento: true, minutos: 8, pedidos: [{ id: 'tt1', senha: '12', senhaPrefixo: 'T', clienteNome: null, total: 31, minutos: 2, status: 'novo', pronto: false, atrasado: false }] });
      if (p === '/vendas/acertos') return responder(route, []);
      // o módulo "Mesas e comandas": sem a opção, a resposta vazia de sempre (a tela lê como ligado)
      if (p === '/modulos/meus' && o.mesas !== undefined) return responder(route, { mesas: o.mesas });
      if (p === '/vendas/balcao' && route.request().method() === 'POST') {
        vendas.push(JSON.parse(route.request().postData() || '{}'));
        return responder(route, { comandaId: 'cmd-1', senha: 31, senhaPrefixo: 'B', total: 21.5, taxaServicoPct: 0 });
      }
      if (p === '/colaborador/me/prefs') {
        if (route.request().method() === 'PATCH') gravadas.push(JSON.parse(route.request().postData() || '{}'));
        return responder(route, prefs);
      }
      return responder(route, {});
    });
    await page.goto(base + '/pdv');
    await page.waitForSelector('[data-produto]', { timeout: 30000 });
    return { ctx, page, erros, gravadas, vendas };
  }

  // ── Mesa, Viagem e os botões maiores (pedido do dono, 22/12/2026) — no celular, no notebook e no monitor da loja ──
  for (const w of [375, 1366, 1920]) {
    const { ctx, page, erros, vendas } = await abrir(w, w < 700 ? 800 : 1080, {}, { mesas: false });
    await page.click('[data-produto="p2"]');
    await page.waitForSelector('[data-linha]');
    // ERR-2124: nenhuma forma vem marcada, e o próprio botão pede a escolha — com o texto inteiro dentro dele.
    const pede = await page.locator('[data-teste="receber"]').evaluate((el) => ({ texto: el.innerText, vaza: el.scrollWidth > el.clientWidth + 1 }));
    ok(
      (await page.locator('[data-forma][aria-pressed="true"]').count()) === 0 && /Escolha a forma de pagamento/.test(pede.texto) && !pede.vaza,
      `${w}px: o pedido abre sem forma marcada, e o botão pede a escolha (${umaLinha(pede.texto)}${pede.vaza ? ' VAZA' : ''})`,
    );
    await page.click('[data-forma="f1"]'); // Dinheiro: aparecem o recebido e as notas
    await page.waitForSelector('[data-nota]');
    const m = await medidasDoPedido(page);
    const txt = (c) => (c ? `${c.altura} px/${c.letra} px` : 'não achado');
    ok(m.mesa?.altura >= 44 && m.mesa.letra >= 16 && m.viagem?.altura >= 44 && m.viagem.letra >= 16, `${w}px: Mesa e Viagem com 44 px e letra de 16 (Mesa ${txt(m.mesa)}, Viagem ${txt(m.viagem)})`);
    ok(
      m.formas.length === 3 && m.formas.every((f) => f.altura >= 56 && f.letra >= 16 && f.peso >= 700 && !f.vaza),
      `${w}px: Dinheiro, Pix e Dividir conta com 56 px, letra de 16 em negrito e o nome dentro (${umaLinha(m.formas.map((f) => `${f.id} ${f.altura}/${f.letra}/${f.peso}${f.vaza ? ' VAZA' : ''}`).join(', '))})`,
    );
    ok(m.notas.length > 0 && m.notas.every((n) => n.altura >= 48 && n.letra >= 16), `${w}px: as notas do troco com 48 px e letra de 16 (${umaLinha(m.notas.map(txt).join(', '))})`);
    ok([m.menos, m.mais, m.tirar].every((b) => b?.altura >= 44 && b.largura >= 44), `${w}px: o −, o + e a lixeira da linha com 44 px (${[m.menos, m.mais, m.tirar].map((b) => (b ? `${b.largura}x${b.altura}` : '?')).join(', ')})`);
    ok(m.nome?.letra >= 16, `${w}px: o nome do item no pedido com letra de 16 (${m.nome?.letra} px)`);
    ok(m.receber?.altura >= 56 && m.receber.letra >= 18 && m.total?.letra >= 30, `${w}px: Receber com 56 px e letra de 18, total com 30 (Receber ${txt(m.receber)}, total ${m.total?.letra} px)`);
    ok(m.cinza === 'rgb(91, 107, 123)', `${w}px: o texto secundário do Balcão no tom legível #5B6B7B (${m.cinza})`);
    const barra = await medir(page);
    ok(barra.length === 0, `${w}px: com um item e o Dinheiro escolhido, nada para o lado (${umaLinha(barra.join('; '))})`);
    await page.screenshot({ path: arquivoFoto(`pdv-balcao-pedido-${w}.png`) });

    if (w === 1920) {
      const pressionado = async (sel) => page.getAttribute(sel, 'aria-pressed');
      await page.click('[data-teste="consumo-viagem"]');
      ok((await pressionado('[data-teste="consumo-viagem"]')) === 'true' && (await pressionado('[data-teste="consumo-mesa"]')) === 'false', 'Viagem liga com a Mesa desligada');
      await page.click('[data-teste="consumo-mesa"]');
      ok((await pressionado('[data-teste="consumo-mesa"]')) === 'true' && (await pressionado('[data-teste="consumo-viagem"]')) === 'false', 'Mesa liga e desliga a Viagem (um ou outro)');
      ok((await page.locator('input[aria-label="Número da mesa"]').count()) === 0, 'sem o módulo de mesas, o Mesa não pede o número');
      await page.click('[data-teste="receber"]');
      await page.getByText('Comer na loja · Mesa', { exact: true }).waitFor({ timeout: 10000 });
      ok(vendas.length === 1 && vendas[0].consumo === 'local' && vendas[0].mesa === undefined, `a venda vai com consumo "local" e sem mesa (${umaLinha(JSON.stringify({ consumo: vendas[0]?.consumo, mesa: vendas[0]?.mesa }))})`);
      await page.screenshot({ path: arquivoFoto('pdv-balcao-comprovante-mesa-1920.png') });
      // ERR-2124: a forma do cliente anterior não passa para o próximo, e o "Dividir conta" por valor não traz duas formas escolhidas.
      await page.getByRole('button', { name: 'Nova venda' }).click();
      await page.click('[data-produto="p2"]');
      await page.waitForSelector('[data-linha]');
      ok((await page.locator('[data-forma][aria-pressed="true"]').count()) === 0, 'a venda seguinte abre sem a forma da anterior');
      // Para o Playwright, `aria-disabled` é um botão que não se clica; para a pessoa, ele responde com o porquê.
      await page.locator('[data-teste="receber"]').click({ force: true });
      ok((await avisou(page, 'Escolha a forma de pagamento')) && vendas.length === 1, 'sem a forma, o toque em "Receber" diz o que falta e não registra a venda');
      // O aviso saía no canto de baixo, em cima do "Receber": o toque seguinte caía nele (ERR-2125).
      const livres = await page.evaluate(() => {
        const r = document.querySelector('[data-teste="receber"]').getBoundingClientRect();
        return [0.1, 0.5, 0.9].filter((f) => document.elementFromPoint(r.left + r.width * f, r.top + r.height / 2)?.closest('[data-teste="receber"]')).length;
      });
      const naTela = await page.getByRole('button', { name: 'Fechar aviso', exact: true }).count();
      ok(naTela > 0 && livres === 3, `com ${naTela} aviso(s) na tela, o "Receber" continua livre para o toque (${livres} de 3 pontos)`);
      await page.click('[data-forma="dividir"]');
      const dividir = page.getByRole('dialog', { name: 'Dividir conta' });
      await dividir.getByRole('button', { name: 'Por valor' }).click();
      const formaDo = (i) => dividir.getByLabel(`Forma do pagamento ${i}`);
      ok((await formaDo(1).inputValue()) === '' && (await formaDo(2).inputValue()) === '', 'dividir por valor: os dois pagamentos abrem sem forma');
      await dividir.getByLabel('Valor do pagamento 1').fill('500');
      await dividir.getByRole('button', { name: 'Pôr o que falta no último' }).click();
      const receber = dividir.getByRole('button', { name: /^Receber/ });
      ok((await receber.isDisabled()) && /Escolha a forma de cada pagamento/.test(await dividir.innerText()), 'dividir por valor: com os valores certos, o botão ainda espera a forma de cada um');
      await formaDo(1).selectOption('f2');
      ok(await receber.isDisabled(), 'dividir por valor: com uma só escolhida, o botão continua esperando');
      await formaDo(2).selectOption('f1');
      await receber.click();
      await page.getByRole('button', { name: 'Nova venda' }).waitFor({ timeout: 10000 });
      ok(
        umaLinha((vendas[1]?.pagamentos ?? []).map((p) => p.forma).join(' + ')) === 'Pix + Dinheiro' && vendas[1].pagamentos[0].valor === 5,
        `dividir por valor: vão as formas escolhidas (${umaLinha(JSON.stringify(vendas[1]?.pagamentos))})`,
      );
    }
    ok(erros.length === 0, `${w}px (pedido): sem erro na página (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }

  // ── com o módulo de mesas: o Mesa pede o número, a venda leva o número e o consumo; o pedido em espera mostra "Mesa 12" ──
  {
    const { ctx, page, erros, vendas } = await abrir(1366, 900, {}, { mesas: true });
    await page.click('[data-produto="p2"]');
    await page.waitForSelector('[data-linha]');
    await page.click('[data-teste="consumo-mesa"]');
    const campo = page.locator('input[aria-label="Número da mesa"]');
    await campo.waitFor();
    const alturaDoCampo = await campo.evaluate((el) => Math.round(el.getBoundingClientRect().height));
    ok(alturaDoCampo >= 44, `com o módulo, o Mesa pede o número (campo com ${alturaDoCampo} px)`);
    await campo.fill('12');
    await page.click('button:has-text("Em espera")');
    const ficha = page.locator('[data-teste="em-espera"] button').first();
    await ficha.waitFor();
    ok(/^Mesa 12 · 1 item/.test(umaLinha(await ficha.innerText())), `o pedido em espera mostra a mesa (${umaLinha(await ficha.innerText())})`);
    await ficha.click();
    await page.waitForSelector('[data-linha]');
    await page.click('[data-forma="f1"]');
    await page.click('[data-teste="receber"]');
    await page.waitForFunction(() => /Venda concluída/.test(document.body.innerText), null, { timeout: 10000 });
    ok(vendas.length === 1 && vendas[0].consumo === 'local' && vendas[0].mesa === '12', `a venda vai com a mesa 12 e consumo "local" (${umaLinha(JSON.stringify({ consumo: vendas[0]?.consumo, mesa: vendas[0]?.mesa }))})`);
    ok(erros.length === 0, `com mesas: sem erro na página (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }

  // ── o monitor da loja (1920 × 1080): os cartões e a janela do combo ──
  {
    const { ctx, page, erros } = await abrir(1920, 1080);
    const cs = await cartoes(page);
    ok(cs.length === 18, `a 1ª categoria abre com os 18 cartões dela (${cs.length})`);
    const comFoto = cs.filter((c) => c.foto);
    ok(cs.every((c) => c.tamanho === 'grande'), 'o cartão grande é o padrão');
    const naLinha = cs.filter((c) => Math.abs(c.topo - cs[0].topo) < 2).length;
    ok(naLinha === 6, `6 cartões grandes por linha no monitor (${naLinha})`);
    ok(comFoto.length === 16 && comFoto.every((c) => c.foto.w >= 180 && c.foto.h >= 135), `a foto do cadastro GRANDE no cartão (${umaLinha(comFoto.map((c) => `${Math.round(c.foto.w)}x${Math.round(c.foto.h)}`).slice(0, 3).join(' '))})`);
    ok(cs.filter((c) => !c.foto).every((c) => c.icone), 'sem foto: o ícone no lugar (o cartão do mesmo tamanho)');
    ok(cs.every((c) => c.nomeDentro && c.letra >= 17), `o nome dentro do cartão, em letra de 17 px ou mais (${cs[0]?.letra} px)`);
    ok(cs.every((c) => c.largura >= 180), `cada cartão com 180 px ou mais (${Math.round(Math.min(...cs.map((c) => c.largura)))} px)`);
    ok(await page.locator('[data-totem-a-pagar="1"]').isVisible(), 'o ícone do totem a pagar no cabeçalho do Balcão');
    await page.screenshot({ path: arquivoFoto('pdv-balcao-1920.png') });

    await page.click('[data-produto="p1"]');
    await page.waitForSelector('[role="dialog"]');
    const j = await page.evaluate(() => {
      const d = document.querySelector('[role="dialog"]');
      const corpo = d.querySelector('.overflow-y-auto');
      const labels = [...d.querySelectorAll('fieldset')][1]?.querySelectorAll('label') ?? [];
      const tops = new Set([...labels].map((l) => Math.round(l.getBoundingClientRect().top)));
      return {
        largura: d.getBoundingClientRect().width,
        rola: corpo ? corpo.scrollHeight > corpo.clientHeight + 1 : true,
        fotos: d.querySelectorAll('fieldset img').length,
        linhasDaBebida: tops.size,
        opcoesDaBebida: labels.length,
      };
    });
    ok(j.largura >= 850, `a janela das etapas larga no monitor (${Math.round(j.largura)} px)`);
    ok(j.opcoesDaBebida === 6 && j.linhasDaBebida <= 2, `as 6 bebidas em grade: ${j.linhasDaBebida} linha(s)`);
    ok(j.fotos === 13, `a foto de cada opção que tem foto, ao lado do nome (${j.fotos} de 13)`);
    ok(!j.rola, 'o combo de três etapas cabe sem rolagem no monitor de 1080 px');
    ok((await medir(page)).length === 0, `1920 com a janela aberta: nada para o lado (${umaLinha((await medir(page)).join('; '))})`);
    await page.screenshot({ path: arquivoFoto('pdv-balcao-etapas-1920.png') });
    // escolher e pôr no pedido continua igual
    // a etapa obrigatória segura o "Adicionar"; "escolha 1" troca a escolha (pedido do dono, 17/11: "consegui as duas batatas")
    const botao = page.locator('[role="dialog"] button[type="submit"]');
    ok((await botao.isDisabled()) && /Escolha: Escolha a batata/.test(await botao.innerText()), `sem a batata (obrigatória), o "Adicionar" espera (${umaLinha(await botao.innerText())})`);
    await page.click('text=Batata frita');
    await page.click('text=Batata rústica');
    const batatas = await page.$$eval('[role="dialog"] fieldset', (fs) => [...fs[0].querySelectorAll('input')].filter((e) => e.checked).length);
    ok(batatas === 1, `"escolha 1": a 2ª batata troca a 1ª (${batatas} marcada)`);
    await page.click('text=Coca-Cola lata');
    await page.click('text=Guaraná Antarctica lata');
    const bebidas = await page.$$eval('[role="dialog"] fieldset', (fs) => [...fs[1].querySelectorAll('input')].filter((e) => e.checked).length);
    ok(bebidas === 1, `"escolha 1": a 2ª bebida troca a 1ª (${bebidas} marcada)`);
    ok(!(await botao.isDisabled()) && /^Adicionar/.test(await botao.innerText()), `com as obrigatórias, o "Adicionar" libera (${umaLinha(await botao.innerText())})`);
    await page.click('[aria-label="Pôr Bacon"]');
    await page.click('button[type="submit"]');
    await page.waitForSelector('[role="dialog"]', { state: 'detached' });
    const noPedido = await page.locator('#pedido-balcao').innerText();
    ok(/TRIO 01/.test(noPedido) && /Batata rústica/i.test(noPedido) && /Bacon/i.test(noPedido), `o combo entra no pedido com as escolhas (${umaLinha(noPedido, 120)})`);
    ok((await page.evaluate(() => document.querySelector('[data-produto="p1"] .rounded-full.bg-primary')?.textContent)) === '1', 'o cartão mostra 1 no pedido');
    // O navegador preenchendo um campo sozinho dispara `keydown` sem dizer a tecla: os atalhos quebravam (ERR-1918).
    await page.evaluate(() => document.querySelector('input').dispatchEvent(new Event('keydown', { bubbles: true })));
    ok(erros.length === 0, `sem erro na página (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }

  // ── o tamanho dos cartões: "Compactos" encolhe na hora, grava, e a tela reabre compacta ──
  {
    const { ctx, page, erros, gravadas } = await abrir(1920, 1080);
    const antes = await cartoes(page);
    ok(await page.locator('[data-tamanho-cartao="grande"][aria-pressed="true"]').isVisible(), '"Cartões grandes" marcado ao abrir');
    await page.click('[data-tamanho-cartao="compacto"]');
    await page.waitForSelector('[data-produto][data-tamanho="compacto"]');
    const depois = await cartoes(page);
    ok(Math.max(...depois.map((c) => c.largura)) < Math.min(...antes.map((c) => c.largura)), `compactos: os cartões menores na hora (${Math.round(antes[0].largura)} → ${Math.round(depois[0].largura)} px)`);
    await page.waitForTimeout(300);
    ok(gravadas.some((g) => g.pdvCartoes === 'compacto'), `a escolha vai para as preferências (${umaLinha(JSON.stringify(gravadas))})`);
    await page.screenshot({ path: arquivoFoto('pdv-balcao-compacto-1920.png') });
    ok(erros.length === 0, `compacto: sem erro na página (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
    const r = await abrir(1920, 1080, { pdvCartoes: 'compacto' });
    ok((await cartoes(r.page)).every((c) => c.tamanho === 'compacto'), 'gravado compacto: a tela reabre compacta');
    await r.ctx.close();
  }

  // ── cada largura: a grade e a janela aberta, sem nada para o lado ──
  for (const w of larguras) {
    const h = w < 700 ? 800 : 900;
    const { ctx, page, erros } = await abrir(w, h);
    const grade = await medir(page);
    ok(grade.length === 0, `${w}px: a grade sem barra para o lado (${umaLinha(grade.join('; '))})`);
    const cs = await cartoes(page);
    ok(cs.length > 0 && cs.every((c) => c.nomeDentro), `${w}px: o nome de cada cartão dentro dele`);
    await page.click('[data-produto="p1"]');
    await page.waitForSelector('[role="dialog"]');
    const aberta = await medir(page);
    ok(aberta.length === 0, `${w}px: a janela das etapas inteira na tela, sem barra para o lado (${umaLinha(aberta.join('; '))})`);
    if (w === 375 || w === 1280) await page.screenshot({ path: arquivoFoto(`pdv-balcao-etapas-${w}.png`) });
    await page.keyboard.press('Escape');
    if (w === 375 || w === 768 || w === 1280) await page.screenshot({ path: arquivoFoto(`pdv-balcao-${w}.png`) });
    ok(erros.length === 0, `${w}px: sem erro na página (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }

  // ── M3d: as imagens do "como faço" do caixa e da venda no Balcão (só gera com GERAR_COMO_FACO=1; sem a variável,
  //    confere que cada marca está na tela, inteira e na frente) ──
  {
    const conferir = (id, r) => ok(r.achou.every(Boolean), `como faço (${id}): as marcas estão na tela (${r.achou.join(', ')})${r.gerou ? ' — imagem gerada' : ''}${(r.motivos ?? []).filter(Boolean).length ? ` — ${r.motivos.join(' | ')}` : ''}`);
    const menuDe = (page) => page.locator('aside a[href="/pdv"] >> visible=true').first();
    {
      const { ctx, page, erros } = await abrir(1280, 800);
      const caixaBotao = (nome) => page.locator(`main button:text-is("${nome}")`).first();
      conferir('sangria', await fotoDoComoFaco(page, 'sangria', [menuDe(page), caixaBotao('Sangria'), caixaBotao('Suprimento')]));
      conferir('fechar-caixa', await fotoDoComoFaco(page, 'fechar-caixa', [menuDe(page), caixaBotao('Fechar turno')]));
      // A venda: um produto simples no pedido — 1: o menu; 2: o cartão do produto; 3: "Receber".
      const produto = page.locator('[data-produto="p2"]');
      await produto.click();
      await page.waitForSelector('[data-teste="total"]:not(:text-is("R$ 0,00"))');
      await page.click('[data-forma="f1"]'); // a forma escolhida: o botão diz "Receber"
      conferir('venda-balcao', await fotoDoComoFaco(page, 'venda-balcao', [menuDe(page), produto, page.locator('[data-teste="receber"]')]));
      ok(erros.length === 0, `como faço (caixa): sem erro (${umaLinha(erros.join(' | '))})`);
      await ctx.close();
    }
    {
      const { ctx, page, erros } = await abrir(1280, 800, {}, { caixaFechado: true });
      const abrirTurno = page.locator('main button:text-is("Abrir turno")').first();
      await abrirTurno.waitFor({ timeout: 15000 });
      conferir('abrir-caixa', await fotoDoComoFaco(page, 'abrir-caixa', [menuDe(page), abrirTurno]));
      ok(erros.length === 0, `como faço (abrir o caixa): sem erro (${umaLinha(erros.join(' | '))})`);
      await ctx.close();
    }
  }
}
