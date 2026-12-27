// Roteiro de tela — o totem (GoGeM) e a TV (RegeMBoard) na Gestão do catálogo (protótipo aprovado em 10/12/2026,
// `mockups/regem-catalogo-totem-tv.html`, TT-1 a TT-10). A API simulada.
//  • Em cada largura, com o iFood, a 99, o totem e a TV ligados (a lista mais larga): nada rola para o lado nem sai da
//    janela; as duas colunas novas, o preço do totem só leitura, o "sem código PDV", o esgotado do estoque e o chip da TV.
//  • Pausar no totem grava o canal `gogem` e publica no totem na hora (um POST com o produto); a célula diz "Publicado".
//  • A publicação que falha fica "Guardado no Regem" com "Tentar de novo" e a faixa do topo; tentar de novo publica.
//  • A TV: "À venda na TV" → "Esgotado na TV" grava o canal `regemboard`, sem publicar no totem.
//  • "Pausar em todos" leva o totem e a TV, e o "Desfazer" volta só o que o clique mudou.
//  • A leitura do totem e da TV que falha diz que não leu (sem as colunas); desligados, a frase de quem liga.
//  • "Também aparece em" (mig 610): o produto da categoria de nome comprido também em Lanches leva a marca "também
//    aqui · principal: …" na linha de Lanches, e a marca quebra a linha em cada largura (revisão 8).
//  • TT-11: o produto no ar que o totem mostra como esgotado (a etapa pede mais opções do que há à venda) leva o selo e o
//    motivo em cada largura; pausado no totem, ou sem a lista na resposta, nada disso aparece.
import { responder, tokenFalso } from './comum.mjs';

const CATEGORIA_COMPRIDA = 'Sobremesas geladas da casa com um nome bem comprido para conferir a quebra da marca';

// O título da coluna, exato: sem o `exact`, o Playwright ignora maiúsculas e acha "totem (GoGeM)" dentro da faixa.
const colunaDoTotem = (page) => page.getByText('Totem (GoGeM)', { exact: true });
const TOKEN_PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', perm: { delivery: true } });

const produto = (o) => ({
  categoriaId: 'c1', tipo: 'simples', precoVenda: '29.00', precoIfood: null, preco99: null, noIfood: false, na99: false,
  canaisPausados: [], disponivelBalcao: true, disponivelCardapio: true, ativo: true, pausadoEstoque: false, ...o,
});
// O que o servidor devolve com o totem ligado: a etapa que ninguém completa, pelo id do produto (TT-11).
const NAO_FECHAM = { p1: { etapa: 'Pegue os seus quatro sanduíches da promoção de fim de ano', pede: 4, tem: 3 } };
const novosProdutos = () => [
  produto({ id: 'p1', nome: 'X-Bacon', codigo: '2051', precoVenda: '39.90', noIfood: true, precoIfood: '45.00', na99: true, preco99: '44.00' }),
  produto({ id: 'p2', nome: 'Batata rústica G', codigo: '3002', precoVenda: '24.90', pausadoEstoque: true }),
  produto({ id: 'p3', nome: 'Suco de laranja natural de 500 ml com um nome comprido para conferir a quebra', codigo: '', precoVenda: '12.00', categoriaId: 'c2' }),
  // O mesmo produto em duas categorias: a principal (c3, de nome comprido) e "Também aparece em" Lanches.
  produto({ id: 'p4', nome: 'Milk-shake', codigo: 'MS1', precoVenda: '18.00', categoriaId: 'c3', categoriasExtras: ['c1'] }),
  // A cópia que o "Juntar ao original" inativou (mig 610), sem a marca de app nenhum: fica fora da lista (só a frase diz).
  produto({ id: 'p5', nome: 'Milk-shake (cópia)', codigo: null, precoVenda: '18.00', categoriaId: 'c2', ativo: false, disponivelBalcao: false, disponivelCardapio: false }),
];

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
    // Texto que vaza da janela (palavra comprida com a caixa cabendo — V45): só o da tela, dos diálogos e dos avisos.
    // O menu lateral do estreito fica fechado FORA da janela de propósito (deslocado à esquerda) e não conta.
    for (const el of document.querySelectorAll('main *, [role="dialog"] *, [role="status"], [role="status"] *, [role="alert"], [role="alert"] *')) {
      if (!el.getClientRects().length || el.childElementCount !== 0 || !(el.textContent ?? '').trim()) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 2 && (r.right > innerWidth + 1 || r.left < -1))
        achados.push(`fora da janela: "${(el.textContent ?? '').trim().slice(0, 30)}" ${Math.round(r.left)}..${Math.round(r.right)}`);
      // Texto esmagado: caixa estreita com muitas linhas (sem barra não é legível — V45).
      const lh = parseFloat(getComputedStyle(el).lineHeight) || 20;
      if (r.width > 0 && r.width < 60 && r.height > lh * 3.2 && (el.textContent ?? '').trim().length > 12)
        achados.push(`esmagado ${el.tagName.toLowerCase()} ${Math.round(r.width)}px: ${(el.textContent ?? '').trim().slice(0, 24)}`);
    }
    return achados;
  });

