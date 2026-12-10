// Roteiro de tela — "Marcar os que batem pelo código" (protótipo `mockups/regem-conferir-marcar-pelo-codigo.html`, pedido do dono
// em 03/12/2026): em Delivery › Gestão do catálogo, o aviso de Produtos e preços, a situação "Sem a marca" na conferência, a
// faixa com "Marcar os N que batem pelo código", a ação na linha e o diálogo em massa. A API simulada.
//  • Em cada largura: nada rola para o lado — com o aviso, com a faixa e com o diálogo aberto; o diálogo e o botão à vista.
//  • O aviso leva à conferência do app dele; a faixa conta todos e o botão só os ativos; o diálogo dá as contas, o esgotado
//    e os de fora.
//  • Confirmar manda UM pedido com as chaves dos ativos; a lista relê e a faixa some.
//  • A ação na linha marca só aquela linha e a frase diz o que o servidor fez.
//  • Sem "Ver valores em R$": nenhum botão de marcar, e a faixa diz por quê.
import { responder, tokenFalso } from './comum.mjs';

const TOKEN_PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', perm: { delivery: true } });
const TOKEN_SUPERVISAO = tokenFalso({ cat: 'supervisao', perfil: 'supervisao', perm: { delivery: true } });
const LIDO = '2026-12-03T17:02:00.000Z';

const linha = (o) => ({ tipo: 'item', grupos: ['Combos'], promoDe: null, pausado: false, ligaPeloId: false, motivo: null, outros: [], ...o });
const novosDados = () => ({
  itens: [
    linha({ chave: 'pdv:2051', nome: 'TRIO 07 · Smash duplo com um nome comprido para conferir a quebra', pdv: '2051', precos: [39.9], situacao: 'semMarca', regem: { id: 'p1', nome: 'Trio 07 smash duplo', preco: null, ativo: true } }),
    linha({ chave: 'pdv:3002', nome: 'Batata rústica G', pdv: '3002', grupos: ['Acompanhamentos'], precos: [24.9], pausado: true, situacao: 'semMarca', regem: { id: 'p2', nome: 'Batata rústica G', preco: null, ativo: true } }),
    linha({ chave: 'pdv:3005', nome: 'Onion rings', pdv: '3005', grupos: ['Acompanhamentos'], precos: [19.9], situacao: 'semMarca', regem: { id: 'p3', nome: 'Onion rings', preco: null, ativo: true, esgotado: true } }),
    linha({ chave: 'pdv:5001', nome: 'Combo kids', pdv: '5001', precos: [29.9], situacao: 'semMarca', motivo: 'inativoNoRegem', regem: { id: 'p4', nome: 'Combo kids', preco: null, ativo: false } }),
    linha({ chave: 'pdv:6010', nome: 'Água sem gás 500 ml', pdv: '6010', grupos: ['Bebidas'], precos: [5], situacao: 'igual', regem: { id: 'p5', nome: 'Água sem gás 500 ml', preco: 5, ativo: true } }),
  ],
});
const produto = (id, nome, codigo) => ({
  id, nome, codigo, categoriaId: 'c1', tipo: 'simples', precoVenda: '29.00', precoIfood: null, preco99: null, noIfood: false, na99: false,
  canaisPausados: [], disponivelBalcao: true, disponivelCardapio: true, ativo: true,
});
const PRODUTOS = [produto('p1', 'Trio 07 smash duplo', '2051'), produto('p2', 'Batata rústica G', '3002'), produto('p3', 'Onion rings', '3005')];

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
    for (const el of document.querySelectorAll('[role="dialog"], [role="status"]')) {
      const r = el.getBoundingClientRect();
      if (r.width && (r.right > innerWidth + 1 || r.left < -1)) achados.push(`${el.getAttribute('role')} fora da janela ${Math.round(r.left)}..${Math.round(r.right)}`);
    }
    return achados;
  });

