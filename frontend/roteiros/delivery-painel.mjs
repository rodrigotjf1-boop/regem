// Roteiro de tela do PAINEL DO DELIVERY (/delivery): as listas "Pedidos pendentes" e "Entregas em andamento" (ERR-430).
// A API simulada. Confere: a lista nunca rola para o lado — em cada largura ela escolhe a tabela inteira, a compacta (sem o
// código externo e a data) ou os cartões, pelo espaço que tem; nos cartões, tocar seleciona o pedido, a caixa marca sem
// selecionar, "Todos" marca a lista e o "Ordenar" reordena; na tabela, o cabeçalho ordena e a caixa marca.
import { fotoDoComoFaco, responder, tokenFalso, umaLinha } from './comum.mjs';
// As faixas do tempo estimado (F2b) ficam acima das listas: o modo sombra, a chuva, a cozinha lenta e o pouco pedido, com o
// iFood ligado (o "Pausar o iFood 15 min?") — as listas continuam sem barra com elas na tela.
import { pausas, tempoAgora } from './tempo-estimado.mjs';

const TOKEN = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: { delivery: { ver: true, editar: true }, pedidos: { ver: true } } });

const ha = (min) => new Date(Date.now() - min * 60_000).toISOString();
const PEDIDOS = [
  { id: 'p1', numero: 281, displayId: '4821', canal: 'ifood', tipo: 'delivery', status: 'novo', criadoEm: ha(3), clienteNome: 'Mariana Albuquerque de Souza Prado', clientePedidosCount: 1, endereco: 'Rua Coronel Albuquerque Maranhão, 1234, apto 1102, bloco B — Jardim Botânico', enderecoBairro: 'Jardim Botânico', observacao: 'sem cebola' },
  { id: 'p2', numero: 282, displayId: '77102', canal: '99food', tipo: 'delivery', status: 'confirmado', criadoEm: ha(18), clienteNome: 'Bruno', clientePedidosCount: 7, endereco: 'Av. Brasil, 500 — Penha', enderecoBairro: 'Penha' },
  // O pedido do cardápio tem um número só (25/12/2026): o que o cliente recebe (`displayId`) é o próprio nº do pedido.
  { id: 'p3', numero: 283, displayId: '283', canal: 'cardapio', tipo: 'retirada', status: 'pronto', criadoEm: ha(31), clienteNome: 'Ana Lúcia', clienteTelefone: '(21) 98765-4321', clientePedidosCount: 3 },
  { id: 'p4', numero: 284, displayId: 'AN-5530', canal: 'anotaai', tipo: 'delivery', status: 'confirmado', criadoEm: ha(70), clienteNome: 'Carlos Eduardo', clienteTelefone: '21912345678', clientePedidosCount: 2, endereco: 'Rua das Laranjeiras, 77 — Laranjeiras', enderecoBairro: 'Laranjeiras', alterado: true },
  { id: 'p5', numero: 285, displayId: '4830', canal: 'ifood', tipo: 'delivery', status: 'novo', criadoEm: ha(1), clienteNome: 'Zé', clientePedidosCount: 0, endereco: 'Travessa Um, 2 — Centro' },
  { id: 'p6', numero: 279, displayId: '4810', canal: 'ifood', tipo: 'delivery', status: 'despachado', criadoEm: ha(40), clienteNome: 'Patrícia Mendes', clientePedidosCount: 4, endereco: 'Rua A, 10', entregadorNome: 'Rogério Santos' },
  { id: 'p7', numero: 280, displayId: '77090', canal: '99food', tipo: 'delivery', status: 'entregue', criadoEm: ha(55), clienteNome: 'Fernanda Lima Barbosa', clientePedidosCount: 1, endereco: 'Rua B, 20', entregadorNome: 'Juca' },
  // A entrega da loja em rota que pede o código do cliente (07/12/2026): o servidor diz `pedeCodigoNaEntrega` e não manda o código.
  { id: 'p8', numero: 286, displayId: '286', canal: 'cardapio', tipo: 'delivery', status: 'despachado', criadoEm: ha(25), clienteNome: 'Rita Cordeiro', clienteTelefone: '5521977776666', clientePedidosCount: 2, endereco: 'Rua C, 30', entregadorNome: null, pago: true, pedeCodigoNaEntrega: true },
];
// A CONVERSA DO PEDIDO (31/12/2026): o do cardápio com celular abre a do WhatsApp; o do iFood e o da 99, a do Atendimento; o do Anota AI,
// nenhuma (o telefone dele não é botão). Na ordem da tela, os dos pendentes e os das entregas em andamento.
const CONVERSAS = {
  p1: '/atendimento?pedido=p1',
  p2: '/atendimento?pedido=p2',
  p3: '/whatsapp?numero=5521987654321',
  p5: '/atendimento?pedido=p5',
  p6: '/atendimento?pedido=p6',
  p7: '/atendimento?pedido=p7',
  p8: '/whatsapp?numero=5521977776666',
};
const conversasNaTela = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-conversa-do-pedido]')].map((el) => {
      const r = el.getBoundingClientRect();
      const linha = el.closest('tr');
      const cabecalhos = [...(el.closest('table')?.querySelectorAll('thead th') ?? [])].map((x) => (x.textContent ?? '').replace(/[▲▼↕\s]+$/u, '').trim());
      const coluna = linha ? [...linha.children].indexOf(el.closest('td')) : -1;
      return {
        href: el.getAttribute('href'),
        nome: el.getAttribute('aria-label'),
        lado: Math.round(Math.min(r.width, r.height)),
        // na tabela: a coluna dele, a de antes (Status) e nenhuma depois
        depoisDoStatus: linha ? /^Status/.test(cabecalhos[coluna - 1] ?? '') && coluna === cabecalhos.length - 1 : null,
      };
    }),
  );
const TOKEN_PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', perm: { delivery: { ver: true, editar: true }, pedidos: { ver: true } } });

// O RECADO DO CLIENTE À ENTREGA (F2b da Q9 — `mockups/regem-chat-ponte-como-whatsapp.html`, vista "Na loja"): o atendente do
// chat do iFood e da 99 grava o recado do pedido sem entregador marcado; o Painel mostra no pedido, com o "Visto". Dois no p1
// (o segundo com um endereço longo sem espaço — a quebra da linha, V45) e um no p2 (quer falar com quem leva). Estão em TODAS
// as larguras do roteiro: as listas continuam sem barra com eles.
const RECADOS = [
  { id: 'r0', pedidoId: 'p1', numero: '4821', canal: 'ifood', texto: 'Moro nos fundos.', querFalar: false, criadoEm: ha(6) },
  { id: 'r1', pedidoId: 'p1', numero: '4821', canal: 'ifood', texto: 'O portão azul do lado da padaria; o interfone não funciona, ligue quando chegar: https://maps.app.goo.gl/Xy7aQ2mNpL9rT4vB8cD1eF', querFalar: false, criadoEm: ha(2) },
  { id: 'r2', pedidoId: 'p2', numero: '77102', canal: '99food', texto: 'O cliente quer falar com quem está levando o pedido.', querFalar: true, criadoEm: ha(4) },
];
const horaNaLoja = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

