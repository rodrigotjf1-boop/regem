// Roteiro de tela do KDS (/kds — auditoria do KDS de 11/11/2026, ondas 2 e 4; protótipo `mockups/regem-kds-cozinha.html`,
// aba 1). A API e o tempo real são SIMULADOS aqui (rota interceptada + Engine.IO por polling): nada de banco nem de login.
//  1. 16 larguras + 3 tablets, nos dois temas e nas letras 85%/100%/150%, com a gaveta "Esta tela", a aba "Avisos" e o
//     diálogo "Finalizar todos" abertos: sem barra lateral, sem corte, nada fora da janela e toque ≥ 48 px.
//  2. O que o protótipo promete: letras, cartão neutro, encomenda, o toque com "Aguarde…" e a resposta do servidor, a
//     recusa (R15), o cancelado até o "Ciente", "Finalizar todos" só do que está na tela, o histórico e as faixas.
//  3. Os avisos de cada tela e a faixa da pausa dos canais.
//  4. Cada origem (balcão, mesa, totem, iFood, 99 com o entregador, Anota Aí, cardápio com encomenda), o cartão
//     cancelado e o pedido alterado (o aviso, NOVO/TIRAR, o "Visto" no cartão e no rodapé).
//  5. Os avisos guardados (onda 3, mig 412): o urgente do Farol que a tela recupera ao abrir, o "Ciente" que vai ao
//     servidor, o "Ciente" dado noutra tela e o histórico de avisos com os filtros (e "Ações" ao lado).
import { focoChega, responder, tokenFalso, umaLinha } from './comum.mjs';

const TABLETS = [
  [1024, 600],
  [1280, 800],
  [1366, 768],
];

// ── dados de exemplo (os do protótipo) ──
// As horas dos cartões de exemplo saem do MOMENTO em que cada parte do roteiro recria a fila (`pedidosIniciais()`), nunca da
// hora em que o script começou: com a máquina carregada, a varredura das larguras demora mais e o b12 ("há 4 min", preparo
// de 15) chegava às conferências do rodapé com "faltam 9 min", e o d241 virava "Atrasado" — a tela estava certa, o relógio
// do roteiro é que tinha andado (auditoria do KDS R1, integração de 03/12/2026).
const ha = (m) => new Date(Date.now() - m * 60000).toISOString();
const daqui = (m) => new Date(Date.now() + m * 60000).toISOString();
function pedidosIniciais() {
  return [
    { id: 'b12', status: 'preparo', criadoEm: ha(4), senha: 12, senhaPrefixo: 'B', origem: 'balcao', tempoPreparoMin: 15, itens: [
      { id: 'i1', quantidade: 2, descricao: 'X-Burger', complementosTexto: 'sem cebola · + bacon' },
      { id: 'i2', quantidade: 1, descricao: 'Batata frita G' },
      { id: 'i3', quantidade: 2, descricao: 'Coca-Cola lata 350 ml' }] },
    { id: 'd241', status: 'recebido', criadoEm: ha(7), senha: 241, senhaPrefixo: 'D', origem: 'delivery', plataforma: 'iFood', senhaPlataforma: '4821', itens: [
      { id: 'i4', quantidade: 1, descricao: 'X-Salada', complementosTexto: '+ ovo · sem tomate' },
      { id: 'i5', quantidade: 1, descricao: 'Batata frita M', observacao: 'Mandar dois sachês de ketchup' },
      { id: 'i6', quantidade: 1, descricao: 'Guaraná 2 L' }] },
    { id: 'm7', status: 'preparo', criadoEm: ha(13), mesa: '7', origem: 'balcao', itens: [
      { id: 'i7', quantidade: 1, descricao: 'Filé à parmegiana', observacao: 'Sem queijo — alergia a lactose' },
      { id: 'i8', quantidade: 1, descricao: 'Arroz branco' },
      { id: 'i9', quantidade: 1, descricao: 'Suco de laranja 500 ml', complementosTexto: 'sem açúcar' }] },
    { id: 'b14', status: 'recebido', criadoEm: ha(2), senha: 14, senhaPrefixo: 'B', origem: 'balcao', plataforma: 'Totem', consumo: 'viagem', itens: [
      { id: 'i10', quantidade: 1, descricao: 'Hambúrguer artesanal duplo com cheddar cremoso, cebola caramelizada e maionese da casa',
        complementosTexto: '+ pão sem glúten · + cheddar extra · sem picles', observacao: 'ALÉRGICOAAMENDOIM-NÃOUSARMOLHODACASA-SEPARARUTENSÍLIOS' }] },
    // Alterado e ainda sem o "Visto": o aviso invertido no cartão entra em toda medida de largura e tema.
    { id: 'b15', status: 'recebido', criadoEm: ha(3), senha: 15, senhaPrefixo: 'B', origem: 'balcao', obs: 'ALTERADO', alteracaoNaoVista: true, alteradoEm: ha(2), itens: [
      { id: 'i11', quantidade: 1, descricao: 'X-Bacon', status: 'novo', mudouEm: ha(2) },
      { id: 'i12', quantidade: 1, descricao: 'X-Burger', status: 'removido', mudouEm: ha(2) },
      { id: 'i13', quantidade: 1, descricao: 'Milk-shake de chocolate 400 ml' }] },
    { id: 'd243', status: 'pronto', criadoEm: ha(9), senha: 243, senhaPrefixo: 'D', origem: 'delivery', plataforma: '99Food', senhaPlataforma: '77102',
      logistica: { modo: 'logistica_canal', canal: '99food', entregadorNome: 'Carlos', situacao: 'chegou na loja', status: 130, codigoColeta: '5519' }, itens: [
      { id: 'i14', quantidade: 1, descricao: 'Combo família', complementosTexto: '4 X-Burger · 2 batatas G' },
      { id: 'i15', quantidade: 1, descricao: 'Coca-Cola 2 L' }] },
    { id: 'd250', status: 'recebido', criadoEm: ha(95), senha: 250, senhaPrefixo: 'D', origem: 'delivery', plataforma: 'Cardápio Regem', encomendaPara: daqui(73), itens: [
      { id: 'i16', quantidade: 20, descricao: 'Mini X-Burger (festa)' },
      { id: 'i17', quantidade: 4, descricao: 'Batata frita G' }] },
    { id: 'd244', status: 'recebido', criadoEm: ha(1), senha: 244, senhaPrefixo: 'D', origem: 'delivery', plataforma: 'Anota Aí', itens: [
      { id: 'i18', quantidade: 2, descricao: 'X-Tudo', complementosTexto: 'sem milho' },
      { id: 'i19', quantidade: 2, descricao: 'Coca-Cola lata 350 ml' }] },
    { id: 'm3', status: 'preparo', criadoEm: ha(6), mesa: '3', origem: 'balcao', itens: [{ id: 'i20', quantidade: 2, descricao: 'Porção de fritas com cheddar e bacon' }] },
    // Cancelado pelo canal: cinza, sem botão, fora das etapas.
    { id: 'd245', status: 'cancelado', criadoEm: ha(5), senha: 245, senhaPrefixo: 'D', origem: 'delivery', plataforma: 'iFood', senhaPlataforma: '5530', itens: [
      { id: 'i23', quantidade: 1, descricao: 'X-Egg' }] },
  ];
}

// CLIENTE ALTERANDO (mig 517; protótipo `mockups/regem-pedido-em-alteracao.html`): o pedido que o cliente está mudando
// pelo WhatsApp — a faixa invertida, o que ele quer e o "Pronto" parado ("Aguarde o cliente"). Fora da fila padrão de
// propósito: o rodapé "Pausado" mudaria as contas de avisos das outras seções; entra nas MEDIDAS e na seção dele.
function pedidoTravado() {
  return { id: 'd246', status: 'preparo', criadoEm: ha(6), senha: 246, senhaPrefixo: 'D', origem: 'delivery', plataforma: 'Cardápio Regem',
    travadoAte: daqui(8), travaQuer: '➕ 1 Batata frita média — R$ 14,00', itens: [
      { id: 'i24', quantidade: 1, descricao: 'X-Bacon', observacao: 'sem cebola' },
      { id: 'i25', quantidade: 1, descricao: 'Coca-Cola lata 350 ml' }] };
}

// Os avisos guardados das últimas 24 h (onda 3, mig 412), como o servidor devolve: um do Farol com o "Ciente", um de
// gestão (a tela de preparo não recebe), um urgente sem "Ciente" e um que saiu sozinho.
function historicoAvisos() {
  const av = (id, o) => ({ id, detalhe: '', prioridade: 'alta', duracaoSeg: 60, som: true, tipo: 'loja', kds: null, fica: false, ciente: null, ...o });
  return [
    av('h-urg', { titulo: 'Trocar o óleo da fritadeira', fica: true, em: ha(5), origem: 'Alertas da loja · agendado' }),
    av('h-farol', { titulo: 'Farol — Touca na cozinha (Chapa › Bancada)', detalhe: 'Quem está na chapa está sem touca.', prioridade: 'danger', duracaoSeg: 120, tipo: 'farol', fica: true, em: ha(20), origem: 'Farol · crítico', ciente: { em: ha(17), por: 'Bruno Lima', kdsId: 'k1' } }),
    av('h-gestao', { titulo: 'Compra recebida: Hortifrúti Silva', detalhe: 'Itens entraram no estoque.', prioridade: 'info', tipo: 'gestao', em: ha(40), origem: 'Gestão' }),
    av('h-saiu', { titulo: 'Lavar as mãos', detalhe: 'Todos da cozinha', prioridade: 'info', em: ha(60), origem: 'Alertas da loja · agendado' }),
  ];
}

// ── o estado do "servidor" simulado ──
const S = { pedidos: [], filaFalha: false, nuvem: false, semSocket: false, fila: [], esperaAvancar: 700, vistos: [], pendentes: [], historicoAvisos: historicoAvisos(), cientes: [], aparelho: [], comLogin: [], aberturaK1: null, liberacoes: [], codigos: null, avancos: [], lados: [], despacho: null };
const TOKEN_APARELHO = 'tk-kds-da-cozinha';
const APARELHO_NOME = 'KDS tvbox 2';
const APARELHO_IP = '192.168.1.24';

