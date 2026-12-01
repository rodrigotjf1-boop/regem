// Roteiro de tela do DESEMPENHO DO ATENDENTE VIRTUAL (fase D1 do protótipo `mockups/regem-desempenho-atendente.html`, versão
// 2 APROVADA pelo dono em 01/12/2026): Relatórios › Atendimento › parte "Atendente virtual". A API simulada. Confere:
//  • em cada largura: nenhuma barra de rolagem para o lado nem texto esmagado — com a parte aberta, com o "Personalizar"
//    aberto e com CADA gaveta aberta (V45); os números do protótipo (76% resolveu sozinho, 87 pedidos, 9 s, US$ 4,12…);
//  • o "Personalizar": dia e hora nos seletores nativos, a recusa do fim antes do início (a frase do servidor), o resumo e a
//    consulta com `periodo=pers&de=…&ate=…`;
//  • os estados: período maior que 30 dias (o aviso), nada no período (com o caminho do Robô de atendimento), bloco não lido
//    ("—" e a frase), erro com "Tentar de novo" que lê de novo;
//  • a parte "Canais e reclamações" continua a mesma (o placar).
import { responder, tokenFalso, umaLinha } from './comum.mjs';

const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Ana' });

const DIAS = [
  ['2026-11-25', 62, 14],
  ['2026-11-26', 51, 12],
  ['2026-11-27', 53, 10],
  ['2026-11-28', 58, 13],
  ['2026-11-29', 78, 16],
  ['2026-11-30', 76, 17],
  ['2026-12-01', 34, 17],
];
const BASE = () => ({
  periodo: { tipo: '7', de: '2026-11-24T22:00:00.000Z', ate: '2026-12-01T22:00:00.000Z' },
  conversasSoDe30Dias: false,
  negocio: {
    pedidos: { quantos: 87, centavos: 428000 },
    mudancas: { total: 76, itens: 34, troco: 15, endereco: 12, observacao: 9, tipo: 6 },
    cancelamentos: 7,
    funil: { enviadas: 74, confirmadas: 61, desistiu: 8, venceu: 5, liberadas: 0 },
  },
  equipe: {
    total: 99,
    porTipo: [
      { tipo: 'erro', casos: 31 },
      { tipo: 'mudanca', casos: 22 },
      { tipo: 'humano', casos: 18 },
      { tipo: 'cancelamento', casos: 6 },
      { tipo: 'outro', casos: 20 },
      { tipo: 'parceria', casos: 2 },
    ],
    porNivel: [
      { nivel: 1, casos: 3 },
      { nivel: 2, casos: 21 },
      { nivel: 3, casos: 44 },
      { nivel: 4, casos: 28 },
      { nivel: 5, casos: 1 },
      { nivel: null, casos: 2 },
    ],
    pegouEmSegMediana: 180,
    gerenteAvisado: 7,
    porDia: DIAS.map(([dia, , p]) => ({ dia, casos: p })),
  },
  conversas: {
    conversas: 412,
    clientes: 318,
    passaram: 99,
    comAcao: 162,
    porDia: DIAS.map(([dia, conversas, passaram]) => ({ dia, conversas, passaram })),
    pico: { diaDaSemana: 0, hora: 20, conversas: 31 },
  },
  respostas: { respondidas: 744, falhas: 3, segMediana: 9, seg90: 21, audiosRecebidos: 64, emAudio: 58 },
  carrinhos: { comecados: 143, registrados: 87, abandonados: 56 },
  fotos: 19,
  custo: { usd: 4.12, chamadas: 900, origens: ['lojista'] },
  naoMedido: [],
});
const ZERO = () => ({
  ...BASE(),
  negocio: { pedidos: { quantos: 0, centavos: 0 }, mudancas: { total: 0, itens: 0, troco: 0, endereco: 0, observacao: 0, tipo: 0 }, cancelamentos: 0, funil: { enviadas: 0, confirmadas: 0, desistiu: 0, venceu: 0, liberadas: 0 } },
  equipe: { total: 0, porTipo: [], porNivel: [1, 2, 3, 4, 5].map((nivel) => ({ nivel, casos: 0 })), pegouEmSegMediana: null, gerenteAvisado: 0, porDia: [] },
  conversas: { conversas: 0, clientes: 0, passaram: 0, comAcao: 0, porDia: [], pico: null },
  respostas: { respondidas: 0, falhas: 0, segMediana: null, seg90: null, audiosRecebidos: 0, emAudio: 0 },
  carrinhos: { comecados: 0, registrados: 0, abandonados: 0 },
  fotos: 0,
  custo: { usd: 0, chamadas: 0, origens: [] },
});
const CENARIOS = {
  tudo: BASE,
  longo: () => ({ ...BASE(), conversasSoDe30Dias: true }),
  vazio: ZERO,
  parcial: () => ({ ...BASE(), conversas: null, naoMedido: ['conversas'] }),
};
const LISTAS = {
  equipe: {
    total: 99,
    limite: 50,
    itens: [
      { tipo: 'caso', id: 'c1', cliente: 'Joana Rodrigues de Albuquerque com um nome bem comprido para ver a quebra', pedidoNumero: '1176', tipoDoCaso: 'erro', nivel: 2, criadoEm: '2026-11-30T23:14:00.000Z', pegoEm: '2026-11-30T23:16:00.000Z', status: 'resolvido', quem: 'Ana' },
      { tipo: 'caso', id: 'c2', cliente: 'Carlos M.', pedidoNumero: '1181', tipoDoCaso: 'mudanca', nivel: 3, criadoEm: '2026-11-30T23:41:00.000Z', pegoEm: '2026-11-30T23:47:00.000Z', status: 'aberto', quem: null },
      { tipo: 'caso', id: 'c3', cliente: null, pedidoNumero: null, tipoDoCaso: 'humano', nivel: 4, criadoEm: '2026-12-01T22:02:00.000Z', pegoEm: null, status: 'aberto', quem: null },
    ],
  },
  mudancas: {
    total: 83,
    limite: 50,
    itens: [
      { tipo: 'mudanca', id: 'm1', pedidoNumero: '1179', mudanca: { itens: [{ acao: 'por', descricao: 'Batata frita média', quantidade: 1, valor: 12 }], endereco: null, taxa: null, troco: null }, em: '2026-11-29T23:22:00.000Z' },
      { tipo: 'mudanca', id: 'm2', pedidoNumero: '1183', mudanca: { itens: [], endereco: { de: null, para: 'Rua Ipê, 45', referencia: null }, taxa: null, troco: null, tipo: { de: 'retirada', para: 'entrega' } }, em: '2026-11-30T00:05:00.000Z' },
      { tipo: 'mudanca', id: 'm3', pedidoNumero: '1185', mudanca: { troco: { de: 50, para: 100 } }, em: '2026-11-30T00:15:00.000Z' },
      { tipo: 'cancelamento', id: 'p9', pedidoNumero: '1190', em: '2026-11-30T22:48:00.000Z' },
    ],
  },
  pedidos: {
    total: 87,
    limite: 50,
    itens: [{ tipo: 'pedido', id: 'p1', pedidoNumero: '1172', centavos: 5300, entrega: 'entrega', pagamento: 'pix', em: '2026-11-29T22:31:00.000Z', status: 'concluido' }],
  },
};
const CANAIS = {
  canais: [{ k: 'whatsapp', canal: 'whatsapp', nome: 'WhatsApp', o: 'as conversas do WhatsApp', chegaram: 10, respondidas: 9, segMedio: 50, semResposta: 1 }],
  motivos: [],
  produtos: [],
  custou: { centavos: 0, casos: 0, estimado: false, semValor: 0 },
  reclamacoes: 0,
  parcial: false,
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
      // peça visível que passa da borda da janela (o que não rola, mas some)
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > window.innerWidth + 1 && cs.position !== 'fixed' && el.closest('main'))
        achados.push(`passa da borda ${el.tagName.toLowerCase()} ${Math.round(r.right)}>${window.innerWidth}: ${(el.textContent || '').trim().slice(0, 24)}`);
    }
    for (const el of document.querySelectorAll('main p, main li, main h3, main h4, main b, [role="dialog"] li, [role="dialog"] p')) {
      const r = el.getBoundingClientRect();
      const lh = parseFloat(getComputedStyle(el).lineHeight) || 20;
      if (r.width > 0 && r.width < 60 && r.height > lh * 3.2 && (el.textContent || '').trim().length > 12)
        achados.push(`esmagado ${el.tagName.toLowerCase()} ${Math.round(r.width)}px: ${(el.textContent || '').trim().slice(0, 24)}`);
    }
    return [...new Set(achados)].slice(0, 8);
  });

