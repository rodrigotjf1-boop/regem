// Roteiro de tela do TEMPO ESTIMADO AUTOMÁTICO — as telas da F2b (protótipo `mockups/regem-tempo-estimado.html`, aprovado pelo
// dono em 06/12/2026 com a opção A em T1–T6). A API é simulada (uma loja inventada; nada de banco nem de loja real). Confere:
//  • o Painel do Delivery (`/delivery`): a faixa do modo sombra (o que publicaria, a conta, a carga), a linha da chuva com
//    "Parou de chover", a faixa da cozinha mais lenta ("Anotar a causa" em gaveta — as recusas da tela e o corpo do PUT só
//    com causa e texto; "Pausar o iFood 15 min?" em diálogo — o corpo da MESMA pausa do ⏸ Pausar e o botão que vira "iFood
//    pausado até…"), a do pouco pedido (a última hora × o normal do horário, "Ver os canais", "Ciente" que a tira), o
//    "🌧 Está chovendo" (aria-pressed, o corpo do POST), a medida suspeita que nunca vira faixa, "aprendendo" (o que falta e
//    "Ver o que falta"), "sem conexão" (sem o botão da chuva) e a leitura que falhou com "Tentar de novo"; as horas no fuso
//    da loja com o computador em UTC;
//  • Delivery › Configurações › "Tempo estimado automático": os níveis, o modo sombra e o relatório em gaveta, as chaves de
//    publicar travadas, "Avisar no início" travado sem a curva, o "Como fica agora" que muda com a margem, a recusa fora da
//    faixa (o "Salvar" desligado), o PUT só com o que mudou, a supervisão só vendo, o modo sombra que falhou com "Tentar de
//    novo" (o resto da tela fica);
//  • as 16 larguras: o painel com as faixas, com a gaveta da causa e com o diálogo da pausa abertos, e a tela de ajustes com o
//    relatório aberto — nenhuma barra para o lado, nada passa da janela.
import { responder, tokenFalso, umaLinha } from './comum.mjs';

const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: { delivery: { ver: true, editar: true }, pedidos: { ver: true }, loja: { ver: true, editar: true } } });
const SUPERVISAO = tokenFalso({ cat: 'supervisao', perfil: 'supervisao', perm: { delivery: { ver: true }, pedidos: { ver: true }, loja: { ver: true } } });

const ha = (min) => new Date(Date.now() - min * 60_000).toISOString();
const daqui = (min) => new Date(Date.now() + min * 60_000).toISOString();
/** A hora de um instante no fuso da loja (a tela mostra assim, seja qual for o relógio do computador). */
const horaNaLoja = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

const medida = (chave, nivel, pronta, tem, precisa, unidade, falta = null) => ({ chave, nivel, pronta, tem, precisa, unidade, falta });
const MEDIDAS_APRENDENDO = [
  medida('medida_recente', 1, true, 180, 20, 'pedidos'),
  medida('trajeto', 2, false, 12, 30, 'entregas', 'faltam 18 entregas com a hora de entrega nas últimas 4 semanas'),
  medida('curva', 3, false, 2, 4, 'semanas', '2 de 4 semanas'),
  medida('padrao', 4, false, 2, 3, 'semanas', '2 de 3 semanas'),
  medida('chuva', 5, false, 0, 20, 'horas', 'faltam 20 horas de chuva com entregas medidas'),
];

const PADRAO = { margemMin: 15, minimoMin: null, maximoMin: 90, extraChuvaMin: 10, avisoNoInicio: false };