async function rotas(page) {
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    let caminho = url.pathname.replace(/^.*\/api\/v1/, '');
    // O KDS físico pelo token do aparelho (16/11/2026): as rotas `/producao/aparelho/*` com `X-Device-Token`; o resto é
    // o mesmo servidor simulado. Anota quem chamou e com qual token; token errado = 401, como o `KdsAparelhoGuard`.
    let viaAparelho = false;
    if (caminho.startsWith('/producao/aparelho/')) {
      const token = req.headers()['x-device-token'] ?? null;
      S.aparelho.push({ caminho, busca: url.search, token });
      if (token !== TOKEN_APARELHO) return responder(route, { code: 'KDS_TOKEN_INVALIDO', message: 'KDS não reconhecido ou revogado.' }, 401);
      caminho = caminho.replace('/producao/aparelho/', '/producao/');
      viaAparelho = true;
    } else if (caminho.startsWith('/producao/')) {
      S.comLogin.push(caminho);
    }
    if (caminho === '/producao/fila') {
      if (S.filaFalha) return responder(route, { message: 'Serviço indisponível' }, 503);
      // A fila do aparelho diz também qual aparelho é e o IP que o servidor viu (17/11/2026 — cabeçalho do KDS).
      return responder(route, {
        cores: { verdeAteMin: 5, amareloAteMin: 10, usaPreparo: true, usaEntregue: true, ...(S.codigos ? { codigos: S.codigos } : {}) },
        pedidos: S.pedidos,
        nuvemComServidor: S.nuvem,
        ...(viaAparelho ? { aparelho: { nome: APARELHO_NOME, ip: APARELHO_IP, ...(S.aberturaK1 ? { abertura: S.aberturaK1 } : {}) } } : {}),
      });
    }
    if (caminho === '/producao/kds/telas')
      return responder(route, [
        { id: 'k1', nome: 'Cozinha', escopo: 'producao', proximoKdsId: null, ...(S.avisosK1 ? { avisos: S.avisosK1 } : {}), ...(S.aberturaK1 ? { abertura: S.aberturaK1 } : {}) },
        ...(S.despacho ? [{ id: 'k2', nome: 'Despacho', escopo: 'despacho', proximoKdsId: null }] : []),
      ]);
    if (caminho === '/producao/kds/k2/despacho')
      return responder(route, { cores: { verdeAteMin: 5, amareloAteMin: 10, ...(S.codigos ? { codigos: S.codigos } : {}) }, pedidos: S.despacho ?? [] });
    // "Liberar com a senha do gerente" (mig 547): pela rota de quem está logado e pela do aparelho (o caminho já sem "aparelho/").
    if ((caminho === '/producao/kds/k1/liberar-tela' || (viaAparelho && caminho === '/producao/liberar-tela')) && req.method() === 'POST') {
      const senha = JSON.parse(req.postData() || '{}').senha;
      S.liberacoes.push({ caminho, senha, viaAparelho });
      if (senha !== 'senha-do-gerente') return responder(route, { statusCode: 403, message: 'Senha de gestor inválida.' }, 403);
      return responder(route, { liberadoPor: 'Ana gerente' });
    }
    if (caminho === '/producao/kds/k1/avisos' && req.method() === 'PUT') {
      const corpo = JSON.parse(req.postData() || '{}');
      S.avisosPut = corpo;
      S.avisosK1 = { ...(S.avisosK1 ?? { loja: true, farol: true, pausa: true, estoque: true, chegou: false, gestao: false }), ...corpo.avisos };
      return responder(route, { id: 'k1', avisos: S.avisosK1, mudou: true });
    }
    if (caminho === '/delivery/pausas/kds') return responder(route, { canais: S.pausas ?? [], avisoMinutos: 5 });
    if (caminho === '/setores') return responder(route, []);
    if (caminho.startsWith('/delivery/entregadores-ao-vivo')) return responder(route, { habilitado: false });
    if (caminho === '/producao/historico')
      return responder(route, [{ id: 'h1', acao: 'finalizou_fila', detalhe: { quantidade: 3 }, criadoEm: ha(30), atorNome: 'Ana Souza', atorPerfil: 'supervisao' }]);
    // Os avisos guardados (mig 412): o urgente que espera o "Ciente", o histórico e o "Ciente" que vai ao servidor.
    if (caminho === '/kds/avisos/pendentes') return responder(route, S.pendentes);
    if (caminho === '/kds/avisos/historico') return responder(route, { horas: 24, avisos: S.historicoAvisos });
    const ciente = caminho.match(/^\/kds\/avisos\/([^/]+)\/ciente$/);
    if (ciente && req.method() === 'POST') {
      S.cientes.push(ciente[1]);
      return responder(route, { ok: true, id: ciente[1], por: 'Teste', jaEstava: false });
    }
    let m = caminho.match(/^\/producao\/pedidos\/([^/]+)\/avancar$/);
    if (m) {
      const corpo = JSON.parse(req.postData() || '{}');
      S.avancos.push(m[1]);
      // De que metade da tela dividida o cartão saiu; a tela inteira não manda `lado` nenhum.
      S.lados.push(`${m[1]}:${'lado' in corpo ? corpo.lado : 'tela inteira'}`);
      await new Promise((r) => setTimeout(r, S.esperaAvancar));
      const p = S.pedidos.find((x) => x.id === m[1]);
      if (!p) return responder(route, { message: 'Pedido não encontrado.' }, 404);
      if (corpo.de && corpo.de !== p.status) return responder(route, { message: 'O cartão já mudou de etapa.' }, 409);
      const prox = { recebido: 'preparo', preparo: 'pronto', pronto: 'entregue' }[p.status];
      if (prox === 'entregue') S.pedidos = S.pedidos.filter((x) => x.id !== p.id);
      else p.status = prox;
      return responder(route, { ok: true, status: prox });
    }
    m = caminho.match(/^\/producao\/pedidos\/([^/]+)\/visto$/);
    if (m) {
      S.vistos.push(m[1]);
      const p = S.pedidos.find((x) => x.id === m[1]);
      if (p) {
        p.alteracaoNaoVista = false;
        p.itens = p.itens.filter((i) => i.status !== 'removido');
      }
      return responder(route, { ok: true });
    }
    if (caminho === '/producao/fila/limpar') {
      const ids = JSON.parse(req.postData() || '{}').ids ?? [];
      S.ultimosFinalizados = ids;
      S.pedidos = S.pedidos.filter((p) => !ids.includes(p.id));
      // A resposta de hoje (KDS-R3-04): o resultado por cartão — a tela conta CARTÕES, não etapas (2 etapas por cartão aqui).
      return responder(route, {
        ok: true,
        avancados: ids.length * 2,
        cartoes: ids.length,
        concluidos: ids.length,
        cancelados: 0,
        encaminhados: 0,
        parados: 0,
        resultados: ids.map((id) => ({ id, situacao: 'concluido' })),
      });
    }
    return responder(route, {});
  });
  // Engine.IO v4 por polling: o aperto de mão, o "40" de conexão e, depois, o que estiver na fila (eventos do servidor).
  // Uma fila POR ABA: a espera de uma aba já fechada não pode levar o evento da aba de agora.
  const filaDaAba = [];
  S.fila = filaDaAba;
  let conectou = false;
  await page.route('**/socket.io/**', async (route) => {
    const req = route.request();
    if (S.semSocket) return route.abort();
    const url = new URL(req.url());
    if (req.method() === 'POST') return route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' });
    if (url.searchParams.get('transport') === 'websocket') return route.abort();
    if (!url.searchParams.get('sid')) {
      conectou = false;
      return route.fulfill({ status: 200, contentType: 'text/plain', body: '0{"sid":"s1","upgrades":[],"pingInterval":25000,"pingTimeout":60000,"maxPayload":1000000}' });
    }
    if (!conectou) {
      conectou = true;
      return route.fulfill({ status: 200, contentType: 'text/plain', body: '40{"sid":"c1"}' });
    }
    for (let i = 0; i < 40 && !filaDaAba.length && !S.semSocket; i++) await new Promise((r) => setTimeout(r, 250));
    if (S.semSocket) return route.abort().catch(() => {});
    const pacotes = filaDaAba.splice(0).map((e) => '42' + JSON.stringify(e));
    return route.fulfill({ status: 200, contentType: 'text/plain', body: pacotes.length ? pacotes.join('\x1e') : '6' }).catch(() => {});
  });
}

