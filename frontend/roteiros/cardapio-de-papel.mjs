// Roteiro de tela — o "Cardápio de papel" em Cadastros › Cardápio (mig 616; protótipo `mockups/regem-cardapio-de-papel.html`, PA-1
// a PA-12): a gaveta que baixa a folha e a faixa do papel com preço antigo. A API simulada, com o corpo que o servidor devolve.
//  • Em cada largura, com a faixa e com a gaveta aberta: nada rola nem vaza para o lado, nenhum texto esmagado, a gaveta na frente
//    da tela inteira e os botões à vista.
//  • O pedido da folha leva só os campos que o servidor aceita, e o arquivo desce com o nome certo.
//  • A faixa: "Baixar a folha nova" repete as opções daquela folha; "Não uso mais o papel" cala só ela.
//  • Os estados: primeira vez, sem produto, leitura que falha, recusa do servidor, nenhuma categoria, e o perfil que não imprime.
import { responder, tokenFalso, umaLinha } from './comum.mjs';

const token = (cat) => tokenFalso({ cat, perfil: cat, perm: { loja: { ver: true, editar: true } } });
const produto = (id, nome, categoriaId) => ({ id, nome, codigo: id, categoriaId, tipo: 'simples', precoVenda: '22.00', disponivelBalcao: true, disponivelCardapio: true, controlaEstoque: false });
const PRODUTOS = [produto('p1', 'X-Burger da casa com queijo, alface e tomate', 'c1'), produto('p2', 'Suco de laranja', 'c2')];
const CATEGORIAS = [{ id: 'c1', nome: 'Lanches artesanais no pão de batata', ordem: 0 }, { id: 'c2', nome: 'Bebidas', ordem: 1 }];

const DA_MESA = { tipo: 'mesa', letra: 'normal', descricao: true, adicionais: true, alergenos: true, taxaServico: false, pausados: false, categorias: null };
const DA_PORTA = { tipo: 'porta', letra: 'grande', descricao: false, adicionais: false, alergenos: false, taxaServico: false, pausados: false, categorias: ['c1', 'c2'] };
const novosDados = () => ({
  // As opções da gaveta, como `CardapioPapelService.opcoes` devolve.
  cadastro: {
    categorias: [...CATEGORIAS.map(({ id, nome }) => ({ id, nome })), { id: 'c3', nome: 'Sobremesas' }, { id: 'outros', nome: 'Outros' }],
    pausados: ['Milk-shake de morango com calda da casa', 'Batata rústica', 'Onion rings', 'Suco de uva integral', 'Água com gás'],
    adicionaisPausados: ['Cheddar', 'Bacon em dobro'],
    semPreco: ['Monte o seu lanche'],
    temAlergenos: true,
    ultima: { saiuEm: '2026-12-12T18:10:00.000Z', quem: 'Ana', opcoes: DA_MESA, mudou: true },
  },
  // As folhas com preço antigo, como `CardapioPapelService.situacao` devolve (os preços em centavos, no máximo cinco de cada lista).
  folhas: [
    {
      id: 'f1', opcoes: DA_MESA, categorias: null, saiuEm: '2026-12-12T18:10:00.000Z',
      precos: [
        { nome: 'X-Burger da casa com queijo, alface e tomate', de: [2000], para: [2200] },
        { nome: 'Suco de laranja · 500 ml', de: [900], para: [1000] },
        { nome: 'Cheddar (adicional)', de: [300, 400], para: [350, 450] },
        { nome: 'Pudim', de: [900], para: [1050] },
        { nome: 'Combo família para quatro pessoas com refrigerante de dois litros', de: [12900], para: [13990] },
      ],
      quantosPrecos: 12, sairam: ['Torta de limão'], quantosSairam: 1,
      entraram: ['Milk-shake de morango', 'Açaí 300 ml', 'Açaí 500 ml', 'Café coado', 'Pão na chapa'], quantosEntraram: 7,
    },
    { id: 'f2', opcoes: DA_PORTA, categorias: ['Lanches artesanais no pão de batata', 'Bebidas'], saiuEm: '2026-11-30T14:00:00.000Z', precos: [{ nome: 'Suco de laranja, 500 ml', de: [900], para: [1000] }], quantosPrecos: 1, sairam: [], quantosSairam: 0, entraram: [], quantosEntraram: 0 },
  ],
  lerOpcoes: 200,
  lerSituacao: 200,
  recusa: null,
  pedidos: [],
});