export default async function roteiroCatalogoTotemTv({ nav, base, ok, foto, larguras }) {
  async function abrir(w, { canais = { totem: true, tv: true, semConexao: false, naoFecham: NAO_FECHAM }, canaisFalha = false } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), TOKEN_PRESIDENTE);
    const page = await ctx.newPage();
    const erros = [];
    const S = { produtos: novosProdutos(), pausas: [], publicacoes: [], canais, canaisFalha, totemFalha: false };
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const pausa = p.match(/^\/produtos\/([^/]+)\/pausa-canal$/);
      if (pausa && req.method() === 'PUT') {
        const { canal, pausado } = JSON.parse(req.postData() || '{}');
        const x = S.produtos.find((y) => y.id === pausa[1]);
        S.pausas.push({ id: pausa[1], canal, pausado });
        let mudou = false;
        if (canal === 'regem') {
          mudou = x.disponivelBalcao === pausado || x.disponivelCardapio === pausado;
          x.disponivelBalcao = !pausado;
          x.disponivelCardapio = !pausado;
        } else {
          const tem = x.canaisPausados.includes(canal);
          mudou = tem !== pausado;
          x.canaisPausados = pausado ? [...new Set([...x.canaisPausados, canal])] : x.canaisPausados.filter((k) => k !== canal);
        }
        return responder(route, { canal, pausado, mudou, disponivelBalcao: x.disponivelBalcao, disponivelCardapio: x.disponivelCardapio, canaisPausados: x.canaisPausados });
      }
      if (p === '/integracoes/publicar/totem' && req.method() === 'POST') {
        S.publicacoes.push(JSON.parse(req.postData() || '{}'));
        if (S.totemFalha) return responder(route, { message: 'O GoGeM não respondeu agora.' }, 503);
        return responder(route, { publicado: true, frase: 'Publicado no totem.', semConexao: false });
      }
      if (p === '/integracoes/publicar/canais') return S.canaisFalha ? responder(route, { message: 'Serviço indisponível' }, 503) : responder(route, S.canais);
      if (p === '/produtos') return responder(route, S.produtos);
      if (p === '/produtos/categorias')
        return responder(route, [{ id: 'c1', nome: 'Lanches', ordem: 0 }, { id: 'c2', nome: 'Bebidas', ordem: 1 }, { id: 'c3', nome: CATEGORIA_COMPRIDA, ordem: 2 }]);
      if (p === '/produtos/ifood-pelo-orzuni' || p === '/produtos/precos-na-99') return responder(route, { ligado: true });
      if (p === '/catalogo/conferencia/ligada') return responder(route, { ligada: false });
      if (p.startsWith('/catalogo/conferencia')) return responder(route, { message: 'sem conferência' }, 404);
      if (['/fichas', '/estoque/itens', '/setores', '/equipamento', '/delivery/integracoes'].includes(p)) return responder(route, []);
      return responder(route, {});
    });
    await page.goto(base + '/catalogo');
    await page.waitForSelector('text=Produtos e preços', { timeout: 20000 });
    return { ctx, page, erros, S };
  }
  const texto = async (page) => (await page.locator('main').innerText()).replace(/\s+/g, ' ');

  // ── Em cada largura: as colunas novas e nada para o lado ──
  for (const w of larguras) {
    const { ctx, page, erros } = await abrir(w);
    await colunaDoTotem(page).first().waitFor({ timeout: 15000 });
    const t = await texto(page);
    // O cabeçalho da tabela (largo) sai em maiúsculas pelo CSS: a conferência ignora a caixa.
    ok(t.toLowerCase().includes('tv (regemboard)'), `${w}: a coluna da TV aparece com a ligação viva`);
    ok(t.includes('segue o preço de venda'), `${w}: o preço do totem é o de venda, sem lápis`);
    ok((await page.getByRole('button', { name: /^Mudar o preço .*totem/ }).count()) === 0, `${w}: nenhum lápis de preço no totem`);
    ok(t.includes('sem código PDV: não vai ao totem'), `${w}: o produto sem código não vai ao totem`);
    ok(t.includes('some do totem até repor') && t.includes('some da TV até repor'), `${w}: o esgotado do estoque nos dois, sem controle`);
    ok((await page.getByRole('button', { name: 'Esgotado na TV: X-Bacon' }).innerText()).includes('À venda na TV'), `${w}: o chip da TV diz "À venda na TV"`);
    ok(t.includes('nas TVs em que ele aparece'), `${w}: a nota da TV`);
    // TT-11: só o produto da lista, visível, com o motivo inteiro.
    const selo = page.getByText('Aparece esgotado', { exact: true });
    const motivo = page.getByText(`a etapa “${NAO_FECHAM.p1.etapa}” pede 4 opções diferentes e só 3 estão à venda. Acerte em Cadastros › Cardápio.`, { exact: true });
    ok((await selo.count()) === 1 && (await selo.isVisible()) && (await motivo.count()) === 1 && (await motivo.isVisible()), `${w}: o selo e o motivo do esgotado no totem (${await selo.count()}, ${await motivo.count()})`);
    ok((await page.getByRole('button', { name: 'Pausado no totem: Batata rústica G' }).count()) === 0, `${w}: o esgotado não tem o chip do totem`);
    // "Também aparece em": a marca com a principal de nome comprido, uma vez (só na linha de Lanches), visível.
    const marca = page.getByText(`também aqui · principal: ${CATEGORIA_COMPRIDA}`, { exact: true });
    ok((await marca.count()) === 1 && (await marca.isVisible()), `${w}: a marca "também aqui" do Milk-shake em Lanches (${await marca.count()})`);
    ok((await page.getByRole('button', { name: 'Pausar em todos: Milk-shake' }).count()) === 2, `${w}: o Milk-shake nas duas categorias dele`);
    // A cópia inativa: nenhuma linha, nenhum "No ar" nem "Pausar em todos"; a contagem é só do que vende e a frase diz onde ela está.
    ok((await page.getByRole('button', { name: /Milk-shake \(cópia\)/ }).count()) === 0, `${w}: a cópia inativa não tem ação de canal`);
    ok(!t.includes('Milk-shake (cópia)'), `${w}: a cópia inativa fora da lista`);
    ok(t.includes('1 produto inativo não aparece aqui: ele não está no balcão, no cardápio digital, no iFood nem na 99. Está em Cadastros › Cardápio, com o "Reativar".'), `${w}: a frase dos inativos`);
    ok((await page.getByRole('button', { name: 'Produtos · 4' }).count()) === 1, `${w}: a contagem só do que vende`);
    const m = await medir(page);
    ok(!m.length, `${w}: com as cinco colunas de canal, nada fora (${m.join('; ')})`);
    if ([320, 375, 768, 1024, 1440, 1920].includes(w)) await page.screenshot({ path: foto(`${w}.png`), fullPage: true });
    // A página inteira não rola o Shell (V45): no estreito, a foto de CADA cartão depois de rolar até ele.
    if ([320, 375, 768].includes(w)) {
      const cartoes = page.locator('main li').filter({ has: page.getByRole('button', { name: /^Pausar em todos:/ }) });
      const n = await cartoes.count();
      // Em 768 a lista pode já ser a tabela (decide o espaço da peça); no celular, sempre cartão.
      // Os quatro produtos, o Milk-shake nas duas categorias dele: cinco cartões.
      if (n || w < 700) ok(n === 5, `${w}: os quatro produtos em cartão, o Milk-shake nas duas categorias (${n})`);
      for (let i = 0; i < n; i++) {
        await cartoes.nth(i).scrollIntoViewIfNeeded();
        await cartoes.nth(i).screenshot({ path: foto(`${w}-cartao-${i + 1}.png`) });
      }
    }
    ok(!erros.length, `${w}: sem erro na página (${erros.join('; ')})`);
    await ctx.close();
  }

  // ── Pausar no totem: grava `gogem` e publica na hora; a falha fica guardada com "Tentar de novo" ──
  for (const w of [1280, 375]) {
    const { ctx, page, S, erros } = await abrir(w);
    await page.getByRole('button', { name: 'Pausado no totem: X-Bacon' }).click();
    await page.getByText(/✓ Publicado no totem às \d\d:\d\d/).first().waitFor({ timeout: 10000 });
    ok(S.pausas.length === 1 && S.pausas[0].canal === 'gogem' && S.pausas[0].pausado === true, `${w}: a pausa vai pelo canal gogem (${JSON.stringify(S.pausas)})`);
    ok(S.publicacoes.length === 1 && JSON.stringify(S.publicacoes[0]) === JSON.stringify({ produtoIds: ['p1'] }), `${w}: publica só o produto (${JSON.stringify(S.publicacoes)})`);
    ok((await page.getByRole('button', { name: 'Pausado no totem: X-Bacon' }).getAttribute('aria-pressed')) === 'true', `${w}: o chip fica pausado`);
    ok((await page.getByText('Aparece esgotado', { exact: true }).count()) === 0, `${w}: pausado no totem, o aviso da etapa não aparece`);

    // A publicação falha: o Regem guardou; a célula e a faixa dizem, e "Tentar de novo" publica.
    S.totemFalha = true;
    await page.getByRole('button', { name: 'Pausado no totem: X-Bacon' }).click();
    await page.getByText('Não deu para publicar no totem agora.').waitFor({ timeout: 10000 });
    const t = await texto(page);
    ok(t.includes('Guardado no Regem, mas não deu para publicar agora') && t.includes('O totem pega na próxima leitura, em até 5 min.'), `${w}: a célula diz que ficou guardado (${t.match(/Guardado no Regem[^.]*\./)?.[0] ?? '—'})`);
    let m = await medir(page);
    ok(!m.length, `${w}: com a falha e a faixa, nada fora (${m.join('; ')})`);
    if (w === 375) await page.screenshot({ path: foto(`guardado-${w}.png`), fullPage: true });
    S.totemFalha = false;
    await page.getByRole('button', { name: 'Tentar de novo de publicar X-Bacon no totem' }).click();
    await page.getByText(/✓ Publicado no totem às/).first().waitFor({ timeout: 10000 });
    await page.waitForFunction(() => !document.body.innerText.includes('Não deu para publicar no totem agora.'), null, { timeout: 10000 });
    ok(S.publicacoes.length === 3, `${w}: tentar de novo publica de novo (${S.publicacoes.length})`);
    ok(S.pausas.length === 2, `${w}: tentar de novo não grava a pausa outra vez (${S.pausas.length})`);

    // A TV: grava `regemboard`, sem publicar no totem.
    await page.getByRole('button', { name: 'Esgotado na TV: X-Bacon' }).click();
    await page.getByText(/✓ Gravado às \d\d:\d\d: a TV recebe o aviso em instantes/).first().waitFor({ timeout: 10000 });
    ok(S.pausas.at(-1).canal === 'regemboard' && S.pausas.at(-1).pausado === true, `${w}: a TV pelo canal regemboard`);
    ok(S.publicacoes.length === 3, `${w}: a TV não publica no totem`);
    ok((await page.getByRole('button', { name: 'Esgotado na TV: X-Bacon' }).innerText()).includes('Esgotado na TV'), `${w}: o chip diz "Esgotado na TV"`);
    m = await medir(page);
    ok(!m.length, `${w}: depois das ações, nada fora (${m.join('; ')})`);
    ok(!erros.length, `${w}: sem erro na página (${erros.join('; ')})`);
    await ctx.close();
  }

  // ── "Pausar em todos" leva o totem e a TV; o "Desfazer" volta só o que o clique mudou ──
  {
    const { ctx, page, S } = await abrir(1280);
    await page.getByRole('button', { name: 'Pausar em todos: X-Bacon' }).click();
    const toast = page.getByText('"X-Bacon" pausado no Regem, no iFood, na 99, no totem e na TV.');
    await toast.waitFor({ timeout: 10000 });
    const canais = S.pausas.map((x) => x.canal).sort();
    ok(JSON.stringify(canais) === JSON.stringify(['99food', 'gogem', 'ifood', 'regem', 'regemboard']), `"em todos" com os cinco canais (${canais.join(', ')})`);
    ok(S.publicacoes.length === 1, `"em todos" publica no totem uma vez (${S.publicacoes.length})`);
    await page.getByRole('button', { name: 'Desfazer' }).click();
    await page.getByText('"X-Bacon": desfeito no Regem, no iFood, na 99, no totem e na TV.').waitFor({ timeout: 10000 });
    const volta = S.pausas.slice(5);
    ok(volta.length === 5 && volta.every((x) => x.pausado === false), `o "Desfazer" reativa os cinco (${JSON.stringify(volta)})`);
    ok((await page.getByRole('button', { name: 'Pausar em todos: X-Bacon' }).count()) === 1, 'depois de desfazer, o botão volta a "Pausar em todos"');
    await ctx.close();
  }

  // ── As situações novas ──
  {
    // A resposta sem a lista (servidor antigo, ou a conta que falhou): as colunas seguem, sem o aviso da etapa.
    const { ctx, page } = await abrir(1024, { canais: { totem: true, tv: true, semConexao: false } });
    await colunaDoTotem(page).first().waitFor({ timeout: 15000 });
    ok((await page.getByText('Aparece esgotado', { exact: true }).count()) === 0, 'sem a lista na resposta, nenhum aviso de etapa');
    ok((await page.getByRole('button', { name: /Pausados no totem/ }).count()) === 1, 'a situação "Pausados no totem"');
    ok((await page.getByRole('button', { name: /Esgotados na TV/ }).count()) === 1, 'a situação "Esgotados na TV"');
    await ctx.close();
  }

  // ── A leitura que falha: diz que não leu, sem as colunas e sem "em todos" calado ──
  {
    const { ctx, page, S } = await abrir(375, { canaisFalha: true });
    const faixa = page.getByRole('alert').filter({ hasText: 'Não deu para conferir agora a ligação do totem (GoGeM) e da TV (RegeMBoard)' });
    await faixa.waitFor({ timeout: 15000 });
    ok((await colunaDoTotem(page).count()) === 0, 'sem a leitura, sem a coluna do totem');
    await page.getByRole('button', { name: 'Pausar em todos: X-Bacon' }).click();
    await page.getByText('"X-Bacon": não deu para conferir agora o totem e a TV — nada foi mudado.', { exact: false }).waitFor({ timeout: 10000 });
    ok(S.pausas.length === 0, `"em todos" sem a leitura não pausa nada (${S.pausas.length})`);
    const m = await medir(page);
    ok(!m.length, `375 com a faixa de leitura, nada fora (${m.join('; ')})`);
    // "Tentar de novo" lê de novo e as colunas aparecem.
    S.canaisFalha = false;
    await faixa.getByRole('button', { name: 'Tentar de novo' }).click();
    await colunaDoTotem(page).first().waitFor({ timeout: 10000 });
    ok((await faixa.count()) === 0, 'a leitura que volta tira a faixa');
    await ctx.close();
  }

  // ── Desligados: sem as colunas, e a frase de quem liga ──
  {
    const { ctx, page } = await abrir(768, { canais: { totem: false, tv: false, semConexao: false } });
    await page.getByText('As colunas do totem (GoGeM) e da TV (RegeMBoard) aparecem quando a ligação de cada um está viva nesta loja').waitFor({ timeout: 15000 });
    ok((await page.getByText('Totem (GoGeM)', { exact: true }).count()) === 0, 'desligados: sem a coluna do totem');
    ok((await page.getByText('TV (RegeMBoard)', { exact: true }).count()) === 0, 'desligados: sem a coluna da TV');
    await ctx.close();
  }
}