/** O "tempo agora" da loja no modo sombra, com a chuva marcada, a cozinha lenta, o pouco pedido e uma medida suspeita. */
export function tempoAgora(p = {}) {
  return {
    unidadeId: 'loja-1',
    foto: {
      instante: ha(2),
      nivel: 4,
      regime: 'normal',
      motivo: 'cozinha_lenta',
      carga: 5,
      emAndamento: 4,
      atrasados: 2,
      preparoMin: 27,
      preparoMedidoMin: 27,
      preparoNormalMin: 13,
      preparoEsperadoMin: 15,
      trajetoMin: 14,
      trajetoFonte: 'estimado',
      chuva: 'sim',
      ultimaHora: 6,
      margemMin: 15,
      chuvaExtraMin: 10,
      prazoConfiguradoMin: 40,
      prazoCalculadoMin: 70,
      prazoSombraMin: 70,
      prazoSombraDesde: ha(12),
    },
    chuva: { id: 'ch1', desde: ha(25), ate: daqui(95), fonte: 'botao' },
    episodios: [
      { id: 'ep-lento', tipo: 'atraso_fora_padrao', canal: '', inicio: ha(20), pedeCausa: true, causa: null, causaTexto: null, picoCarga: 6, picoPreparoMin: 31, esperadoMin: 15, pedidos: 9, atrasados: 4 },
      { id: 'ep-pouco', tipo: 'demanda_abaixo_pico', canal: '', inicio: ha(35), pedeCausa: true, causa: null, causaTexto: null, picoCarga: null, picoPreparoMin: null, esperadoMin: null, pedidos: 6, atrasados: 0 },
      { id: 'ep-suspeita', tipo: 'medida_suspeita', canal: 'ifood', inicio: ha(10), pedeCausa: false, causa: null, causaTexto: null, picoCarga: null, picoPreparoMin: null, esperadoMin: null, pedidos: 0, atrasados: 0 },
    ],
    ajustes: { ...PADRAO },
    aprendizado: { nivel: 4, curvaPronta: true, faltaCurva: null },
    demanda: { ultimaHora: 6, normalDe: 20, normalAte: 35 },
    publicado: false,
    ...p,
  };
}

/** A pausa por canal do painel: o cardápio e o iFood desta loja; `ifoodAte` = o iFood pausado até essa hora. */
export function pausas(ifoodAte = null) {
  const pausaDoIfood = ifoodAte && {
    canal: 'ifood',
    unidadeId: 'loja-1',
    ate: ifoodAte,
    motivo: 'cozinha',
    motivoTexto: null,
    rotulo: 'Problema na cozinha',
    frase: 'estamos com um problema na cozinha',
    volta: { hora: horaNaLoja(ifoodAte), amanha: false, texto: `às ${horaNaLoja(ifoodAte)}` },
    pausadoEm: ha(0),
    pausadoPorNome: 'Gerente de teste',
    externo: { situacao: 'aplicada', erro: null },
  };
  return {
    canais: [
      { canal: 'cardapio', nome: 'Cardápio digital', disponivel: true, pausa: null },
      { canal: 'ifood', nome: 'iFood', disponivel: true, pausa: pausaDoIfood || null },
    ],
    motivos: [{ motivo: 'cozinha', rotulo: 'Problema na cozinha', frase: 'estamos com um problema na cozinha' }],
    motivoTextoMax: 120,
    temposDoCardapio: [15, 30, 60],
    escolherLoja: false,
    aviso: { minutos: 5, som: 'bipe' },
  };
}

function ajustesLidos(p = {}) {
  return {
    unidadeId: 'loja-1',
    ajustes: { ...PADRAO },
    padrao: { ...PADRAO },
    limites: { margemMin: { min: 5, max: 30 }, minimoMin: { min: 5, max: 120 }, maximoMin: { min: 20, max: 180 }, extraChuvaMin: { min: 0, max: 30 } },
    configuradoMin: 40,
    minimoQueVale: 30,
    nivel: 1,
    medidas: MEDIDAS_APRENDENDO,
    curvaPronta: false,
    ...p,
  };
}