export default async function roteiroConferirMarcar({ nav, base, ok, foto, larguras }) {
  async function abrir(w, { token = TOKEN_PRESIDENTE } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    const page = await ctx.newPage();
    const erros = [];
    const S = { d: novosDados(), pedidos: [] };
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const pendentes = () => S.d.itens.filter((l) => !['igual', 'ignorada'].includes(l.situacao)).length;
      if (p === '/catalogo/conferencia/marcar-pelo-codigo' && req.method() === 'POST') {
        const { canal, chaves } = JSON.parse(req.postData() || '{}');
        S.pedidos.push({ canal, chaves });
        const marcados = [];
        for (const l of S.d.itens.filter((x) => chaves.includes(x.chave))) {
          marcados.push({ chave: l.chave, regemId: l.regem.id, nome: l.regem.nome, preco: { de: null, para: l.precos[0] }, pausado: { de: false, para: l.pausado } });
          l.situacao = 'igual';
          l.regem = { ...l.regem, preco: l.precos[0] };
        }
        return responder(route, { feitos: marcados.length, recusas: [], marcados });
      }
      if (p === '/catalogo/conferencia/sem-marca')
        return responder(route, { canais: { ifood: { semMarca: S.d.itens.filter((l) => l.situacao === 'semMarca' && l.regem.ativo).length, lidoEm: LIDO }, '99food': null } });
      if (p === '/catalogo/conferencia/ligada') return responder(route, { ligada: true });
      if (p === '/catalogo/conferencia/fotos') return responder(route, { message: 'sem fotos' }, 404);
      if (p === '/catalogo/conferencia')
        return responder(route, {
          loja: { id: 'u1', nome: 'Centro' }, canal: u.searchParams.get('canal') ?? 'ifood', estado: 'ok', motivo: null, lendoAgora: false, lidoEm: LIDO, erro: null, erroEm: null,
          canais: { ifood: { ligado: true, motivo: null, pendentes: pendentes() }, '99food': { ligado: true, motivo: null, pendentes: 0 } },
          itens: S.d.itens, opcoes: [],
        });
      if (p === '/produtos') return responder(route, PRODUTOS);
      if (p === '/produtos/categorias') return responder(route, [{ id: 'c1', nome: 'Combos', ordem: 0 }]);
      if (p === '/produtos/ifood-pelo-orzuni' || p === '/produtos/precos-na-99') return responder(route, { ligado: true });
      // O totem e a TV (TT-1) desligados nesta loja: sem as colunas deles (o roteiro deles é o `catalogo-totem-tv`).
      if (p === '/integracoes/publicar/canais') return responder(route, { totem: false, tv: false, semConexao: false });
      if (['/fichas', '/estoque/itens', '/setores', '/equipamento', '/delivery/integracoes'].includes(p)) return responder(route, []);
      return responder(route, {});
    });
    await page.goto(base + '/catalogo');
    await page.waitForSelector('text=Produtos e preços', { timeout: 20000 });
    return { ctx, page, erros, S };
  }
  const aviso = (page) => page.getByRole('status').filter({ hasText: 'pelo código PDV, mas sem a marca' });
  // "1 item do iFood bate…" × "4 itens do iFood batem…".
  const faixa = (page) => page.getByRole('status').filter({ hasText: /batem? pelo código PDV com/ });
  const irParaConferencia = async (page) => {
    await aviso(page).getByRole('button', { name: 'Resolver em "Conferir com os apps"' }).click();
    await page.waitForSelector('text=Cardápio do iFood × Regem', { timeout: 15000 });
  };

  for (const w of larguras) {
    const { ctx, page, erros } = await abrir(w);
    await aviso(page).waitFor({ timeout: 15000 });
    const tAviso = (await aviso(page).innerText()).replace(/\s+/g, ' ');
    ok(tAviso.includes('3 produtos estão no iFood pelo código PDV, mas sem a marca "Está no iFood".'), `${w}: o aviso de Produtos e preços conta os ativos (${tAviso.slice(0, 90)})`);
    let m = await medir(page);
    ok(!m.length, `${w}: Produtos e preços com o aviso, nada fora (${m.join('; ')})`);

    await irParaConferencia(page);
    await faixa(page).waitFor();
    const tFaixa = (await faixa(page).innerText()).replace(/\s+/g, ' ');
    ok(tFaixa.includes('4 itens do iFood batem pelo código PDV com produtos do Regem sem a marca "Está no iFood".'), `${w}: a faixa conta todos (${tFaixa.slice(0, 90)})`);
    ok(tFaixa.includes('1 fica de fora: inativo no Regem.'), `${w}: a faixa diz quem fica de fora`);
    const botao = faixa(page).getByRole('button', { name: 'Marcar os 3 que batem pelo código' });
    ok(await botao.isVisible(), `${w}: o botão leva só os ativos e está à vista`);
    ok((await page.getByRole('button', { name: /^Marcar "Está no iFood": Combo kids/ }).count()) === 0, `${w}: o inativo não tem "Marcar" na linha`);
    // Sem a marca, o preço do app no Regem não vai ao app: nenhum lápis nessas linhas (só na "Iguais").
    ok((await page.getByRole('button', { name: /^Mudar o preço no iFood de (Batata rústica G|Onion rings|Trio 07 smash)/ }).count()) === 0, `${w}: sem lápis de preço nas linhas "Sem a marca"`);
    ok((await page.getByRole('button', { name: /^Mudar o preço no iFood de Água sem gás/ }).count()) === 1, `${w}: a linha "Iguais" mantém o lápis`);
    m = await medir(page);
    ok(!m.length, `${w}: a conferência com a faixa, nada fora (${m.join('; ')})`);
    if ([320, 375, 1024, 1440].includes(w)) await page.screenshot({ path: foto(`conferir-marcar-faixa-${w}.png`) });

    await botao.click();
    const dialogo = page.getByRole('dialog');
    await dialogo.waitFor();
    const t = (await dialogo.innerText()).replace(/\s+/g, ' ');
    ok(t.includes('Marcar 3 produtos "Está no iFood"') && t.includes('Nada muda no iFood.'), `${w}: o diálogo diz o que faz (${t.slice(0, 100)})`);
    ok(t.includes('ganham o preço do iFood (estava em branco no Regem)') && t.includes('fica pausado no iFood, como lá'), `${w}: as contas do diálogo`);
    ok(t.includes('1 está esgotado pelo estoque no Regem e no ar no iFood: "Onion rings"'), `${w}: o aviso do esgotado`);
    ok(t.includes('1 fica de fora: "Combo kids" (inativo no Regem)'), `${w}: os de fora no diálogo`);
    ok(await dialogo.getByRole('button', { name: 'Marcar os 3' }).isVisible(), `${w}: "Marcar os 3" à vista`);
    m = await medir(page);
    ok(!m.length, `${w}: com o diálogo aberto, nada fora (${m.join('; ')})`);
    if ([320, 375, 1024, 1440].includes(w)) await page.screenshot({ path: foto(`conferir-marcar-dialogo-${w}.png`) });
    ok(!erros.length, `${w}: sem erro na página (${erros.join('; ')})`);
    await ctx.close();
  }

  // O fluxo inteiro: um pedido só com as chaves dos ativos; a lista relê e a faixa some.
  {
    const { ctx, page, S } = await abrir(1280);
    await aviso(page).waitFor({ timeout: 15000 });
    await irParaConferencia(page);
    await faixa(page).getByRole('button', { name: 'Marcar os 3 que batem pelo código' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Marcar os 3' }).click();
    await page.waitForSelector('text=3 produtos marcados "Está no iFood". Nada mudou no iFood.');
    ok(S.pedidos.length === 1 && S.pedidos[0].canal === 'ifood', `um pedido só, ao iFood (${S.pedidos.length})`);
    ok(JSON.stringify([...S.pedidos[0].chaves].sort()) === JSON.stringify(['pdv:2051', 'pdv:3002', 'pdv:3005']), `as chaves dos ativos, sem o inativo (${S.pedidos[0].chaves.join(', ')})`);
    await page.waitForFunction(() => !document.body.innerText.includes('Marcar os 3 que batem pelo código'));
    ok((await faixa(page).count()) === 1, 'a faixa fica só para o inativo');
    ok(((await faixa(page).innerText()) ?? '').includes('Ele está inativo no Regem: ative o produto antes de marcar.'), 'a faixa diz o que falta ao inativo');
    ok((await faixa(page).getByRole('button').count()) === 0, 'sem botão quando só sobra o inativo');
    await ctx.close();
  }

  // A ação na linha: só aquela linha, e a frase diz o que o servidor fez.
  {
    const { ctx, page, S } = await abrir(375);
    await aviso(page).waitFor({ timeout: 15000 });
    await irParaConferencia(page);
    await page.getByRole('button', { name: 'Marcar "Está no iFood": Batata rústica G' }).click();
    await page.waitForSelector('text="Batata rústica G" marcado "Está no iFood" com o preço de lá');
    ok(S.pedidos.length === 1 && S.pedidos[0].chaves.length === 1 && S.pedidos[0].chaves[0] === 'pdv:3002', 'a linha manda só a chave dela');
    ok((await page.locator('text=pausado no iFood, como lá. Nada mudou no iFood.').count()) >= 1, 'a frase diz a pausa copiada');
    const m = await medir(page);
    ok(!m.length, `depois de marcar a linha, em 375: nada fora (${m.join('; ')})`);
    await ctx.close();
  }

  // Sem "Ver valores em R$": nenhum botão de marcar, e a faixa diz por quê.
  {
    const { ctx, page } = await abrir(768, { token: TOKEN_SUPERVISAO });
    await aviso(page).waitFor({ timeout: 15000 });
    await irParaConferencia(page);
    const tFaixa = (await faixa(page).innerText()).replace(/\s+/g, ' ');
    ok(tFaixa.includes('pede "Ver valores em R$"'), `sem valores: a faixa explica (${tFaixa.slice(-110)})`);
    ok((await page.getByRole('button', { name: /^Marcar/ }).count()) === 0, 'sem valores: nenhum botão de marcar');
    await ctx.close();
  }
}
