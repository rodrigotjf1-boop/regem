// Roteiro de tela da RETIRADA QUE NINGUÉM BUSCA (pedido do dono, 26/12/2026; mig 629; protótipo
// `mockups/regem-retirada-nao-buscada.html`). A API simulada, com o corpo do servidor (`retirada-nao-buscada.service.ts` e
// `delivery.service.ts › listarRetirada`), só com nomes de teste. Confere, em cada largura:
//  • a Retirada: o contador de cada cartão (no prazo, atenção, não buscou), a marca de quem já deixou pedido para trás, as situações
//    com a contagem que filtram, "Esperar mais 10 min" e o cancelamento com "O cliente não veio buscar" já marcado, a frase da
//    contagem e o corpo que vai ao servidor; o aviso do "Pronto" que a cozinha já mandou (a hora, ou por que não saiu) e o botão que
//    abre a conversa do pedido, também para o perfil Execução (pedidos do dono, 31/12/2026);
//  • Clientes › Retiradas não buscadas: os bloqueados com o motivo e onde, a gaveta com o histórico, "Liberar" só com o motivo;
//  • Atendimento: o caso "Retirada não buscada" com as quatro ações, "Esperar mais 10 min" e o cancelamento;
//  • Delivery › Configurações › Atendimento: os 8 ajustes, e só o que mudou vai ao servidor;
//  • o cardápio online: a retirada recusada deixa só o Pix, com o aviso, sem contar o motivo; sem o Pix antes, só a entrega;
//  • nenhuma barra para o lado, nenhum texto esmagado nem vazando, nenhum erro de script.
// Em duas larguras: a leitura que falha com "Tentar de novo", e a supervisão, que vê a lista e não libera.
import { abrirCaso, comALojaEscolhida, pedidoDoCaso, historicoDoCaso, responder, tokenFalso, umaLinha } from './comum.mjs';
import { MENU as MENU_BASE } from './cardapio-para-voce.mjs';

const PERM = { delivery: { ver: true, editar: true }, pedidos: { ver: true } };
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Ana', perm: PERM });
const EXECUCAO = tokenFalso({ cat: 'execucao', perfil: 'execucao', nome: 'Eva', perm: PERM });
const SUPERVISAO = tokenFalso({ cat: 'supervisao', perfil: 'supervisao', nome: 'Sol', perm: PERM });
const ha = (min) => new Date(Date.now() - min * 60_000).toISOString();
const limpo = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();

// ── a Retirada ──────────────────────────────────────────────────────────────────────────────────────────────────
const espera = (min, extra = {}) => ({
  desde: ha(min), prazo1Min: 10, prazo2Min: 20, avisadoEm: null, avisoSaiu: null, guardadoAte: null, adiadoPor: null, respondeu: null, respondeuEm: null, ...extra,
});
const pedido = (id, numero, cliente, extra = {}) => ({
  id, numero, displayId: String(numero), canal: 'cardapio', grupoCanal: 'regem', tipo: 'retirada', retiradaTipo: 'retirada', status: 'pronto', criadoEm: ha(45),
  clienteNome: cliente, clientePedidosCount: 4, clienteTelefone: '21900000000', observacao: null, comandaId: `com-${id}`, pago: false, statusPagamento: 'na_entrega',
  formaPagamento: 'dinheiro', formaPagamentoLabel: 'Dinheiro', trocoPara: null, total: '54.90', taxaEntrega: '0.00', desconto: '0.00', descontos: [], descontoLinhas: [],
  pagamentos: [{ rotulo: 'dinheiro', valor: 54.9, prepago: false }], itens: [{ descricao: 'TRIO X-Tudo', quantidade: 1, precoUnitario: 54.9, complementos: [] }],
  chegada: null, senha: numero, senhaPrefixo: 'D', codigoRetirada: null, logistica: null, avisadoProntoEm: null, avisoDoPronto: null, espera: null, naoBusca: null,
  voltaNoPix: null, ...extra,
});
const SEM_BUSCAR = 'Carla Menezes de Teste';
// O "Pronto" da cozinha já tentou avisar (`aviso-do-pronto.ts`): a hora em que saiu, ou o motivo de não ter saído.
const avisado = (min) => ({ em: ha(min), saiu: true, motivo: null });
const NAO_SAIU = 'o cliente ainda não escreveu para a loja e o aviso aprovado pela Meta não está pronto; o aviso ficou no cardápio online';
const DA_RETIRADA = () => [
  pedido('r1', 401, 'Ana No Prazo de Teste', { espera: espera(4), avisoDoPronto: { em: ha(4), saiu: false, motivo: NAO_SAIU } }),
  pedido('r5', 405, 'Elias Avisado de Teste', { espera: espera(3), avisoDoPronto: avisado(3) }),
  pedido('r2', 402, 'Bruno Atenção de Teste', {
    avisadoProntoEm: ha(12), avisoDoPronto: avisado(12), espera: espera(12, { avisadoEm: ha(2), avisoSaiu: true, respondeu: 'a_caminho', respondeuEm: ha(1), guardadoAte: ha(-18), adiadoPor: 'cliente' }),
  }),
  pedido('r3', 403, SEM_BUSCAR, {
    avisadoProntoEm: ha(26), avisoDoPronto: avisado(26), espera: espera(26, { avisadoEm: ha(16), avisoSaiu: true }), naoBusca: { pedidos: 2, classe: 'alerta', comMaisUm: 'bloqueado' },
  }),
  pedido('r4', 404, 'Davi Aplicativo de Teste', { canal: 'ifood', grupoCanal: 'marketplace', clienteTelefone: '08000000000', espera: espera(31) }),
];