const procurarBarras = (page) =>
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
    // Nada da página passa da janela (o "⏸ Pausar" e a ⚙️ saíam em 375 px — a linha não quebrava).
    for (const el of document.querySelectorAll('main button, main a, main input, main select, main h2')) {
      if (!el.getClientRects().length) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.right > window.innerWidth + 1) achados.push(`passa ${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 20)}" ${Math.round(r.right)}>${window.innerWidth}`);
    }
    return achados;
  });

// O degrau de cada lista: 'tabela' (inteira), 'compacta' (sem "Cód. ext.") ou 'cartoes'.
const degraus = (page) =>
  page.evaluate(() =>
    ['Pedidos pendentes', 'Entregas em andamento'].map((t) => {
      const h = [...document.querySelectorAll('h2')].find((x) => x.textContent?.trim() === t);
      const card = h?.closest('.flex.flex-col') ?? h?.parentElement?.parentElement;
      if (!card) return 'sumiu';
      if (card.querySelector('[data-pedidos-cartoes]')) return 'cartoes';
      const ths = [...card.querySelectorAll('th')].map((x) => x.textContent ?? '');
      return ths.some((x) => x.includes('Cód. ext.')) ? 'tabela' : 'compacta';
    }),
  );

export default async function roteiroDeliveryPainel({ nav, base, ok, foto, larguras }) {
  // `rotas`: as respostas a mais de um bloco (devolve true quando respondeu).
  // `esperarListas: false`: a primeira leitura dos pedidos falha de propósito — as listas não aparecem.
  async function abrir(w, h, { token = TOKEN, rotas, esperarListas = true } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
      if (rotas && (await rotas(route, p))) return;
      if (p === '/delivery/pedidos') return responder(route, PEDIDOS);
      if (p === '/delivery/config') return responder(route, { prepBalcaoMax: 25, prepDeliveryMax: 55 });
      if (p === '/financeiro/caixa') return responder(route, null);
      if (p === '/delivery/entregadores' || p === '/atendimento' || p === '/delivery/integracoes') return responder(route, []);
      if (p === '/delivery/entregadores-ao-vivo/fila') return responder(route, { entregadores: [] });
      if (p === '/delivery/pausas') return responder(route, pausas());
      if (p === '/tempo-estimado/agora') return responder(route, tempoAgora());
      if (p === '/cardapio/config') return responder(route, { ativo: true, roboAtivo: false });
      if (p === '/entregador/pagamento/config') return responder(route, null);
      if (p === '/delivery/recados-da-entrega') return responder(route, { lido: true, recados: RECADOS });
      return responder(route, {});
    });
    await page.goto(base + '/delivery');
    if (esperarListas) await page.waitForSelector('h2:has-text("Pedidos pendentes")', { timeout: 20000 });
    await page.waitForTimeout(300);
    return { ctx, page, erros };
  }

  const vistos = new Set();
  for (const w of larguras) {
    const { ctx, page, erros } = await abrir(w, w < 700 ? 820 : 900);
    const m = await procurarBarras(page);
    ok(m.length === 0, `${w}: nenhuma barra lateral ${m.slice(0, 3).join(' | ')}`);
    const d = await degraus(page);
    d.forEach((x) => vistos.add(x));
    ok(!d.includes('sumiu'), `${w}: as duas listas aparecem (${d.join(', ')})`);
    if (w >= 1920) ok(d[0] !== 'cartoes', `${w}: na tela larga a lista dos pendentes é tabela (${d[0]})`);
    if (w <= 414) ok(d.every((x) => x === 'cartoes'), `${w}: no celular as duas viram cartões (${d.join(', ')})`);
    // O notebook comum (1280) fica na tabela compacta: o cartão ocupa três linhas por pedido e mostra menos de uma vez.
    if (w === 1280) ok(d.every((x) => x !== 'cartoes'), `${w}: no notebook as duas ficam em tabela (${d.join(', ')})`);
    // Os três recados aparecem, cada um com o "Visto", e o texto não fica esmagado (o endereço longo quebra a linha).
    const rec = await page.evaluate(() =>
      [...document.querySelectorAll('[data-recado-da-entrega]')].map((el) => ({
        id: el.getAttribute('data-recado-da-entrega'),
        largura: Math.round(el.querySelector('p')?.getBoundingClientRect().width ?? 0),
        visto: !!el.querySelector('button'),
      })),
    );
    ok(rec.length === 3 && rec.every((r) => r.visto), `${w}: os 3 recados aparecem com o "Visto" (${JSON.stringify(rec)})`);
    ok(rec.every((r) => r.largura >= 150), `${w}: o texto do recado não fica esmagado (${rec.map((r) => `${r.id}=${r.largura}`).join(', ')})`);
    ok((await page.locator('[data-recados-nao-lidos]').count()) === 0, `${w}: com a leitura feita, nenhum aviso de "sem conexão"`);
    const conversas = await conversasNaTela(page);
    ok(
      JSON.stringify(conversas.map((c) => c.href).sort()) === JSON.stringify(Object.values(CONVERSAS).sort()),
      `${w}: cada pedido com o botão da conversa dele (${conversas.map((c) => c.href).join(', ')})`,
    );
    ok(conversas.every((c) => c.lado >= 28 && c.nome), `${w}: o botão da conversa cabe no toque e tem nome (${conversas.map((c) => c.lado).join(', ')})`);
    ok(conversas.every((c) => c.depoisDoStatus !== false), `${w}: na tabela, a coluna da conversa é a última, depois do Status`);
    if (w === 375 || w === 1280 || w === 1920) await page.screenshot({ path: foto(`${w}-painel.png`), fullPage: true });
    ok(erros.length === 0, `${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  ok(vistos.has('cartoes') && (vistos.has('tabela') || vistos.has('compacta')), `os degraus aparecem conforme o espaço (${[...vistos].join(', ')})`);

  // ── A CONVERSA DO PEDIDO: o toque leva à conversa sem abrir o pedido, e cada botão só para quem pode abrir aquela conversa. ──
  for (const w of [375, 1440]) {
    const { ctx, page } = await abrir(w, 900);
    await page.locator(`[data-conversa-do-pedido][href="${CONVERSAS.p3}"]`).click();
    const foi = await page.waitForURL((u) => u.pathname === '/whatsapp', { timeout: 15000 }).then(() => new URL(page.url()).search, () => null);
    ok(foi === '?numero=5521987654321', `${w}: o botão do WhatsApp abre Delivery › WhatsApp no número do pedido (${foi})`);
    await ctx.close();
  }
  for (const [quem, perm, esperado] of [
    ['a Execução com Delivery e Pedidos', { delivery: true, pedidos: true }, ['99food', 'ifood', 'whatsapp']],
    ['quem não tem Pedidos', { delivery: true }, ['whatsapp']],
    ['quem não tem Delivery nem Bot', { pedidos: true }, ['99food', 'ifood']],
  ]) {
    const { ctx, page } = await abrir(1440, 900, { token: tokenFalso({ cat: 'execucao', perfil: 'execucao', perm }) });
    const onde = await page.locator('[data-conversa-do-pedido]').evaluateAll((l) => [...new Set(l.map((x) => x.getAttribute('data-conversa-do-pedido')))].sort());
    ok(JSON.stringify(onde) === JSON.stringify(esperado), `${quem}: só as conversas que pode abrir (${onde.join(', ')})`);
    await ctx.close();
  }

  // ── A PAUSA QUE NÃO SEGURA MAIS O CANAL (ERR-1939): o cardápio pausado, o iFood que a equipe reabriu no Gestor de Pedidos e a 99
  // que não confirmou. As três acabam em 3 minutos: o aviso de "faltam 3 min" sai só do canal que segue pausado. ──
  for (const w of [320, 375, 768, 1280]) {
    const ate = new Date(Date.now() + 3 * 60_000).toISOString();
    const pausa = (canal, externo) => ({
      canal,
      unidadeId: 'loja-1',
      ate,
      motivo: 'pedidos',
      motivoTexto: null,
      rotulo: 'Muitos pedidos agora',
      frase: 'Estamos com *muitos pedidos agora*',
      volta: { hora: horaNaLoja(ate), amanha: false, texto: `às ${horaNaLoja(ate)}` },
      pausadoEm: ha(57),
      pausadoPorNome: 'Ana',
      ...(externo ? { externo } : {}),
    });
    const REABRIU = 'A pausa do Regem não está mais no iFood: alguém reabriu a loja no Gestor de Pedidos.';
    const SEM_CONFIRMAR =
      'A 99 não confirmou a pausa há mais de 10 minutos (código 10102): a loja pode estar recebendo pedidos lá. Feche a loja no app da 99 (para voltar a vender, abra a loja por lá: o Regem não reabre).';
    const estado = {
      ...pausas(),
      minutosParaEstender: [10, 30],
      canais: [
        { canal: 'cardapio', nome: 'Cardápio digital', disponivel: true, pausa: pausa('cardapio') },
        { canal: 'ifood', nome: 'iFood', disponivel: true, pausa: pausa('ifood', { situacao: 'aplicada', erro: REABRIU, reaberto: true }) },
        { canal: 'food99', nome: '99', disponivel: true, pausa: pausa('food99', { situacao: 'pausando', erro: SEM_CONFIRMAR, problema: true }) },
      ],
    };
    const reabertos = [];
    const { ctx, page, erros } = await abrir(w, w < 700 ? 820 : 900, {
      rotas: async (route, p) => {
        if (p !== '/delivery/pausas' && p !== '/delivery/pausas/reabrir') return false;
        if (p === '/delivery/pausas/reabrir') {
          const { canal } = route.request().postDataJSON();
          reabertos.push(canal);
          estado.canais = estado.canais.map((c) => (c.canal === canal ? { ...c, pausa: null } : c));
        }
        await responder(route, estado);
        return true;
      },
    });
    const faixa = (canal) => page.locator(`[data-faixa-da-pausa="${canal}"]`);
    await faixa('ifood').waitFor({ timeout: 5000 });
    const [cardapio, ifood, a99] = await Promise.all(['cardapio', 'ifood', 'food99'].map(async (c) => umaLinha(await faixa(c).innerText(), 900)));
    ok(/Pausado · Muitos pedidos agora/.test(cardapio) && /até reabrir/.test(cardapio) && /para reabrir o cardápio digital/.test(cardapio), `${w}: o cardápio pausado conta o tempo e avisa (${cardapio.slice(0, 160)})`);
    ok(ifood.includes('Reaberto antes da hora') && ifood.includes(`a pausa ia até às ${horaNaLoja(ate)}`) && ifood.includes(REABRIU), `${w}: o iFood reaberto no Gestor diz o que houve (${ifood.slice(0, 160)})`);
    ok(!/até reabrir|para reabrir|\+10 min|Reabrir agora|Pausado ·/.test(ifood) && /Encerrar a pausa/.test(ifood), `${w}: sem o contador, o aviso e o estender (${ifood.slice(-90)})`);
    ok(a99.includes('A 99 não confirmou a pausa') && /até reabrir/.test(a99), `${w}: a 99 com problema segue com o tempo e diz o que fazer`);
    ok((await page.locator('button:has-text("⏸ Pausados · 2") >> visible=true').count()) === 1, `${w}: o botão do topo conta só os dois que seguem pausados`);
    const barras = await procurarBarras(page);
    ok(barras.length === 0, `${w}: as faixas da pausa sem barra lateral ${barras.slice(0, 3).join(' | ')}`);
    if (w === 375 || w === 1280) await page.screenshot({ path: foto(`${w}-pausa-reaberta.png`), fullPage: true });

    // O "⏸ Pausar" com as três: cada cartão diz como o canal está, e o rodapé não chama de pausado o que não está.
    await page.locator('button:has-text("⏸ Pausados · 2") >> visible=true').click();
    const dialogo = page.getByRole('dialog');
    await dialogo.waitFor();
    await dialogo.locator('button:has-text("iFood")').first().click();
    const d = umaLinha(await dialogo.innerText(), 3000);
    ok(d.includes('reaberto pela equipe') && d.includes('a pausa não foi confirmada') && d.includes(`pausado até ${horaNaLoja(ate)}`), `${w}: os três cartões do "⏸ Pausar"`);
    ok(/Já há uma pausa do Regem \(Cardápio digital, desde \d{2}:\d{2}; iFood, desde/.test(d) && !d.includes('Já pausado'), `${w}: o rodapé diz que já há uma pausa (${d.slice(-170)})`);
    const noDialogo = await procurarBarras(page);
    ok(noDialogo.length === 0, `${w}: o diálogo sem barra lateral ${noDialogo.slice(0, 3).join(' | ')}`);
    await page.keyboard.press('Escape');
    await dialogo.waitFor({ state: 'detached' });

    // "Encerrar a pausa" tira a faixa do iFood; as outras duas ficam.
    await faixa('ifood').getByRole('button', { name: 'Encerrar a pausa' }).click();
    await faixa('ifood').waitFor({ state: 'detached', timeout: 5000 });
    ok(reabertos.join() === 'ifood' && (await faixa('cardapio').count()) === 1 && (await faixa('food99').count()) === 1, `${w}: "Encerrar a pausa" tira só a do iFood (${reabertos.join()})`);
    ok(erros.length === 0, `${w}: a pausa sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── M3d: a imagem do "como faço" de pausar um canal — 1: Delivery › Painel no menu; 2: "⏸ Pausar" (só com GERAR_COMO_FACO=1) ──
  {
    const { ctx, page, erros } = await abrir(1280, 800);
    const conferir = (id, r) => ok(r.achou.every(Boolean), `como faço (${id}): as marcas estão na tela (${r.achou.join(', ')})${r.gerou ? ' — imagem gerada' : ''}${(r.motivos ?? []).filter(Boolean).length ? ` — ${r.motivos.join(' | ')}` : ''}`);
    const menu = page.locator('aside a[href="/delivery"] >> visible=true').first();
    conferir('pausar-canal', await fotoDoComoFaco(page, 'pausar-canal', [menu, page.locator('button:has-text("⏸ Pausar") >> visible=true').first()]));
    // O tempo de preparo fica no fim da janela da ⚙️ (longa): a imagem mostra onde ela está — 1: o menu; 2: a ⚙️.
    conferir('tempo-de-preparo', await fotoDoComoFaco(page, 'tempo-de-preparo', [menu, page.locator('button[title="Configurações do delivery"] >> visible=true').first()]));
    // Aceitar e avançar: o pedido "Em análise" selecionado — 1: o pedido na lista; 2: "AVANÇAR"; 3: "FINALIZAR".
    const pedido = page.locator('main table tbody tr', { hasText: 'Mariana' }).first();
    await pedido.click();
    const avancar = page.locator('main button:has-text("AVANÇAR")').first();
    ok(await avancar.isEnabled(), 'como faço (aceitar-avancar): com o pedido selecionado, "AVANÇAR" fica ligado');
    conferir('aceitar-avancar', await fotoDoComoFaco(page, 'aceitar-avancar', [pedido, avancar, page.locator('main button:has-text("FINALIZAR")').first()]));
    // Cancelar: o mesmo pedido selecionado — 1: o pedido; 2: "CANCELAR".
    conferir('cancelar-pedido', await fotoDoComoFaco(page, 'cancelar-pedido', [pedido, page.locator('main button:has-text("CANCELAR")').first()]));
    ok(erros.length === 0, `como faço: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── cartões (celular): tocar seleciona; a caixa marca sem selecionar; "Todos"; ordenar ──
  {
    const { ctx, page, erros } = await abrir(375, 820);
    const pend = page.locator('[data-pedidos-cartoes]').first();
    const primeiro = pend.locator('[data-pedido-cartao]').first();
    await primeiro.click({ position: { x: 200, y: 12 } });
    ok((await primeiro.getAttribute('aria-current')) === 'true', 'cartão: tocar seleciona o pedido');
    const segundo = pend.locator('[data-pedido-cartao]').nth(1);
    await segundo.locator('input[type=checkbox]').check();
    ok((await segundo.getAttribute('aria-current')) !== 'true', 'cartão: a caixa marca sem selecionar o pedido');
    ok(await page.locator('text=1 selecionado(s)').first().isVisible(), 'cartão: a contagem de marcados aparece');
    const controles = page.locator('[data-controles-cartoes]').first();
    await controles.locator('input[type=checkbox]').check();
    const nPend = await pend.locator('[data-pedido-cartao]').count();
    ok(await page.locator(`text=${nPend} selecionado(s)`).first().isVisible(), `cartão: "Todos" marca os ${nPend} pendentes`);
    await controles.locator('select').selectOption('clienteNome');
    const nomes = await pend.locator('[data-pedido-cartao] .font-medium').allInnerTexts();
    const ordenados = [...nomes].sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));
    ok(JSON.stringify(nomes.map((x) => x.toLowerCase())) === JSON.stringify(ordenados.map((x) => x.toLowerCase())), `cartão: ordenar por cliente (${umaLinha(nomes.join(', '))})`);
    await controles.locator('button').click();
    const nomesDesc = await pend.locator('[data-pedido-cartao] .font-medium').allInnerTexts();
    ok(nomesDesc[0]?.toLowerCase() === ordenados[ordenados.length - 1]?.toLowerCase(), `cartão: a seta inverte a ordem (${umaLinha(nomesDesc.join(', '))})`);
    await page.screenshot({ path: foto('375-cartoes-marcados.png'), fullPage: true });
    ok(erros.length === 0, `cartões: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── tabela (tela larga): o cabeçalho ordena, a caixa marca, a linha seleciona ──
  {
    const { ctx, page, erros } = await abrir(1920, 1000);
    const tab = page.locator('table').first();
    ok(await tab.isVisible(), 'tabela: aparece na tela larga');
    await tab.locator('th button[aria-label="Ordenar por Cliente"]').click();
    const nomes = await tab.locator('tbody tr td:nth-child(6) .font-medium, tbody tr td:nth-child(5) .font-medium').allInnerTexts();
    const ordenados = [...nomes].sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));
    ok(nomes.length > 0 && JSON.stringify(nomes.map((x) => x.toLowerCase())) === JSON.stringify(ordenados.map((x) => x.toLowerCase())), `tabela: o cabeçalho ordena por cliente (${umaLinha(nomes.join(', '))})`);
    const linha = tab.locator('tbody tr').first();
    await linha.click();
    ok((await linha.getAttribute('aria-selected')) === 'true', 'tabela: clicar na linha seleciona');
    await tab.locator('tbody tr').nth(1).locator('input[type=checkbox]').check();
    ok(await page.locator('text=1 selecionado(s)').first().isVisible(), 'tabela: a caixa marca');
    ok(erros.length === 0, `tabela: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── O CÓDIGO DE FORA (pedido do dono, 24/12/2026: "nao tem logica ter dois numeros"): a coluna "Cód. ext." e a prévia mostram o
  // código da plataforma; o pedido do cardápio, que tem um número só, fica com "—" e a prévia só com o canal. Numa tela bem larga,
  // para a tabela inteira caber nas duas listas. ──
  {
    const { ctx, page, erros } = await abrir(2560, 1200);
    const d = await degraus(page);
    ok(d.every((x) => x === 'tabela'), `código de fora: em 2560 as duas listas são a tabela inteira (${d.join(', ')})`);
    const linhaDe = (cliente) => page.locator('main table tbody tr[aria-selected]', { hasText: cliente }).first();
    const codigoDe = async (cliente) => umaLinha(await linhaDe(cliente).locator('td').nth(2).innerText());
    const ESPERADO = { Mariana: '4821', Bruno: '77102', 'Carlos Eduardo': 'AN-5530', 'Ana Lúcia': '—', 'Patrícia Mendes': '4810', 'Rita Cordeiro': '—' };
    const lidos = {};
    for (const cliente of Object.keys(ESPERADO)) lidos[cliente] = await codigoDe(cliente);
    ok(JSON.stringify(lidos) === JSON.stringify(ESPERADO), `código de fora: a coluna só com o código da plataforma, e "—" no pedido do cardápio (${JSON.stringify(lidos)})`);
    // Ordenar por ele: o sem código primeiro.
    const pendentes = page.locator('main table').first();
    const coluna = async () => (await pendentes.locator('tbody tr[aria-selected] td:nth-child(3)').allInnerTexts()).map((x) => umaLinha(x));
    await pendentes.locator('th button[aria-label="Ordenar por Cód. ext."]').click();
    const subindo = await coluna();
    ok(subindo[0] === '—' && JSON.stringify(subindo.slice(1)) === JSON.stringify([...subindo.slice(1)].sort()), `código de fora: ordena por ele, o sem código primeiro (${subindo.join(', ')})`);
    // O alto da prévia ao lado: o canal com o código no pedido da plataforma; só o canal no do cardápio.
    const altoDaPrevia = async (cliente, numero) => {
      await linhaDe(cliente).click();
      const alto = page.locator('main span.text-base', { hasText: new RegExp(`^#${numero}$`) }).first().locator('xpath=..');
      return umaLinha(await alto.innerText({ timeout: 5000 }).catch(() => 'a prévia não abriu'));
    };
    const doIfood = await altoDaPrevia('Mariana', 281);
    ok(doIfood.includes('/ iFood · #4821 /'), `código de fora: a prévia do iFood mostra o canal e o código de lá (${doIfood})`);
    const doCardapio = await altoDaPrevia('Ana Lúcia', 283);
    ok(doCardapio.includes('/ Cardápio /') && doCardapio.split('283').length === 2, `código de fora: a prévia do cardápio mostra o número uma vez só (${doCardapio})`);
    const m = await procurarBarras(page);
    ok(m.length === 0, `código de fora: sem barra lateral ${m.slice(0, 3).join(' | ')}`);
    await page.screenshot({ path: foto('2560-codigo-de-fora.png') });
    ok(erros.length === 0, `código de fora: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── O RECADO DO CLIENTE À ENTREGA (F2b): debaixo da linha do pedido (tabela) ou dentro do cartão, os do mesmo pedido na ordem
  // em que o cliente falou, com a hora no fuso da loja; o "Visto" manda o corpo vazio, tira o recado da tela e não seleciona o
  // pedido; a leitura que falha depois guarda os outros e diz (V37); o "Visto" recusado avisa e o recado fica; sem nada lido,
  // "nenhum lido ainda". ──
  const rotasDoRecado = (S) => async (route, p) => {
    const req = route.request();
    if (p === '/delivery/recados-da-entrega' && req.method() === 'GET') {
      S.leituras++;
      if (S.falhar) await responder(route, { lido: false, recados: [], motivo: 'Os recados do cliente não foram lidos agora (sem conexão com a nuvem).' });
      else await responder(route, { lido: true, recados: RECADOS.filter((r) => !S.vistos.has(r.id)) });
      return true;
    }
    const v = p.match(/^\/delivery\/recados-da-entrega\/([^/]+)\/visto$/);
    if (v && req.method() === 'POST') {
      const id = decodeURIComponent(v[1]);
      S.postagens.push({ id, corpo: req.postData() });
      if (S.recusar.has(id)) {
        await responder(route, { statusCode: 404, message: 'Recado não encontrado.' }, 404);
        return true;
      }
      S.vistos.add(id);
      if (S.falharDepoisDoVisto) S.falhar = true;
      await responder(route, { ok: true, id, jaEstava: false, vistoEm: new Date().toISOString(), vistoPor: 'Ana' });
      return true;
    }
    return false;
  };
  const ondeEsta = (page, id) =>
    page.evaluate((rid) => {
      const r = document.querySelector(`[data-recado-da-entrega="${rid}"]`);
      if (!r) return { modo: 'sumiu' };
      const cartao = r.closest('[data-pedido-cartao]');
      const caixa = cartao ?? r.closest('tr[data-recados-do-pedido]');
      const ids = [...(caixa?.querySelectorAll('[data-recado-da-entrega]') ?? [])].map((x) => x.getAttribute('data-recado-da-entrega'));
      if (cartao) return { modo: 'cartao', dono: cartao.textContent ?? '', ids, selecionado: cartao.getAttribute('aria-current') === 'true' };
      const linha = caixa?.previousElementSibling;
      return { modo: caixa ? 'linha' : 'solto', dono: linha?.textContent ?? '', ids, selecionado: linha?.getAttribute('aria-selected') === 'true' };
    }, id);
  for (const w of [320, 375, 1280, 1920]) {
    const S = { leituras: 0, vistos: new Set(), postagens: [], recusar: new Set(['r0']), falhar: false, falharDepoisDoVisto: true };
    const { ctx, page, erros } = await abrir(w, w < 700 ? 820 : 900, { rotas: rotasDoRecado(S) });
    const r1 = page.locator('[data-recado-da-entrega="r1"]').first();
    await r1.waitFor({ timeout: 8000 });
    const antes = await ondeEsta(page, 'r1');
    ok(antes.modo === (w <= 414 ? 'cartao' : 'linha') && /Mariana/.test(antes.dono), `${w}: o recado fica ${w <= 414 ? 'no cartão' : 'debaixo da linha'} do pedido dele (${antes.modo}, ${umaLinha(antes.dono, 40)})`);
    ok(JSON.stringify(antes.ids) === '["r0","r1"]', `${w}: os recados do mesmo pedido na ordem em que o cliente falou (${antes.ids?.join(', ')})`);
    const t1 = umaLinha(await r1.innerText(), 400);
    const h1 = horaNaLoja(RECADOS[1].criadoEm);
    ok(t1.includes(`Recado do cliente (${h1}):`) && t1.includes('portão azul'), `${w}: o recado com a hora no fuso da loja (${t1.slice(0, 90)})`);
    const visto = r1.getByRole('button', { name: `Visto: recado do cliente das ${h1}` });
    ok(await visto.isVisible(), `${w}: o "Visto" tem o nome com a hora do recado`);
    if (w === 375 || w === 1280) await page.screenshot({ path: foto(`${w}-recados.png`) });
    // "Visto" no r1: o corpo vazio; o recado sai; o pedido não fica selecionado; a releitura que falha guarda os outros e diz.
    await visto.click();
    await r1.waitFor({ state: 'detached', timeout: 8000 });
    ok(S.postagens.length === 1 && S.postagens[0].id === 'r1' && S.postagens[0].corpo === '{}', `${w}: o "Visto" manda só o recado, sem campo (${JSON.stringify(S.postagens)})`);
    const depois = await ondeEsta(page, 'r0');
    ok(!depois.selecionado && !antes.selecionado, `${w}: o "Visto" não seleciona o pedido`);
    await page.locator('[data-recados-nao-lidos]').first().waitFor({ timeout: 8000 });
    const aviso = umaLinha(await page.locator('[data-recados-nao-lidos]').first().innerText());
    ok(/sem conexão com a nuvem agora — mostrando os últimos lidos/.test(aviso), `${w}: a leitura que falhou diz e guarda a lista (${aviso})`);
    ok((await page.locator('[data-recado-da-entrega="r0"]').count()) === 1 && (await page.locator('[data-recado-da-entrega="r2"]').count()) === 1, `${w}: os outros recados ficam na tela sem a leitura`);
    // "Visto" recusado no r0: o motivo aparece e o recado fica.
    await page.locator('[data-recado-da-entrega="r0"]').getByRole('button', { name: /^Visto: recado do cliente/ }).click();
    await page.locator('text=Recado não encontrado.').first().waitFor({ timeout: 8000 }).catch(() => {});
    ok(await page.locator('text=Recado não encontrado.').first().isVisible(), `${w}: o "Visto" recusado mostra o motivo`);
    ok((await page.locator('[data-recado-da-entrega="r0"]').count()) === 1, `${w}: o recado do "Visto" recusado continua na tela`);
    const m = await procurarBarras(page);
    ok(m.length === 0, `${w}: com o aviso e os recados, nenhuma barra lateral ${m.slice(0, 3).join(' | ')}`);
    ok(erros.length === 0, `${w}: recado: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  // Sem nenhuma leitura feita (o servidor da loja sem a nuvem desde a abertura): o aviso diz "nenhum lido ainda".
  for (const w of [375, 1280]) {
    const S = { leituras: 0, vistos: new Set(), postagens: [], recusar: new Set(), falhar: true, falharDepoisDoVisto: false };
    const { ctx, page, erros } = await abrir(w, w < 700 ? 820 : 900, { rotas: rotasDoRecado(S) });
    await page.locator('[data-recados-nao-lidos]').first().waitFor({ timeout: 8000 });
    const aviso = umaLinha(await page.locator('[data-recados-nao-lidos]').first().innerText());
    ok(/nenhum lido ainda/.test(aviso) && (await page.locator('[data-recado-da-entrega]').count()) === 0, `${w}: sem leitura, "nenhum lido ainda" e nenhum recado (${aviso})`);
    const m = await procurarBarras(page);
    ok(m.length === 0, `${w}: com o aviso, nenhuma barra lateral ${m.slice(0, 3).join(' | ')}`);
    ok(erros.length === 0, `${w}: recado sem leitura: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── a entrega que pede o código (pedido do dono, 07/12/2026): o FINALIZAR do pedido em rota abre o diálogo do código; o
  // código errado fica no diálogo; sem o código, o gerente confirma com a senha (a errada fica no diálogo) e o presidente
  // finaliza direto, sem senha; confirmada a entrega, o Finalizar conclui. Sem barra lateral com o diálogo aberto. ──
  const selecionarRita = async (page, w) => {
    if (w <= 414) await page.locator('[data-pedido-cartao]', { hasText: 'Rita Cordeiro' }).first().click({ position: { x: 200, y: 12 } });
    else await page.locator('main table tbody tr', { hasText: 'Rita Cordeiro' }).first().click();
  };
  const rotasDoCodigo = (chamadas) => async (route, p) => {
    const req = route.request();
    if (req.method() !== 'POST') return false;
    const corpo = req.postDataJSON?.() ?? null;
    if (p === '/delivery/pedidos/p8/confirmar-codigo') {
      chamadas.push(['codigo', corpo]);
      await responder(route, { ok: false, valid: false, msg: 'Código inválido — confira com o cliente.' });
      return true;
    }
    if (p === '/delivery/pedidos/p8/entregue-sem-codigo') {
      chamadas.push(['sem-codigo', corpo]);
      if (corpo?.senha && corpo.senha !== 'senha-do-gerente') {
        await responder(route, { statusCode: 403, message: 'Senha inválida. Só a senha de um gerente ou do presidente libera a entrega sem o código.' }, 403);
        return true;
      }
      await responder(route, { ok: true });
      return true;
    }
    if (p === '/delivery/pedidos/p8/finalizar') {
      chamadas.push(['finalizar', corpo]);
      await responder(route, { ...PEDIDOS.find((x) => x.id === 'p8'), status: 'concluido' });
      return true;
    }
    return false;
  };
  for (const w of [320, 375, 1280, 1920]) {
    const chamadas = [];
    const { ctx, page, erros } = await abrir(w, w < 700 ? 820 : 900, { rotas: rotasDoCodigo(chamadas) });
    await selecionarRita(page, w);
    await page.locator('main button:has-text("FINALIZAR")').first().click();
    const dlg = page.getByRole('dialog', { name: /Código de entrega/ });
    await dlg.waitFor({ timeout: 5000 }).catch(() => {});
    ok(await dlg.isVisible(), `${w}: o FINALIZAR do pedido em rota com código abre o diálogo do código`);
    ok(!chamadas.some(([q]) => q === 'finalizar'), `${w}: o FINALIZAR não concluiu sem o código`);
    ok(await dlg.getByLabel('Código do cliente').isVisible(), `${w}: o campo "Código do cliente" tem o rótulo ligado`);
    // O código errado: o motivo aparece no diálogo, que continua aberto.
    await dlg.getByLabel('Código do cliente').fill('0000');
    await dlg.getByRole('button', { name: 'Confirmar entrega' }).click();
    await dlg.getByRole('alert').waitFor({ timeout: 5000 }).catch(() => {});
    ok(/Código inválido/.test((await dlg.getByRole('alert').textContent().catch(() => '')) ?? ''), `${w}: o código errado mostra o motivo no diálogo`);
    ok(await dlg.isVisible(), `${w}: o diálogo continua aberto depois do código errado`);
    // O gerente sem o código: a senha.
    await dlg.getByRole('button', { name: 'O cliente está sem o código?' }).click();
    const senha = dlg.getByLabel('Senha de um gerente');
    ok(await senha.isVisible(), `${w}: sem o código, o gerente vê "Senha de um gerente"`);
    ok((await senha.getAttribute('type')) !== 'password', `${w}: a senha é texto mascarado (o PC da loja não guarda — V54)`);
    const m = await procurarBarras(page);
    ok(m.length === 0, `${w}: com o diálogo aberto, nenhuma barra lateral ${m.slice(0, 3).join(' | ')}`);
    if (w === 375 || w === 1280) await page.screenshot({ path: foto(`${w}-codigo-senha.png`) });
    await senha.fill('errada');
    await dlg.getByRole('button', { name: 'Finalizar sem código' }).click();
    await dlg.getByRole('alert').waitFor({ timeout: 5000 }).catch(() => {});
    ok(/Senha inválida/.test((await dlg.getByRole('alert').textContent().catch(() => '')) ?? ''), `${w}: a senha errada mostra o motivo no diálogo`);
    ok(!chamadas.some(([q]) => q === 'finalizar'), `${w}: com a senha errada, nada foi concluído`);
    await senha.fill('senha-do-gerente');
    await dlg.getByRole('button', { name: 'Finalizar sem código' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    ok(!(await dlg.isVisible()), `${w}: com a senha certa, o diálogo fecha`);
    await page.waitForTimeout(200);
    const ordem = chamadas.map(([q]) => q).join(' → ');
    ok(/sem-codigo → finalizar$/.test(ordem), `${w}: a entrega confirmada pela senha e depois o Finalizar (${ordem})`);
    ok(chamadas.some(([q, c]) => q === 'sem-codigo' && c?.senha === 'senha-do-gerente'), `${w}: a senha do gerente foi no corpo`);
    ok(erros.length === 0, `${w}: código: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  // O presidente: "Finalizar sem código" direto, sem senha.
  {
    const chamadas = [];
    const { ctx, page, erros } = await abrir(1280, 900, { token: TOKEN_PRESIDENTE, rotas: rotasDoCodigo(chamadas) });
    await selecionarRita(page, 1280);
    await page.locator('main button:has-text("FINALIZAR")').first().click();
    const dlg = page.getByRole('dialog', { name: /Código de entrega/ });
    await dlg.waitFor({ timeout: 5000 }).catch(() => {});
    ok(await dlg.isVisible(), 'presidente: o FINALIZAR abre o diálogo do código');
    ok((await dlg.getByLabel('Senha de um gerente').count()) === 0, 'presidente: o diálogo não pede senha');
    await dlg.getByRole('button', { name: 'Finalizar sem código' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(200);
    const ordem = chamadas.map(([q]) => q).join(' → ');
    ok(ordem === 'sem-codigo → finalizar', `presidente: a entrega sem o código e o Finalizar (${ordem})`);
    ok(chamadas[0]?.[1] && Object.keys(chamadas[0][1]).length === 0, `presidente: sem senha no corpo (${JSON.stringify(chamadas[0]?.[1])})`);
    ok(erros.length === 0, `presidente: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  // O caso da loja-piloto (22/12/2026, ERR-1886): o GERENTE com o pedido MARCADO na caixinha — o "FINALIZAR (1)" abre o
  // diálogo do código (antes só avisava "finalize um a um" e nada abria; só o presidente finalizava); confirmada pela senha,
  // o Finalizar conclui e a marca sai.
  for (const w of [375, 1280]) {
    const chamadas = [];
    const { ctx, page, erros } = await abrir(w, w < 700 ? 820 : 900, { rotas: rotasDoCodigo(chamadas) });
    const caixa = page.getByLabel('Selecionar pedido 286').first();
    await caixa.waitFor({ timeout: 8000 });
    await caixa.check();
    const botao = page.locator('main button:has-text("FINALIZAR (1)")').first();
    ok(await botao.isVisible(), `${w}: marcado, o botão diz "FINALIZAR (1)"`);
    await botao.click();
    const dlg = page.getByRole('dialog', { name: /Código de entrega/ });
    await dlg.waitFor({ timeout: 5000 }).catch(() => {});
    ok(await dlg.isVisible(), `${w}: o gerente com o pedido marcado — o FINALIZAR (1) abre o diálogo do código (ERR-1886)`);
    ok((await page.getByText(/finalize um a um/).count()) === 0, `${w}: o aviso que não abria nada não aparece`);
    ok(!chamadas.some(([q]) => q === 'finalizar'), `${w}: marcado, nada foi concluído sem o código`);
    await dlg.getByRole('button', { name: 'O cliente está sem o código?' }).click();
    await dlg.getByLabel('Senha de um gerente').fill('senha-do-gerente');
    await dlg.getByRole('button', { name: 'Finalizar sem código' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(200);
    const ordem = chamadas.map(([q]) => q).join(' → ');
    ok(ordem === 'sem-codigo → finalizar', `${w}: marcado — a entrega pela senha do gerente e o Finalizar (${ordem})`);
    ok((await page.locator('main button:has-text("FINALIZAR (")').count()) === 0, `${w}: depois, a marca saiu (o botão volta a "FINALIZAR")`);
    if (w === 375) await page.screenshot({ path: foto(`${w}-codigo-marcado.png`) });
    ok(erros.length === 0, `${w}: marcado: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── O CLIENTE PAGANDO NO PIX (TR-9, pedido do dono de 31/12/2026): "⏸ Pix" na lista, o "AVANÇAR" que avisa ANTES do "Quem leva?"
  // e não despacha, e a gaveta com o que acontece ao liberar. O pagamento cai → a marca sai e o "Quem leva?" abre. ──
  for (const w of [320, 375, 1280, 1920]) {
    const pagando = { id: 'px', numero: 290, displayId: '290', canal: 'cardapio', tipo: 'delivery', status: 'pronto', criadoEm: ha(20), clienteNome: 'Júlia Prates', clientePedidosCount: 2, endereco: 'Rua D, 40', total: 30.5, itens: [], travadoAte: new Date(Date.now() + 9 * 60_000).toISOString(), travaQuer: 'Pagar no Pix agora (R$ 30,50): espere o pagamento cair antes de despachar' };
    const estado = { lista: [pagando, ...PEDIDOS] };
    const despachos = [];
    const { ctx, page, erros } = await abrir(w, w < 700 ? 820 : 900, {
      rotas: async (route, p) => {
        if (p === '/delivery/pedidos') return (await responder(route, estado.lista), true);
        if (p === '/delivery/entregadores') return (await responder(route, [{ id: 'e1', nome: 'Carlos Souza', ativo: true }]), true);
        // A gaveta lê o que mudou no pedido: o que nunca foi alterado, como `alteracoesDoPedido` o devolve.
        if (p === '/delivery/pedidos/px/alteracoes')
          return (await responder(route, { alteracoes: [], impressoras: {}, cozinha: { pendente: false, vistoEm: null, vistoPor: null }, devolucoes: {} }), true);
        if (p === '/delivery/despachar-varios' || p.endsWith('/despachar')) {
          despachos.push(p);
          await responder(route, { despachados: 0, resultados: [] });
          return true;
        }
        return false;
      },
    });
    const linha = w <= 414 ? page.locator('[data-pedido-cartao]', { hasText: 'Júlia Prates' }).first() : page.locator('main table tbody tr', { hasText: 'Júlia Prates' }).first();
    const marca = linha.locator('[data-pedido-travado-lista]');
    ok(umaLinha(await marca.innerText()) === '⏸ Pix' && /Cliente pagando no Pix até \d{2}:\d{2}/.test((await marca.getAttribute('aria-label')) ?? ''), `${w}: a lista marca "⏸ Pix" no pedido`);
    const semBarra = await procurarBarras(page);
    ok(semBarra.length === 0, `${w}: com a marca, nenhuma barra lateral ${semBarra.slice(0, 3).join(' | ')}`);
    if (w <= 414) await linha.click({ position: { x: 200, y: 12 } });
    else await linha.click();
    await page.locator('main button:has-text("AVANÇAR")').first().click();
    const aviso = page.locator('[data-recusa-trava]');
    await aviso.waitFor({ timeout: 5000 });
    const dito = umaLinha(await aviso.innerText(), 600);
    ok(/O cliente está pagando no Pix o pedido #290/.test(dito) && /Espere o pagamento cair ou libere o pedido/.test(dito) && /Esperar/.test(dito) && /Liberar o pedido/.test(dito), `${w}: o "AVANÇAR" avisa que o cliente está pagando ("${dito.slice(0, 150)}")`);
    ok(despachos.length === 0 && (await page.getByRole('dialog', { name: /quem leva/i }).count()) === 0, `${w}: nada foi despachado e o "Quem leva?" não abriu`);
    const noAviso = await procurarBarras(page);
    ok(noAviso.length === 0, `${w}: o aviso sem barra lateral ${noAviso.slice(0, 3).join(' | ')}`);
    if (w === 375 || w === 1280) await page.screenshot({ path: foto(`${w}-pagando-no-pix.png`) });
    // "Liberar o pedido": o que acontece com o Pix, com o motivo e a senha.
    await aviso.getByRole('button', { name: 'Liberar o pedido' }).click();
    const gaveta = page.locator('[data-liberar-pedido]');
    await gaveta.waitFor({ timeout: 5000 });
    ok(/O Pix é cancelado e o pedido sai como estava/.test(umaLinha(await gaveta.innerText(), 600)), `${w}: o "Liberar" diz que o Pix é cancelado`);
    await gaveta.getByRole('button', { name: 'Voltar' }).click();
    await page.waitForTimeout(400); // a gaveta termina de ler o que mudou no pedido
    const pausa = page.locator('[data-pausa-do-pagamento]');
    ok(/Não despache até o pagamento cair/.test(umaLinha(await pausa.innerText(), 600)), `${w}: a gaveta avisa para não despachar`);
    const naGaveta = await procurarBarras(page);
    ok(naGaveta.length === 0, `${w}: a gaveta sem barra lateral ${naGaveta.slice(0, 3).join(' | ')}`);
    if (w === 375 || w === 1280) await page.screenshot({ path: foto(`${w}-pagando-no-pix-gaveta.png`) });
    ok(erros.length === 0, `${w}: pagando no Pix sem erro (${erros.join(' | ')})`);
    await ctx.close();
    // O pagamento caiu: a marca sai, e o "AVANÇAR" abre o "Quem leva?".
    estado.lista = [{ ...pagando, travadoAte: null, travaQuer: null, pago: true }, ...PEDIDOS];
    const depois = await abrir(w, w < 700 ? 820 : 900, {
      rotas: async (route, p) => {
        if (p === '/delivery/pedidos') return (await responder(route, estado.lista), true);
        if (p === '/delivery/entregadores') return (await responder(route, [{ id: 'e1', nome: 'Carlos Souza', ativo: true }]), true);
        if (p === '/delivery/entregadores-para-despacho') return (await responder(route, [{ id: 'e1', nome: 'Carlos Souza', emRota: 0, saiuEm: null }]), true);
        if (p === '/delivery/despacho/a-receber')
          return (await responder(route, { pedidos: [{ pedidoId: 'px', numero: 290, displayId: null, status: 'pronto', pago: true, pedeQuemLeva: false, aReceber: 0, troco: 0, partes: [] }] }), true);
        return false;
      },
    });
    const pago = w <= 414 ? depois.page.locator('[data-pedido-cartao]', { hasText: 'Júlia Prates' }).first() : depois.page.locator('main table tbody tr', { hasText: 'Júlia Prates' }).first();
    ok((await pago.locator('[data-pedido-travado-lista]').count()) === 0, `${w}: com o pagamento, a marca sai`);
    if (w <= 414) await pago.click({ position: { x: 200, y: 12 } });
    else await pago.click();
    await depois.page.locator('main button:has-text("AVANÇAR")').first().click();
    const quemLeva = depois.page.getByRole('dialog', { name: /quem leva/i });
    await quemLeva.waitFor({ timeout: 5000 }).catch(() => {});
    ok(await quemLeva.isVisible(), `${w}: com o pagamento, o "AVANÇAR" abre o "Quem leva?"`);
    ok(depois.erros.length === 0, `${w}: com o pagamento, sem erro (${depois.erros.join(' | ')})`);
    await depois.ctx.close();
  }

  // ── A FAIXA "Não deu para atualizar o painel" (pedido do dono, 22/12/2026: "sumir com avisos vermelhos de erros no delivery
  // que ficam no topo da página"): a leitura dos pedidos que falha acende a faixa com o motivo, o que fazer e o "Tentar
  // agora"; a leitura que volta bem a apaga — antes o texto vermelho ficava no topo até recarregar a página. Dois casos: a
  // primeira leitura que falha (as listas ainda não apareceram) e a releitura de 15 s que falha com os pedidos na tela. ──
  const rotasQueFalham = (S) => async (route, p) => {
    if (p !== '/delivery/pedidos') return false;
    S.leituras++;
    if (!S.falhar) return false;
    await responder(route, { message: 'O servidor não respondeu' }, 503);
    return true;
  };
  const conferirFaixa = async (page, S, w, rotulo, frase, antesDeTentar) => {
    const faixa = page.locator('[data-teste="erro-da-leitura"]');
    await faixa.waitFor({ timeout: 20000 }).catch(() => {});
    ok(await faixa.isVisible(), `${w} (${rotulo}): a leitura dos pedidos que falha acende a faixa (${S.leituras} leitura(s))`);
    const texto = umaLinha(await faixa.textContent().catch(() => ''));
    ok(/Não deu para atualizar o painel/.test(texto) && frase.test(texto) && /este aviso some sozinho/.test(texto), `${w} (${rotulo}): a faixa diz o que houve e o que fazer (${texto})`);
    const m = await procurarBarras(page);
    ok(m.length === 0, `${w} (${rotulo}): com a faixa, nenhuma barra lateral ${m.slice(0, 3).join(' | ')}`);
    if (w === 375) await page.screenshot({ path: foto(`${w}-faixa-${rotulo}.png`) });
    if (antesDeTentar) await antesDeTentar();
    S.falhar = false;
    const antes = S.leituras;
    await faixa.getByRole('button', { name: 'Tentar agora' }).click();
    await faixa.waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {});
    ok(S.leituras > antes, `${w} (${rotulo}): o "Tentar agora" lê de novo (${antes} → ${S.leituras})`);
    ok(!(await faixa.isVisible()), `${w} (${rotulo}): a leitura que volta bem apaga a faixa`);
    ok(await page.locator('h2:has-text("Pedidos pendentes")').first().isVisible(), `${w} (${rotulo}): as listas aparecem`);
  };
  for (const w of [375, 1280]) {
    const S = { falhar: true, leituras: 0 };
    const { ctx, page, erros } = await abrir(w, w < 700 ? 820 : 900, { rotas: rotasQueFalham(S), esperarListas: false });
    await conferirFaixa(page, S, w, 'primeira-leitura', /Os pedidos ainda não foram lidos/);
    ok(erros.length === 0, `${w} (primeira-leitura): sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    // A releitura de 15 s falha com os pedidos já na tela: eles ficam, a faixa diz que são da última leitura.
    const S = { falhar: false, leituras: 0 };
    const { ctx, page, erros } = await abrir(1280, 900, { rotas: rotasQueFalham(S) });
    S.falhar = true;
    await conferirFaixa(page, S, 1280, 'releitura', /Os pedidos na tela são da última leitura/, async () =>
      ok(await page.locator('main').getByText(/Mariana/).first().isVisible(),'1280 (releitura): com a faixa, os pedidos da última leitura continuam na tela'),
    );
    ok(erros.length === 0, `1280 (releitura): sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
}