/** Nada rola nem passa da janela, e nenhum texto vaza da própria caixa. */
const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1 && !el.classList.contains('faixa-abas'))
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    for (const el of document.querySelectorAll('main [role="status"] *, [role="dialog"] *')) {
      if (!el.getClientRects().length) continue;
      const r = el.getBoundingClientRect();
      const nome = (el.textContent ?? '').trim().slice(0, 24);
      if (r.width > 1 && r.right > innerWidth + 1) achados.push(`passa ${el.tagName.toLowerCase()} "${nome}" ${Math.round(r.right)}>${innerWidth}`);
      const cs = getComputedStyle(el);
      if (nome && !el.children.length && cs.display !== 'inline' && cs.overflowX === 'visible' && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
        achados.push(`vaza "${nome}" ${el.scrollWidth}>${el.clientWidth}`);
    }
    return [...new Set(achados)];
  });

/** Texto esmagado (ERR-1822): a palavra partida em duas linhas, ou 3 linhas e mais com até 2 palavras em cada uma. */
const esmagados = (page, sel) =>
  page.evaluate((s) => {
    const achados = [];
    const linhasDe = (faixa) => new Set([...faixa.getClientRects()].filter((c) => c.width > 0).map((c) => Math.round(c.top)));
    for (const raiz of document.querySelectorAll(s)) {
      const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) {
        const t = w.currentNode;
        if (!t.textContent.trim() || !t.parentElement?.getClientRects().length) continue;
        const tudo = document.createRange();
        tudo.selectNodeContents(t);
        const linhas = linhasDe(tudo).size;
        const palavras = [...t.textContent.matchAll(/\S+/g)];
        if (linhas >= 3 && palavras.length / linhas <= 2) achados.push(`esmagado "${t.textContent.trim().slice(0, 30)}" em ${linhas} linhas`);
        for (const m of palavras) {
          if (!/^[A-Za-zÀ-ÿ]{4,}$/.test(m[0])) continue;
          const uma = document.createRange();
          uma.setStart(t, m.index);
          uma.setEnd(t, m.index + m[0].length);
          if (linhasDe(uma).size > 1) achados.push(`palavra partida "${m[0]}"`);
        }
      }
    }
    return [...new Set(achados)];
  }, sel);