// Barra lateral, texto cortado, peça fora da janela e toque < 48 px — dentro da tela do KDS. O `kds-medidas.mjs` usa a mesma medida.
export const medir = (page) =>
  page.evaluate(() => {
    const doc = document.documentElement;
    const achados = [];
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    const visivel = (el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
    };
    for (const el of document.querySelectorAll('.kds-app *')) {
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
      // texto cortado: só o letreiro corta de propósito (2 linhas + "Ver tudo"); o texto só para leitor de tela tem 1 px
      if (cs.overflowX === 'hidden' && el.clientWidth > 1 && el.scrollWidth > el.clientWidth + 1 && !el.closest('.k-txt') && !el.classList.contains('k-fila'))
        achados.push(`corta ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
      if (visivel(el)) {
        const r = el.getBoundingClientRect();
        if (r.right > window.innerWidth + 1 && !el.closest('.k-fila,.k-resumo,.k-gcorpo'))
          achados.push(`fora ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${Math.round(r.right)}>${window.innerWidth}`);
      }
    }
    const pequenos = [];
    for (const b of document.querySelectorAll('.kds-app button, .kds-app select, .kds-app input')) {
      if (!visivel(b) || b.classList.contains('k-fundo')) continue; // o fundo escuro da gaveta não é alvo
      const r = b.getBoundingClientRect();
      if (r.height < 47.5 || r.width < 40) pequenos.push(`${(b.textContent || b.getAttribute('aria-label') || b.tagName).trim().slice(0, 24)} ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    const top = document.querySelector('.k-top')?.getBoundingClientRect().height ?? 0;
    return { achados, pequenos, top };
  });

const TOKEN = tokenFalso({ perfil: 'gerente', perm: { producao_kds: { ver: true, editar: true } } });

export default async function roteiroKds({ nav, base, ok, foto, larguras, rapido, escrever }) {
  async function abrir({ w, h, tema = 'claro', escala = 1, ver = 'pedido' } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript(
      ([jwt, tema, escala, ver]) => {
        localStorage.setItem('regen_token', jwt);
        localStorage.setItem('kds-equip', 'k1');
        localStorage.setItem('kds-canal', 'todos');
        localStorage.setItem('kds-tema', tema);
        localStorage.setItem('kds-ver', ver);
        localStorage.setItem('kds-view', JSON.stringify({ escala, agregar: false, uso: 'toque' }));
      },
      [TOKEN, tema, escala, ver],
    );
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await rotas(page);
    await page.goto(base + '/kds');
    await page.waitForSelector('.k-card', { timeout: 20000 });
    return { ctx, page, erros };
  }

  // ── 1. medidas: larguras + tablets, claro/escuro, letra 85/100/150 ──
  const tablets = rapido ? TABLETS.slice(0, 1) : TABLETS;
  for (const [w, h] of [...larguras.map((w) => [w, w < 700 ? 820 : 900]), ...tablets]) {
    for (const [tema, escala] of [['claro', 1], ['escuro', 0.85], ['claro', 1.5]]) {
      // com o pedido travado (mig 517): a faixa "Cliente alterando" entra em toda largura, tema e letra
      S.pedidos = [...pedidosIniciais(), pedidoTravado()];
      // a faixa da pausa com dois canais (um com contador, a 99 até o fim do dia)
      S.pausas = [
        { canal: 'ifood', nome: 'iFood', ate: new Date(Date.now() + 754_000).toISOString(), fimDoDia: false, motivo: 'Trocando o gás' },
        { canal: 'food99', nome: '99', ate: new Date(Date.now() + 5 * 3600_000).toISOString(), fimDoDia: true, motivo: 'Sem entregador' },
      ];
      const { ctx, page, erros } = await abrir({ w, h, tema, escala });
      await page.waitForSelector('.k-pausa', { timeout: 10000 });
      const estados = {};
      estados.base = await medir(page);
      await page.click('[aria-label="Configurar este KDS"]');
      await page.waitForSelector('.k-gaveta');
      estados.gaveta = await medir(page);
      await page.click('.k-gtab:has-text("Avisos")');
      await page.waitForSelector('.k-tipos');
      estados.avisos = await medir(page);
      // a aba Histórico com os avisos guardados (onda 3): os filtros e a lista
      await page.click('.k-gtab:has-text("Histórico")');
      await page.waitForSelector('.k-hist');
      estados.historico = await medir(page);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.k-gaveta', { state: 'detached' });
      await page.click('[aria-haspopup="dialog"]');
      await page.waitForSelector('.k-dialogo');
      estados.dialogo = await medir(page);
      await page.keyboard.press('Escape');
      for (const [nome, m] of Object.entries(estados)) {
        ok(m.achados.length === 0, `${w}×${h} ${tema} ${escala * 100}% ${nome}: sem barra/corte/fora ${m.achados.slice(0, 3).join(' | ')}`);
        ok(m.pequenos.length === 0, `${w}×${h} ${tema} ${escala * 100}% ${nome}: toque ≥ 48 ${m.pequenos.slice(0, 4).join(' | ')}`);
      }
      if (tema === 'claro' && escala === 1)
        escrever(`INFO  [kds] ${w}×${h}: cabeçalho ${Math.round(estados.base.top)} px = ${((estados.base.top / h) * 100).toFixed(1)}% da altura`, false);
      ok(erros.length === 0, `${w}×${h} ${tema}: sem erro na página ${erros.join(' | ')}`);
      if ([375, 1024, 1280, 1920].includes(w) && h !== 600 && escala !== 0.85) await page.screenshot({ path: foto(`${w}x${h}-${tema}-${escala * 100}.png`) });
      if (w === 1024 && h === 600) await page.screenshot({ path: foto(`1024x600-${tema}-${escala * 100}.png`) });
      await ctx.close();
    }
  }

  // ── 2. o que o protótipo promete, tocando ──
  S.pedidos = pedidosIniciais();
  S.pausas = [];
  {
    const { ctx, page, erros } = await abrir({ w: 1280, h: 800 });
    ok((await page.locator('.k-aparelho').count()) === 0, 'com pessoa logada o cabeçalho não mostra aparelho nem IP');
    const fontes = await page.evaluate(() => ({
      item: parseFloat(getComputedStyle(document.querySelector('.k-it')).fontSize),
      comp: parseFloat(getComputedStyle(document.querySelector('.k-comp')).fontSize),
      obs: parseFloat(getComputedStyle(document.querySelector('.k-obs')).fontSize),
      tag: parseFloat(getComputedStyle(document.querySelector('.k-tag')).fontSize),
      avancar: document.querySelector('.k-avancar').getBoundingClientRect().height,
      compCor: getComputedStyle(document.querySelector('.k-comp')).color,
      compPeso: getComputedStyle(document.querySelector('.k-comp')).fontWeight,
      obsCor: getComputedStyle(document.querySelector('.k-obs')).color,
      obsPeso: getComputedStyle(document.querySelector('.k-obs')).fontWeight,
      obsEtq: getComputedStyle(document.querySelector('.k-obs .k-tag')).backgroundColor,
      tinta: getComputedStyle(document.querySelector('.k-d')).color,
      // o vermelho do tema (`--k-destaque`), resolvido como cor pelo próprio navegador
      vermelho: (() => {
        const s = document.createElement('span');
        s.style.color = 'var(--k-destaque)';
        document.querySelector('.k-comp').appendChild(s);
        const c = getComputedStyle(s).color;
        s.remove();
        return c;
      })(),
    }));
    ok(fontes.item === 20 && fontes.comp === 16 && fontes.obs === 16 && fontes.tag === 13, `letras: item ${fontes.item}, complemento ${fontes.comp}, obs ${fontes.obs}, etiqueta ${fontes.tag}`);
    // Adicionais e observação em vermelho e negrito (pedido do dono, 04/12/2026); o nome do item segue na tinta.
    ok(fontes.vermelho !== fontes.tinta && fontes.compCor === fontes.vermelho && fontes.obsCor === fontes.vermelho,
      `adicionais e observação no vermelho do tema (${fontes.compCor} · ${fontes.obsCor}; tinta ${fontes.tinta})`);
    ok(Number(fontes.compPeso) >= 800 && Number(fontes.obsPeso) >= 800, `adicionais e observação em negrito (${fontes.compPeso} · ${fontes.obsPeso})`);
    ok(fontes.obsEtq === fontes.vermelho, `etiqueta OBS vermelha cheia (${fontes.obsEtq})`);
    ok(fontes.avancar >= 48, `botão de avançar ${fontes.avancar} px`);
    const comp = await page.locator('[data-kds-cartao="b12"] .k-comp li').allTextContents();
    // São 2 lanches: a linha diz o total e quantos vão em cada um (pedido do dono, 02/01/2027).
    ok(JSON.stringify(comp) === JSON.stringify(['sem cebola (nos 2)', '+ 2x bacon (1 em cada)']), `complementos um por linha: ${JSON.stringify(comp)}`);
    // o cartão da foto do dono (12/11): a senha grande à DIREITA, as etiquetas à esquerda, a quantidade sem "×"
    const lados = await page.evaluate(() => {
      const c = document.querySelector('[data-kds-cartao="b12"]');
      const cab = c.querySelector('.k-cab').getBoundingClientRect();
      const ident = c.querySelector('.k-ident').getBoundingClientRect();
      const tag = c.querySelector('.k-etqs .k-tag').getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(c.querySelector('.k-cab')).paddingRight);
      return { folga: Math.round(cab.right - pad - ident.right), identEsq: ident.left, tagEsq: tag.left, ident: c.querySelector('.k-ident').textContent, q: c.querySelector('.k-q').textContent };
    });
    ok(Math.abs(lados.folga) <= 1 && lados.identEsq > lados.tagEsq, `senha à direita: "${lados.ident}" encostada na borda direita (folga ${lados.folga} px), etiqueta à esquerda`);
    ok(lados.ident === 'B-12' && lados.q === '2', `senha "${lados.ident}" e quantidade "${lados.q}" (sem "Senha" e sem "×")`);
    // o rodapé: "Preparo 15 min" e "faltam N min" ao lado do tempo e do botão
    const prazo = (await page.locator('[data-kds-cartao="b12"] [data-kds-prazo]').innerText()).replace(/\s+/g, ' ');
    ok(/Preparo 15 min/.test(prazo) && /faltam 1[01] min/.test(prazo), `rodapé com o prazo: "${prazo}"`);
    const prazoM7 = (await page.locator('[data-kds-cartao="m7"] [data-kds-prazo]').innerText()).trim();
    ok(prazoM7 === 'Em preparo', `sem tempo de preparo o rodapé mostra a etapa ("${prazoM7}")`);
    // a caixinha: marca e desmarca o item, só nesta tela
    const chk = page.locator('[data-kds-cartao="b12"] [data-kds-chk]').first();
    await chk.click();
    ok((await chk.getAttribute('aria-pressed')) === 'true' && (await page.locator('[data-kds-cartao="b12"] .k-it.feito').count()) === 1, 'caixinha: o toque marca o item (riscado)');
    await chk.click();
    ok((await chk.getAttribute('aria-pressed')) === 'false' && (await page.locator('[data-kds-cartao="b12"] .k-it.feito').count()) === 0, 'caixinha: o segundo toque desmarca');
    ok((await page.locator('[data-kds-cartao="b15"] [data-kds-item="tirar"] [data-kds-chk]').count()) === 0, 'o item que sai (TIRAR) não tem caixinha');
    // cartão neutro: o fundo do cabeçalho é o do cartão; a cor fica só no selo do tempo
    const cores = await page.evaluate(() => {
      const c = document.querySelector('[data-kds-cartao="m7"]');
      return { cab: getComputedStyle(c.querySelector('.k-cab')).backgroundColor, card: getComputedStyle(c).backgroundColor, selo: getComputedStyle(c.querySelector('.k-tempo')).backgroundColor, botao: getComputedStyle(c.querySelector('.k-avancar')).backgroundColor };
    });
    ok(cores.cab === cores.card && cores.selo === 'rgb(217, 45, 32)', `m7 (13 min): cabeçalho neutro ${cores.cab}, selo vermelho ${cores.selo}`);
    ok(cores.botao !== 'rgb(217, 45, 32)', `botão de avançar neutro (${cores.botao})`);
    ok((await page.locator('[data-kds-cartao="m7"] .k-tag.atraso').count()) === 1, 'm7 com a etiqueta "Atrasado" em contorno');
    // encomenda: neutra, "começa", sem "Atrasado", e fora do contador
    const enc = await page.locator('[data-kds-cartao="d250"]').innerText();
    ok(/COMEÇA/i.test(enc) && /ENCOMENDA · PARA/i.test(enc), `encomenda: "começa" e "para HH:MM" (${umaLinha(enc, 80)})`);
    ok((await page.locator('[data-kds-cartao="d250"].t-agenda').count()) === 1, 'encomenda: cartão neutro (t-agenda)');
    ok((await page.locator('[data-kds-cartao="d250"] .k-tag.atraso').count()) === 0, 'encomenda: sem "Atrasado" (aceita há 95 min)');
    const atrasados = await page.locator('.k-etapa', { hasText: 'Atrasados' }).locator('b').innerText();
    ok(atrasados === '1', `"Atrasados" conta só o m7 (${atrasados})`);
    const res = await page.locator('.k-res-lista').innerText().catch(() => '');
    ok(!/Mini X-Burger/.test(res), 'resumo: a encomenda que aguarda não entra no que falta produzir');
    const longo = await page.evaluate(() => {
      const c = document.querySelector('[data-kds-cartao="b14"]');
      return { obs: c.querySelector('.k-obs').scrollWidth <= c.querySelector('.k-obs').clientWidth + 1, card: c.scrollWidth <= c.clientWidth + 1 };
    });
    ok(longo.obs && longo.card, 'b14: a observação sem espaço quebra a linha, nada cortado');

    // toque: "Aguarde…" e o aviso curto com o que o servidor fez
    await page.click('[data-kds-cartao="b12"] .k-avancar');
    ok((await page.locator('[data-kds-cartao="b12"] .k-avancar').innerText()).toLowerCase().includes('aguarde'), 'toque: o botão diz "Aguarde…" enquanto o servidor responde');
    await page.waitForSelector('.k-toast.on');
    const toast1 = await page.locator('.k-toast').innerText();
    ok(/Senha B-12 → Pronto/i.test(toast1), `aviso do toque: "${toast1}"`);
    // recusa aparece (R15): a tela velha toca um cartão que já mudou noutro aparelho
    S.pedidos.find((p) => p.id === 'd241').status = 'preparo';
    await page.click('[data-kds-cartao="d241"] .k-avancar');
    await page.waitForFunction(() => /já mudou de etapa/.test(document.querySelector('.k-toast')?.textContent || ''), null, { timeout: 5000 });
    ok(true, 'recusa do servidor aparece no aviso ("já mudou de etapa")');
    ok((await page.locator('.k-toast').getAttribute('data-erro')) === 'true', 'recusa com o desenho de erro');

    // o cancelado chega pelo tempo real: fica até o Ciente
    S.fila.push(['producao:atualizado', { tipo: 'cancelado', pedidoId: 'm3', em: new Date().toISOString() }]);
    await page.waitForSelector('.k-rodape.danger', { timeout: 15000 });
    const rod = await page.locator('.k-rodape').innerText();
    ok(/URGENTE/i.test(rod) && /Cancelado — Mesa 3/.test(rod) && /CIENTE/i.test(rod), `rodapé urgente com Ciente: ${umaLinha(rod)}`);
    const fundoRod = await page.evaluate(() => getComputedStyle(document.querySelector('.k-rodape')).backgroundColor);
    ok(fundoRod === 'rgb(255, 255, 255)', `rodapé claro, sem fundo vermelho (${fundoRod})`);
    const anim = await page.evaluate(() => getComputedStyle(document.querySelector('.k-letreiro')).animationName);
    ok(anim === 'none', `o aviso fica parado (animação: ${anim})`);
    // um segundo aviso (do cadastro, info): "2 avisos" abre a lista; o cancelado continua na faixa
    S.fila.push(['kds:alerta', { id: 'a1', titulo: 'Lavar as mãos', detalhe: 'Todos da cozinha', prioridade: 'info', duracaoSeg: 60, em: new Date().toISOString() }]);
    await page.waitForFunction(() => /2 avisos/.test(document.querySelector('.k-mais')?.textContent || ''), null, { timeout: 15000 });
    await page.waitForTimeout(2500);
    ok(/Cancelado — Mesa 3/.test(await page.locator('.k-rodape').innerText()), 'o cancelado segue na faixa (não sai sozinho)');
    await page.click('.k-mais');
    await page.waitForSelector('.k-lista');
    const medLista = await medir(page);
    ok(medLista.achados.length === 0 && medLista.pequenos.length === 0, `lista de avisos aberta: ${[...medLista.achados, ...medLista.pequenos].slice(0, 3).join(' | ')}`);
    const lista = await page.locator('.k-lista').innerText();
    // C12 (correção do dono): o cancelado só manda NÃO PREPARAR — o que já saiu pode ir para outro pedido
    ok(/Não preparar este pedido/.test(lista) && !/Descartar/i.test(lista), `o cancelado só diz "Não preparar este pedido": ${umaLinha(lista, 120)}`);
    ok(lista.indexOf('Cancelado') < lista.indexOf('Lavar as mãos'), 'lista: o urgente primeiro');
    await page.screenshot({ path: foto('1280-lista-avisos.png') });
    await page.keyboard.press('Escape');
    await page.click('.k-ciente');
    await page.waitForFunction(() => !/Cancelado/.test(document.querySelector('.k-rodape')?.textContent || ''), null, { timeout: 5000 });
    ok(/Lavar as mãos/.test(await page.locator('.k-rodape').innerText()), 'Ciente: o cancelado sai e o próximo assume');

    // Finalizar todos: diálogo da tela, só o visível (o cancelado não entra), aviso com o número
    await page.click('.k-etapa:has-text("A iniciar")');
    const visiveis = await page.locator('.k-card:not(.cancelado)').count();
    await page.click('[aria-haspopup="dialog"]');
    const dlg = await page.locator('.k-dialogo').innerText();
    ok(new RegExp(`os ${visiveis} pedidos`).test(dlg) && /escondido/.test(dlg), `diálogo: ${umaLinha(dlg, 120)}`);
    await page.click('.k-dialogo .k-bt.pri');
    await page.waitForFunction((n) => new RegExp(`${n} pedidos? finalizados?`).test(document.querySelector('.k-toast')?.textContent || ''), visiveis, { timeout: 5000 });
    ok(S.ultimosFinalizados.length === visiveis, `finalizou só os ${visiveis} da tela (${S.ultimosFinalizados.join(',')})`);

    // gaveta: histórico › Ações (quem fez); o de avisos tem a parte 5
    await page.click('[aria-label^="Histórico"]');
    await page.click('[aria-label="O que ver no histórico"] button:has-text("Ações")');
    await page.waitForSelector('.k-h:has-text("Ana Souza")');
    ok(/Ana Souza/.test(await page.locator('.k-gaveta').innerText()), 'gaveta › Histórico › Ações mostra quem fez');
    await page.screenshot({ path: foto('1280-gaveta-historico.png') });
    await page.keyboard.press('Escape');

    // faixas: falha de leitura, KDS pela internet numa loja com servidor, sem conexão
    S.filaFalha = true;
    S.nuvem = false;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    S.fila.push(['producao:atualizado', { tipo: 'novo', pedidoId: 'x' }]);
    await page.waitForSelector('.k-faixa:has-text("Não consegui ler a fila")', { timeout: 15000 });
    ok(true, 'faixa clara de falha de leitura, com "Tentar agora"');
    const fundoFaixa = await page.evaluate(() => getComputedStyle(document.querySelector('.k-faixa')).backgroundColor);
    ok(fundoFaixa === 'rgb(255, 255, 255)', `faixa clara (${fundoFaixa})`);
    S.filaFalha = false;
    S.nuvem = true;
    await page.click('.k-fbt');
    await page.waitForSelector('.k-faixa:has-text("aberto pela internet")', { timeout: 10000 });
    ok(/Regem neste PC/.test(await page.locator('.k-faixas').innerText()), 'R15: a faixa manda abrir pelo atalho "Regem neste PC"');
    await page.screenshot({ path: foto('1280-faixas.png') });
    S.semSocket = true;
    await page.waitForSelector('.k-faixa:has-text("Sem conexão")', { timeout: 30000 });
    const semCon = await page.evaluate(() => getComputedStyle(document.querySelector('.k-vermelho')).color);
    ok(semCon === 'rgb(180, 35, 28)', `"Sem conexão" só a palavra em vermelho (${semCon})`);
    ok(erros.length === 0, `sem erro na página: ${erros.join(' | ')}`);
    await ctx.close();
  }

  // ── 3. os avisos de cada tela e a faixa da pausa ──
  S.pedidos = pedidosIniciais();
  S.semSocket = false;
  S.nuvem = false;
  S.avisosK1 = null;
  S.pausas = [{ canal: 'ifood', nome: 'iFood', ate: new Date(Date.now() + 299_000).toISOString(), fimDoDia: false, motivo: 'Trocando o gás' }];
  {
    const { ctx, page, erros } = await abrir({ w: 1280, h: 800 });
    // a faixa nos minutos do aviso: "reabre em 5 min", contador em âmbar, faixa clara
    await page.waitForSelector('.k-pausa.logo', { timeout: 10000 });
    const pausa = await page.locator('.k-pausa').innerText();
    ok(/iFood reabre em 5 min/.test(pausa) && /Trocando o gás/.test(pausa) && /faltam/i.test(pausa), `faixa da pausa: ${umaLinha(pausa)}`);
    const corPausa = await page.evaluate(() => ({
      t: getComputedStyle(document.querySelector('.k-pausa .t')).color,
      fundo: getComputedStyle(document.querySelector('.k-pausas')).backgroundColor,
    }));
    ok(corPausa.t === 'rgb(138, 90, 0)' && corPausa.fundo === 'rgb(255, 255, 255)', `contador âmbar ${corPausa.t}, faixa clara ${corPausa.fundo}`);
    await page.screenshot({ path: foto('1280-pausa.png') });
    // reabriu: a faixa sai e o rodapé avisa
    S.pausas = [];
    S.fila.push(['kds:pausa', { em: new Date().toISOString() }]);
    await page.waitForSelector('.k-pausa', { state: 'detached', timeout: 15000 });
    await page.waitForSelector('.k-rodape.ok', { timeout: 5000 });
    ok(/iFood reabriu/.test(await page.locator('.k-rodape').innerText()), 'reabriu: o rodapé avisa "iFood reabriu"');
    // a tela de preparo não recebe o aviso de gestão; recebe o de estoque
    S.fila.push(['kds:alerta', { id: 'g1', titulo: 'Compra recebida: Hortifrúti', detalhe: 'Itens entraram no estoque.', prioridade: 'info', tipo: 'gestao', duracaoSeg: 60, em: new Date().toISOString() }]);
    S.fila.push(['kds:alerta', { id: 'e1', titulo: 'Produto esgotado no cardápio', detalhe: 'Batata frita G', prioridade: 'alta', tipo: 'estoque', duracaoSeg: 60, em: new Date().toISOString() }]);
    await page.waitForFunction(() => /Produto esgotado/.test(document.querySelector('.k-rodape')?.textContent || ''), null, { timeout: 15000 });
    await page.waitForTimeout(1500);
    ok(!/Compra recebida/.test(await page.locator('.k-pe').innerText()), 'o aviso de gestão não toca na tela de preparo');
    // a aba "Avisos": liga a gestão e salva — manda só o que mudou
    await page.click('[aria-label="Configurar este KDS"]');
    await page.click('.k-gtab:has-text("Avisos")');
    await page.waitForSelector('.k-tipos');
    const travados = await page.locator('.k-liga:disabled').count();
    ok(travados === 2, `cancelado e alterado travados (${travados})`);
    await page.click('[aria-label^="Avisos de gestão"]');
    ok(/não salvas/.test(await page.locator('.k-gpe').innerText()), 'rascunho: "Alterações ainda não salvas"');
    const medAv = await medir(page);
    ok(medAv.achados.length === 0 && medAv.pequenos.length === 0, `aba Avisos: ${[...medAv.achados, ...medAv.pequenos].slice(0, 3).join(' | ')}`);
    await page.screenshot({ path: foto('1280-aba-avisos.png') });
    await page.click('.k-gpe .k-bt.pri');
    await page.waitForSelector('.k-gaveta', { state: 'detached', timeout: 5000 });
    ok(JSON.stringify(S.avisosPut) === JSON.stringify({ avisos: { gestao: true } }), `salvar manda só o que mudou: ${JSON.stringify(S.avisosPut)}`);
    await page.waitForFunction(() => /Avisos desta tela salvos/.test(document.querySelector('.k-toast')?.textContent || ''), null, { timeout: 5000 });
    ok(true, 'aviso "Avisos desta tela salvos"');
    // agora a gestão chega (pela faixa ou pela lista — "2 avisos" já podia estar na tela antes dele)
    S.fila.push(['kds:alerta', { id: 'g2', titulo: 'Contagem: Câmara fria', detalhe: 'Hora de contar', prioridade: 'info', tipo: 'gestao', duracaoSeg: 60, em: new Date().toISOString() }]);
    let chegou = false;
    for (let i = 0; i < 30 && !chegou; i++) {
      await page.waitForTimeout(500);
      const rod = await page.locator('.k-rodape').innerText().catch(() => '');
      if (/Contagem: Câmara fria/.test(rod)) chegou = true;
      else if (await page.locator('.k-mais').count()) {
        if (!(await page.locator('.k-lista').count())) await page.click('.k-mais');
        chegou = /Contagem: Câmara fria/.test(await page.locator('.k-lista').innerText().catch(() => ''));
        if (!chegou) await page.keyboard.press('Escape');
      }
    }
    ok(chegou, 'depois de ligar, o aviso de gestão chega');
    ok(erros.length === 0, `sem erro na página (avisos e pausa): ${erros.join(' | ')}`);
    await ctx.close();
  }

  // ── 4. cada origem, o cancelado e o pedido alterado ──
  Object.assign(S, { pedidos: pedidosIniciais(), pausas: [], semSocket: false, nuvem: false, filaFalha: false, vistos: [] });
  {
    const { ctx, page, erros } = await abrir({ w: 1280, h: 800 });
    const cab = async (id) => (await page.locator(`[data-kds-cartao="${id}"] .k-cab`).innerText()).replace(/\s+/g, ' ').trim();
    const cartao = async (id) => (await page.locator(`[data-kds-cartao="${id}"]`).innerText()).replace(/\s+/g, ' ').trim();
    // o cabeçalho da foto (12/11): as etiquetas e a senha sem a palavra "Senha" (o leitor de tela segue ouvindo "Senha B-12")
    const ident = async (id) => (await page.locator(`[data-kds-cartao="${id}"] .k-ident`).innerText()).replace(/\s+/g, ' ').trim();
    let t = await cab('b12');
    ok((await ident('b12')) === 'B-12' && /Balcão/i.test(t) && !/#|ifood|99|totem/i.test(t), `balcão: a senha B e a etiqueta Balcão, sem canal ("${t}")`);
    ok(/^Senha B-12,/.test((await page.locator('[data-kds-cartao="b12"]').getAttribute('aria-label')) ?? ''), 'o leitor de tela ouve "Senha B-12"');
    t = await cab('m7');
    ok((await ident('m7')) === 'Mesa 7', `mesa: "${t}"`);
    t = await cab('b14');
    ok((await ident('b14')) === 'B-14' && /Totem/i.test(t) && /Viagem/i.test(t), `totem: o canal e "Viagem" ("${t}")`);
    ok((await page.locator('[data-kds-cartao="b14"] .k-etqs .k-tag.cheia').first().innerText()).toUpperCase() === 'VIAGEM', 'Viagem cheia, antes do canal');
    t = await cab('d241');
    ok((await ident('d241')) === 'D-241' && /Delivery/i.test(t) && /iFood #4821/i.test(t), `iFood: a senha D, a palavra Delivery e o número do iFood ("${t}")`);
    t = await cartao('d243');
    ok(/99Food #77102/i.test(t) && /Entregador chegou/i.test(t) && /Carlos/.test(t) && /código 5519/i.test(t), `99: o número, o entregador que chegou e o código de coleta ("${umaLinha(t)}")`);
    t = await cab('d244');
    ok((await ident('d244')) === 'D-244' && /Anota Aí/i.test(t), `Anota Aí: "${t}"`);
    t = await cab('d250');
    ok(/Cardápio Regem/i.test(t) && /Encomenda · para \d{2}:\d{2}/i.test(t), `cardápio com encomenda: "${t}"`);
    // cancelado pelo canal: cinza, "Cancelado", sem botão de avançar, fora das etapas
    const canc = page.locator('[data-kds-cartao="d245"]');
    ok((await canc.count()) === 1 && /\bcancelado\b/.test((await canc.getAttribute('class')) ?? ''), 'cancelado: o cartão aparece cinza');
    t = await cab('d245');
    ok(/Cancelado/i.test(t) && /iFood #5530/i.test(t) && (await canc.locator('.k-avancar:not([data-kds-ciente])').count()) === 0, `cancelado: a etiqueta e nenhum botão de avançar ("${t}")`);
    // 16/11/2026: o cancelado sai da tela pelo "Ciente" (antes ficava 30 min, sem botão)
    ok(/^ciente$/i.test((await canc.locator('[data-kds-ciente]').innerText()).trim()), 'cancelado: o botão "Ciente" tira o cartão da tela');

    // alterado e ainda não visto (já estava assim na 1ª leitura): o aviso invertido, a exclamação, NOVO e TIRAR — e nada
    // no rodapé (a 1ª leitura é a base; o som que repete cobre o que já estava na tela)
    const b15 = page.locator('[data-kds-cartao="b15"]');
    ok((await b15.locator('[data-kds-alterado]').count()) === 1 && (await ident('b15')).startsWith('!'), 'alterado não visto: o aviso "Pedido alterado" e a exclamação');
    const novo = await b15.locator('[data-kds-item="novo"]').innerText();
    const tirar = await b15.locator('[data-kds-item="tirar"]').innerText();
    ok(/X-Bacon/.test(novo) && /Novo/i.test(novo) && /X-Burger/.test(tirar) && /Tirar/i.test(tirar), `NOVO e TIRAR nos itens ("${umaLinha(novo, 40)}" · "${umaLinha(tirar, 40)}")`);
    ok(!/Pedido alterado/i.test(await page.locator('.k-pe').innerText()), 'na 1ª leitura o rodapé não repete o alterado');

    // C9 (RE-6/RE-8): o pedido que trocou de tipo — o aviso diz "AGORA É RETIRADA" e que a embalagem e o destino mudaram;
    // sem a troca, volta o "Pedido alterado" de sempre.
    const b15Dado = S.pedidos.find((p) => p.id === 'b15');
    b15Dado.tipoMudou = { para: 'retirada', em: b15Dado.alteradoEm };
    S.fila.push(['producao:atualizado', { tipo: 'atualizado', pedidoId: 'b15' }]);
    await page.waitForFunction(() => /AGORA É RETIRADA/.test(document.querySelector('[data-kds-cartao="b15"] [data-kds-alterado]')?.textContent || ''), null, { timeout: 15000 });
    const troca = await b15.locator('[data-kds-alterado]').innerText();
    ok(
      (await b15.locator('[data-kds-troca-de-tipo="retirada"]').count()) === 1 && /A embalagem e o destino mudaram/.test(troca) && !/Pedido alterado/i.test(troca),
      `troca de tipo: "AGORA É RETIRADA" no aviso ("${umaLinha(troca, 80)}")`,
    );
    await b15.screenshot({ path: foto('1280-agora-e-retirada.png') });
    delete b15Dado.tipoMudou;
    S.fila.push(['producao:atualizado', { tipo: 'atualizado', pedidoId: 'b15' }]);
    await page.waitForFunction(() => /Pedido alterado/i.test(document.querySelector('[data-kds-cartao="b15"] [data-kds-alterado]')?.textContent || ''), null, { timeout: 15000 });
    ok((await b15.locator('[data-kds-troca-de-tipo]').count()) === 0, 'sem a troca de tipo, o aviso volta a "Pedido alterado"');

    // o pedido muda enquanto a tela está aberta: o rodapé avisa (urgente, com o que mudou) até o "Visto"
    const quando = new Date().toISOString();
    const d244 = S.pedidos.find((p) => p.id === 'd244');
    Object.assign(d244, { obs: 'ALTERADO', alteracaoNaoVista: true, alteradoEm: quando });
    d244.itens = [d244.itens[0], { ...d244.itens[1], status: 'removido', mudouEm: quando }, { id: 'i21', quantidade: 1, descricao: 'Batata frita P', status: 'novo', mudouEm: quando }];
    S.fila.push(['producao:atualizado', { tipo: 'alterado', pedidoId: 'd244' }]);
    await page.waitForFunction(() => /Pedido alterado — Senha D-244/i.test(document.querySelector('.k-rodape')?.textContent || ''), null, { timeout: 15000 });
    const rodAlt = await page.locator('.k-rodape').innerText();
    ok(/troca de 2 Coca-Cola lata 350 ml por 1 Batata frita P/i.test(rodAlt) && /Visto/i.test(rodAlt), `rodapé do alterado: "${umaLinha(rodAlt)}"`);
    ok((await page.locator('.k-rodape.danger').count()) === 1, 'o alterado é urgente no rodapé');
    await page.screenshot({ path: foto('1280-alterado.png') });
    // "Visto" no cartão: o aviso sai do cartão e do rodapé, o item tirado sai, fica a etiqueta "Alterado"
    await page.locator('[data-kds-cartao="d244"] [data-kds-visto]').click();
    await page.waitForSelector('[data-kds-cartao="d244"] [data-kds-alterado]', { state: 'detached', timeout: 8000 });
    t = await cartao('d244');
    ok(S.vistos.includes('d244') && !/Coca-Cola/.test(t) && /Batata frita P/.test(t) && /Alterado/i.test(t), `"Visto" no cartão: o item tirado sai e fica "Alterado" ("${umaLinha(t)}")`);
    ok(!/Pedido alterado — Senha D-244/i.test(await page.locator('.k-pe').innerText()), '"Visto" no cartão tira o aviso do rodapé');
    // "Visto" no rodapé é o mesmo do cartão
    const quando2 = new Date().toISOString();
    const m3 = S.pedidos.find((p) => p.id === 'm3');
    Object.assign(m3, { obs: 'ALTERADO', alteracaoNaoVista: true, alteradoEm: quando2 });
    m3.itens = [...m3.itens, { id: 'i22', quantidade: 1, descricao: 'Refrigerante 600 ml', status: 'novo', mudouEm: quando2 }];
    S.fila.push(['producao:atualizado', { tipo: 'alterado', pedidoId: 'm3' }]);
    await page.waitForFunction(() => /Pedido alterado — Mesa 3/i.test(document.querySelector('.k-rodape')?.textContent || ''), null, { timeout: 15000 });
    ok(/\+ 1 Refrigerante 600 ml/.test(await page.locator('.k-rodape').innerText()), 'rodapé: o item que entrou');
    await page.click('.k-rodape .k-ciente');
    await page.waitForSelector('[data-kds-cartao="m3"] [data-kds-alterado]', { state: 'detached', timeout: 8000 });
    ok(S.vistos.includes('m3'), '"Visto" no rodapé marca o pedido como o do cartão');
    ok(erros.length === 0, `sem erro na página (origens e alterado): ${erros.join(' | ')}`);
    await ctx.close();
  }

  // ── 4b. CLIENTE ALTERANDO (mig 517): a faixa e o que ele quer, o "Pronto" parado, o rodapé "Pausado"; a trava acaba e o
  //       cartão volta ao normal (o "Pronto" anda), sem o rodapé ──
  for (const tema of ['claro', 'escuro']) {
    // a fila de novo a cada tema: o claro termina a trava no fim (o "fim da trava" abaixo)
    Object.assign(S, { pedidos: [...pedidosIniciais(), pedidoTravado()], pausas: [], semSocket: false, nuvem: false, filaFalha: false, vistos: [] });
    const { ctx, page, erros } = await abrir({ w: 1280, h: 900, tema });
    const c246 = page.locator('[data-kds-cartao="d246"]');
    await c246.waitFor({ timeout: 15000 });
    const faixa = await c246.locator('[data-kds-trava]').innerText();
    ok(/Cliente alterando/i.test(faixa) && /até \d{2}:\d{2}/.test(faixa) && /Segure o pedido/i.test(faixa), `${tema}: a faixa "Cliente alterando" ("${umaLinha(faixa, 80)}")`);
    ok(/Batata frita média/.test(await c246.locator('[data-kds-trava-quer]').innerText()), `${tema}: o que o cliente quer no cartão`);
    const espera = c246.locator('[data-kds-espera-cliente]');
    ok((await espera.count()) === 1 && (await espera.isDisabled()) && /Aguarde o cliente/i.test(await espera.innerText()), `${tema}: o "Pronto" parado ("Aguarde o cliente")`);
    await page.waitForFunction(() => /Cliente alterando — Senha D-246/i.test(document.querySelector('.k-pe')?.textContent || ''), null, { timeout: 15000 });
    ok(true, `${tema}: o rodapé "Pausado" com a senha`);
    await c246.screenshot({ path: foto(`1280-${tema}-cliente-alterando.png`) });
    if (tema === 'claro') {
      // a trava acaba (o cliente confirmou): a faixa e o rodapé saem e o "Pronto" volta
      S.pedidos.find((p) => p.id === 'd246').travadoAte = null;
      S.fila.push(['producao:atualizado', { tipo: 'status', pedidoId: 'd246' }]);
      await page.waitForSelector('[data-kds-cartao="d246"] [data-kds-trava]', { state: 'detached', timeout: 15000 });
      ok((await c246.locator('[data-kds-espera-cliente]').count()) === 0 && (await c246.locator('.k-avancar').isEnabled()), 'a trava acabou: o "Pronto" volta');
      await page.waitForFunction(() => !/Cliente alterando — Senha D-246/i.test(document.querySelector('.k-pe')?.textContent || ''), null, { timeout: 15000 });
      ok(true, 'a trava acabou: o rodapé "Pausado" sai sozinho');
    }
    ok(erros.length === 0, `${tema}: sem erro na página (cliente alterando): ${erros.join(' | ')}`);
    await ctx.close();
  }

  // ── 4c. O CLIENTE QUER CANCELAR (C12, `mockups/regem-cancelamento-pelo-cliente.html`): a mesma trava com o "quer" =
  //       "Cancelar o pedido" — a faixa sem a hora (o prazo é técnico), sem o "O cliente quer", o "Aguarde a equipe" e o
  //       rodapé; a equipe cancela → "Cancelado pelo cliente" e só "Não preparar este pedido" (correção do dono) ──
  for (const tema of ['claro', 'escuro']) {
    Object.assign(S, {
      pedidos: [...pedidosIniciais(), { ...pedidoTravado(), travaQuer: 'Cancelar o pedido', travadoAte: daqui(720) }],
      pausas: [], semSocket: false, nuvem: false, filaFalha: false, vistos: [],
    });
    const { ctx, page, erros } = await abrir({ w: 1280, h: 900, tema });
    const c246 = page.locator('[data-kds-cartao="d246"]');
    await c246.waitFor({ timeout: 15000 });
    const faixa = await c246.locator('[data-kds-trava]').innerText();
    ok(/Cliente quer cancelar/i.test(faixa) && !/até \d{2}:\d{2}/.test(faixa) && /a equipe está vendo com o cliente/i.test(faixa),
      `${tema}: a faixa "Cliente quer cancelar", sem a hora ("${umaLinha(faixa, 80)}")`);
    ok((await c246.locator('[data-kds-trava-cancelar]').count()) === 1 && (await c246.locator('[data-kds-trava-quer]').count()) === 0,
      `${tema}: a marca da pausa de cancelar e sem o "O cliente quer"`);
    const espera = c246.locator('[data-kds-espera-cliente]');
    ok((await espera.count()) === 1 && (await espera.isDisabled()) && /Aguarde a equipe/i.test(await espera.innerText()), `${tema}: o "Pronto" parado ("Aguarde a equipe")`);
    await page.waitForFunction(() => /Cliente quer cancelar — Senha D-246/i.test(document.querySelector('.k-pe')?.textContent || ''), null, { timeout: 15000 });
    ok(true, `${tema}: o rodapé "Pausado" diz que o cliente quer cancelar`);
    await c246.screenshot({ path: foto(`1280-${tema}-cliente-quer-cancelar.png`) });
    if (tema === 'claro') {
      // a equipe cancelou: o aviso de cancelado diz "pelo cliente" (só a marca chega) e só manda não preparar
      S.fila.push(['producao:atualizado', { tipo: 'cancelado', pedidoId: 'd246', peloCliente: true, em: new Date().toISOString() }]);
      await page.waitForFunction(() => /Cancelado pelo cliente — Senha D-246/i.test(document.querySelector('.k-rodape')?.textContent || ''), null, { timeout: 15000 });
      ok(true, 'cancelado pela equipe a pedido do cliente: "Cancelado pelo cliente" no rodapé');
      const todos = await page.evaluate(() => document.body.innerText);
      ok(!/Descartar o que já saiu/i.test(todos), 'nada de "Descartar o que já saiu" (correção do dono)');
    }
    ok(erros.length === 0, `${tema}: sem erro na página (cliente quer cancelar): ${erros.join(' | ')}`);
    await ctx.close();
  }

  // ── 4d. CONFERIR O ENDEREÇO (mig 652): o pedido do Anota AI que parece fora da área — a mesma trava, com a hora, sem o "O cliente
  //       quer" e com o "Aguarde a equipe" (quem decide é ela, não o cliente) ──
  for (const tema of ['claro', 'escuro']) {
    Object.assign(S, {
      pedidos: [...pedidosIniciais(), { ...pedidoTravado(), travaQuer: 'Conferir o endereço antes de fazer: parece fora da área de entrega', travadoAte: daqui(9) }],
      pausas: [], semSocket: false, nuvem: false, filaFalha: false, vistos: [],
    });
    const { ctx, page, erros } = await abrir({ w: 1280, h: 900, tema });
    const c246 = page.locator('[data-kds-cartao="d246"]');
    await c246.waitFor({ timeout: 15000 });
    const faixa = await c246.locator('[data-kds-trava]').innerText();
    ok(/Conferir o endereço/i.test(faixa) && /até \d{2}:\d{2}/.test(faixa) && /a equipe está conferindo/i.test(faixa),
      `${tema}: a faixa "Conferir o endereço", com a hora ("${umaLinha(faixa, 110)}")`);
    ok((await c246.locator('[data-kds-trava-quer]').count()) === 0 && !/cliente alterando/i.test(await c246.innerText()), `${tema}: nada de "O cliente quer" nem "Cliente alterando"`);
    const espera = c246.locator('[data-kds-espera-cliente]');
    ok((await espera.count()) === 1 && (await espera.isDisabled()) && /Aguarde a equipe/i.test(await espera.innerText()), `${tema}: o "Pronto" parado ("Aguarde a equipe")`);
    await page.waitForFunction(() => /Conferir o endereço — Senha D-246/i.test(document.querySelector('.k-pe')?.textContent || ''), null, { timeout: 15000 });
    ok(true, `${tema}: o rodapé "Pausado" diz que é para conferir o endereço`);
    await c246.screenshot({ path: foto(`1280-${tema}-conferir-o-endereco.png`) });
    ok(erros.length === 0, `${tema}: sem erro na página (conferir o endereço): ${erros.join(' | ')}`);
    await ctx.close();
  }

  // ── 4e. O CLIENTE PAGANDO NO PIX (TR-9, pedido do dono de 31/12/2026): a faixa avisa com a hora, e o "Pronto" SEGUE (a comida é a
  //       mesma); no KDS de despacho, o "Despachar" e o "Entregue ao entregador" esperam, e a retirada ainda chama a senha ──
  const PAGANDO = 'Pagar no Pix agora (R$ 30,50): espere o pagamento cair antes de despachar';
  for (const tema of ['claro', 'escuro']) {
    Object.assign(S, {
      pedidos: [...pedidosIniciais(), { ...pedidoTravado(), travaQuer: PAGANDO, travadoAte: daqui(9) }],
      pausas: [], semSocket: false, nuvem: false, filaFalha: false, vistos: [],
    });
    const { ctx, page, erros } = await abrir({ w: 1280, h: 900, tema });
    const c246 = page.locator('[data-kds-cartao="d246"]');
    await c246.waitFor({ timeout: 15000 });
    const faixa = umaLinha(await c246.locator('[data-kds-trava-pagamento]').innerText(), 200);
    ok(/Cliente pagando no Pix/i.test(faixa) && /até \d{2}:\d{2}/.test(faixa) && /só sai da loja depois que o pagamento cair/i.test(faixa), `${tema}: a faixa "Cliente pagando no Pix", com a hora ("${faixa}")`);
    ok((await c246.locator('[data-kds-trava-quer]').count()) === 0 && !/cliente alterando/i.test(await c246.innerText()), `${tema}: nada de "O cliente quer" nem "Cliente alterando"`);
    ok((await c246.locator('[data-kds-espera-cliente]').count()) === 0 && (await c246.locator('.k-avancar').isEnabled()), `${tema}: o "Pronto" segue (a comida é a mesma)`);
    await page.waitForFunction(() => /Cliente pagando no Pix — Senha D-246/i.test(document.querySelector('.k-pe')?.textContent || ''), null, { timeout: 15000 });
    ok(/não despache até o pagamento cair/i.test(await page.locator('.k-pe').innerText()), `${tema}: o rodapé diz para não despachar`);
    await c246.screenshot({ path: foto(`1280-${tema}-pagando-no-pix.png`) });
    ok(erros.length === 0, `${tema}: sem erro na página (pagando no Pix): ${erros.join(' | ')}`);
    await ctx.close();
  }
  {
    const pagando = (id, o) => ({ comandaId: id, situacao: 'pronto_para_despachar', criadoEm: ha(12), cartoes: [{ id: 'c-' + id }], estacoes: [{ kds: 'k1', nome: 'Cozinha', estado: 'feito' }], falta: [], itens: [{ id: 'i-' + id, quantidade: 1, descricao: 'X-Burger' }], travadoAte: daqui(9), travaQuer: PAGANDO, ...o });
    const NO_DESPACHO = () => [
      pagando('p251', { senha: 251, senhaPrefixo: 'D', origem: 'delivery', plataforma: 'Cardápio Regem' }),
      pagando('p252', { senha: 252, senhaPrefixo: 'D', origem: 'delivery', plataforma: 'Cardápio Regem', situacao: 'pronto' }),
      pagando('p31', { senha: 31, senhaPrefixo: 'B', origem: 'balcao' }),
      pagando('p32', { senha: 32, senhaPrefixo: 'B', origem: 'balcao', situacao: 'pronto' }),
    ];
    for (const [w, tema] of [[1280, 'claro'], [1280, 'escuro'], [375, 'claro'], [320, 'escuro']]) {
      Object.assign(S, { pedidos: pedidosIniciais(), despacho: NO_DESPACHO() });
      const ctx = await nav.newContext({ viewport: { width: w, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
      await ctx.addInitScript(
        ([jwt, tema]) => {
          localStorage.setItem('regen_token', jwt);
          localStorage.setItem('kds-equip', 'k2');
          localStorage.setItem('kds-canal', 'todos');
          localStorage.setItem('kds-tema', tema);
          localStorage.setItem('kds-view', JSON.stringify({ escala: 1, uso: 'toque' }));
        },
        [TOKEN, tema],
      );
      const page = await ctx.newPage();
      const erros = [];
      page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
      try {
        await rotas(page);
        await page.goto(base + '/kds');
        const cartao = (senha) => page.locator(`article[aria-label="Senha ${senha}"]`);
        await cartao('D-251').waitFor({ timeout: 20000 });
        for (const senha of ['D-251', 'D-252', 'B-32']) {
          const c = cartao(senha);
          const botao = c.locator('[data-kds-espera-cliente]');
          ok((await botao.count()) === 1 && (await botao.isDisabled()) && /Aguarde o pagamento/i.test(await botao.innerText()), `despacho ${w} ${tema}: ${senha} não sai — "Aguarde o pagamento"`);
          ok(/Cliente pagando no Pix/i.test(await c.innerText()) && /espere o pagamento cair/i.test(await c.innerText()), `despacho ${w} ${tema}: ${senha} com a faixa do Pix`);
        }
        const retirada = cartao('B-31');
        ok((await retirada.locator('[data-kds-espera-cliente]').count()) === 0 && (await retirada.getByRole('button', { name: 'Pronto: chamar a senha' }).isEnabled()), `despacho ${w} ${tema}: a retirada ainda chama a senha`);
        ok(/Só entregue depois que o pagamento cair/i.test(await retirada.innerText()), `despacho ${w} ${tema}: a retirada avisa para não entregar`);
        const m = await medir(page);
        ok(m.achados.length === 0 && m.pequenos.length === 0, `despacho ${w} ${tema}: pagando no Pix sem barra/corte/toque pequeno ${[...m.achados, ...m.pequenos].slice(0, 3).join(' | ')}`);
        await page.screenshot({ path: foto(`${w}-despacho-pagando-no-pix-${tema}.png`) });
        ok(erros.length === 0, `despacho ${w} ${tema}: sem erro na página (pagando no Pix) ${erros.join(' | ')}`);
      } finally {
        await ctx.close();
      }
    }
    S.despacho = null;
  }

  // ── 5. os avisos guardados (onda 3, mig 412): o urgente que volta, o "Ciente" no servidor e nas outras telas, o histórico ──
  Object.assign(S, { pedidos: pedidosIniciais(), pausas: [], semSocket: false, nuvem: false, filaFalha: false, cientes: [], avisosK1: null });
  S.pendentes = [
    { id: 'p-farol', titulo: 'Farol — Touca na cozinha (Chapa › Bancada)', detalhe: 'Quem está na chapa está sem touca.', prioridade: 'danger', duracaoSeg: 120, som: true, tipo: 'farol', kds: null, fica: true, em: ha(3), origem: 'Farol · crítico' },
    { id: 'p-gestao', titulo: 'Contagem: câmara fria', detalhe: '', prioridade: 'info', duracaoSeg: 60, som: true, tipo: 'gestao', kds: null, fica: true, em: ha(4), origem: 'Gestão' },
  ];
  {
    const { ctx, page, erros } = await abrir({ w: 1280, h: 800 });
    // a tela aberta (ou que reconectou) recupera o urgente sem "Ciente" — só o que ela recebe
    await page.waitForFunction(() => /Touca na cozinha/.test(document.querySelector('.k-rodape')?.textContent || ''), null, { timeout: 15000 });
    const rod = await page.locator('.k-pe').innerText();
    ok(/CIENTE/i.test(rod) && !/Contagem: câmara fria/.test(rod), `a tela aberta recupera o urgente do Farol: ${umaLinha(rod)}`);
    await page.waitForTimeout(800); // a segunda recuperação (a do "conectou") também já passou
    ok((await page.locator('.k-mais').count()) === 0, 'só ele: o de gestão, que esta tela não recebe, não entra (nem repete o do Farol)');
    await page.screenshot({ path: foto('1280-farol-recuperado.png') });
    // "Ciente": sai daqui e vai ao servidor (as outras telas tiram também)
    await page.click('.k-rodape .k-ciente');
    await page.waitForFunction(() => !/Touca na cozinha/.test(document.querySelector('.k-pe')?.textContent || ''), null, { timeout: 5000 });
    await page.waitForTimeout(400);
    ok(S.cientes.includes('p-farol'), `"Ciente" vai ao servidor (${S.cientes.join(',') || 'nada'})`);
    // o "Ciente" dado noutra tela tira o aviso daqui, sem mandar de novo
    S.fila.push(['kds:alerta', { id: 'v-1', titulo: 'Trocar o óleo da fritadeira', detalhe: 'Desligar a fritadeira 2', prioridade: 'alta', tipo: 'loja', fica: true, duracaoSeg: 60, em: new Date().toISOString() }]);
    await page.waitForFunction(() => /Trocar o óleo/.test(document.querySelector('.k-rodape')?.textContent || ''), null, { timeout: 15000 });
    S.fila.push(['kds:aviso-ciente', { id: 'v-1', por: 'Bruno Lima' }]);
    await page.waitForFunction(() => !/Trocar o óleo/.test(document.querySelector('.k-pe')?.textContent || ''), null, { timeout: 15000 });
    ok(!S.cientes.includes('v-1'), '"Ciente" dado noutra tela tira o aviso daqui (sem mandar de novo ao servidor)');

    // o histórico de avisos: os filtros com a contagem, o que aconteceu com cada um, "Ações" ao lado
    await page.click('[aria-label^="Histórico"]');
    await page.waitForSelector('.k-hist[aria-label^="Avisos"]');
    const filtros = (await page.locator('[aria-label="Filtrar o histórico dos avisos"] button').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
    ok(JSON.stringify(filtros) === JSON.stringify(['Todos 4', 'Urgentes 2', 'Sem ciente 1', 'Não mostrados 1']), `filtros com a contagem: ${filtros.join(' | ')}`);
    const hist = await page.locator('.k-hist').innerText();
    ok(/Ciente: Bruno Lima às \d{2}:\d{2} \(3 min depois\)/.test(hist), 'histórico: quem tocou "Ciente", quando e quanto depois');
    ok(/Não mostrado: esta tela não recebe "Avisos de gestão"/.test(hist), 'histórico: o que esta tela não mostra aparece como "não mostrado"');
    ok(/Ainda sem ciente/.test(hist) && /Saiu sozinho depois de 60 s/.test(hist) && /Farol · crítico/.test(hist), 'histórico: o que espera, o que saiu sozinho e de onde veio');
    await page.screenshot({ path: foto('1280-historico-avisos.png') });
    await page.click('[aria-label="Filtrar o histórico dos avisos"] button:has-text("Não mostrados")');
    ok((await page.locator('.k-hist .k-h').count()) === 1, 'filtro "Não mostrados": só o de gestão');
    const medH = await medir(page);
    ok(medH.achados.length === 0 && medH.pequenos.length === 0, `histórico de avisos aberto: ${[...medH.achados, ...medH.pequenos].slice(0, 3).join(' | ')}`);
    await page.click('[aria-label="O que ver no histórico"] button:has-text("Ações")');
    await page.waitForSelector('.k-h:has-text("Ana Souza")');
    ok(true, '"Ações": quem finalizou, cancelou ou mudou a configuração');
    ok(erros.length === 0, `sem erro na página (avisos guardados): ${erros.join(' | ')}`);
    await ctx.close();
  }
  S.pendentes = [];

  // ── 6. o KDS físico pelo token do aparelho (16/11/2026 — a TV box da cozinha ficava "online" e vazia) ──
  // Sem pessoa logada: só `?token=` no endereço. A fila, o avanço e o "Visto" vão pelas rotas do aparelho com o token;
  // nada pelas rotas de quem está logado, e nenhum 401 manda a tela da cozinha para o login.
  Object.assign(S, { pedidos: pedidosIniciais(), pausas: [], semSocket: false, nuvem: false, filaFalha: false, vistos: [], aparelho: [], comLogin: [] });
  {
    const ctx = await nav.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
    await ctx.addInitScript(() => {
      localStorage.setItem('kds-canal', 'todos');
      localStorage.setItem('kds-view', JSON.stringify({ escala: 1, agregar: false, uso: 'toque' }));
    });
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    try {
      await rotas(page);
      await page.goto(`${base}/kds?token=${TOKEN_APARELHO}`);
      await page.waitForSelector('[data-kds-cartao="b12"]', { timeout: 20000 });
      ok(true, 'aparelho: os cartões aparecem só com o token (sem pessoa logada)');
      const filas = S.aparelho.filter((c) => c.caminho.startsWith('/producao/aparelho/fila'));
      ok(filas.length > 0 && filas.every((c) => c.token === TOKEN_APARELHO), `aparelho: a fila vai pela rota do aparelho com o token (${filas.length}×)`);
      ok(/canal=(balcao|delivery|todos)/.test(filas[0]?.busca ?? ''), `aparelho: o canal escolhido na tela vai junto (${filas[0]?.caminho}${filas[0]?.busca})`);
      await page.click('[data-kds-cartao="b12"] .k-avancar');
      await page.waitForFunction(() => !/aguarde/i.test(document.querySelector('[data-kds-cartao="b12"] .k-avancar')?.textContent || ''), null, { timeout: 10000 });
      ok(S.aparelho.some((c) => c.caminho === '/producao/aparelho/pedidos/b12/avancar'), 'aparelho: o toque avança pela rota do aparelho');
      ok(S.pedidos.find((p) => p.id === 'b12')?.status === 'pronto', 'aparelho: o cartão avançou (em preparo → pronto)');
      await page.click('[data-kds-cartao="b15"] [data-kds-visto]');
      await page.waitForFunction(() => !document.querySelector('[data-kds-cartao="b15"] [data-kds-alterado]'), null, { timeout: 10000 });
      ok(S.aparelho.some((c) => c.caminho === '/producao/aparelho/pedidos/b15/visto'), 'aparelho: o "Visto" vai pela rota do aparelho');
      ok(S.comLogin.length === 0, `aparelho: nada pelas rotas de quem está logado (${S.comLogin.slice(0, 3).join(', ')})`);
      ok(!/\/entrar/.test(page.url()), `aparelho: a tela segue no KDS (${page.url()})`);
      // o cabeçalho diz qual aparelho é e o IP que o servidor viu (17/11/2026 — pedido do dono)
      const cab = ((await page.locator('.k-top .k-aparelho').textContent()) || '').trim();
      ok(cab === `${APARELHO_NOME} · ${APARELHO_IP}`, `aparelho: o cabeçalho mostra "${cab}"`);
      await page.screenshot({ path: foto('1280-aparelho-token.png') });
      ok(erros.length === 0, `sem erro na página (aparelho): ${erros.join(' | ')}`);
    } finally {
      await ctx.close();
    }
  }

  // ── 7. o nome e o IP do aparelho no cabeçalho, em todas as larguras e nos dois temas (V45, V62) ──
  // Sem barra para o lado, sem corte, nada fora da janela, e o texto inteiro à vista dentro da janela.
  for (const w of larguras) {
    for (const tema of rapido ? ['claro'] : ['claro', 'escuro']) {
      S.pedidos = pedidosIniciais();
      S.pausas = [];
      const h = w < 700 ? 820 : 900;
      const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
      await ctx.addInitScript((t) => {
        localStorage.setItem('kds-canal', 'todos');
        localStorage.setItem('kds-tema', t);
        localStorage.setItem('kds-view', JSON.stringify({ escala: 1, agregar: false, uso: 'toque' }));
      }, tema);
      const page = await ctx.newPage();
      const erros = [];
      page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
      try {
        await rotas(page);
        await page.goto(`${base}/kds?token=${TOKEN_APARELHO}`);
        await page.waitForSelector('.k-top .k-aparelho', { timeout: 20000 });
        const m = await medir(page);
        ok(m.achados.length === 0, `aparelho ${w}×${h} ${tema}: sem barra/corte/fora ${m.achados.slice(0, 3).join(' | ')}`);
        const caixa = await page.evaluate(() => {
          const el = document.querySelector('.k-top .k-aparelho');
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return { esq: r.left, dir: r.right, alto: r.height, cor: cs.color, visivel: r.width > 0 && cs.display !== 'none' && cs.visibility !== 'hidden' };
        });
        ok(caixa.visivel && caixa.esq >= -1 && caixa.dir <= w + 1, `aparelho ${w}×${h} ${tema}: o nome e o IP inteiros na janela (${Math.round(caixa.esq)}–${Math.round(caixa.dir)})`);
        ok(erros.length === 0, `aparelho ${w}×${h} ${tema}: sem erro na página ${erros.join(' | ')}`);
        if ([375, 1280, 1920].includes(w)) await page.screenshot({ path: foto(`${w}x${h}-aparelho-${tema}.png`) });
      } finally {
        await ctx.close();
      }
    }
  }

  // ── 8. como esta tela abre (mig 547; pedido do dono, 02/12/2026) ──
  // Configurado em Produção & KDS › Telas de KDS: a tela abre com isso (por cima do que o aparelho guardou), a cozinha não
  // muda sem a senha de um gerente (o toque diz como), a senha libera até fechar, "Voltar ao configurado", a configuração
  // nova aplica na hora com o aviso, e o KDS físico (token) recebe a configuração junto da fila e libera pela rota dele.
  const CONFIG = {
    canal: 'delivery', filtroDelivery: 'todos', filtroBalcao: 'todos', etapa: 'todos', ver: 'item', itensIguais: 'separados',
    resumo: 'fechado', letra: '125', tema: 'escuro', uso: 'toque', som: 'desligado', em: '2026-12-02T21:30:00.000Z', por: 'Rodrigo',
  };
  const estado = (page) =>
    page.evaluate(() => {
      const app = document.querySelector('.kds-app');
      return {
        tema: app?.getAttribute('data-tema'),
        esc: app?.style.getPropertyValue('--esc'),
        canal: document.querySelector('.k-seg[aria-label="Canal"] button[aria-pressed="true"]')?.textContent?.trim(),
        mudo: document.querySelector('button[aria-label^="Som dos avisos"]')?.getAttribute('aria-pressed'),
        toque: document.querySelector('.k-toast')?.textContent?.trim() ?? '',
      };
    });
  Object.assign(S, { pedidos: pedidosIniciais(), pausas: [], semSocket: false, nuvem: false, filaFalha: false, aparelho: [], comLogin: [], aberturaK1: CONFIG, liberacoes: [] });
  {
    const ctx = await nav.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
    await ctx.addInitScript((jwt) => {
      localStorage.setItem('regen_token', jwt);
      localStorage.setItem('kds-equip', 'k1');
      localStorage.setItem('kds-canal', 'todos');
      localStorage.setItem('kds-tema', 'claro');
      localStorage.setItem('kds-ver', 'pedido');
      localStorage.setItem('kds-view', JSON.stringify({ escala: 1, agregar: false, uso: 'toque' }));
    }, TOKEN);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    try {
      await rotas(page);
      await page.goto(base + '/kds');
      await page.waitForFunction(() => document.querySelector('.kds-app')?.getAttribute('data-tema') === 'escuro', null, { timeout: 20000 });
      let e = await estado(page);
      ok(e.tema === 'escuro' && e.esc === '1.25' && e.canal === 'Delivery' && e.mudo === 'true', `abre como foi configurado, por cima do aparelho (${JSON.stringify(e)})`);
      // a cozinha toca no canal: não muda, e o toque diz como liberar. O botão travado leva `aria-disabled` (o leitor de tela
      // diz que está travado) mas recebe o toque — o Playwright espera "habilitado", então o clique vai com `force`.
      ok((await page.getAttribute('.k-seg[aria-label="Canal"] button:has-text("Tudo")', 'aria-disabled')) === 'true', 'travado: o botão do canal diz que está travado (aria-disabled)');
      await page.click('.k-seg[aria-label="Canal"] button:has-text("Tudo")', { force: true });
      e = await estado(page);
      ok(e.canal === 'Delivery' && /presidente configurou/.test(e.toque) && /senha/.test(e.toque), `travado: o canal fica e o toque explica (${e.toque})`);
      // o ⚙: de onde vem e o "Liberar"
      await page.click('button[aria-label="Configurar este KDS"]');
      await page.waitForSelector('.k-configurado');
      const faixa = await page.locator('.k-configurado').innerText();
      ok(/Esta tela abre como foi configurado/.test(faixa) && /Telas de KDS/.test(faixa) && /por Rodrigo/.test(faixa), `o ⚙ diz de onde vem (${umaLinha(faixa)})`);
      ok((await page.locator('button:has-text("Restaurar o padrão desta tela")').count()) === 0, 'configurada: sem "Restaurar o padrão" (o padrão é o configurado)');
      ok((await page.locator('.k-gaveta [aria-label="Como mostra"] button[aria-pressed="true"]').innerText()).trim() === 'Por item', 'o ⚙ mostra "Por item", como configurado');
      await page.click('button:has-text("Liberar com a senha do gerente")');
      await page.waitForSelector('#kds-liberar-senha');
      ok(await focoChega(page, () => document.activeElement?.id === 'kds-liberar-senha'), 'o foco vai para o campo da senha');
      ok((await page.getAttribute('#kds-liberar-senha', 'type')) !== 'password' && (await page.getAttribute('#kds-liberar-senha', 'autocomplete')) !== null, 'o campo não é guardado pelo navegador (V54)');
      // a camada: o diálogo na frente da gaveta (o que está pintado no centro dele é ele)
      const naFrente = await page.evaluate(() => {
        const d = document.querySelector('.k-dialogo.k-por-cima');
        const r = d.getBoundingClientRect();
        const alvo = document.elementFromPoint(r.left + r.width / 2, r.top + 10);
        return !!alvo && d.contains(alvo);
      });
      ok(naFrente, 'o diálogo da senha fica na frente da gaveta');
      await page.fill('#kds-liberar-senha', 'errada');
      await page.click('.k-dialogo button:has-text("Liberar")');
      await page.waitForSelector('#kds-liberar-erro');
      ok(/não confere/.test(await page.locator('#kds-liberar-erro').innerText()) && (await page.inputValue('#kds-liberar-senha')) === '', 'senha errada: a recusa aparece e o campo limpa');
      await page.fill('#kds-liberar-senha', 'senha-do-gerente');
      await page.click('.k-dialogo button:has-text("Liberar")');
      await page.waitForSelector('#kds-liberar-senha', { state: 'detached' });
      ok(S.liberacoes.at(-1)?.caminho === '/producao/kds/k1/liberar-tela' && S.liberacoes.at(-1)?.senha === 'senha-do-gerente', 'a senha vai pela rota do KDS escolhido');
      ok(/Liberado por Ana gerente/.test(await page.locator('.k-configurado').innerText()), 'o ⚙ diz quem liberou');
      await page.click('button[aria-label="Fechar"]');
      await page.click('.k-seg[aria-label="Canal"] button:has-text("Tudo")');
      e = await estado(page);
      ok(e.canal === 'Tudo', 'liberado: o canal muda');
      // "Voltar ao configurado"
      await page.click('button[aria-label="Configurar este KDS"]');
      await page.click('.k-configurado button:has-text("Voltar ao configurado")');
      e = await estado(page);
      ok(e.canal === 'Delivery' && /voltou ao que foi configurado/.test(e.toque), 'Voltar ao configurado: o canal volta ao Delivery');
      await page.click('button[aria-label="Fechar"]');
      // configuração nova com a tela ligada: aplica na hora, avisa e trava de novo
      S.aberturaK1 = { ...CONFIG, tema: 'claro', em: '2026-12-02T22:10:00.000Z', por: 'Ana gerente' };
      S.fila.push(['kds:telas', { em: new Date().toISOString() }]);
      await page.waitForFunction(() => document.querySelector('.kds-app')?.getAttribute('data-tema') === 'claro', null, { timeout: 15000 });
      e = await estado(page);
      ok(/Configuração desta tela atualizada por Ana gerente/.test(e.toque), `a configuração nova aplica na hora com o aviso (${e.toque})`);
      await page.click('.k-seg[aria-label="Canal"] button:has-text("Tudo")', { force: true });
      ok((await estado(page)).canal === 'Delivery', 'a configuração nova trava de novo (a liberação era da anterior)');
      await page.screenshot({ path: foto('1280-abertura-configurada.png') });
      ok(erros.length === 0, `sem erro na página (abertura): ${erros.join(' | ')}`);
    } finally {
      await ctx.close();
    }
  }
  // o KDS físico (token): a configuração vem na fila e a senha vai pela rota do aparelho
  Object.assign(S, { pedidos: pedidosIniciais(), aparelho: [], comLogin: [], aberturaK1: CONFIG, liberacoes: [] });
  {
    const ctx = await nav.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
    await ctx.addInitScript(() => localStorage.setItem('kds-canal', 'todos'));
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    try {
      await rotas(page);
      await page.goto(`${base}/kds?token=${TOKEN_APARELHO}`);
      await page.waitForFunction(() => document.querySelector('.kds-app')?.getAttribute('data-tema') === 'escuro', null, { timeout: 20000 });
      const e = await estado(page);
      ok(e.canal === 'Delivery' && e.esc === '1.25', `aparelho: abre como foi configurado (${JSON.stringify(e)})`);
      await page.click('button[aria-label="Configurar este KDS"]');
      await page.click('button:has-text("Liberar com a senha do gerente")');
      await page.fill('#kds-liberar-senha', 'senha-do-gerente');
      await page.click('.k-dialogo button:has-text("Liberar")');
      await page.waitForSelector('#kds-liberar-senha', { state: 'detached' });
      const l = S.liberacoes.at(-1);
      ok(l?.viaAparelho === true && l?.caminho === '/producao/liberar-tela', `aparelho: a senha vai pela rota do aparelho, com o token (${JSON.stringify(l)})`);
      ok(S.comLogin.length === 0, `aparelho: nada pelas rotas de quem está logado (${S.comLogin.slice(0, 3).join(', ')})`);
      // a cópia guardada: sem rede na próxima abertura, a tela já abre configurada
      const copia = await page.evaluate(() => localStorage.getItem('kds-abertura:aparelho'));
      ok(!!copia && JSON.parse(copia).canal === 'delivery', 'aparelho: a última configuração fica guardada para abrir sem rede');
      ok(erros.length === 0, `sem erro na página (abertura no aparelho): ${erros.join(' | ')}`);
    } finally {
      await ctx.close();
    }
  }
  S.aberturaK1 = null;

  // ── 9. as larguras com a tela configurada: o ⚙ com a faixa e o diálogo da senha abertos, nos dois temas (V45, V62) ──
  for (const w of larguras) {
    for (const tema of rapido ? ['escuro'] : ['claro', 'escuro']) {
      Object.assign(S, { pedidos: pedidosIniciais(), pausas: [], aberturaK1: { ...CONFIG, tema }, liberacoes: [] });
      const h = w < 700 ? 820 : 900;
      const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
      await ctx.addInitScript((jwt) => {
        localStorage.setItem('regen_token', jwt);
        localStorage.setItem('kds-equip', 'k1');
      }, TOKEN);
      const page = await ctx.newPage();
      const erros = [];
      page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
      try {
        await rotas(page);
        await page.goto(base + '/kds');
        await page.waitForFunction((t) => document.querySelector('.kds-app')?.getAttribute('data-tema') === t, tema, { timeout: 20000 });
        await page.click('button[aria-label="Configurar este KDS"]');
        await page.waitForSelector('.k-configurado');
        const a = await medir(page);
        await page.click('button:has-text("Liberar com a senha do gerente")');
        await page.waitForSelector('#kds-liberar-senha');
        await page.fill('#kds-liberar-senha', 'errada');
        await page.click('.k-dialogo button:has-text("Liberar")');
        await page.waitForSelector('#kds-liberar-erro');
        const b = await medir(page);
        const todos = [...a.achados, ...b.achados];
        ok(todos.length === 0, `abertura ${w}×${h} ${tema}: o ⚙ com a faixa e o diálogo da senha sem barra/corte/fora ${todos.slice(0, 3).join(' | ')}`);
        const cor = await page.evaluate(() => {
          const lum = (c) => {
            const [r, g, bb] = (c.match(/\d+/g) || []).slice(0, 3).map((v) => Number(v) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
            return 0.2126 * r + 0.7152 * g + 0.0722 * bb;
          };
          const contraste = (x, y) => {
            const [a1, b1] = [lum(x), lum(y)].sort((p, q) => q - p);
            return (a1 + 0.05) / (b1 + 0.05);
          };
          const erro = document.querySelector('#kds-liberar-erro');
          const caixa = document.querySelector('.k-dialogo');
          const faixa = document.querySelector('.k-configurado');
          return {
            erro: contraste(getComputedStyle(erro).color, getComputedStyle(caixa).backgroundColor),
            faixa: contraste(getComputedStyle(faixa).color, getComputedStyle(faixa).backgroundColor),
          };
        });
        ok(cor.erro >= 4.5 && cor.faixa >= 4.5, `abertura ${w} ${tema}: contraste da recusa ${cor.erro.toFixed(1)}:1 e da faixa ${cor.faixa.toFixed(1)}:1 (≥ 4,5)`);
        if ([375, 1280].includes(w)) await page.screenshot({ path: foto(`${w}x${h}-abertura-senha-${tema}.png`) });
        ok(erros.length === 0, `abertura ${w} ${tema}: sem erro na página ${erros.join(' | ')}`);
      } finally {
        await ctx.close();
      }
    }
  }
  S.aberturaK1 = null;

  // ── 10. a tela dividida e os códigos do teclado (pedido do dono, 20/12/2026; mig 599) ──
  // 5555 + Enter divide (senhas pares à esquerda, ímpares à direita) e, de novo, volta à tela inteira; vale com um botão em
  // foco, na tela travada pelo presidente, por pedido, por item e no despacho; o número trocado no servidor chega na hora.
  const lados = (page) =>
    page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll('[data-kds-lado]')].map((s) => {
          const r = s.getBoundingClientRect();
          return [
            s.getAttribute('data-kds-lado'),
            {
              ids: [...s.querySelectorAll('[data-kds-cartao]')].map((c) => c.getAttribute('data-kds-cartao')),
              titulo: s.querySelector('h2')?.textContent?.replace(/\s+/g, ' ').trim(),
              x: Math.round(r.left),
              y: Math.round(r.top),
              l: Math.round(r.width),
            },
          ];
        }),
      ),
    );
  const dividida = (page) => page.locator('[data-kds-dividida]').count().then((n) => n === 1);
  const toast = async (page) => umaLinha(await page.locator('.k-toast').innerText());
  const digitar = async (page, texto) => {
    for (const t of texto) await page.keyboard.press(t);
    await page.keyboard.press('Enter');
  };
  // Fechar o ⚙ devolve o foco ao botão que o abriu, num `setTimeout` de 0 ms. Quem digita logo em seguida espera essa
  // volta: na máquina apertada o relógio chegava DEPOIS do Enter e levava o foco embora do campo da senha (ERR-1951).
  const fecharOAjuste = async (page) => {
    await page.click('button[aria-label="Fechar"]');
    ok(
      await focoChega(page, () => document.activeElement?.getAttribute('aria-label') === 'Configurar este KDS'),
      'fechar o ⚙ devolve o foco a ele',
    );
  };
  const PARES = ['b12', 'b14', 'd250', 'd244'];
  const IMPARES = ['d241', 'm7', 'b15', 'd243', 'm3', 'd245'];
  Object.assign(S, { pedidos: pedidosIniciais(), pausas: [], semSocket: false, nuvem: false, filaFalha: false, codigos: null, avancos: [], lados: [], esperaAvancar: 50 });
  {
    const { ctx, page, erros } = await abrir({ w: 1280, h: 800 });
    ok(!(await dividida(page)), 'de fábrica a tela abre inteira');
    await digitar(page, '5555');
    await page.waitForSelector('[data-kds-dividida]');
    let l = await lados(page);
    ok(l.par.ids.join() === PARES.join() && l.impar.ids.join() === IMPARES.join(), `5555 + Enter: pares e ímpares, cada lado na ordem da fila (${l.par.ids} | ${l.impar.ids})`);
    ok(l.par.x < l.impar.x && Math.abs(l.par.l - l.impar.l) <= 5 && l.par.y === l.impar.y, `os pares à esquerda, metades iguais (${l.par.x}/${l.par.l} e ${l.impar.x}/${l.impar.l})`);
    ok(/Senhas pares ?4/.test(l.par.titulo) && /Senhas ímpares ?6/.test(l.impar.titulo), `cada lado com a contagem (${l.par.titulo} · ${l.impar.titulo})`);
    ok(/Tela dividida: pares à esquerda, ímpares à direita\./.test(await toast(page)), `o aviso diz o que ligou (${await toast(page)})`);
    ok((await page.inputValue('#kds-senha')) === '' && S.avancos.length === 0, 'o campo esvazia e nenhum pedido anda');
    const rolagem = await page.evaluate(() => {
      const m = document.querySelector('.k-fila');
      const [a, b] = document.querySelectorAll('.k-metade-rolagem');
      b.scrollTop = 120;
      return { fila: m.scrollHeight - m.clientHeight, a: a.scrollTop, b: b.scrollTop };
    });
    ok(rolagem.fila <= 1 && rolagem.a === 0 && rolagem.b > 0, `cada metade rola sozinha (${JSON.stringify(rolagem)})`);
    await page.screenshot({ path: foto('1280-dividida-claro.png') });
    // o botão do cartão continua andando, e o pedido fica no lado dele
    await page.click('[data-kds-cartao="b14"] .k-avancar');
    await page.waitForFunction(() => /Pronto/i.test(document.querySelector('[data-kds-cartao="b14"] .k-avancar')?.textContent ?? ''), null, { timeout: 8000 });
    ok((await lados(page)).par.ids.includes('b14') && S.avancos.join() === 'b14', 'o toque no cartão avança o pedido, no lado dele');
    ok(S.lados.join() === 'b14:par', `e diz ao servidor de que lado ele estava (${S.lados})`);
    // de novo: desliga
    await digitar(page, '5555');
    await page.waitForSelector('[data-kds-dividida]', { state: 'detached' });
    ok(/Tela inteira de novo/.test(await toast(page)) && (await page.locator('.k-card').count()) === 10, '5555 de novo: tela inteira, com todos os pedidos');

    // com um BOTÃO em foco (quem acabou de tocar nele): o Enter é do código, não do botão
    const som = page.locator('button[aria-label^="Som dos avisos"]');
    await som.click();
    const mudo = await som.getAttribute('aria-pressed');
    await som.focus();
    await digitar(page, '5555');
    await page.waitForSelector('[data-kds-dividida]');
    ok((await som.getAttribute('aria-pressed')) === mudo, 'com o botão do som em foco, 5555 + Enter divide a tela e não mexe no som');
    S.avancos = [];
    S.lados = [];
    await som.focus();
    await digitar(page, '12');
    await page.waitForTimeout(400);
    ok(S.avancos.join() === 'b12' && (await som.getAttribute('aria-pressed')) === mudo, `e a senha digitada avança o pedido, não aperta o botão (${S.avancos})`);
    // a senha digitada também leva o lado: o ouvinte do teclado não acompanha cada desenho da tela
    await som.focus();
    await digitar(page, '241');
    await page.waitForTimeout(400);
    ok(S.lados.join() === 'b12:par,d241:impar', `a senha digitada na tela dividida diz o lado do pedido (${S.lados})`);
    await som.focus();
    await page.keyboard.press('Enter');
    ok((await som.getAttribute('aria-pressed')) !== mudo, 'sem número digitado, o Enter continua do botão');

    // o pedido de senha igual ao código: o código vence; com a série, é o pedido
    S.avancos = [];
    S.lados = [];
    S.pedidos = [...S.pedidos, { id: 'd5555', status: 'recebido', criadoEm: ha(1), senha: 5555, senhaPrefixo: 'D', origem: 'delivery', plataforma: 'iFood', itens: [{ id: 'i90', quantidade: 1, descricao: 'X-Burger' }] }];
    S.fila.push(['kds:telas', { em: new Date().toISOString() }]);
    await page.waitForSelector('[data-kds-cartao="d5555"]', { timeout: 15000 });
    ok((await lados(page)).impar.ids.includes('d5555'), 'o D-5555 fica nos ímpares');
    await digitar(page, '5555');
    await page.waitForSelector('[data-kds-dividida]', { state: 'detached' });
    ok(S.avancos.length === 0, 'com um pedido de senha 5555 na fila, o código vence e ele não anda');
    await digitar(page, 'D-5555');
    await page.waitForTimeout(400);
    ok(S.avancos.join() === 'd5555' && !(await dividida(page)), `"D-5555" avança o pedido (${S.avancos})`);
    ok(S.lados.join() === 'd5555:tela inteira', `com a tela inteira de novo, o toque não manda lado nenhum (${S.lados})`);

    // o presidente trocou os códigos: chegam na hora pelo aviso das telas
    S.codigos = { dividir: '4321', porItem: '2222', somar: '3333', resumo: '6666', som: '7777', escuro: '8888' };
    S.fila.push(['kds:telas', { em: new Date().toISOString() }]);
    await page.click('button[aria-label="Configurar este KDS"]');
    await page.waitForFunction(() => /4321/.test(document.querySelector('[data-kds-codigos]')?.textContent ?? ''), null, { timeout: 15000 });
    const lista = umaLinha(await page.locator('[data-kds-codigos]').innerText(), 400);
    ok(/4321 Dividir a tela em pares e ímpares/.test(lista) && /7777 Som dos avisos/.test(lista), `o ⚙ mostra os códigos de agora (${lista})`);
    await page.locator('[data-kds-codigos]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: foto('1280-codigos-na-gaveta.png') });
    // o ⚙ também divide, sem código
    await page.click('[aria-label="Dividir a tela"] button:has-text("Pares e ímpares")');
    ok(await dividida(page), 'o ⚙ divide a tela pelo toque');
    await fecharOAjuste(page);
    await digitar(page, '5555'); // o código antigo virou uma senha qualquer — a do pedido D-5555, que já foi ao preparo
    await page.waitForTimeout(300);
    ok(await dividida(page), 'o código antigo não desliga mais');
    await digitar(page, '4321');
    await page.waitForSelector('[data-kds-dividida]', { state: 'detached' });
    ok(true, 'o código novo desliga');

    // os outros códigos: por item, somar, resumo, som e tema
    const esperarToast = (re) => page.waitForFunction((x) => new RegExp(x).test(document.querySelector('.k-toast')?.textContent ?? ''), re, { timeout: 5000 });
    await digitar(page, '2222');
    await esperarToast('Mostrando por item');
    ok((await page.locator('[aria-label="Itens a produzir"]').count()) === 1, 'o código de "por item" troca a visão');
    await digitar(page, '4321');
    await page.waitForSelector('[data-kds-dividida]');
    l = await lados(page);
    const porItem = await page.evaluate(() => [...document.querySelectorAll('[data-kds-lado]')].map((s) => s.querySelectorAll('.k-card').length));
    ok(porItem.every((n) => n > 0) && l.par.titulo.replace(/\D/g, '') === String(porItem[0]), `por item também divide, cada lado com os itens dos seus pedidos (${porItem})`);
    await page.screenshot({ path: foto('1280-dividida-por-item.png') });
    await digitar(page, '6666');
    await esperarToast('só aparece na visão por pedido');
    ok(true, 'o resumo na visão por item diz que não aparece ali');
    await digitar(page, '2222');
    await esperarToast('Mostrando por pedido');
    const resumo = await page.locator('.k-resumo').count();
    await digitar(page, '6666');
    await page.waitForFunction((n) => document.querySelectorAll('.k-resumo').length !== n, resumo, { timeout: 5000 });
    ok(true, 'o código do resumo abre e fecha o painel');
    const antesDoSom = await som.getAttribute('aria-pressed');
    await digitar(page, '7777');
    await page.waitForFunction((v) => document.querySelector('button[aria-label^="Som dos avisos"]')?.getAttribute('aria-pressed') !== v, antesDoSom, { timeout: 5000 });
    ok(true, 'o código do som liga e desliga');
    await digitar(page, '8888');
    await page.waitForFunction(() => document.querySelector('.kds-app')?.getAttribute('data-tema') === 'escuro', null, { timeout: 5000 });
    ok(true, 'o código do tema escurece a tela');
    await page.screenshot({ path: foto('1280-dividida-escuro.png') });
    // recarregou: continua dividida (o aparelho lembra)
    // O aparelho lembra (é o que a tela lê ao abrir). Recarregar não prova: o roteiro regrava a `kds-view` a cada página.
    const guardado = await page.evaluate(() => JSON.parse(localStorage.getItem('kds-view') || '{}').dividir);
    ok(guardado === true, `o aparelho guarda que está dividida, para a próxima abertura (${guardado})`);
    ok(erros.length === 0, `sem erro na página (dividida): ${erros.join(' | ')}`);
    await ctx.close();
  }

  // a tela que o presidente configurou dividida: abre dividida; a cozinha não muda pelo ⚙, mas o código dele vale
  Object.assign(S, { pedidos: pedidosIniciais(), codigos: null, aberturaK1: { dividir: 'dividida', uso: 'teclado', em: '2026-12-20T21:30:00.000Z', por: 'Rodrigo' } });
  {
    const ctx = await nav.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
    await ctx.addInitScript((jwt) => {
      localStorage.setItem('regen_token', jwt);
      localStorage.setItem('kds-equip', 'k1');
      localStorage.setItem('kds-canal', 'todos');
    }, tokenFalso({ perfil: 'execucao', cat: 'execucao', perm: {} }));
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    try {
      await rotas(page);
      await page.goto(base + '/kds');
      await page.waitForSelector('[data-kds-dividida]', { timeout: 20000 });
      ok(true, 'configurada como dividida: já abre assim');
      await page.click('button[aria-label="Configurar este KDS"]');
      const bt = page.locator('[aria-label="Dividir a tela"] button:has-text("Tela inteira")');
      ok((await bt.getAttribute('aria-disabled')) === 'true', 'travada: o ⚙ diz que a opção está presa');
      await bt.click({ force: true });
      ok((await dividida(page)) && /presidente configurou/.test(await toast(page)), 'travada: o toque explica e não muda');
      // forma de uso TECLADO: fechar o ⚙ devolve o foco ao botão que o abriu (como sempre foi); os números são da senha mesmo
      // assim, e o Enter trata o código uma vez só — as conferências abaixo provam o efeito e o foco de volta no campo.
      await fecharOAjuste(page);
      await digitar(page, '5555');
      await page.waitForSelector('[data-kds-dividida]', { state: 'detached' });
      await page.waitForTimeout(200);
      ok(!(await dividida(page)), 'o código vale na tela travada, uma vez por Enter');
      ok(await focoChega(page, () => document.activeElement?.id === 'kds-senha'), 'depois do código, o foco volta ao campo da senha');
      ok(erros.length === 0, `sem erro na página (travada): ${erros.join(' | ')}`);
    } finally {
      await ctx.close();
    }
  }
  S.aberturaK1 = null;

  // o KDS de despacho: o número sem "Senha", a palavra Delivery, e a divisão
  const doDespacho = (id, o) => ({ comandaId: id, situacao: 'pronto_para_despachar', criadoEm: ha(4), cartoes: [{ id: 'c-' + id }], estacoes: [{ kds: 'k1', nome: 'Cozinha', estado: 'feito' }], falta: [], itens: [{ id: 'i-' + id, quantidade: 1, descricao: 'X-Burger', complementosTexto: 'sem cebola' }], ...o });
  const DESPACHO = [
    doDespacho('p241', { senha: 241, senhaPrefixo: 'D', origem: 'delivery', plataforma: 'iFood', senhaPlataforma: '4821' }),
    doDespacho('p12', { senha: 12, senhaPrefixo: 'B', origem: 'balcao', situacao: 'preparando', falta: ['Montagem'], estacoes: [{ kds: 'k1', nome: 'Cozinha', estado: 'feito' }, { kds: 'k3', nome: 'Montagem', estado: 'na_fila' }] }),
    doDespacho('p244', { senha: 244, senhaPrefixo: 'D', origem: 'delivery', plataforma: 'Anota Aí' }),
    doDespacho('p7', { mesa: '7', origem: 'balcao', situacao: 'cancelado' }),
  ];
  for (const [w, tema, escala] of [[1280, 'claro', 1], ...(rapido ? [] : larguras.filter((x) => x !== 1280).map((x, i) => [x, i % 2 ? 'claro' : 'escuro', i % 3 ? 1 : 1.5]))]) {
    Object.assign(S, { despacho: DESPACHO, codigos: { dividir: '5555', resumo: '6666' } });
    const h = w < 700 ? 820 : 900;
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript(
      ([jwt, tema, escala]) => {
        localStorage.setItem('regen_token', jwt);
        localStorage.setItem('kds-equip', 'k2');
        localStorage.setItem('kds-canal', 'todos');
        localStorage.setItem('kds-tema', tema);
        localStorage.setItem('kds-view', JSON.stringify({ escala, uso: 'toque' }));
      },
      [TOKEN, tema, escala],
    );
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    try {
      await rotas(page);
      await page.goto(base + '/kds');
      await page.waitForSelector('article[aria-label="Senha D-241"]', { timeout: 20000 });
      if (w === 1280) {
        const cab = umaLinha(await page.locator('article[aria-label="Senha D-241"] .k-cab').innerText());
        ok(/^D-241/.test(cab) && /Delivery/i.test(cab) && /iFood #4821/i.test(cab) && !/senha/i.test(cab), `despacho: o número, "Delivery" e o canal, sem a palavra "Senha" ("${cab}")`);
        const px = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('article .k-ident')).fontSize));
        ok(px >= 34, `despacho: o número em destaque (${px} px)`);
        await digitar(page, '6666');
        ok(/"Resumo de itens" não vale para esta tela/.test(await toast(page)), `despacho: o código que não vale diz (${await toast(page)})`);
      }
      await digitar(page, '5555');
      await page.waitForSelector('[data-kds-dividida]');
      const ls = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-kds-lado]')].map((s) => [s.getAttribute('data-kds-lado'), [...s.querySelectorAll('article')].map((a) => a.getAttribute('aria-label'))])));
      ok(ls.par.join() === 'Senha B-12,Senha D-244' && ls.impar.join() === 'Senha D-241,Mesa 7', `despacho ${w}: pares | ímpares (${ls.par} | ${ls.impar})`);
      const m = await medir(page);
      ok(m.achados.length === 0 && m.pequenos.length === 0, `despacho dividido ${w} ${tema} ${escala * 100}%: sem barra/corte/toque pequeno ${[...m.achados, ...m.pequenos].slice(0, 3).join(' | ')}`);
      if ([375, 1280].includes(w)) await page.screenshot({ path: foto(`${w}-despacho-dividido-${tema}.png`) });
      ok(erros.length === 0, `despacho ${w}: sem erro na página ${erros.join(' | ')}`);
    } finally {
      await ctx.close();
    }
  }
  S.despacho = null;

  // as larguras com a tela dividida, nos dois temas e com a letra grande: nada corta; no estreito, uma metade embaixo da outra
  for (const [w, h] of [...larguras.map((w) => [w, w < 700 ? 820 : 900]), ...tablets]) {
    for (const [tema, escala] of rapido ? [['escuro', 1]] : [['claro', 1], ['escuro', 1.5]]) {
      Object.assign(S, { pedidos: [...pedidosIniciais(), pedidoTravado()], codigos: null });
      const { ctx, page, erros } = await abrir({ w, h, tema, escala });
      await digitar(page, '5555');
      await page.waitForSelector('[data-kds-dividida]');
      const m = await medir(page);
      ok(m.achados.length === 0 && m.pequenos.length === 0, `dividida ${w}×${h} ${tema} ${escala * 100}%: sem barra/corte/toque pequeno ${[...m.achados, ...m.pequenos].slice(0, 3).join(' | ')}`);
      const l = await lados(page);
      ok(w < 700 ? l.par.x === l.impar.x && l.impar.y > l.par.y : l.impar.x > l.par.x && l.impar.y === l.par.y, `dividida ${w}×${h}: ${w < 700 ? 'uma metade embaixo da outra' : 'lado a lado'}`);
      const cor = await page.evaluate(() => {
        const lum = (c) => {
          const [r, g, bb] = (c.match(/\d+/g) || []).slice(0, 3).map((v) => Number(v) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
          return 0.2126 * r + 0.7152 * g + 0.0722 * bb;
        };
        const t = getComputedStyle(document.querySelector('.k-metade-tit'));
        const [a1, b1] = [lum(t.color), lum(t.backgroundColor)].sort((p, q) => q - p);
        return (a1 + 0.05) / (b1 + 0.05);
      });
      ok(cor >= 4.5, `dividida ${w} ${tema}: contraste do título ${cor.toFixed(1)}:1`);
      if ([375, 768, 1024, 1920].includes(w)) await page.screenshot({ path: foto(`${w}x${h}-dividida-${tema}-${escala * 100}.png`) });
      ok(erros.length === 0, `dividida ${w}×${h} ${tema}: sem erro na página ${erros.join(' | ')}`);
      await ctx.close();
    }
  }
}