// ── Clientes ────────────────────────────────────────────────────────────────────────────────────────────────────
const noDia = (d) => new Date(Date.now() - d * 86_400_000).toISOString();
const linha = (extra) => ({
  clienteId: null, unidadeId: 'u1', unidadeNome: 'Loja Centro de Teste', aMao: false, motivo: null, decididoPor: null, decididoEm: null, pagaAntes: false, historico: [], ...extra,
});
const falta = (id, dias, conta = true) => ({ id, numero: `9${id}`, total: 54.9, em: noDia(dias), porNome: 'Bia Teste', conta });
const LISTA = () => ({
  dias: 180,
  cortada: false,
  linhas: [
    linha({ chave: '21900000001', telefone: '21900000001', nome: 'Carla Menezes de Teste', situacao: 'bloqueado', pedidos: 3, historico: [falta('1', 2), falta('2', 20), falta('3', 41)] }),
    linha({
      chave: '21900000002', telefone: '21900000002', nome: null, situacao: 'bloqueado', aMao: true, pedidos: 0, pagaAntes: true, decididoPor: 'Ana Teste', decididoEm: noDia(3),
      motivo: 'pediu com o número de outra pessoa duas vezes seguidas e ninguém conhecia o pedido na portaria',
    }),
    linha({ chave: '21900000003', telefone: '21900000003', nome: 'Bruno Alerta de Teste', situacao: 'alerta', pedidos: 2, historico: [falta('4', 5), falta('5', 30)] }),
    linha({ chave: '21900000004', telefone: '21900000004', nome: 'Clara Atenção de Teste', situacao: 'atencao', pedidos: 1, historico: [falta('6', 8)] }),
    linha({
      chave: '21900000005', telefone: '21900000005', nome: 'Davi Liberado de Teste', situacao: 'liberado', aMao: true, pedidos: 0, decididoPor: 'Rui Teste', decididoEm: noDia(1),
      motivo: 'houve um engano', historico: [falta('7', 12, false)],
    }),
  ],
});

// ── o caso no Atendimento ───────────────────────────────────────────────────────────────────────────────────────
const CASO = {
  id: 'c-ret', tipo: 'retirada', canal: 'whatsapp', cliente: SEM_BUSCAR, telefone: '5521900000000', prioridade: 'normal', status: 'aberto', pedidoId: 'r3', pedidoNumero: '403',
  pedidoCanal: 'cardapio', pedidoStatus: 'pronto', responsavelId: null, responsavelNome: null, pegoEm: null, aguardandoDesde: null, prazoEm: null, criadoEm: ha(6), situacao: 'fila',
  posicao: 1, detalhe: null, mensagem: 'O pedido 403 está pronto há 20 minutos e ninguém veio buscar. O lembrete saiu às 19:35 e o cliente não respondeu.',
  triagem: { nivel: 3, nome: 'Urgente', base: 3, ia: null, sinais: [], subiuPelaEspera: 0, alvoEm: ha(-9), manual: null, porque: '', historico: [] },
};
const FILA = {
  casos: [CASO], contagens: { abertos: 1, comPrazo: 0, naFila: 1, comigo: 0, aguardando: 0, resolvidosHoje: 0 }, eu: 'u1',
  triagem: { alvos: { 2: 5, 3: 15, 4: 30, 5: 'dia' }, subir: true, teto: 2 }, equipe: null,
};

// ── os ajustes ──────────────────────────────────────────────────────────────────────────────────────────────────
const AJUSTES = {
  ajuste99: null, conectado99: false, conectadoIfood: false, horasPermitidas: [1, 2, 4], minutosDoAviso: [1, 2, 3], fila: { avisarGerenteMin: 0, dizerPosicao: false },
  retirada: { avisaCliente: false, abreCaso: false, prazo1Min: 10, prazo2Min: 20, contaDe: 'prometida', bloqueia: false, bloqueiaCom: 3, bloqueadoPagaAntes: false, temCardapio: true },
  retiradaOpcoes: { prazos1: [5, 10, 15, 20, 30], prazos2: [10, 15, 20, 30, 40, 60], bloqueiaCom: [2, 3, 4, 5] },
  // Mig 652: os dois avisos dos pedidos do Anota AI, no grupo ao lado.
  anotaai: { avisaPronto: false, confereArea: false, temCardapio: true, ligado: true },
};
const ROTULOS = [
  'Lembrar o cliente que não veio buscar', 'Avisar o atendimento no segundo prazo', 'Primeiro prazo (atenção)', 'Segundo prazo (não buscou)', 'Contar o tempo a partir de',
  'Bloquear a retirada de quem não busca', 'Quantos pedidos sem buscar bloqueiam', 'Bloqueado ainda retira se pagar antes no Pix',
];
const ROTULOS_DO_ANOTAAI = ['Pedidos do Anota AI', 'Avisar quando a retirada ficar pronta', 'Conferir o endereço que parece fora da área'];