const SOMBRA = {
  unidadeId: 'loja-1',
  dias: 28,
  desde: ha(27 * 1440),
  ate: ha(60),
  entregas: 412,
  suficiente: true,
  noPrazoSeLigado: 91,
  noPrazoHoje: 74,
  situacoes: [
    { regime: 'normal', entregas: 301, prometeriaDe: 35, prometeriaAte: 45, noPrazoSeLigado: 94, noPrazoHoje: 83 },
    { regime: 'alta', entregas: 96, prometeriaDe: 55, prometeriaAte: 70, noPrazoSeLigado: 84, noPrazoHoje: 46 },
    { regime: 'sem_dados', entregas: 15, prometeriaDe: 40, prometeriaAte: 40, noPrazoSeLigado: 80, noPrazoHoje: 73 },
  ],
};

function servidor() {
  return {
    tempo: tempoAgora(),
    pausas: pausas(),
    ajustes: ajustesLidos(),
    sombra: SOMBRA,
    falharTempo: false,
    falharSombra: false,
    chuvas: [],
    causas: [],
    pausasPedidas: [],
    ajustesSalvos: [],
  };
}

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    for (const d of document.querySelectorAll('[role="dialog"], [role="alertdialog"]')) {
      const r = d.getBoundingClientRect();
      if (r.left < -1 || r.right > window.innerWidth + 1) achados.push(`painel fora da tela ${Math.round(r.left)}..${Math.round(r.right)}`);
    }
    // Nada passa da janela: os botões das faixas, os da gaveta e os do diálogo.
    for (const el of document.querySelectorAll('main button, main a, [role="dialog"] button, [role="alertdialog"] button')) {
      if (!el.getClientRects().length) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.right > window.innerWidth + 1) achados.push(`passa ${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 24)}" ${Math.round(r.right)}>${window.innerWidth}`);
    }
    // Texto esmagado (V45): um bloco de texto com menos de 40 px de largura e mais de uma palavra — nas peças do tempo
    // estimado (as faixas, a tela de ajustes, a gaveta e o diálogo).
    const DO_TEMPO = /Modo sombra|Aprendendo|Cozinha mais lenta|Pouco pedido|Chovendo|pedidos na última hora|levaram|Tempo estimado/;
    const blocos = [
      ...[...document.querySelectorAll('main p')].filter((p) => DO_TEMPO.test(p.closest('div')?.textContent ?? '')),
      ...document.querySelectorAll('section[aria-labelledby^="tempo-"] p, [role="dialog"] p, [role="alertdialog"] p, [role="dialog"] dd'),
    ];
    for (const el of blocos) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.width < 40 && /\s/.test(el.textContent.trim())) achados.push(`texto esmagado ${Math.round(r.width)}px: ${el.textContent.trim().slice(0, 30)}`);
    }
    return achados;
  });

