// Roteiro de tela do ENDEREÇO DIGITADO no checkout do cardápio online (ERR-2008, 26/12/2026: seis pedidos chegaram à loja só com
// "R" ou "T" no endereço). O defeito só aparece DIGITANDO: `fill()` põe o texto inteiro de uma vez e passa. Aqui cada letra é uma
// tecla, com o cliente identificado, o bairro escolhido primeiro e o modelo "fluxo", como nos pedidos da loja. Loja de
// demonstração, API simulada. Confere, em cada largura:
//  • a rua e o nome digitados letra a letra ficam inteiros, e o formulário continua aberto;
//  • só "R" ou só "Rua" não avança, e sem o número (ou o complemento) também não; o rodapé diz o que falta;
//  • "Ir para pagamento" vai ao pagamento (com o último pedido na conta, o endereço completado no meio voltava à sacola);
//  • na volta à etapa, o endereço completo aparece resumido, com "Trocar"; e o pedido leva a rua, o número e o bairro;
//  • o "R" que ficou guardado no aparelho: abre o formulário (sem endereço salvo) ou cede ao endereço salvo na conta;
//  • o bairro atendido só em parte (02/01/2027): a marca na lista, o aviso no endereço e no pagamento com a pergunta pronta para o
//    WhatsApp da loja, e nada disso no bairro inteiro; e o pedido diz há quantos segundos o item entrou na sacola (a pausa no meio);
//  • nenhuma barra para o lado e nenhum erro de script.
import { responder, umaLinha } from './comum.mjs';
import { MENU as MENU_BASE } from './cardapio-para-voce.mjs';

const TOKEN = 'loja-demo-endereco';
const BAIRRO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MENU = {
  ...MENU_BASE,
  tipos: { delivery: true, retirada: true, local: false },
  abertoPorTipo: { entrega: true, retirada: true, local: false },
  bairros: [{ id: BAIRRO, nome: 'Jardim Um', taxa: 7 }],
};
const EM_PARTE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MENU_EM_PARTE = {
  ...MENU,
  loja: { ...MENU.loja, whatsapp: '(21) 90000-0000' },
  bairros: [...MENU.bairros, { id: EM_PARTE, nome: 'Vila Exemplo (Parcial Consultar area)', nomeCurto: 'Vila Exemplo', soEmParte: true, taxa: 13 }],
};
const SALVO = { id: 'e1', apelido: 'Casa', logradouro: 'Rua das Palmeiras', numero: '8', bairro: 'Jardim Um', bairroId: BAIRRO, referencia: '', principal: true };
const ULTIMO = { id: 'p1', displayId: '7', status: 'concluido', tipo: 'entrega', formaPagamento: 'pix', total: 49.9, itens: [], criadoEm: '2026-12-20T22:00:00.000Z' };

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('.hs')) continue; // as fileiras que deslizam de propósito
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    return achados;
  });