// ── o cardápio online ───────────────────────────────────────────────────────────────────────────────────────────
const LOJA = 'loja-demo-retirada';
const MENU = {
  ...MENU_BASE,
  loja: { ...MENU_BASE.loja, pagamentos: ['pix', 'entrega'], whatsapp: '5521900000000' },
  tipos: { delivery: true, retirada: true, local: false },
  abertoPorTipo: { entrega: true, retirada: true, local: false },
  bairros: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', nome: 'Jardim Um', taxa: 7 }],
};

const medir = (page, dentro = 'main, [role="dialog"], [role="alertdialog"]') =>
  page.evaluate((sel) => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (!el.getClientRects().length || el.closest('.hs')) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
      if (!el.closest(sel) || el.closest('.sr-only') || el.clientWidth <= 1) continue;
      if (cs.overflowX === 'visible' && cs.display !== 'inline' && el.scrollWidth > el.clientWidth + 1)
        achados.push(`vaza "${(el.textContent ?? '').trim().slice(0, 40)}" ${el.scrollWidth}>${el.clientWidth}`);
      // Palavra a palavra na vertical: um texto comprido numa caixa de menos de 60 px.
      const r = el.getBoundingClientRect();
      const texto = (el.textContent ?? '').trim();
      if (!el.children.length && texto.length > 12 && r.width > 0 && r.width < 60 && r.height > (parseFloat(cs.lineHeight) || 20) * 3.2)
        achados.push(`esmagado ${Math.round(r.width)}px: ${texto.slice(0, 24)}`);
    }
    return achados;
  }, dentro);