export default async function roteiroTempoEstimado({ nav, base, ok, foto, larguras }) {
  async function abrir(caminho, esperar, w, h, S = servidor(), jwt = GERENTE, fuso = 'America/Sao_Paulo') {
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: fuso, hasTouch: w < 900 });
    await ctx.addInitScript((t) => localStorage.setItem('regen_token', t), jwt);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const corpo = req.postData() ? JSON.parse(req.postData()) : null;
      if (p === '/tempo-estimado/agora') {
        if (S.falharTempo) return responder(route, { statusCode: 500, message: 'Falha de teste.' }, 500);
        return responder(route, S.tempo);
      }
      if (p === '/tempo-estimado/chuva' && req.method() === 'POST') {
        S.chuvas.push(corpo);
        S.tempo = { ...S.tempo, chuva: corpo?.chovendo ? { id: 'ch2', desde: ha(0), ate: daqui(120), fonte: 'botao' } : null };
        return responder(route, S.tempo, 201);
      }
      const mc = p.match(/^\/tempo-estimado\/episodios\/([^/]+)\/causa$/);
      if (mc && req.method() === 'PUT') {
        S.causas.push({ id: decodeURIComponent(mc[1]), corpo });
        S.tempo = { ...S.tempo, episodios: S.tempo.episodios.map((e) => (e.id === decodeURIComponent(mc[1]) ? { ...e, causa: corpo.causa, causaTexto: corpo.texto ?? null } : e)) };
        return responder(route, { ok: true, causa: corpo.causa, causaTexto: corpo.texto ?? null });
      }
      if (p === '/tempo-estimado/ajustes' && req.method() === 'GET') return responder(route, S.ajustes);
      if (p === '/tempo-estimado/ajustes' && req.method() === 'PUT') {
        S.ajustesSalvos.push(corpo);
        S.ajustes = { ...S.ajustes, ajustes: { ...S.ajustes.ajustes, ...corpo } };
        return responder(route, S.ajustes);
      }
      if (p === '/tempo-estimado/sombra') {
        if (S.falharSombra) return responder(route, { statusCode: 500, message: 'Falha de teste.' }, 500);
        return responder(route, S.sombra);
      }
      if (p === '/delivery/pausas' && req.method() === 'GET') return responder(route, S.pausas);
      if (p === '/delivery/pausas' && req.method() === 'POST') {
        S.pausasPedidas.push(corpo);
        S.pausas = pausas(daqui(15));
        return responder(route, S.pausas, 201);
      }
      if (p === '/delivery/pedidos' || p === '/delivery/entregadores' || p === '/atendimento' || p === '/delivery/integracoes') return responder(route, []);
      if (p === '/delivery/config') return responder(route, { prepBalcaoMax: 25, prepDeliveryMax: 55 });
      if (p === '/delivery/entregadores-ao-vivo/fila') return responder(route, { entregadores: [] });
      if (p === '/financeiro/caixa' || p === '/entregador/pagamento/config') return responder(route, null);
      if (p === '/cardapio/config') return responder(route, { id: 'c1', ativo: true, roboAtivo: false, horarios: [], modo: 'delivery' });
      if (/banners|cupons|regras-sinal|formas|impressoras|integrac|numeros|robo|eventos|fidelidade|cashback|bairros|areas/.test(p)) return responder(route, []);
      return responder(route, {});
    });
    await page.goto(base + caminho);
    await page.waitForSelector(esperar, { timeout: 20000 });
    await page.waitForTimeout(300);
    return { ctx, page, erros, S };
  }
  const painel = (w, h, S, jwt, fuso) => abrir('/delivery', 'h2:has-text("Pedidos pendentes")', w, h, S, jwt, fuso);
  const ajustes = (w, h, S, jwt) => abrir('/delivery/configuracoes?aba=tempo', '#tempo-ajustes-topo', w, h, S, jwt);
  const textoDoMain = async (page) => umaLinha(await page.locator('main').innerText(), 4000);
  const sobreposto = (page) => page.locator('[role="dialog"], [role="alertdialog"]').last();

  // ── o painel: as faixas (o computador em UTC — as horas saem no fuso da loja) ──
  {
    const { ctx, page, erros, S } = await painel(1280, 900, servidor(), GERENTE, 'UTC');
    await page.waitForSelector('text=Modo sombra: calcula e ainda não publica', { timeout: 10000 });
    const t = await textoDoMain(page);
    ok(/publicaria 70 min · cozinha mais lenta/.test(t), `modo sombra: o que publicaria e o motivo (${t.match(/Modo sombra[^/]{0,90}/)?.[0]})`);
    ok(/Os clientes veem o tempo configurado: 40 min/.test(t) && /5 pedidos nos últimos 30 min/.test(t), 'modo sombra: o configurado e a carga');
    ok(/Chovendo desde/.test(t) && t.includes(horaNaLoja(S.tempo.chuva.desde)), `a linha da chuva com a hora da loja (${t.match(/Chovendo desde[^/]{0,60}/)?.[0]})`);
    ok(/Cozinha mais lenta que o normal para o movimento de agora/.test(t), 'a faixa da cozinha lenta');
    ok(/levaram 27 min; o normal para este movimento é 15 min/.test(t) && t.includes(`desde ${horaNaLoja(S.tempo.episodios[0].inicio)}`), `o lento: o medido, o normal e o "desde" no fuso da loja (${t.match(/Os pedidos que saíram[^/]{0,120}/)?.[0]})`);
    ok(/6 pedidos na última hora; o normal neste dia e horário é de 20 a 35\./.test(t), 'o pouco pedido: a última hora × o normal');
    ok((await page.locator('main', { hasText: 'Pouco pedido para o horário' }).count()) === 1, 'a faixa do pouco pedido');
    ok(!/medida suspeita|Medida suspeita/.test(t), 'a medida suspeita não vira faixa');
    const chuva = page.locator('button[aria-pressed]', { hasText: 'Está chovendo' }).first();
    ok((await chuva.getAttribute('aria-pressed')) === 'true', 'o "🌧 Está chovendo" ligado com a marca');
    ok((await page.locator('main a[href="/delivery/configuracoes?aba=tempo"]', { hasText: 'Ver em Configurações' }).count()) === 1, '"Ver em Configurações" aponta a tela do tempo');
    await page.screenshot({ path: foto('1280-painel-faixas.png') });

    // "Anotar a causa": a recusa da tela, "Outra" pede o texto, o corpo só com causa e texto.
    await page.click('main button:has-text("Anotar a causa")');
    const g = sobreposto(page);
    await g.waitFor();
    const gt = umaLinha(await g.innerText(), 1500);
    ok(/Anotar a causa/.test(gt) && /Cozinha mais lenta que o normal · hoje, desde/.test(gt), `a gaveta com o episódio (${gt.slice(0, 90)})`);
    ok(/Pedidos afetados\s*\/?\s*9/.test(gt) && /Atrasados até agora\s*\/?\s*4/.test(gt) && /31 min/.test(gt) && /o normal é 15/.test(gt), 'a gaveta: pedidos, atrasados e o pico com o normal');
    await g.locator('button:has-text("Salvar a causa")').click();
    ok((await page.locator('#causa-erro').innerText()).includes('Escolha o que aconteceu.'), 'sem a causa: "Escolha o que aconteceu."');
    await g.locator('#causa-outra').click();
    ok((await g.locator('#causa-outra').getAttribute('aria-pressed')) === 'true', 'a causa escolhida fica marcada (aria-pressed)');
    await g.locator('button:has-text("Salvar a causa")').click();
    ok((await page.locator('#causa-erro').innerText()).includes('Conte o que houve quando a causa é "Outra".'), '"Outra" sem o texto: a recusa');
    ok(S.causas.length === 0, 'nada saiu antes da recusa');
    await g.locator('#causa-texto').fill('  festa no bairro  ');
    await g.locator('button:has-text("Salvar a causa")').click();
    await page.waitForSelector('[role="dialog"]', { state: 'detached', timeout: 5000 });
    const causa = S.causas[0] ?? {};
    ok(causa.id === 'ep-lento' && JSON.stringify(causa.corpo) === JSON.stringify({ causa: 'outra', texto: 'festa no bairro' }), `o PUT da causa (${JSON.stringify(causa)})`);
    await page.waitForSelector('main button:has-text("Mudar a causa")', { timeout: 5000 });
    ok(/causa anotada: Outra/.test(await textoDoMain(page)), 'a faixa diz a causa anotada');

    // "Pausar o iFood 15 min?": o diálogo, a MESMA pausa do ⏸ Pausar, e o botão que vira "iFood pausado até…".
    await page.click('main button:has-text("Pausar o iFood 15 min?")');
    const d = sobreposto(page);
    await d.waitFor();
    const dt = umaLinha(await d.innerText(), 800);
    const volta = horaNaLoja(daqui(15));
    ok(/Pausar o iFood por 15 min\?/.test(dt) && /reabre sozinha por volta das/.test(dt) && /O Regem nunca pausa sozinho/.test(dt), `o diálogo da pausa (${dt.slice(0, 120)})`);
    ok(dt.includes(volta) || dt.includes(horaNaLoja(daqui(16))), `o "por volta das" no fuso da loja (${volta}) com o computador em UTC`);
    await d.locator('button:has-text("Agora não")').click();
    ok(S.pausasPedidas.length === 0, '"Agora não" não pausa');
    await page.click('main button:has-text("Pausar o iFood 15 min?")');
    await sobreposto(page).locator('button:has-text("Pausar o iFood 15 min")').last().click();
    await page.waitForSelector('main button:has-text("iFood pausado até")', { timeout: 5000 });
    ok(JSON.stringify(S.pausasPedidas[0]) === JSON.stringify({ canais: ['ifood'], motivo: 'cozinha', tempo: { minutos: 15 } }), `o corpo da pausa (${JSON.stringify(S.pausasPedidas[0])})`);
    ok(await page.locator('main button:has-text("iFood pausado até")').first().isDisabled(), 'pausado: o botão fica desligado com a hora');

    // "Ver os canais" e "Ciente".
    await page.click('main button:has-text("Ver os canais")');
    await page.waitForSelector('text=Confira também no app de cada canal', { timeout: 5000 });
    ok(true, '"Ver os canais" diz o que o Regem sabe de cada canal');
    await page.locator('main div:has(> div > p:has-text("Pouco pedido para o horário")) button:has-text("Ciente")').click();
    await page.waitForTimeout(200);
    ok(!/Pouco pedido para o horário/.test(await textoDoMain(page)), '"Ciente" tira a faixa do pouco pedido desta tela');

    // A chuva: "Parou de chover" e o botão da barra.
    await page.click('main button:has-text("Parou de chover")');
    await page.waitForTimeout(300);
    ok(JSON.stringify(S.chuvas[0]) === JSON.stringify({ chovendo: false }), `"Parou de chover": o corpo (${JSON.stringify(S.chuvas[0])})`);
    ok((await chuva.getAttribute('aria-pressed')) === 'false' && !/Chovendo desde/.test(await textoDoMain(page)), 'sem chuva: o botão desligado e a linha some');
    await chuva.click();
    await page.waitForTimeout(300);
    ok(JSON.stringify(S.chuvas[1]) === JSON.stringify({ chovendo: true }) && (await chuva.getAttribute('aria-pressed')) === 'true', '"Está chovendo": o corpo e o botão ligado');
    ok(erros.length === 0, `painel: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── o painel: aprendendo, sem conexão, a leitura que falhou ──
  {
    const S = servidor();
    S.tempo = tempoAgora({ aprendizado: { nivel: 2, curvaPronta: false, faltaCurva: '2 de 4 semanas' }, episodios: [], demanda: null, chuva: null });
    S.tempo.foto = { ...S.tempo.foto, prazoSombraMin: null, prazoCalculadoMin: null };
    const { ctx, page, erros } = await painel(1280, 900, S);
    await page.waitForSelector('text=Aprendendo: vale o tempo configurado', { timeout: 10000 });
    const t = await textoDoMain(page);
    ok(/Aprendendo: vale o tempo configurado, 40 min/.test(t) && /ainda não está pronta: 2 de 4 semanas/.test(t), `aprendendo: o configurado e o que falta (${t.match(/Aprendendo[^/]{0,160}/)?.[0]})`);
    ok((await page.locator('main a[href="/delivery/configuracoes?aba=tempo"]', { hasText: 'Ver o que falta' }).count()) === 1, '"Ver o que falta" aponta a tela do tempo');
    ok(erros.length === 0, `aprendendo: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const S = servidor();
    S.tempo = { unidadeId: null, semConexao: true, foto: null, chuva: null, episodios: [], ajustes: null, publicado: false };
    const { ctx, page, erros } = await painel(1280, 900, S);
    await page.waitForSelector('text=sem conexão com a nuvem agora', { timeout: 10000 });
    ok((await page.locator('button[aria-pressed]', { hasText: 'Está chovendo' }).count()) === 0, 'sem conexão: o botão da chuva some');
    ok(erros.length === 0, `sem conexão: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const S = servidor();
    S.falharTempo = true;
    const { ctx, page, erros } = await painel(1280, 900, S);
    await page.waitForSelector('text=Não deu para ler o tempo estimado agora', { timeout: 10000 });
    ok(true, 'a leitura que falhou diz que não leu (V37)');
    S.falharTempo = false;
    await page.locator('main div:has(> p:has-text("Não deu para ler o tempo estimado agora")) button:has-text("Tentar de novo")').click();
    await page.waitForSelector('text=Modo sombra: calcula e ainda não publica', { timeout: 5000 });
    ok(true, '"Tentar de novo" lê e mostra as faixas');
    ok(erros.length === 0, `erro de leitura: sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── a tela de ajustes ──
  {
    const { ctx, page, erros, S } = await ajustes(1280, 1000);
    await page.waitForSelector('#tempo-niveis-titulo', { timeout: 10000 });
    const t = await textoDoMain(page);
    ok(/2 de 6 prontas/.test(t), `os níveis: 2 de 6 prontos (${t.match(/\d de 6 prontas/)?.[0]})`);
    ok(/Nas últimas 4 semanas, se estivesse ligado: prometeria/.test(t) && /91%/.test(t) && /hoje:\s*74%/.test(t), 'o modo sombra: o resumo com as duas porcentagens');
    for (const id of ['publicarCardapio', 'publicarIfood', 'publicar99', 'publicarAnotaai'])
      ok(await page.locator(`#tempo-ajustes-${id}`).isDisabled(), `publicar travado: ${id}`);
    ok(await page.locator('#tempo-ajustes-avisoNoInicio').isDisabled(), '"Avisar no início" travado sem a curva');
    // A tela é longa: o motivo e a conta se leem no elemento deles (o texto do `main` corta em 4.000 letras).
    const motivo = await page.locator('#tempo-ajustes-avisoNoInicio-motivo').innerText();
    ok(/Liga quando a curva da carga estiver pronta \(2 de 4 semanas\)\./.test(motivo), `o motivo do "Avisar no início" travado (${motivo})`);
    const conta = page.locator('span[aria-live="polite"]', { hasText: /preparo|Sem medida|Lendo|Corrija/ }).first();
    await page.waitForFunction(() => [...document.querySelectorAll('span[aria-live="polite"]')].some((s) => /→ até/.test(s.textContent ?? '')), null, { timeout: 5000 });
    const c1 = await conta.innerText();
    ok(/preparo 27 \+ trajeto 14 \+ chuva 10 \+ margem 15 = 66 → até 70 min/.test(c1), `"Como fica agora" com a foto (${c1})`);
    await page.locator('#tempo-ajustes-margemMin').fill('20');
    const c2 = await conta.innerText();
    ok(/margem 20 = 71 → até 75 min/.test(c2), `"Como fica agora" muda com a margem (${c2})`);
    await page.locator('#tempo-ajustes-margemMin').fill('40');
    ok((await page.locator('#tempo-ajustes-margemMin-erro').innerText()).includes('Use de 5 a 30 min.'), 'margem 40: a recusa embaixo do campo');
    ok(await page.locator('button:has-text("Salvar alterações")').isDisabled(), 'com a recusa, "Salvar alterações" desligado');
    await page.locator('#tempo-ajustes-margemMin').fill('20');
    await page.click('button:has-text("Salvar alterações")');
    await page.waitForTimeout(400);
    ok(JSON.stringify(S.ajustesSalvos[0]) === JSON.stringify({ margemMin: 20 }), `o PUT só com o que mudou (${JSON.stringify(S.ajustesSalvos[0])})`);
    // O relatório do modo sombra em gaveta.
    await page.click('button:has-text("Ver o relatório")');
    const g = sobreposto(page);
    await g.waitFor();
    const gt = umaLinha(await g.innerText(), 2000);
    ok(/Relatório do modo sombra/.test(gt) && /412 entregas comparadas/.test(gt) && /Cozinha cheia/.test(gt) && /55 a 70 min/.test(gt), `o relatório (${gt.slice(0, 140)})`);
    await page.screenshot({ path: foto('1280-ajustes-relatorio.png') });
    ok(erros.length === 0, `ajustes: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const S = servidor();
    S.falharSombra = true;
    const { ctx, page, erros } = await ajustes(1280, 1000, S, SUPERVISAO);
    await page.waitForSelector('#tempo-niveis-titulo', { timeout: 10000 });
    const t = await textoDoMain(page);
    ok(/Você está vendo como supervisão/.test(t) && (await page.locator('#tempo-ajustes-margemMin').isDisabled()), 'supervisão: só vê (o aviso e o campo desligado)');
    ok(/Não foi possível carregar o modo sombra/.test(t) && /2 de 6 prontas/.test(t), 'o modo sombra falhou e o resto da tela ficou');
    S.falharSombra = false;
    await page.locator('section[aria-labelledby="tempo-sombra-titulo"] button:has-text("Tentar de novo")').click();
    await page.waitForSelector('text=Nas últimas 4 semanas, se estivesse ligado', { timeout: 5000 });
    ok(true, '"Tentar de novo" do modo sombra lê de novo');
    ok(erros.length === 0, `supervisão: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── as 16 larguras ──
  for (const w of larguras) {
    const h = w < 700 ? 820 : 900;
    {
      const { ctx, page, erros } = await painel(w, h);
      await page.waitForSelector('text=Cozinha mais lenta que o normal', { timeout: 10000 });
      const m = await medir(page);
      ok(m.length === 0, `${w}: o painel com as faixas sem barra lateral ${m.slice(0, 3).join(' | ')}`);
      await page.click('main button:has-text("Anotar a causa")');
      await sobreposto(page).waitFor();
      const mg = await medir(page);
      ok(mg.length === 0, `${w}: com a gaveta da causa ${mg.slice(0, 3).join(' | ')}`);
      if (w === 375) await page.screenshot({ path: foto('375-gaveta-causa.png') });
      await page.keyboard.press('Escape');
      await page.waitForSelector('[role="dialog"]', { state: 'detached', timeout: 5000 });
      await page.click('main button:has-text("Pausar o iFood 15 min?")');
      await sobreposto(page).waitFor();
      const md = await medir(page);
      ok(md.length === 0, `${w}: com o diálogo da pausa ${md.slice(0, 3).join(' | ')}`);
      if (w === 375 || w === 1920) await page.screenshot({ path: foto(`${w}-painel-pausa.png`) });
      ok(erros.length === 0, `${w}: painel sem erro (${erros.join(' | ')})`);
      await ctx.close();
    }
    {
      const { ctx, page, erros } = await ajustes(w, h);
      await page.waitForSelector('#tempo-niveis-titulo', { timeout: 10000 });
      const m = await medir(page);
      ok(m.length === 0, `${w}: a tela de ajustes sem barra lateral ${m.slice(0, 3).join(' | ')}`);
      await page.click('button:has-text("Ver o relatório")');
      await sobreposto(page).waitFor();
      const mr = await medir(page);
      ok(mr.length === 0, `${w}: com o relatório do modo sombra ${mr.slice(0, 3).join(' | ')}`);
      if (w === 375) await page.screenshot({ path: foto('375-relatorio.png') });
      ok(erros.length === 0, `${w}: ajustes sem erro (${erros.join(' | ')})`);
      await ctx.close();
    }
  }
}