const texto = (page, sel = 'main') => page.evaluate((s) => document.querySelector(s)?.innerText.replace(/\s+/g, ' ') ?? '', sel);

export default async function roteiroDesempenhoAtendente({ nav, base, ok, foto: arquivoFoto, larguras }) {
  async function abrir(w, h, o = {}) {
    const consultas = [];
    const listas = [];
    let falhar = o.falhar ?? 0;
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), PRESIDENTE);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const u = new URL(route.request().url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      if (p === '/atendimento/numeros/atendente/lista') {
        listas.push(u.search);
        return responder(route, { qual: u.searchParams.get('qual'), ...LISTAS[u.searchParams.get('qual')] });
      }
      if (p === '/atendimento/numeros/atendente') {
        consultas.push(u.search);
        if (falhar > 0) {
          falhar--;
          return responder(route, { message: 'A nuvem não respondeu agora. Tente de novo em instantes.' }, 502);
        }
        return responder(route, CENARIOS[o.cenario ?? 'tudo']());
      }
      if (p === '/atendimento/numeros') return responder(route, CANAIS);
      return responder(route, {});
    });
    await page.goto(base + '/atendimento/numeros');
    await page.waitForSelector('text=Placar por canal', { timeout: 30000 });
    await page.getByRole('button', { name: 'Atendente virtual' }).click();
    return { ctx, page, erros, consultas, listas };
  }

  async function gaveta(page, abrirCom, esperar) {
    await abrirCom();
    await page.waitForSelector(`[role="dialog"] >> text=${esperar}`, { timeout: 10000 });
  }
  async function fecharGaveta(page) {
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"]', { state: 'detached', timeout: 10000 });
  }

  for (const w of larguras) {
    const { ctx, page, erros } = await abrir(w, 900);
    await page.waitForSelector('text=O que resolveu sozinho', { timeout: 30000 });
    const t = await texto(page);
    let achados = await medir(page);
    ok(achados.length === 0, `${w}px: sem barra para o lado nem texto esmagado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    ok(
      t.includes('Conversas atendidas') && t.includes('76%') && t.includes('313 conversas sem passar à equipe') && /R\$\s4\.280,00 · 61% dos carrinhos/.test(t),
      `${w}px: os números do topo (76% resolveu sozinho, 87 pedidos, 61% dos carrinhos)`,
    );
    ok(t.includes('metade em até 9 s · 90% em até 21 s') && t.includes('0,4% das respostas'), `${w}px: o tempo de resposta e as falhas`);
    ok(t.includes('US$ 4,12') && t.includes('US$ 0,010') && t.includes('pela chave de IA da empresa'), `${w}px: o custo da IA, por conversa e de quem é a chave`);
    ok(t.includes('Quer falar com alguém') && t.includes('Parceria') && t.includes('Sem nível (antes da triagem)') && t.includes('Muito urgente'), `${w}px: o que passou à equipe por tipo e pelo nível`);
    ok(t.includes('domingo, entre 20h e 21h') && t.includes('dom 29') && t.includes('62 · 16'), `${w}px: por dia e o pico`);
    ok(t.includes('entram com a C14 e a E4') && t.includes('Só dúvidas'), `${w}px: forma de pagamento e CPF "depois" e as só dúvidas`);

    // o "Personalizar" aberto
    await page.getByRole('button', { name: 'Personalizar' }).click();
    await page.waitForSelector('form[aria-label="Período personalizado"]', { timeout: 10000 });
    achados = await medir(page);
    ok(achados.length === 0, `${w}px · Personalizar aberto: sem barra para o lado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);

    // cada gaveta aberta (V45)
    await gaveta(page, () => page.getByRole('button', { name: /^Passou à equipe/ }).click(), 'Abrir o caso');
    achados = await medir(page);
    const tg = await texto(page, '[role="dialog"]');
    ok(achados.length === 0, `${w}px · gaveta da equipe: sem barra para o lado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    ok(tg.includes('Ana pegou em 2 min 00 s') && tg.includes('ainda na fila') && tg.includes('Mostrando os 3 mais recentes de 99'), `${w}px · gaveta da equipe: quem pegou, a fila e o total`);
    if (w === 390 || w === 1440) await page.locator('[role="dialog"]').screenshot({ path: arquivoFoto(`desempenho-equipe-${w}.png`) });
    await fecharGaveta(page);

    await gaveta(page, () => page.getByRole('button', { name: /^Troco/ }).click(), 'Pedido 1179');
    achados = await medir(page);
    const tm = await texto(page, '[role="dialog"]');
    ok(achados.length === 0, `${w}px · gaveta das mudanças: sem barra para o lado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    ok(tm.includes('+ 1 Batata frita média') && tm.includes('agora é entrega · endereço novo: Rua Ipê, 45') && tm.includes('troco para R$') && tm.includes('Cancelado pelo cliente'), `${w}px · gaveta das mudanças: o resumo de cada uma`);
    await fecharGaveta(page);

    await gaveta(page, () => page.getByRole('button', { name: /^Pedidos registrados\b/ }).first().click(), 'Pedido 1172');
    achados = await medir(page);
    const tp = await texto(page, '[role="dialog"]');
    ok(achados.length === 0, `${w}px · gaveta dos pedidos: sem barra para o lado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    ok(tp.includes('Carrinhos começados') && tp.includes('143') && /R\$\s53,00 · entrega · Pix/.test(tp), `${w}px · gaveta dos pedidos: os carrinhos e o pedido`);
    await fecharGaveta(page);

    await gaveta(page, () => page.getByRole('button', { name: /^Conversas atendidas/ }).click(), 'Só dúvidas');
    achados = await medir(page);
    ok(achados.length === 0, `${w}px · gaveta das conversas: sem barra para o lado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    await fecharGaveta(page);

    if (w === 390 || w === 1440) {
      await page.screenshot({ path: arquivoFoto(`desempenho-${w}.png`) });
      const secoes = page.locator('main section');
      for (let i = 0; i < (await secoes.count()); i++) {
        await secoes.nth(i).scrollIntoViewIfNeeded();
        await secoes.nth(i).screenshot({ path: arquivoFoto(`desempenho-${w}-secao-${i + 1}.png`) });
      }
    }
    ok(erros.length === 0, `${w}px: nenhum erro de script${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    await ctx.close();
  }

  // O "Personalizar": a recusa (a frase do servidor), o resumo e a consulta.
  for (const w of [360, 1280]) {
    const { ctx, page, consultas } = await abrir(w, 900);
    await page.waitForSelector('text=O que resolveu sozinho', { timeout: 30000 });
    await page.getByRole('button', { name: 'Personalizar' }).click();
    const inicio = page.getByRole('group', { name: 'Início' });
    const fim = page.getByRole('group', { name: 'Fim' });
    await inicio.getByLabel('Dia').fill('2026-11-29');
    await inicio.getByLabel('Hora').fill('19:00');
    await fim.getByLabel('Dia').fill('2026-11-29');
    await fim.getByLabel('Hora').fill('18:00');
    await page.getByRole('button', { name: 'Aplicar' }).click();
    await page.waitForSelector('text=O fim tem de ser depois do início.', { timeout: 10000 });
    ok(!consultas.some((c) => c.includes('periodo=pers')), `${w}px · o fim antes do início não vai ao servidor`);
    await fim.getByLabel('Dia').fill('2026-11-30');
    await fim.getByLabel('Hora').fill('02:00');
    await page.waitForSelector('text=De dom 29/11, 19:00 até seg 30/11, 02:00 (7 h).', { timeout: 10000 });
    await page.getByRole('button', { name: 'Aplicar' }).click();
    await page.waitForTimeout(500);
    const pediu = consultas.find((c) => c.includes('periodo=pers'));
    ok(!!pediu && pediu.includes('de=2026-11-29T19%3A00') && pediu.includes('ate=2026-11-30T02%3A00'), `${w}px · "Aplicar" pede o período com o dia e a hora (${umaLinha(pediu ?? 'nada')})`);
    ok((await texto(page)).includes('de dom 29/11, 19:00 até seg 30/11, 02:00'), `${w}px · a linha do topo diz o período personalizado`);
    ok((await page.getByRole('button', { name: 'Personalizar' }).getAttribute('aria-pressed')) === 'true', `${w}px · "Personalizar" fica marcado`);
    // voltar a um atalho tira o personalizado
    await page.getByRole('button', { name: 'Últimos 30 dias' }).click();
    await page.waitForTimeout(400);
    ok(consultas[consultas.length - 1].includes('periodo=30') && !consultas[consultas.length - 1].includes('de='), `${w}px · o atalho volta a valer`);
    if (w === 360) await page.screenshot({ path: arquivoFoto('desempenho-personalizar-360.png'), fullPage: true });
    await ctx.close();
  }

  // Os estados, em 390 e 1366.
  for (const w of [390, 1366]) {
    for (const [cenario, frase] of [
      ['longo', 'guardam só os últimos 30 dias'],
      ['vazio', 'Nenhuma conversa do atendente virtual'],
      ['parcial', 'Não deu para ler agora: as conversas'],
    ]) {
      const { ctx, page } = await abrir(w, 900, { cenario });
      await page.waitForSelector(`text=${frase}`, { timeout: 30000 });
      const achados = await medir(page);
      ok(achados.length === 0, `${w}px · ${cenario}: a frase certa e sem barra para o lado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
      if (cenario === 'vazio')
        ok((await page.locator('a:has-text("Robô de atendimento")').getAttribute('href')) === '/delivery/configuracoes?aba=robo', `${w}px · vazio: o caminho leva ao Robô de atendimento`);
      if (cenario === 'parcial') {
        const t = await texto(page);
        ok(t.includes('Conversas atendidas —') || /Conversas atendidas\s*—/.test(t), `${w}px · parcial: o número não lido aparece "—", nunca zero`);
        ok(t.includes('87') && t.includes('Pedidos registrados'), `${w}px · parcial: os outros blocos aparecem`);
      }
      await ctx.close();
    }
    {
      const { ctx, page, consultas } = await abrir(w, 900, { falhar: 1 });
      await page.waitForSelector('text=Não consegui carregar os números do atendente.', { timeout: 30000 });
      await page.getByRole('button', { name: 'Tentar de novo' }).click();
      await page.waitForSelector('text=O que resolveu sozinho', { timeout: 10000 });
      ok(consultas.length === 2, `${w}px · erro: "Tentar de novo" lê de novo (${consultas.length} leituras)`);
      await ctx.close();
    }
  }

  // A parte "Canais e reclamações" continua a mesma.
  {
    const { ctx, page } = await abrir(390, 900);
    await page.waitForSelector('text=O que resolveu sozinho', { timeout: 30000 });
    await page.getByRole('button', { name: 'Canais e reclamações' }).click();
    await page.waitForSelector('text=Placar por canal', { timeout: 10000 });
    ok(!(await page.getByRole('button', { name: 'Personalizar' }).count()), 'Canais e reclamações: sem o "Personalizar" (é do atendente)');
    await ctx.close();
  }
}