export default async function roteiroRetiradaSemBuscar({ nav, base, ok, foto, larguras }) {
  /**
   * Abre uma tela com a API simulada. `S.envios`: cada gravação ([caminho, corpo]). `S.falhar`: o caminho cuja 1ª leitura falha.
   * `S.pix`: quanto volta para o cliente no Pix se o pedido do caso for cancelado (ausente = nada).
   */
  async function abrir(caminho, w, S = {}, token = GERENTE) {
    S.envios = [];
    const lista = DA_RETIRADA();
    const clientes = LISTA();
    let falhas = 0;
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    await comALojaEscolhida(ctx);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const p = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
      const grava = req.method() !== 'GET';
      if (grava) S.envios.push([p, JSON.parse(req.postData() || '{}')]);
      if (S.falhar === p && !falhas++) return responder(route, { statusCode: 500, message: 'Erro interno.' }, 500);
      if (p === '/delivery/retirada')
        return responder(route, {
          pedidos: lista, origensEmUso: { regem: true, marketplace: true }, totemAposPagamento: false, totemConcluiAoFicarPronto: false, totemAlertaMinutos: 10,
          cheguei: { ativo: true, deNovoMin: 5 }, fusosDasLojas: { u1: 'America/Sao_Paulo' },
        });
      if (/^\/delivery\/pedidos\/[^/]+\/retirada$/.test(p))
        return responder(route, { espera: espera(26, { avisadoEm: ha(16), avisoSaiu: true }), cliente: { pedidos: 2, classe: 'alerta', comMaisUm: 'bloqueado' } });
      if (/^\/delivery\/pedidos\/[^/]+\/retirada\/esperar$/.test(p)) return responder(route, { ok: true, guardadoAte: ha(-10) });
      if (/^\/delivery\/pedidos\/[^/]+\/cancelar$/.test(p)) return responder(route, { ok: true });
      if (/^\/delivery\/pedidos\/[^/]+\/volta-no-pix$/.test(p)) return responder(route, { voltaNoPix: S.pix ?? null });
      if (p === '/delivery/retirada/nao-buscadas') return responder(route, clientes);
      if (p === '/delivery/retirada/nao-buscadas/decidir') {
        const l = clientes.linhas.find((x) => x.telefone === S.envios.at(-1)[1].telefone);
        if (l) Object.assign(l, { situacao: S.envios.at(-1)[1].situacao, aMao: true, motivo: S.envios.at(-1)[1].motivo, decididoPor: 'Ana', decididoEm: ha(0), pedidos: 0 });
        return responder(route, { ok: true });
      }
      if (/^\/atendimento\/[^/]+\/historico$/.test(p)) return responder(route, historicoDoCaso());
      if (p === '/atendimento/fila') return responder(route, FILA);
      if (p === '/atendimento/conversas-agora') return responder(route, { conversas: [], roboResponde: false });
      if (p === '/atendimento/c-ret/pedido')
        return responder(route, pedidoDoCaso({ id: 'r3', numero: '403', tipo: 'retirada', situacao: 'pronto', saiuEm: null, endereco: null, referencia: null, entregador: null, taxaEntrega: 0, total: 62 }));
      if (p === '/atendimento/ajustes') {
        if (grava)
          return responder(route, {
            ...AJUSTES,
            retirada: { ...AJUSTES.retirada, ...(S.envios.at(-1)[1].retirada ?? {}) },
            anotaai: { ...AJUSTES.anotaai, ...(S.envios.at(-1)[1].anotaai ?? {}) },
          });
        return responder(route, AJUSTES);
      }
      if (p === '/financeiro/caixa') return responder(route, null);
      if (p === '/financeiro/formas-pagamento' || p === '/delivery/entregadores' || p === '/atendimento' || p === '/delivery/integracoes') return responder(route, []);
      if (p === '/delivery/recados-da-entrega') return responder(route, { lido: true, recados: [] });
      if (p === '/cardapio/config') return responder(route, { ativo: true, roboAtivo: false });
      return responder(route, {});
    });
    await page.goto(base + caminho);
    return { ctx, page, erros };
  }
  const semSobra = async (page, onde, dentro) => {
    const a = await medir(page, dentro);
    ok(!a.length, `${onde}: nada rola para o lado, vaza nem fica esmagado${a.length ? ` (${umaLinha(a.join(' | '), 300)})` : ''}`);
  };
  const semErro = (erros, onde) => ok(!erros.length, `${onde}: nenhum erro de script${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
  const parte = async (nome, w, fn) => {
    try {
      await fn();
    } catch (e) {
      ok(false, `${w}px · ${nome}: o roteiro chegou ao fim (${umaLinha(String(e?.message ?? e))})`);
    }
  };

  for (const w of larguras) {
    // ── 1) a Retirada ──
    await parte('Retirada', w, async () => {
      const S = {};
      const { ctx, page, erros } = await abrir('/pdv/retirada', w, S);
      try {
        await page.getByText('Não buscou · há 26 min').first().waitFor({ timeout: 30000 });
        const cartao = (nome) => page.locator('[data-espera]', { hasText: nome });
        const t = limpo(await cartao(SEM_BUSCAR).innerText());
        ok(t.includes('Já deixou 2 pedidos sem buscar') && t.includes('lembrado às') && /Falar com o cliente/.test(t), `${w}px · Retirada: o "não buscou" traz a marca, o lembrete e "Falar com o cliente"`);
        ok(
          (await page.locator('[data-espera="no_prazo"]').count()) === 2 && (await page.locator('[data-espera="atencao"]').count()) === 1 && (await page.locator('[data-espera="nao_buscou"]').count()) === 2,
          `${w}px · Retirada: cada cartão na situação dele`,
        );
        ok(limpo(await cartao('Bruno Atenção').innerText()).includes('A caminho · espera até'), `${w}px · Retirada: "Estou a caminho" aparece com a hora`);
        const corDoAtencao = await cartao('Bruno Atenção').getByText(/Atenção · há/).evaluate((el) => getComputedStyle(el).backgroundColor);
        ok(corDoAtencao === 'rgb(250, 204, 21)', `${w}px · Retirada: "Atenção" em amarelo, como o dono pediu (${corDoAtencao})`);
        const doApp = limpo(await cartao('Davi Aplicativo').innerText());
        ok(!doApp.includes('Falar com o cliente'), `${w}px · Retirada: no iFood, sem "Falar com o cliente" (quem fala é o aplicativo)`);
        // o aviso do "Pronto" da cozinha: a hora de quem recebeu, o motivo de quem não recebeu, e o botão que combina com cada um
        const elias = limpo(await cartao('Elias Avisado').innerText());
        ok(/🔔 Cliente avisado às \d{2}:\d{2}/.test(elias) && /Avisar de novo/.test(elias) && !/Avisar pronto/.test(elias), `${w}px · Retirada: o "Pronto" da cozinha já avisou, com a hora, e o botão é o lembrete (${umaLinha(elias, 200)})`);
        const ana = cartao('Ana No Prazo');
        const daAna = limpo(await ana.innerText());
        ok(daAna.includes(`⚠ O aviso não saiu: ${NAO_SAIU}`) && /Avisar pronto/.test(daAna) && !/Avisar de novo/.test(daAna), `${w}px · Retirada: o aviso que não saiu diz por quê e deixa tentar (${umaLinha(daAna, 260)})`);
        // o botão da conversa, ao lado do telefone
        const conversa = (nome) => cartao(nome).locator('[data-conversa-do-pedido]');
        ok(
          (await conversa('Ana No Prazo').getAttribute('href')) === '/whatsapp?numero=5521900000000' && (await conversa('Davi Aplicativo').getAttribute('href')) === '/atendimento?pedido=r4',
          `${w}px · Retirada: o botão abre o WhatsApp no pedido da loja e o Atendimento no do iFood`,
        );
        await semSobra(page, `${w}px · Retirada`);
        if (w === 375 || w === 1280) await page.screenshot({ path: foto(`retirada-sem-buscar-${w}.png`), fullPage: true });

        // a situação filtra, e volta
        await page.getByRole('button', { name: /Não buscou/ }).first().click();
        ok((await page.locator('[data-espera="nao_buscou"]').count()) === 2 && (await page.locator('[data-espera="atencao"]').count()) === 0, `${w}px · Retirada: "Não buscou" deixa só os dois`);
        await page.getByRole('button', { name: /^Todas/ }).first().click();

        await cartao(SEM_BUSCAR).getByRole('button', { name: 'Esperar mais 10 min' }).click();
        await page.getByText(/^Esperando até/).first().waitFor({ timeout: 10000 });
        ok(S.envios.some(([p]) => p === '/delivery/pedidos/r3/retirada/esperar'), `${w}px · Retirada: "Esperar mais 10 min" guarda o pedido no servidor`);

        // o cancelamento: guardado por mais 10 minutos, o motivo não vem marcado; a pessoa marca
        await cartao(SEM_BUSCAR).getByRole('button', { name: /^Cancelar/ }).click();
        await page.getByText('Por quê?').waitFor({ timeout: 10000 });
        await page.getByLabel('O cliente não veio buscar').check();
        const frase = limpo(await page.locator('[data-conta-do-cliente]').innerText());
        ok(frase === 'Conta para Carla: é a 3ª vez, e o cadastro fica bloqueado para retirada.', `${w}px · Cancelamento: a frase diz a conta antes de confirmar (${frase})`);
        await semSobra(page, `${w}px · Cancelamento aberto`, 'main, .fixed');
        if (w === 375) await page.screenshot({ path: foto(`retirada-sem-buscar-cancelar-${w}.png`) });
        await page.locator('#retirada-motivo').fill('liguei e ninguém atendeu');
        await page.locator('#retirada-senha').fill('senha-de-teste');
        await page.getByRole('button', { name: 'Cancelar pedido', exact: true }).click();
        await page.getByText('Por quê?').waitFor({ state: 'detached', timeout: 10000 });
        const corpo = S.envios.find(([p]) => p === '/delivery/pedidos/r3/cancelar')?.[1] ?? {};
        ok(corpo.naoRetirou === true && corpo.motivo === 'O cliente não veio buscar: liguei e ninguém atendeu', `${w}px · Cancelamento: vão o motivo e o "não veio buscar" (${umaLinha(JSON.stringify({ m: corpo.motivo, n: corpo.naoRetirou }))})`);

        // depois do segundo prazo, o motivo já vem marcado; no iFood a contagem de ninguém muda
        await cartao('Davi Aplicativo').getByRole('button', { name: /^Cancelar/ }).click();
        await page.locator('[data-conta-do-cliente]').waitFor({ timeout: 10000 });
        ok(await page.getByLabel('O cliente não veio buscar').isChecked(), `${w}px · Cancelamento: depois do segundo prazo, o motivo já vem marcado`);
        ok(limpo(await page.locator('[data-conta-do-cliente]').innerText()).includes('a contagem de ninguém muda'), `${w}px · Cancelamento: no iFood, a frase diz que não conta para ninguém`);
        ok((await page.locator('[data-aviso-do-pix]').count()) === 0, `${w}px · Cancelamento: sem Pix online, o aviso do Pix não aparece`);
        semErro(erros, `${w}px · Retirada`);
      } finally {
        await ctx.close();
      }
    });

    // ── 2) Clientes › Retiradas não buscadas ──
    await parte('Clientes', w, async () => {
      const S = {};
      const { ctx, page, erros } = await abrir('/clientes/retiradas', w, S);
      try {
        await page.getByText('3 pedidos não buscados em 6 meses').first().waitFor({ timeout: 30000 });
        const t = limpo(await page.locator('main').innerText());
        ok(t.includes('Toda retirada') && t.includes('Loja Centro de Teste · cardápio online e WhatsApp'), `${w}px · Clientes: o bloqueado mostra onde está bloqueado (toda retirada)`);
        ok(t.includes('Retirada a pagar na loja'), `${w}px · Clientes: na loja que ligou o ajuste, só a retirada a pagar na loja`);
        ok(t.includes('Bloqueado por Ana Teste') && t.includes('pediu com o número de outra pessoa'), `${w}px · Clientes: o bloqueio à mão mostra quem e o motivo`);
        ok(!t.includes('Bruno Alerta de Teste'), `${w}px · Clientes: abre nos bloqueados`);
        await semSobra(page, `${w}px · Clientes`);
        if (w === 375 || w === 1280) await page.screenshot({ path: foto(`retirada-sem-buscar-clientes-${w}.png`), fullPage: true });
        await page.getByRole('button', { name: /^Alerta/ }).first().click();
        await page.getByText('Bruno Alerta de Teste').first().waitFor({ timeout: 10000 });
        await page.getByRole('button', { name: /^Bloqueados/ }).first().click();

        await page.getByRole('button', { name: /^Ver/ }).first().click();
        const gaveta = page.getByRole('dialog').first();
        await gaveta.getByText('O que ele ainda pode').waitFor({ timeout: 10000 });
        const g = limpo(await gaveta.innerText());
        ok(g.includes('Pedir para entregar. No iFood') && !g.includes('Pix') && (g.match(/cancelado por Bia Teste/g) ?? []).length === 3, `${w}px · Clientes: a gaveta traz o histórico e o que ele ainda pode`);
        await semSobra(page, `${w}px · Clientes, gaveta aberta`);
        await gaveta.getByRole('button', { name: 'Liberar', exact: true }).click();
        const dialogo = page.getByRole('dialog', { name: /^Liberar Carla Menezes/ });
        await dialogo.waitFor({ timeout: 10000 });
        await semSobra(page, `${w}px · Clientes, "Liberar" aberto`);
        await dialogo.getByRole('button', { name: 'Liberar', exact: true }).click();
        ok(limpo(await dialogo.innerText()).includes('Escreva o motivo.') && !S.envios.length, `${w}px · Clientes: sem o motivo, nada vai ao servidor`);
        await dialogo.getByLabel('Por quê?').fill('conversei com ela');
        await dialogo.getByRole('button', { name: 'Liberar', exact: true }).click();
        await dialogo.waitFor({ state: 'detached', timeout: 10000 });
        const [p, corpo] = S.envios[0] ?? [];
        ok(
          p === '/delivery/retirada/nao-buscadas/decidir' && JSON.stringify(corpo) === JSON.stringify({ telefone: '21900000001', unidadeId: 'u1', situacao: 'liberado', motivo: 'conversei com ela' }),
          `${w}px · Clientes: "Liberar" manda o telefone, a loja e o motivo (${umaLinha(JSON.stringify(corpo ?? {}))})`,
        );
        semErro(erros, `${w}px · Clientes`);
      } finally {
        await ctx.close();
      }
    });

    // ── 3) o caso no Atendimento ──
    await parte('Atendimento', w, async () => {
      // Três casos do Pix (pedido do dono, 02/01/2027): no celular o pedido foi pago no Pix; a 1280 a conferência falha uma vez; no
      // resto, nada volta e o aviso nem aparece.
      const S = w < 700 ? { pix: 54.9 } : w === 1280 ? { falhar: '/delivery/pedidos/r3/volta-no-pix' } : {};
      const { ctx, page, erros } = await abrir('/atendimento', w, S);
      try {
        await abrirCaso(page, 'c-ret');
        const bloco = page.locator('[data-retirada-do-caso]');
        await bloco.getByText('Não buscou · há 26 min').waitFor({ timeout: 15000 });
        const t = limpo(await bloco.innerText());
        ok(t.includes('Já deixou 2 pedidos sem buscar') && t.includes('Ligar') && t.includes('Esperar mais 10 min') && t.includes('Cancelar: não veio buscar'), `${w}px · Atendimento: o caso traz a espera e as ações`);
        await semSobra(page, `${w}px · Atendimento`);
        await bloco.getByRole('button', { name: 'Esperar mais 10 min' }).click();
        await page.getByText(/O pedido fica guardado até as/).first().waitFor({ timeout: 10000 });
        ok(S.envios.some(([p]) => p === '/delivery/pedidos/r3/retirada/esperar'), `${w}px · Atendimento: "Esperar mais 10 min" guarda o pedido`);
        await bloco.getByRole('button', { name: 'Cancelar: não veio buscar' }).click();
        const dialogo = page.getByRole('alertdialog', { name: 'Cancelar o pedido #403' });
        await dialogo.locator('[data-conta-do-cliente]').waitFor({ timeout: 10000 });
        ok(await dialogo.getByLabel('O cliente não veio buscar').isChecked(), `${w}px · Atendimento: o motivo já vem marcado`);
        await semSobra(page, `${w}px · Atendimento, cancelamento aberto`);
        if (w === 375 || w === 1280) await dialogo.screenshot({ path: foto(`retirada-sem-buscar-caso-${w}.png`) });
        await dialogo.locator('#caso-retirada-senha').fill('senha-de-teste');
        const avisoDoPix = dialogo.locator('[data-aviso-do-pix]');
        const cancelarAgora = dialogo.getByRole('button', { name: 'Cancelar o pedido', exact: true });
        if (S.pix) {
          ok(limpo(await avisoDoPix.innerText()).includes('Atenção: R$ 54,90 volta para o cliente'), `${w}px · Atendimento: pago no Pix, a tela avisa quanto volta`);
          ok(await cancelarAgora.isDisabled(), `${w}px · Atendimento: sem confirmar o Pix, não cancela`);
          await dialogo.getByLabel('Sim, devolver R$ 54,90 ao cliente').check();
        } else if (S.falhar) {
          ok(limpo(await avisoDoPix.innerText()).includes('não consegui conferir o pagamento') && (await cancelarAgora.isDisabled()), `${w}px · Atendimento: sem conseguir conferir, avisa e não cancela`);
          await avisoDoPix.getByRole('button', { name: 'Tentar de novo' }).click();
          await avisoDoPix.waitFor({ state: 'detached', timeout: 10000 });
        } else ok((await avisoDoPix.count()) === 0, `${w}px · Atendimento: sem Pix online, o aviso não aparece`);
        await cancelarAgora.click();
        await dialogo.waitFor({ state: 'detached', timeout: 10000 });
        const corpo = S.envios.find(([p]) => p === '/delivery/pedidos/r3/cancelar')?.[1] ?? {};
        ok(corpo.naoRetirou === true && corpo.motivo === 'O cliente não veio buscar' && corpo.senha === 'senha-de-teste', `${w}px · Atendimento: o cancelamento leva o motivo que conta`);
        semErro(erros, `${w}px · Atendimento`);
      } finally {
        await ctx.close();
      }
    });

    // ── 4) os ajustes ──
    await parte('Ajustes', w, async () => {
      const S = {};
      const { ctx, page, erros } = await abrir('/delivery/configuracoes?aba=atendimento', w, S);
      try {
        await page.getByText('Retirada · pedido que ninguém busca').first().waitFor({ timeout: 30000 });
        const t = limpo(await page.locator('main').innerText());
        const faltam = ROTULOS.filter((r) => !t.includes(r));
        ok(!faltam.length, `${w}px · Ajustes: os 8 ajustes na tela${faltam.length ? ` (faltam: ${faltam.join(', ')})` : ''}`);
        const semOAnotaAi = ROTULOS_DO_ANOTAAI.filter((r) => !t.includes(r));
        ok(!semOAnotaAi.length, `${w}px · Ajustes: o grupo "Pedidos do Anota AI" com os dois avisos${semOAnotaAi.length ? ` (faltam: ${semOAnotaAi.join(', ')})` : ''}`);
        await page.locator('#atend-ajustes-anotaaiPronto').click();
        await page.locator('#atend-ajustes-retiradaAvisa').click();
        await page.locator('#atend-ajustes-retiradaPrazo2').selectOption('30');
        await semSobra(page, `${w}px · Ajustes, com alterações`);
        if (w === 375 || w === 1280) await page.locator('#atend-ajustes-retiradaPrazo1').scrollIntoViewIfNeeded().then(() => page.screenshot({ path: foto(`retirada-sem-buscar-ajustes-${w}.png`) }));
        await page.getByRole('button', { name: /^Salvar/ }).first().click();
        for (let i = 0; i < 50 && !S.envios.length; i++) await page.waitForTimeout(100);
        ok(
          JSON.stringify(S.envios[0] ?? []) === JSON.stringify(['/atendimento/ajustes', { retirada: { avisaCliente: true, prazo2Min: 30 }, anotaai: { avisaPronto: true } }]),
          `${w}px · Ajustes: vai só o que mudou, com o prazo em número (${umaLinha(JSON.stringify(S.envios[0] ?? []))})`,
        );
        semErro(erros, `${w}px · Ajustes`);
      } finally {
        await ctx.close();
      }
    });

    // ── 5) o cardápio online ──
    for (const code of ['RETIRADA_PAGAR_ANTES', 'RETIRADA_INDISPONIVEL'])
      await parte(`cardápio, ${code}`, w, async () => {
        const pedidos = [];
        const ctx = await nav.newContext({ viewport: { width: w, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
        await ctx.addInitScript((t) => localStorage.setItem(`regem_loja_clientetoken_${t}`, 'ct-falso-do-roteiro'), LOJA);
        const page = await ctx.newPage();
        const erros = [];
        page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
        await page.route('**/socket.io/**', (r) => r.abort());
        await page.route('**/api/v1/**', async (route) => {
          const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
          if (p === `/publico/cardapio/${LOJA}`) return responder(route, MENU);
          if (p === `/publico/cardapio/${LOJA}/cliente`)
            return responder(route, { cliente: { id: 'c1', nome: 'Ana de Teste', telefone: '21900000000' }, enderecos: [], historico: [], promocoes: { respondeu: true } });
          if (p === `/publico/cardapio/${LOJA}/pedido`) {
            pedidos.push(route.request().postDataJSON() ?? {});
            return responder(route, { statusCode: 400, code, message: 'A retirada não pode ser paga na loja neste cadastro.' }, 400);
          }
          if (route.request().method() === 'POST') return responder(route, { ok: true });
          return responder(route, {});
        });
        try {
          await page.goto(`${base}/c/${LOJA}?tema=fluxo`);
          await page.waitForSelector('text=Burgers', { timeout: 30000 });
          await page.waitForTimeout(300);
          await page.getByText('Costela BBQ', { exact: true }).first().click();
          await page.locator('button.p-btn', { hasText: 'Adicionar' }).first().click();
          await page.getByRole('button', { name: /Ver sacola/ }).first().click();
          await page.getByRole('button', { name: /^(Continuar|Revisar e pedir)/ }).first().click();
          await page.locator('[data-campo="tipo"] button', { hasText: 'Retirada' }).click({ timeout: 15000 });
          await page.locator('button.p-btn').last().click();
          await page.locator('[data-campo="forma"]').first().waitFor({ timeout: 15000 });
          const formas = page.locator('[data-campo="forma"]').first();
          await formas.getByRole('button', { name: /Pagar na retirada/ }).click();
          // Em dinheiro, sem o troco o pedido não segue (ERR-2187): a tela para no campo, e "Não preciso de troco" libera.
          const troco = page.locator('[data-campo="troco"]');
          await troco.waitFor({ timeout: 15000 });
          await page.locator('button.p-btn').last().click();
          await page.waitForTimeout(300);
          ok(pedidos.length === 0 && (await troco.count()) === 1, `${w}px · cardápio: sem o troco respondido, o pedido não sai`);
          await semSobra(page, `${w}px · cardápio, o troco (${code})`, '.nunca');
          if (w === 375) await page.screenshot({ path: foto(`retirada-sem-buscar-cardapio-troco-${w}.png`) });
          await troco.getByRole('button', { name: 'Não preciso de troco' }).click();
          ok((await troco.getByRole('button', { name: 'Não preciso de troco' }).getAttribute('aria-pressed')) === 'true', `${w}px · cardápio: "Não preciso de troco" fica marcado`);
          await page.locator('button.p-btn').last().click();
          await page.locator('[data-retirada-recusada]').waitFor({ timeout: 15000 });
          ok(pedidos[0]?.trocoPara === undefined, `${w}px · cardápio: o pedido vai sem troco (${pedidos[0]?.trocoPara})`);
          const aviso = limpo(await page.locator('[data-retirada-recusada]').innerText());
          ok(pedidos[0]?.tipo === 'retirada', `${w}px · cardápio: o pedido foi como retirada (${pedidos[0]?.tipo})`);
          ok(!/busc|bloque|deixou/i.test(aviso) && aviso.includes('Falar com a loja'), `${w}px · cardápio (${code}): o aviso não conta o motivo (${umaLinha(aviso)})`);
          if (code === 'RETIRADA_PAGAR_ANTES') {
            await formas.waitFor({ timeout: 15000 });
            ok((await formas.getByRole('button', { name: /Pagar na retirada/ }).count()) === 0 && (await formas.getByRole('button', { name: /Pix/ }).count()) > 0, `${w}px · cardápio: para retirar, só o Pix`);
          } else {
            await page.getByRole('button', { name: 'Pedir para entregar' }).click();
            await page.locator('#lp-rua').waitFor({ timeout: 15000 });
            ok((await page.locator('[data-retirada-recusada]').count()) === 0, `${w}px · cardápio: "Pedir para entregar" abre o endereço e o aviso sai`);
          }
          await semSobra(page, `${w}px · cardápio (${code})`, '.nunca');
          if (w === 375) await page.screenshot({ path: foto(`retirada-sem-buscar-cardapio-${code === 'RETIRADA_PAGAR_ANTES' ? 'pix' : 'entrega'}-${w}.png`) });
          semErro(erros, `${w}px · cardápio (${code})`);
        } catch (e) {
          await page.screenshot({ path: foto(`retirada-sem-buscar-cardapio-${w}-erro.png`) }).catch(() => {});
          throw e;
        } finally {
          await ctx.close();
        }
      });
  }

  // ── em duas larguras: o perfil Execução na Retirada, a leitura que falha, e a supervisão ──
  for (const w of [larguras[0], larguras[larguras.length - 1]]) {
    await parte('Retirada, a Execução', w, async () => {
      const { ctx, page, erros } = await abrir('/pdv/retirada', w, {}, EXECUCAO);
      try {
        const cartao = page.locator('[data-espera]', { hasText: SEM_BUSCAR });
        await cartao.waitFor({ timeout: 30000 });
        ok(
          (await cartao.getByRole('link', { name: 'Falar com o cliente' }).getAttribute('href')) === '/whatsapp?numero=5521900000000',
          `${w}px · Retirada: o perfil Execução fala com o cliente que não buscou`,
        );
        ok((await page.locator('[data-conversa-do-pedido="whatsapp"]').count()) === 4, `${w}px · Retirada: a Execução tem o botão da conversa em cada pedido da loja`);
        await semSobra(page, `${w}px · Retirada da Execução`);
        semErro(erros, `${w}px · Retirada da Execução`);
      } finally {
        await ctx.close();
      }
    });
    await parte('Clientes, a leitura falha', w, async () => {
      const { ctx, page } = await abrir('/clientes/retiradas', w, { falhar: '/delivery/retirada/nao-buscadas' });
      try {
        await page.getByText('Os bloqueios continuam valendo.').waitFor({ timeout: 30000 });
        ok((await page.getByText('Nenhum cliente bloqueado').count()) === 0, `${w}px · Clientes: a falha não vira "nenhum bloqueado"`);
        await page.getByRole('button', { name: 'Tentar de novo' }).click();
        await page.getByText('3 pedidos não buscados em 6 meses').first().waitFor({ timeout: 10000 });
        ok(true, `${w}px · Clientes: "Tentar de novo" traz a lista`);
      } finally {
        await ctx.close();
      }
    });
    await parte('Clientes, a supervisão', w, async () => {
      const { ctx, page } = await abrir('/clientes/retiradas', w, {}, SUPERVISAO);
      try {
        await page.getByText('3 pedidos não buscados em 6 meses').first().waitFor({ timeout: 30000 });
        ok(
          (await page.getByRole('button', { name: /^Liberar/ }).count()) === 0 && (await page.getByRole('button', { name: 'Bloquear um telefone' }).count()) === 0,
          `${w}px · Clientes: a supervisão vê a lista e não libera nem bloqueia`,
        );
      } finally {
        await ctx.close();
      }
    });
  }
}