export default async function roteiroEnderecoLetraALetra({ nav, base, ok, foto, larguras }) {
  async function abrir(w, { nome = '', guardado = null, enderecos = [], menu = MENU } = {}) {
    const pedidos = [];
    const ctx = await nav.newContext({ viewport: { width: w, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript(
      ([t, g]) => {
        localStorage.setItem(`regem_loja_clientetoken_${t}`, 'ct-falso-do-roteiro');
        if (g) localStorage.setItem(`regem_loja_cliente_${t}`, JSON.stringify(g));
      },
      [TOKEN, guardado],
    );
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p === `/publico/cardapio/${TOKEN}`) return responder(route, menu);
      if (p === `/publico/cardapio/${TOKEN}/cliente`)
        return responder(route, { cliente: { id: 'c1', nome, telefone: '21900000000' }, enderecos, historico: [ULTIMO], promocoes: { respondeu: true } });
      if (p === `/publico/cardapio/${TOKEN}/pedido`) {
        pedidos.push(route.request().postDataJSON() ?? {});
        return responder(route, { statusCode: 400, message: 'Loja de demonstração: o pedido não é gravado.' }, 400);
      }
      if (route.request().method() === 'POST') return responder(route, { ok: true });
      return responder(route, {});
    });
    await page.goto(`${base}/c/${TOKEN}?tema=fluxo`);
    await page.waitForSelector('text=Burgers', { timeout: 30000 });
    // O perfil do cliente chega depois do cardápio: a etapa abre com ele lido, como na loja.
    await page.waitForTimeout(300);
    return { ctx, page, erros, pedidos };
  }
  async function irAteAEntrega(page) {
    await page.getByText('Costela BBQ', { exact: true }).first().click();
    await page.locator('button.p-btn', { hasText: 'Adicionar' }).first().click();
    await page.getByRole('button', { name: /Ver sacola/ }).first().click();
    await page.getByRole('button', { name: /^(Continuar|Revisar e pedir)/ }).first().click();
  }
  const rodape = async (page) => umaLinha(await page.locator('button.p-btn').last().innerText(), 120);
  // Tecla por tecla, sem procurar o campo de novo: se ele sair da tela no meio, o resto se perde — como com o cliente.
  async function digitar(page, seletor, texto) {
    await page.locator(seletor).click();
    await page.keyboard.type(texto, { delay: 15 });
    await page.waitForTimeout(60);
  }
  const valor = async (page, seletor) => ((await page.locator(seletor).count()) ? page.locator(seletor).inputValue() : '(o campo sumiu)');

  for (const w of larguras) {
    // 1) O cliente identificado sem endereço salvo: o caso dos seis pedidos.
    let { ctx, page, erros, pedidos } = await abrir(w);
    let onde = `${w}px`;
    try {
      await irAteAEntrega(page);
      await page.locator('#lp-bairro').waitFor({ timeout: 15000 });
      await digitar(page, '#lp-nome', 'Ana Souza');
      ok((await valor(page, '#lp-nome')) === 'Ana Souza', `${onde} · o nome digitado letra a letra fica inteiro (${await valor(page, '#lp-nome')})`);
      await page.locator('#lp-bairro').selectOption(BAIRRO);
      await digitar(page, '#lp-rua', 'R');
      ok((await valor(page, '#lp-rua')) === 'R', `${onde} · a primeira letra da rua não fecha o formulário (${await valor(page, '#lp-rua')})`);
      ok(/nome da rua completo/i.test(await rodape(page)), `${onde} · só "R" não avança (${await rodape(page)})`);
      await page.keyboard.type('ua', { delay: 15 });
      ok(/nome da rua completo/i.test(await rodape(page)), `${onde} · só "Rua" não avança (${await rodape(page)})`);
      await page.keyboard.type(' das Flores', { delay: 15 });
      await page.waitForTimeout(60);
      ok((await valor(page, '#lp-rua')) === 'Rua das Flores', `${onde} · a rua digitada letra a letra fica inteira (${await valor(page, '#lp-rua')})`);
      ok(/Informe o número/i.test(await rodape(page)), `${onde} · sem o número e sem o complemento não avança (${await rodape(page)})`);
      if (w === 375) await page.screenshot({ path: foto(`endereco-letra-a-letra-${w}.png`) });
      await digitar(page, '#lp-num', '45');
      ok((await valor(page, '#lp-num')) === '45', `${onde} · o número inteiro, com o formulário aberto (${await valor(page, '#lp-num')})`);
      ok(/^Ir para pagamento/i.test(await rodape(page)), `${onde} · completo, o botão leva ao pagamento (${await rodape(page)})`);
      const achados = await medir(page);
      ok(!achados.length, `${onde} · sem barra para o lado (${achados.join(' | ')})`);
      await page.locator('button.p-btn').last().click();
      await page.locator('[data-campo="forma"]').first().waitFor({ timeout: 15000 });
      ok(true, `${onde} · do endereço foi ao pagamento`);
      // A volta à etapa: o endereço completo resumido, com "Trocar".
      await page.goBack();
      await page.getByText('Rua das Flores, 45', { exact: true }).waitFor({ timeout: 15000 });
      ok((await page.locator('#lp-rua').count()) === 0, `${onde} · na volta, o endereço completo aparece resumido`);
      await page.locator('button.p-btn').last().click();
      await page.locator('[data-campo="forma"]').first().waitFor({ timeout: 15000 });
      await page.locator('button.p-btn').last().click();
      for (let i = 0; i < 40 && !pedidos.length; i++) await page.waitForTimeout(100);
      const p = pedidos[0] ?? {};
      ok(
        p.rua === 'Rua das Flores' && p.numero === '45' && p.bairroId === BAIRRO && p.cliente === 'Ana Souza',
        `${onde} · o pedido leva o endereço e o nome inteiros (${JSON.stringify({ rua: p.rua, numero: p.numero, bairro: !!p.bairroId, cliente: p.cliente })})`,
      );
      ok(erros.length === 0, `${onde} · nenhum erro de script${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    } catch (e) {
      ok(false, `${onde} · o endereço digitado chegou até o pedido (${umaLinha(String(e?.message ?? e))})`);
      await page.screenshot({ path: foto(`endereco-letra-a-letra-${w}-erro.png`) }).catch(() => {});
    } finally {
      await ctx.close();
    }

    // 2) O "R" que o pedido de antes deixou no aparelho, sem endereço salvo na conta: o formulário abre e pede a rua.
    const comR = { nome: 'Ana Souza', telefone: '21900000000', rua: 'R', numero: '', referencia: '', bairroId: BAIRRO };
    ({ ctx, page, erros, pedidos } = await abrir(w, { nome: 'Ana Souza', guardado: comR }));
    onde = `${w}px, "R" no aparelho`;
    try {
      await irAteAEntrega(page);
      await page.locator('#lp-rua').waitFor({ timeout: 15000 });
      ok(/nome da rua completo/i.test(await rodape(page)), `${onde} · o formulário abre e pede a rua (${await rodape(page)})`);
    } catch (e) {
      ok(false, `${onde} · o formulário abriu (${umaLinha(String(e?.message ?? e))})`);
    } finally {
      await ctx.close();
    }

    // 3) O mesmo aparelho, com o endereço salvo na conta: vale o salvo.
    ({ ctx, page, erros, pedidos } = await abrir(w, { nome: 'Ana Souza', guardado: comR, enderecos: [SALVO] }));
    onde = `${w}px, "R" no aparelho e endereço salvo`;
    try {
      await irAteAEntrega(page);
      await page.getByText('Rua das Palmeiras, 8', { exact: true }).first().waitFor({ timeout: 15000 });
      ok(true, `${onde} · vale o endereço salvo`);
      ok(erros.length === 0, `${onde} · nenhum erro de script${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    } catch (e) {
      ok(false, `${onde} · o endereço salvo apareceu (${umaLinha(String(e?.message ?? e))})`);
    } finally {
      await ctx.close();
    }

    // 4) O bairro que a loja atende só em parte: o cliente lê antes de pagar e pergunta à loja com um toque.
    ({ ctx, page, erros, pedidos } = await abrir(w, { menu: MENU_EM_PARTE }));
    onde = `${w}px, bairro em parte`;
    try {
      const aviso = page.locator('[data-bairro-em-parte]');
      const pergunta = async () => new URL((await aviso.getByRole('link', { name: 'Confirmar pelo WhatsApp' }).getAttribute('href')) ?? 'x:').searchParams.get('text') ?? '';
      await irAteAEntrega(page);
      await page.locator('#lp-bairro').waitFor({ timeout: 15000 });
      const opcoes = umaLinha((await page.locator('#lp-bairro option').allInnerTexts()).join(' | '), 200);
      ok(/Vila Exemplo \(só uma parte\) · R\$\s?13,00/.test(opcoes) && !/Parcial|Consultar/i.test(opcoes), `${onde} · a lista marca o bairro, sem o texto do cadastro (${opcoes})`);
      await page.locator('#lp-bairro').selectOption(BAIRRO);
      ok((await aviso.count()) === 0, `${onde} · o bairro inteiro não tem aviso`);
      await page.locator('#lp-bairro').selectOption(EM_PARTE);
      await aviso.waitFor({ timeout: 5000 });
      const texto = umaLinha(await aviso.innerText(), 200);
      ok(/Entregamos só em parte de Vila Exemplo/.test(texto) && /Confirme o seu endereço com a loja antes de pagar/.test(texto), `${onde} · o aviso no endereço (${texto})`);
      ok(/Moro em Vila Exemplo/.test(await pergunta()), `${onde} · sem a rua, a pergunta leva o bairro (${await pergunta()})`);
      const link = await aviso.getByRole('link', { name: 'Confirmar pelo WhatsApp' }).evaluate((el) => ({ linha: getComputedStyle(el).textDecorationLine, alto: Math.round(el.getBoundingClientRect().height) }));
      ok(link.linha === 'underline' && link.alto >= 44, `${onde} · o botão do WhatsApp parece um link e cabe no dedo (${JSON.stringify(link)})`);
      await digitar(page, '#lp-nome', 'Ana Souza');
      await digitar(page, '#lp-rua', 'Rua das Flores');
      await digitar(page, '#lp-num', '45');
      ok((await pergunta()).endsWith('Rua das Flores, 45, Vila Exemplo'), `${onde} · com a rua, a pergunta leva o endereço (${await pergunta()})`);
      let achados = await medir(page);
      ok(!achados.length, `${onde} · o endereço sem barra para o lado (${achados.join(' | ')})`);
      if (w === 375) await aviso.screenshot({ path: foto(`bairro-em-parte-${w}.png`) });
      await page.locator('button.p-btn').last().click();
      await page.locator('[data-campo="forma"]').first().waitFor({ timeout: 15000 });
      ok(await aviso.isVisible(), `${onde} · o aviso também no pagamento, antes de pagar`);
      achados = await medir(page);
      ok(!achados.length, `${onde} · o pagamento sem barra para o lado (${achados.join(' | ')})`);
      if (w === 375) await page.screenshot({ path: foto(`bairro-em-parte-pagamento-${w}.png`) });
      await page.locator('button.p-btn').last().click();
      for (let i = 0; i < 40 && !pedidos.length; i++) await page.waitForTimeout(100);
      const p = pedidos[0] ?? {};
      const ha = p.itensHaSegundos;
      ok(
        p.bairroId === EM_PARTE && Array.isArray(ha) && ha.length === 1 && Number.isInteger(ha[0]) && ha[0] >= 0 && ha[0] < 600,
        `${onde} · o pedido leva o bairro e há quantos segundos o item entrou (${JSON.stringify({ bairro: p.bairroId === EM_PARTE, ha })})`,
      );
      ok(erros.length === 0, `${onde} · nenhum erro de script${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    } catch (e) {
      ok(false, `${onde} · o aviso chegou até o pagamento (${umaLinha(String(e?.message ?? e))})`);
      await page.screenshot({ path: foto(`bairro-em-parte-${w}-erro.png`) }).catch(() => {});
    } finally {
      await ctx.close();
    }
  }
}
