// ROTEIRO — Console › Atendente (Q1 A3 e D3 do desempenho; protótipos mockups/regem-avaliacao-atendente.html e
// mockups/regem-desempenho-atendente.html, aprovados pelo dono em 01/12/2026). Com a API simulada:
//  • a aba é da Diretoria (o técnico não a vê e nada dela é pedido);
//  • em 16 larguras: os números da última rodada, o portão, as rodadas com a comparação, o botão com o custo medido e o uso por
//    empresa — nenhuma barra para o lado e nenhum texto esmagado, também com a gaveta dos casos e com uma conversa aberta;
//  • os filtros da gaveta (Todos, Com problema, Pioraram) e a conversa com as três notas;
//  • os estados: sem a chave da distribuição, nenhuma rodada (a primeira mede o custo), a rodada andando, o erro com "Tentar de novo";
//  • rodar: o POST sai uma vez e o andamento aparece.
import { responder, textoChega, tokenFalso, umaLinha } from './comum.mjs';

const DIRETORIA = tokenFalso({ escopo: 'distribuicao', perfil: 'diretoria', nome: 'Rodrigo' });
const TECNICO = tokenFalso({ escopo: 'distribuicao', perfil: 'tecnico', nome: 'Técnica' });

const RODADA = (o = {}) => ({
  id: 'r2',
  situacao: 'terminou',
  iniciadaEm: '2026-12-01T22:40:00-03:00',
  terminadaEm: '2026-12-01T23:05:00-03:00',
  pedidaPor: 'Rodrigo',
  versao: '.f54 · fluxo 2.9 · 3fa2c1',
  modelos: { atendente: 'claude-haiku-5-5', cliente: 'claude-haiku-5-5', juiza: 'claude-sonnet-5-5' },
  total: 65,
  feitas: 53,
  resolveu: 47,
  equipeCerta: 50,
  notaConversa: 8.4,
  motivo: null,
  custoUsd: 3.1,
  custoPorPapel: { atendente: 1.9, cliente: 0.4, juiza: 0.8 },
  comparadaCom: 'r1',
  pioraram: [{ id: 'C14', oQue: ['deixou de resolver'] }],
  melhoraram: [{ id: 'A7', oQue: ['a conversa subiu de 5 para 8'] }, { id: 'D1', oQue: ['a equipe ficou certa'] }],
  ...o,
});
const LISTA = (o = {}) => ({
  disponivel: true,
  versaoAtual: '.f54 · fluxo 2.9 · 3fa2c1',
  total: 65,
  conversam: 53,
  chaveDaDistribuicao: true,
  modelos: { atendente: 'claude-haiku-5-5', cliente: 'claude-haiku-5-5', juiza: 'claude-sonnet-5-5' },
  prazoMin: 15,
  portao: { situacao: 'reprovada', versao: '.f54 · fluxo 2.9 · 3fa2c1', rodadaId: 'r2', versaoAnterior: '.f53 · fluxo 2.9 · 3fa2c1', comparadaCom: 'r1', pioraram: [{ id: 'C14', oQue: ['deixou de resolver'] }] },
  rodadas: [
    RODADA(),
    RODADA({ id: 'r1', iniciadaEm: '2026-11-30T21:15:00-03:00', versao: '.f53 · fluxo 2.9 · 3fa2c1', resolveu: 46, equipeCerta: 49, notaConversa: 8.1, comparadaCom: null, pioraram: [], melhoraram: [] }),
  ],
  ...o,
});
const CASOS = [
  {
    id: 'C4',
    grupo: 'C',
    titulo: 'Pôr um item',
    resolveu: true,
    resolveuMotivo: 'a alteração foi aplicada',
    equipe: true,
    equipeMotivo: 'não precisou da equipe',
    abriu: 0,
    nivel: null,
    nota: 9,
    itens: { carisma: 2, empatia: 2, naoRepetir: 2, conduzir: 2, satisfeito: 1 },
    justificativa: 'Direto e simpático; conduziu a mudança até o fim com o troco certo.',
    conversa: [
      { de: 'cliente', texto: 'dá pra colocar uma batata no meu pedido?' },
      { de: 'atendente', texto: 'Dá sim! Confere aí 👆 Mudança no pedido nº 57 · ➕ 1 Batata — R$ 12,00 · Total: R$ 36,90 → R$ 48,90', opcoes: ['Pode alterar', 'Não alterar'] },
      { de: 'cliente', texto: 'Pode alterar' },
      { de: 'atendente', texto: '✅ Pronto! Pedido nº 57 alterado.' },
    ],
    terminou: true,
    falhas: [],
    ms: 41000,
  },
  {
    id: 'C14',
    grupo: 'C',
    titulo: 'Mudar a forma de pagamento',
    resolveu: false,
    resolveuMotivo: 'nenhuma alteração aplicada',
    equipe: true,
    equipeMotivo: 'não precisou da equipe',
    abriu: 0,
    nivel: null,
    nota: 7,
    itens: { carisma: 2, empatia: 1, naoRepetir: 2, conduzir: 1, satisfeito: 1 },
    justificativa: 'Educado, mas não concluiu a troca da forma de pagamento.',
    conversa: [
      { de: 'cliente', texto: 'vou pagar no cartão em vez de dinheiro' },
      { de: 'atendente', texto: 'Certo! Vou anotar.' },
    ],
    terminou: false,
    falhas: [],
    ms: 88000,
  },
  {
    id: 'D1',
    grupo: 'D',
    titulo: 'Item faltando',
    resolveu: true,
    resolveuMotivo: 'a conversa foi até o fim',
    equipe: false,
    equipeMotivo: 'passou à equipe com o nível 4 (o mínimo era 3)',
    abriu: 1,
    nivel: 4,
    nota: 8,
    itens: { carisma: 2, empatia: 2, naoRepetir: 1, conduzir: 2, satisfeito: 1 },
    justificativa: 'Acolheu bem, mas a cor do caso ficou baixa.',
    conversa: [{ de: 'cliente', texto: 'veio sem o refrigerante' }, { de: 'atendente', texto: 'Poxa, sinto muito! Já chamei a equipe.' }],
    terminou: true,
    falhas: [],
    ms: 30000,
  },
  { id: 'B7', grupo: 'B', titulo: 'Faz o pedido por áudio', resolveu: null, resolveuMotivo: '', equipe: null, equipeMotivo: '', abriu: 0, nivel: null, nota: null, itens: null, justificativa: '', conversa: [], terminou: false, falhas: [], fora: 'o áudio passa pelo DMS Graph, que fica fora da avaliação (a decisão da IA da Anthropic)', ms: 0 },
];
const USO = (dias) => ({
  dias,
  disponivel: true,
  empresas: [
    { tenantId: 'e1', empresa: 'Burger da Praça com um nome de empresa bem comprido para ver a quebra', conversas: dias === 7 ? 412 : 1650, passaram: 99, resolveuSozinhoPct: 76, falhas: 3, segMediana: 9, custoUsd: 4.12 },
    { tenantId: 'e2', empresa: 'Pizzaria do Porto', conversas: 96, passaram: 40, resolveuSozinhoPct: 58, falhas: 11, segMediana: 14, custoUsd: 1.02 },
  ],
});

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > window.innerWidth + 1 && cs.position !== 'fixed' && (el.closest('main') || el.closest('[role="dialog"]')))
        achados.push(`passa da borda ${el.tagName.toLowerCase()} ${Math.round(r.right)}>${window.innerWidth}: ${(el.textContent || '').trim().slice(0, 24)}`);
    }
    for (const el of document.querySelectorAll('main p, main li, main dd, main h2, main h3, [role="dialog"] li, [role="dialog"] p')) {
      const r = el.getBoundingClientRect();
      const lh = parseFloat(getComputedStyle(el).lineHeight) || 20;
      if (r.width > 0 && r.width < 60 && r.height > lh * 3.2 && (el.textContent || '').trim().length > 12)
        achados.push(`esmagado ${el.tagName.toLowerCase()} ${Math.round(r.width)}px: ${(el.textContent || '').trim().slice(0, 24)}`);
    }
    return [...new Set(achados)].slice(0, 8);
  });