export default async function roteiroCardapioDePapel({ nav, base, ok, foto, larguras }) {
  async function abrir(w, { cat = 'gerente', mudar = () => {} } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token(cat));
    const page = await ctx.newPage();
    const erros = [];
    const S = novosDados();
    mudar(S);
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const p = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p.startsWith('/cardapio-papel')) {
        const corpo = req.postData() ? JSON.parse(req.postData()) : null;
        S.pedidos.push({ rota: `${req.method()} ${p}`, corpo });
        if (p === '/cardapio-papel') return S.lerSituacao === 200 ? responder(route, { folhas: S.folhas }) : responder(route, { message: 'Erro.' }, S.lerSituacao);
        if (p === '/cardapio-papel/opcoes')
          return S.lerOpcoes === 200 ? responder(route, S.cadastro) : responder(route, { message: 'O Regem não respondeu. Tente de novo em instantes.' }, S.lerOpcoes);
        if (p === '/cardapio-papel/folha') {
          if (S.recusa) return responder(route, { statusCode: 400, message: S.recusa }, 400);
          // A folha nova toma o lugar da anterior de mesma chave: a faixa dela some na releitura.
          S.folhas = S.folhas.filter((f) => f.opcoes.tipo !== corpo.tipo);
          return route.fulfill({ status: 200, contentType: corpo.tipo === 'braile' ? 'text/plain; charset=utf-8' : 'application/pdf', body: 'arquivo de exemplo' });
        }
        if (p === '/cardapio-papel/dispensar') {
          S.folhas = S.folhas.filter((f) => !corpo.ids.includes(f.id));
          return responder(route, { dispensadas: corpo.ids.length });
        }
      }
      if (p === '/produtos') return responder(route, PRODUTOS);
      if (p === '/produtos/categorias') return responder(route, CATEGORIAS);
      if (['/produtos/opcoes', '/produtos/complementos-catalogo', '/fichas', '/estoque/itens', '/setores', '/equipamento', '/delivery/integracoes'].includes(p)) return responder(route, []);
      if (p === '/produtos/ifood-pelo-orzuni' || p === '/produtos/precos-na-99') return responder(route, { ligado: false });
      return responder(route, {});
    });
    await page.goto(base + '/produtos');
    await page.waitForSelector('text=Mostrar código PDV', { timeout: 20000 });
    await page.waitForSelector('text=X-Burger da casa', { timeout: 15000 });
    const fim = async (nome) => {
      ok(!erros.length, `${nome}: nenhum erro na página (${erros.join('; ')})`);
      await ctx.close();
    };
    return { page, S, fim };
  }
  const faixas = (page) => page.locator('main [role="status"]').filter({ hasText: 'A folha saiu em' });
  const gaveta = (page) => page.getByRole('dialog');
  const botao = (onde, nome) => onde.getByRole('button', { name: nome, exact: true });
  const textoDe = async (onde) => (await onde.innerText()).replace(/\s+/g, ' ');
  const pedidos = (S, rota) => S.pedidos.filter((x) => x.rota === rota);
  /** Espera a condição sobre a tela ou sobre o servidor simulado. */
  const espera = async (condicao, prazo = 5000) => {
    const ate = Date.now() + prazo;
    for (;;) {
      if (await condicao()) return true;
      if (Date.now() > ate) return false;
      await new Promise((r) => setTimeout(r, 80));
    }
  };
  const temTexto = async (onde, trechos, nome) => {
    let t = '';
    const achou = await espera(async () => {
      t = await textoDe(onde).catch(() => '');
      return trechos.every((x) => t.includes(x));
    });
    ok(achou, `${nome}${achou ? '' : ` — faltou "${trechos.find((x) => !t.includes(x))}" em "${umaLinha(t, 400)}"`}`);
  };
  async function abrirGaveta(page) {
    await botao(page, 'Cardápio de papel').click();
    await gaveta(page).waitFor();
    return gaveta(page);
  }
  async function baixar(page, g, rotulo) {
    const desce = page.waitForEvent('download', { timeout: 8000 });
    await botao(g, rotulo).click();
    return (await desce).suggestedFilename();
  }
  const hoje = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const iguais = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // ══ 1. Em cada largura ══════════════════════════════════════════════════════════════════════════════════════════════
  for (const w of larguras) {
    const { page, S, fim } = await abrir(w);
    await faixas(page).nth(1).waitFor();
    ok(pedidos(S, 'GET /cardapio-papel').length <= 2, `${w}: a faixa espera a lista parar antes de ler (${pedidos(S, 'GET /cardapio-papel').length} leitura(s))`);
    await temTexto(
      faixas(page).first(),
      ['O cardápio da mesa está com 12 preços antigos e 1 item que saiu do cardápio.', 'A folha saiu em 12/12/2026.', 'R$ 20,00 → R$ 22,00', 'R$ 3,00 e R$ 4,00 → R$ 3,50 e R$ 4,50', 'e mais 7 preços', 'Saiu do cardápio: Torta de limão.', 'Pão na chapa e mais 2.'],
      `${w}: a faixa do cardápio da mesa`,
    );
    await temTexto(faixas(page).nth(1), ['A lista de preços da porta (Lanches artesanais no pão de batata e Bebidas) está com 1 preço antigo.', 'A folha saiu em 30/11/2026.'], `${w}: a faixa da lista da porta`);
    let m = [...(await medir(page)), ...(await esmagados(page, 'main [role="status"]'))];
    ok(!m.length, `${w}: a faixa sem nada para o lado nem esmagado (${m.join('; ')})`);
    if ([320, 768, 1440].includes(w)) await faixas(page).first().screenshot({ path: foto(`${w}-faixa.png`) });

    const g = await abrirGaveta(page);
    await temTexto(
      g,
      [
        'Última folha: cardápio da mesa, 12/12/2026 às 15:10, por Ana.',
        'Lista de preços da porta',
        'Pausados agora no Regem: Milk-shake de morango com calda da casa, Batata rústica, Onion rings, Suco de uva integral, Água com gás e mais 2.',
        'Sem preço no balcão, não entra na folha: Monte o seu lanche.',
        'O preço da folha é o do balcão.',
        'Os alérgenos e avisos',
      ],
      `${w}: a gaveta`,
    );
    m = [...(await medir(page)), ...(await esmagados(page, '[role="dialog"]'))];
    ok(!m.length, `${w}: a gaveta sem nada para o lado nem esmagado (${m.join('; ')})`);
    const fundo = await g.evaluate((e) => {
      const r = e.closest('.fixed').getBoundingClientRect();
      return { topo: r.top, sobra: Math.round(innerHeight - r.bottom) };
    });
    ok(fundo.topo === 0 && fundo.sobra === 0, `${w}: o fundo da gaveta cobre a tela inteira (${JSON.stringify(fundo)})`);
    ok((await botao(g, 'Baixar o PDF').isVisible()) && (await botao(g, 'Baixar o PDF').isEnabled()), `${w}: "Baixar o PDF" à vista`);
    if ([320, 375, 1440].includes(w)) await page.screenshot({ path: foto(`${w}-gaveta.png`) });

    await botao(g, 'Grande, uma coluna').click();
    await botao(g, 'Bebidas').click();
    ok((await baixar(page, g, 'Baixar o PDF')) === `cardapio-de-papel-${hoje()}.pdf`, `${w}: o arquivo desce com o nome da folha e o dia da loja`);
    const pedido = pedidos(S, 'POST /cardapio-papel/folha').at(-1)?.corpo;
    ok(iguais(pedido, { ...DA_MESA, letra: 'grande', categorias: ['c1', 'c3', 'outros'] }), `${w}: o pedido da folha (${JSON.stringify(pedido)})`);
    await page.waitForSelector('text=Folha pronta. Confira e imprima.');
    ok(await espera(async () => (await faixas(page).count()) === 1), `${w}: depois de baixar, a faixa do cardápio da mesa some e a da porta fica`);
    ok((await botao(g, 'Grande, uma coluna').getAttribute('aria-pressed')) === 'true', `${w}: a releitura não desfaz o que a pessoa marcou`);
    await page.keyboard.press('Escape');
    ok(await espera(async () => (await gaveta(page).count()) === 0), `${w}: Esc fecha a gaveta`);
    await fim(`${w}`);
  }

  // ══ 2. As outras folhas e as opções ═════════════════════════════════════════════════════════════════════════════════
  {
    const { page, S, fim } = await abrir(1280, { mudar: (s) => (s.folhas = []) });
    const g = await abrirGaveta(page);
    await g.getByLabel('Lista de preços da porta').check({ force: true });
    let t = await textoDe(g);
    ok(!t.includes('A descrição') && !t.includes('Os alérgenos') && t.includes('Tamanho da letra'), `porta: só o nome e o preço, com o tamanho da letra (${umaLinha(t)})`);
    ok(t.includes('Água com gás.') && !t.includes('Cheddar'), 'porta: o adicional pausado não conta, a folha não leva adicional');
    ok((await baixar(page, g, 'Baixar o PDF')) === `lista-de-precos-${hoje()}.pdf`, 'porta: o nome do arquivo');
    ok(pedidos(S, 'POST /cardapio-papel/folha').at(-1).corpo.tipo === 'porta', 'porta: o pedido leva o tipo');

    await g.getByLabel('Texto para a gráfica de braile').check({ force: true });
    t = await textoDe(g);
    ok(!t.includes('Tamanho da letra') && t.includes('A descrição'), 'braile: sem tamanho de letra, com a descrição');
    await g.getByLabel('Pôr também os pausados').check({ force: true });
    await g.getByLabel('Os adicionais pagos').uncheck({ force: true });
    ok((await baixar(page, g, 'Baixar o texto')) === `cardapio-para-braile-${hoje()}.txt`, 'braile: desce um arquivo de texto');
    ok(iguais(pedidos(S, 'POST /cardapio-papel/folha').at(-1).corpo, { ...DA_MESA, tipo: 'braile', adicionais: false, pausados: true }), 'braile: o pedido leva os pausados e deixa os adicionais');
    await page.waitForSelector('text=Texto pronto. Confira e mande à gráfica.');

    await botao(g, 'Desmarcar todas').click();
    await temTexto(g, ['Marque ao menos uma categoria.'], 'nenhuma categoria: a tela pede uma');
    ok(await botao(g, 'Baixar o texto').isDisabled(), 'nenhuma categoria: não dá para baixar');
    await botao(g, 'Sobremesas').click();
    ok(await botao(g, 'Baixar o texto').isEnabled(), 'uma categoria marcada: volta a dar para baixar');
    await botao(g, 'Marcar todas').click();
    ok((await botao(g, 'Bebidas').getAttribute('aria-pressed')) === 'true', '"Marcar todas" marca as outras');
    await fim('as folhas');
  }

  // ══ 3. A faixa ══════════════════════════════════════════════════════════════════════════════════════════════════════
  {
    const { page, S, fim } = await abrir(1024);
    await faixas(page).nth(1).waitFor();
    ok((await baixar(page, faixas(page).nth(1), 'Baixar a folha nova')) === `lista-de-precos-${hoje()}.pdf`, 'faixa: "Baixar a folha nova" desce a folha daquela faixa');
    ok(iguais(pedidos(S, 'POST /cardapio-papel/folha').at(-1).corpo, DA_PORTA), 'faixa: com as mesmas opções da folha que saiu');
    ok(await espera(async () => (await faixas(page).count()) === 1), 'faixa: a que foi baixada some');
    await botao(faixas(page).first(), 'Não uso mais o papel').click();
    ok(await espera(async () => (await faixas(page).count()) === 0), 'faixa: "Não uso mais o papel" cala');
    ok(iguais(pedidos(S, 'POST /cardapio-papel/dispensar').map((x) => x.corpo), [{ ids: ['f1'] }]), 'faixa: um pedido só, com a folha dela');
    await botao(page, 'Opções').click();
    ok((await botao(page, 'Cardápio de papel').count()) === 0, 'o botão fica só na aba Produtos');
    await fim('a faixa');
  }

  // ══ 4. Os estados ═══════════════════════════════════════════════════════════════════════════════════════════════════
  for (const w of [375, 1280]) {
    {
      const { page, S, fim } = await abrir(w, { mudar: (s) => ((s.folhas = []), (s.cadastro.ultima = null), (s.cadastro.pausados = []), (s.cadastro.adicionaisPausados = []), (s.cadastro.semPreco = [])) });
      const g = await abrirGaveta(page);
      await temTexto(g, ['Nenhuma folha saiu ainda.'], `${w}: a primeira vez`);
      const t = await textoDe(g);
      ok(!t.includes('Pôr também os pausados') && !t.includes('Sem preço no balcão'), `${w}: sem pausado nem produto sem preço, nenhum aviso`);
      ok((await faixas(page).count()) === 0, `${w}: sem folha velha, nenhuma faixa`);
      S.recusa = 'Nenhum produto entrou na folha. Confira as categorias marcadas.';
      await botao(g, 'Bebidas').click();
      await botao(g, 'Baixar o PDF').click();
      await temTexto(g, ['A folha não saiu. Nenhum produto entrou na folha. Confira as categorias marcadas.'], `${w}: a recusa do servidor aparece no rodapé`);
      ok((await botao(g, 'Bebidas').getAttribute('aria-pressed')) === 'false', `${w}: a recusa mantém o que foi marcado`);
      const m = await medir(page);
      ok(!m.length, `${w}: a recusa sem nada para o lado (${m.join('; ')})`);
      await page.screenshot({ path: foto(`${w}-recusa.png`) });
      await fim(`${w} primeira vez`);
    }
    {
      const { page, S, fim } = await abrir(w, { mudar: (s) => ((s.lerOpcoes = 503), (s.lerSituacao = 503)) });
      const g = await abrirGaveta(page);
      await temTexto(g, ['Não deu para ler o cardápio agora. O Regem não respondeu. Tente de novo em instantes.'], `${w}: a leitura que falha diz o motivo`);
      ok(await botao(g, 'Baixar o PDF').isDisabled(), `${w}: sem o cardápio lido, não dá para baixar`);
      ok((await faixas(page).count()) === 0, `${w}: a faixa fica quieta quando a leitura dela falha`);
      S.lerOpcoes = 200;
      await botao(g, 'Tentar de novo').click();
      await temTexto(g, ['O que imprimir', 'Categorias'], `${w}: "Tentar de novo" lê e abre as opções`);
      await fim(`${w} leitura que falha`);
    }
    {
      const { page, fim } = await abrir(w, { mudar: (s) => ((s.folhas = []), (s.cadastro.categorias = [])) });
      const g = await abrirGaveta(page);
      await temTexto(g, ['Nada para imprimir. Nenhum produto com preço está à venda no balcão.', '"Ativo no balcão (PDV)"'], `${w}: sem produto no balcão`);
      ok(await botao(g, 'Baixar o PDF').isDisabled(), `${w}: sem produto, não dá para baixar`);
      await page.screenshot({ path: foto(`${w}-vazio.png`) });
      await fim(`${w} vazio`);
    }
  }
  for (const [cat, pode] of [['presidente', true], ['supervisao', true], ['execucao', false]]) {
    const { page, S, fim } = await abrir(1280, { cat });
    if (pode) await faixas(page).first().waitFor();
    else await new Promise((r) => setTimeout(r, 1200));
    ok((await botao(page, 'Cardápio de papel').count()) === (pode ? 1 : 0), `${cat}: ${pode ? 'tem' : 'não tem'} o botão`);
    ok(pedidos(S, 'GET /cardapio-papel').length > 0 === pode, `${cat}: ${pode ? 'lê' : 'não lê'} a situação das folhas`);
    await fim(cat);
  }
}