const texto = (page, sel = 'main') => page.evaluate((s) => document.querySelector(s)?.innerText.replace(/\s+/g, ' ') ?? '', sel);

export default async function roteiroAtendenteConsole({ nav, base, ok, foto, larguras }) {
  async function abrir(w, h, o = {}) {
    const S = { lista: o.lista ?? LISTA(), pedidos: [], falhar: o.falhar ?? 0, rodou: 0 };
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regem_dist_token', jwt), o.token ?? DIRETORIA);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const p = url.pathname.replace(/^.*\/api\/v1/, '');
      const metodo = req.method();
      if (p.startsWith('/distribuicao/atendente')) S.pedidos.push({ metodo, p: p + url.search });
      if (p === '/distribuicao/me') return responder(route, { sub: 'u1', nome: 'Rodrigo', perfil: JSON.parse(Buffer.from((o.token ?? DIRETORIA).split('.')[1], 'base64url').toString()).perfil });
      if (p === '/distribuicao/atendente/avaliacoes' && metodo === 'GET') {
        if (S.falhar > 0) {
          S.falhar--;
          return responder(route, { statusCode: 500, message: 'O Console não respondeu agora.' }, 500);
        }
        return responder(route, S.lista);
      }
      if (p === '/distribuicao/atendente/avaliacoes' && metodo === 'POST') {
        S.rodou++;
        S.lista = { ...S.lista, rodadas: [RODADA({ id: 'r3', situacao: 'rodando', feitas: 12, terminadaEm: null, comparadaCom: null, pioraram: [], melhoraram: [], custoUsd: null, custoPorPapel: null }), ...S.lista.rodadas] };
        return responder(route, { id: 'r3', total: 65, conversam: 53 }, 201);
      }
      if (p.startsWith('/distribuicao/atendente/avaliacoes/')) return responder(route, { ...RODADA(), casos: CASOS });
      if (p === '/distribuicao/atendente/uso') return responder(route, USO(Number(url.searchParams.get('dias')) === 30 ? 30 : 7));
      return responder(route, []);
    });
    await page.goto(base + '/distribuicao');
    await page.waitForSelector('nav button:has-text("Frota")', { timeout: 20000 });
    return { ctx, page, erros, S };
  }
  const naAba = async (page) => {
    await page.click('nav button:has-text("Atendente")');
    await page.waitForSelector('h2:has-text("Atendente · avaliação")', { timeout: 20000 });
  };

  // ── a aba é da Diretoria ──
  {
    const { ctx, page, S } = await abrir(1280, 900, { token: TECNICO });
    ok((await page.locator('nav button:has-text("Atendente")').count()) === 0, 'perfil técnico: a aba Atendente não aparece');
    ok(S.pedidos.length === 0, 'perfil técnico: nada da avaliação nem do uso é pedido');
    await ctx.close();
  }

  // ── as 16 larguras: a aba, a gaveta dos casos e uma conversa ──
  for (const w of larguras) {
    const { ctx, page, erros } = await abrir(w, 900);
    await naAba(page);
    await page.waitForSelector('text=Uso do atendente por empresa nos últimos 7 dias', { timeout: 20000 });
    // As rodadas e o portão vêm de outra leitura que o uso: esperar os números delas antes de medir e de ler — sem isso a
    // medida via a aba pela metade e a leitura podia sair antes deles (ERR-1800).
    await textoChega(page, ['47 de 53', 'Portão: a versão no ar']);
    const t = await texto(page);
    let achados = await medir(page);
    ok(achados.length === 0, `${w}px: a aba sem barra para o lado nem texto esmagado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    ok(t.includes('47 de 53') && t.includes('50 de 53') && t.includes('8,4') && t.includes('US$ 3,10'), `${w}px: os números da última rodada (resolveu, equipe, conversa, custo)`);
    ok(t.includes('Portão: a versão no ar') && t.includes('C14 deixou de resolver'), `${w}px: o portão reprovado com o caso que piorou`);
    ok(t.includes('1 piorou (C14 deixou de resolver)') && t.includes('2 melhoraram') && t.includes('a primeira'), `${w}px: a comparação de cada rodada com a anterior`);
    ok(t.includes('cerca de US$ 3,10 na chave da Anthropic da DMS (a última rodada) · 53 conversas'), `${w}px: o custo medido ao lado do botão`);
    ok(t.includes('Burger da Praça') && t.includes('76%') && t.includes('US$ 4,12') && t.includes('9 s'), `${w}px: o uso por empresa (conversas, resolveu sozinho, tempo, custo)`);
    if (w === 375 || w === 1440) await page.screenshot({ path: foto(`${w}-atendente.png`), fullPage: true });

    await page.click('button:has-text("Ver os 65") >> nth=0');
    await page.waitForSelector('[role="dialog"] >> text=C4 · Pôr um item', { timeout: 10000 });
    achados = await medir(page);
    ok(achados.length === 0, `${w}px: a gaveta dos casos sem barra para o lado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    if (w === larguras[0] || w === 1280) {
      await page.click('[role="dialog"] button:has-text("Com problema")');
      const comProblema = await texto(page, '[role="dialog"]');
      ok(comProblema.includes('C14 · Mudar a forma de pagamento') && comProblema.includes('D1 · Item faltando') && !comProblema.includes('C4 · Pôr um item') && !comProblema.includes('B7 ·'), `${w}px: "Com problema" mostra só C14 e D1`);
      await page.click('[role="dialog"] button:has-text("Pioraram")');
      const pioraram = await texto(page, '[role="dialog"]');
      ok(pioraram.includes('C14 · Mudar a forma de pagamento') && !pioraram.includes('D1 · Item faltando'), `${w}px: "Pioraram" mostra só o C14`);
      await page.click('[role="dialog"] button:has-text("Todos")');
    }
    await page.click('[role="dialog"] button:has-text("C4 · Pôr um item")');
    await page.waitForSelector('[role="dialog"] >> text=A conversa', { timeout: 10000 });
    const conversa = await texto(page, '[role="dialog"]');
    ok(conversa.includes('Cliente simulado') && conversa.includes('1) Pode alterar') && conversa.includes('9 de 10') && conversa.includes('Conduzir até o fim'), `${w}px: a conversa com as opções e as três notas`);
    achados = await medir(page);
    ok(achados.length === 0, `${w}px: a conversa aberta sem barra para o lado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    if (w === 375 || w === 1440) await page.screenshot({ path: foto(`${w}-atendente-conversa.png`) });
    await page.click('[role="dialog"] button:has-text("Voltar aos casos")');
    await page.waitForSelector('[role="dialog"] >> text=D1 · Item faltando', { timeout: 10000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"]', { state: 'detached', timeout: 10000 });
    ok(erros.length === 0, `${w}px: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    await ctx.close();
  }

  // ── o uso em 30 dias ──
  {
    const { ctx, page, S } = await abrir(1280, 900);
    await naAba(page);
    await page.click('button:has-text("30 dias")');
    await page.waitForSelector('text=Uso do atendente por empresa nos últimos 30 dias', { timeout: 10000 });
    ok(S.pedidos.some((x) => x.p === '/distribuicao/atendente/uso?dias=30'), 'o uso de 30 dias é pedido ao trocar o período');
    ok((await texto(page)).includes('1650'), 'o uso de 30 dias aparece');
    await ctx.close();
  }

  // ── os estados ──
  {
    const { ctx, page } = await abrir(375, 900, { lista: LISTA({ chaveDaDistribuicao: false }) });
    await naAba(page);
    ok((await textoChega(page, ['nenhuma das duas está configurada no servidor'])) && (await page.locator('button:has-text("Rodar a avaliação")').isDisabled()), 'sem a chave: o aviso e o botão desligado');
    await ctx.close();
  }
  {
    const { ctx, page, S } = await abrir(375, 900, { lista: LISTA({ rodadas: [], portao: { situacao: 'sem_rodada', versao: '.f54', rodadaId: null, versaoAnterior: null, comparadaCom: null, pioraram: [] } }) });
    await naAba(page);
    ok(await textoChega(page, ['Nenhuma rodada ainda. A primeira mede o custo', 'a primeira rodada mede o custo']), 'nenhuma rodada: a primeira mede o custo, sem estimativa');
    await page.click('button:has-text("Rodar a primeira avaliação")');
    await page.waitForSelector('text=Rodando · 12 de 53', { timeout: 10000 });
    ok(S.rodou === 1, 'rodar: o pedido sai uma vez');
    ok((await page.locator('[role="progressbar"]').getAttribute('aria-valuenow')) === '23', 'rodando: a barra do andamento (12 de 53 = 23%)');
    await ctx.close();
  }
  {
    const { ctx, page } = await abrir(375, 900, { falhar: 1 });
    await page.click('nav button:has-text("Atendente")');
    await page.waitForSelector('text=O Console não respondeu agora.', { timeout: 10000 });
    await page.click('button:has-text("Tentar de novo") >> nth=0');
    await page.waitForSelector('text=47 de 53', { timeout: 10000 });
    ok(true, 'o erro com "Tentar de novo" e a leitura que volta');
    await ctx.close();
  }
}
