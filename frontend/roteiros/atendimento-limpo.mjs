// Roteiro de tela do ATENDIMENTO LIMPO (o desenho do dono, 30/12/2026 — `mockups/regem-atendimento-limpo.html`): a fila de um lado, o
// caso do outro, e o resto em gavetas, menus e filtro. A API simulada guarda o que a tela manda e responde como o servidor.
//  • Em CADA largura: a fila, o caso com 40 mensagens, as três gavetas e a decisão abertos e medidos (V45) — nenhuma barra para o lado, a
//    página não rola para baixo e a barra de escrever sempre à vista; no estreito, fila → caso → voltar, com o foco na linha.
//  • No celular e no computador: as abas, a ordem, a busca (Ctrl+K) e o filtro que vira etiqueta; o texto começado de cada caso; responder
//    assume ANTES de mandar, e o 409 não manda e mantém o texto; Enter manda e Shift+Enter quebra a linha (no toque, o Enter quebra e quem
//    manda é o botão); "Encaminhar" leva a mensagem à gaveta do entregador e nada vai sozinho; `?caso=<id>`; a janela baixa.
//  • Girar a tela com um diálogo aberto não o fecha, nos dois sentidos (ERR-347), e quem subiu para ler não é levado ao fim.
//  • Com quem o caso está, a resposta do entregador na faixa, "Só o atendimento" e o "Limpar filtros" das conversas agora.
//  • De onde veio o pedido (o logotipo, o nome e o número), o telefone ao lado do nome, e o histórico do cliente: na faixa só quando há, no
//    menu sempre, com a falha, o servidor antigo e a loja sem internet.
//  • Abrir o caso e escrever na hora: o foco que a tela põe não tira as primeiras letras (ERR-2138).
import { abrirCaso, historicoDoCaso, pedidoDoCaso, responder, tokenFalso, umaLinha } from './comum.mjs';
import { ate, avisou, botao, chega, conferencias, dormir, espacos, focoEm, painel, semAvisos, sumiu, valoresPartidos } from './medidas.mjs';

const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Ana' });
const NOMES = { 1: 'Imediato', 2: 'Muito urgente', 3: 'Urgente', 4: 'Pouco urgente', 5: 'Não urgente' };
/** O relógio dos casos sai da hora em que a página abre. */
const em = (min) => new Date(Date.now() + min * 60_000).toISOString();

const triagem = (nivel, alvo, porque) => ({
  nivel, nome: NOMES[nivel], base: nivel, ia: { nivel, motivo: porque }, sinais: [], subiuPelaEspera: 0, alvoEm: em(alvo), manual: null, porque,
  historico: [{ em: em(-20), tipo: 'chegou', de: null, para: nivel, texto: 'Entrou na fila' }],
});
const caso = (o) => ({
  tipo: 'humano', canal: 'whatsapp', telefone: null, mensagem: null, prioridade: 'normal', status: 'aberto', pedidoId: null, pedidoNumero: null, pedidoNaPlataforma: null,
  pedidoStatus: null, pedidoCanal: null, responsavelId: null, responsavelNome: null, pegoEm: null, aguardandoDesde: null, prazoEm: null, situacao: 'fila', detalhe: null, posicao: null, ...o,
});
/** Na ordem do servidor: o nível e, dentro dele, a espera. */
const casosDaFila = () => [
  caso({
    id: 'c-rua', tipo: 'erro', cliente: 'Joana R.', telefone: '5521999990000', pedidoId: 'p1', pedidoNumero: '1204', pedidoCanal: 'cardapio', pedidoStatus: 'despachado', criadoEm: em(-17), posicao: 1,
    mensagem: 'Faltou o refrigerante do pedido.', triagem: triagem(2, 3, 'Faltou o refrigerante'),
  }),
  caso({
    id: 'c-chat', tipo: 'chat', canal: 'ifood', cliente: 'Marcos A.', pedidoId: 'p2', pedidoNumero: '1198', pedidoNaPlataforma: '5501', pedidoCanal: 'ifood', pedidoStatus: 'despachado', criadoEm: em(-9), posicao: 2,
    mensagem: 'O cliente pergunta pelo pedido.', triagem: triagem(3, 6, 'Pergunta pelo pedido'),
  }),
  caso({
    id: 'c-cancel', tipo: 'cancelamento', cliente: 'Rui C.', telefone: '5521977770000', pedidoId: 'p3', pedidoNumero: '1176', pedidoNaPlataforma: '7731', pedidoCanal: 'anotaai', pedidoStatus: 'confirmado', criadoEm: em(-30), prazoEm: em(20),
    situacao: 'com_alguem', responsavelId: 'u1', responsavelNome: 'Ana', pegoEm: em(-25), mensagem: 'O cliente quer cancelar o pedido.', triagem: triagem(3, 5, 'Quer cancelar'),
  }),
  caso({ id: 'c-livre', cliente: 'Téo M.', telefone: '5521966660000', criadoEm: em(-3), posicao: 3, mensagem: 'Quer falar com uma pessoa.', triagem: triagem(4, 27, 'Quer falar com alguém') }),
  caso({
    id: 'c-espera', cliente: '+55 21 98888-0000', telefone: '5521988880000', criadoEm: em(-40), situacao: 'aguardando', responsavelId: 'u2', responsavelNome: 'Bruno', pegoEm: em(-35), aguardandoDesde: em(-20),
    mensagem: 'Quer falar com uma pessoa.', triagem: triagem(4, 10, 'Quer falar com alguém'),
  }),
];
const TODOS = ['c-rua', 'c-chat', 'c-cancel', 'c-livre', 'c-espera'];
/** Quem tem prazo da plataforma vem primeiro em qualquer ordem; depois dele, a espera. */
const DA_ESPERA = ['c-cancel', 'c-espera', 'c-rua', 'c-chat', 'c-livre'];
const RECENTES = ['c-cancel', 'c-livre', 'c-chat', 'c-rua', 'c-espera'];
/** O que cada linha diz de onde veio: o logotipo, o nome com o número, e o telefone ao lado do nome. */
const DE_ONDE = {
  'c-rua': ['cardapio', 'Cardápio Regem · #1204', '(21) 99999-0000'],
  'c-chat': ['ifood', 'iFood · #5501', ''],
  'c-cancel': ['anotaai', 'Anota AI · #7731', '(21) 97777-0000'],
  'c-livre': ['whatsapp', 'WhatsApp · sem pedido', '(21) 96666-0000'],
  // O WhatsApp sem nome manda o número no lugar dele: vai escrito como telefone, uma vez só.
  'c-espera': ['whatsapp', 'WhatsApp · sem pedido', ''],
};
const RESOLVIDO = () =>
  caso({ id: 'c-feito', cliente: 'Lia P.', telefone: '5521955550000', pedidoId: 'p8', pedidoNumero: '1160', pedidoNaPlataforma: '302214', pedidoCanal: '99food', pedidoStatus: 'concluido', situacao: 'resolvido', status: 'resolvido', criadoEm: em(-200), resolvidoEm: em(-180), resolvidoPorNome: 'Ana', triagem: null });
const NUMERO = { 'c-rua': '5521999990000', 'c-cancel': '5521977770000', 'c-livre': '5521966660000', 'c-espera': '5521988880000' };

const PC = { nome: 'PC do servidor', maquina: 'LOJA-01' };
const PONTE = () => ({ ligada: true, pontes: 1, canais: { ifood: { responde: PC, reservas: [], lendo: [] } }, pausadas: [], mudos: [], chat99SemAbrir: 0, ultimaMensagemEm: em(-4) });
const EQUIPE = [
  { id: 'u1', nome: 'Ana', eu: true },
  { id: 'u2', nome: 'Bruno', eu: false },
];
const PEDIDOS = {
  'c-rua': () => pedidoDoCaso(),
  'c-chat': () => pedidoDoCaso({ id: 'p2', numero: '1198', canal: 'ifood', cliente: 'Marcos A.', pagamento: { forma: 'Pago no iFood', situacao: 'pago', aReceber: 0, trocoPara: null } }),
  'c-cancel': () => pedidoDoCaso({ id: 'p3', numero: '1176', situacao: 'confirmado', prontoEm: null, saiuEm: null, entregador: null, cliente: 'Rui C.' }),
};
const DIA = 24 * 60;
const pedidoAntigo = (i, o = {}) => ({ id: `h${i}`, numero: String(900 + i), canal: 'cardapio', tipo: 'entrega', situacao: 'concluido', recebidoEm: em(-i * 7 * DIA), total: 54.9, itens: ['1x X-salada', '1x Batata média'], ...o });
const HISTORICOS = {
  'c-rua': () =>
    historicoDoCaso({
      pedidos: {
        total: 12,
        lista: [
          pedidoAntigo(1, { canal: 'ifood', numero: '6120', total: 1234.5, itens: ['2x X-tudo com bacon e ovo', '1x Batata grande', '1x Refrigerante 2 L', '1x Pudim', '1x Molho da casa'] }),
          pedidoAntigo(2, { situacao: 'cancelado' }),
          pedidoAntigo(3, { canal: 'anotaai', numero: '5512', tipo: 'retirada' }),
          ...[4, 5, 6, 7, 8, 9, 10].map((i) => pedidoAntigo(i)),
        ],
      },
      reclamacoes: {
        total: 2,
        lista: [
          { id: 'r1', em: em(-20 * DIA), canal: 'cardapio', numero: '0931', tipo: 'erro', motivo: 'Item faltando', produtos: ['Batata média'], texto: 'A batata não veio', situacao: 'resolvida', resolvidaEm: em(-20 * DIA + 15) },
          { id: 'r2', em: em(-400 * DIA), canal: '99food', numero: '301177', tipo: 'reembolso_99', motivo: null, produtos: [], texto: null, situacao: 'aberta', resolvidaEm: null },
        ],
      },
      outrosAtendimentos: 3,
    }),
  'c-cancel': () => historicoDoCaso({ pedidos: { total: 1, lista: [pedidoAntigo(1)] } }),
};
const aviso = (o) => ({ id: 'a1', origem: 'atendimento', rotulo: 'O cliente pergunta pelo pedido', texto: null, enviadoPor: 'Ana', em: em(-10), vistoEm: em(-9), respondidoEm: em(-8), resposta: 'a_caminho', respostaSaiu: true, ...o });

const FALAS = [
  'Boa noite, chegou o meu pedido, mas faltou uma coisa',
  'Oi! Sinto muito por isso. O que faltou?',
  'O refrigerante de 2 litros. O resto veio certo e quentinho, só faltou ele mesmo',
  'Entendi. Já chamei a equipe da loja para resolver com você.',
];
const RECADO = 'A campainha não funciona, pede para ele bater no portão azul, por favor';
/** 46 mensagens (a tela mostra as 40 últimas); a do fim é do cliente. */
const conversaComprida = () =>
  Array.from({ length: 46 }, (_, i) => ({
    id: `m${i + 1}`,
    fromMe: i % 4 === 1 || i % 4 === 3,
    texto: i === 45 ? RECADO : `${FALAS[i % 4]} (${i + 1})`,
    midia: null,
    midiaKey: null,
    timestamp: Math.floor(Date.now() / 1000) - (46 - i) * 60,
  })).map((m) => (m.id === 'm46' ? { ...m, fromMe: false } : m));
const curta = (texto) => [{ id: 'k1', fromMe: false, texto, midia: null, midiaKey: null, timestamp: Math.floor(Date.now() / 1000) - 180 }];

/** Uma conversa do chat do iFood com o robô, sem caso aberto. */
const CONVERSA_COM_O_ROBO = () => ({
  canal: 'ifood', chave: 'chat-9', ultima: em(-2), cliente: 'Bia L.', pedidoId: 'p9', pedidoNumero: '5520', pedidoStatus: 'despachado', comRobo: true,
  mensagens: [{ id: 'b1', direcao: 'entrada', autor: 'cliente', texto: 'Vai demorar?', estado: 'recebida', erro: null, motivo: null, quem: null, enviadoEm: null, roboIa: false, em: em(-2) }],
});

const GAVETAS = [
  ['problema', 'Detalhes do atendimento', ['Situação', 'Responsável', 'Histórico da cor']],
  ['pedido', 'Pedido #1204', ['Rua das Flores, 120', 'X-salada', 'Total', 'troco para']],
  [
    'historico',
    'Histórico do cliente',
    ['Joana R.', '(21) 99999-0000', 'Reclamações (2)', 'Item faltando', 'Resolvida', 'Em aberto', '99Food · #301177', 'Pedidos (12)', 'iFood · #6120', 'e mais 2', 'Cancelado', 'retirada', 'Mostrando os 10 mais recentes de 12', 'Mais 3 atendimentos'],
  ],
  ['entregador', 'Conversa com o entregador', ['Caio Prado', 'O cliente pergunta pelo pedido', 'Avisou o cliente que está a caminho']],
];

const aFila = (page) => page.locator('section[data-fila]');
/** A página não rola para baixo: quem rola é cada região, por dentro. */
const paradas = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    const miolo = document.querySelector('main');
    if (doc.scrollHeight > doc.clientHeight + 1) achados.push(`a página rola ${doc.scrollHeight}>${doc.clientHeight}`);
    if (!miolo) achados.push('sem o miolo');
    else if (miolo.scrollHeight > miolo.clientHeight + 1) achados.push(`o miolo rola ${miolo.scrollHeight}>${miolo.clientHeight}`);
    if (doc.scrollTop || miolo?.scrollTop) achados.push('a página saiu do alto');
    return achados;
  });
/** Vazio = a barra de escrever está inteira na janela e nada a tapa (a barra de baixo do celular, um aviso). */
const barraTapada = (page) =>
  page.evaluate(() => {
    const barra = [...document.querySelectorAll('[data-caso-aberto] form[data-escrever]')].find((f) => f.getClientRects().length);
    if (!barra) return 'não há barra à vista';
    const r = barra.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight + 1) return `fora da janela: ${Math.round(r.top)}..${Math.round(r.bottom)} de ${window.innerHeight}`;
    const campo = barra.querySelector('textarea').getBoundingClientRect();
    const enviar = barra.querySelector('button[type="submit"]').getBoundingClientRect();
    const pontos = [
      ['o campo', campo.left + campo.width / 2, campo.top + campo.height / 2],
      ['o Enviar', enviar.left + enviar.width / 2, enviar.top + enviar.height / 2],
      ['o pé da barra', r.left + r.width / 2, r.bottom - 3],
    ];
    for (const [nome, x, y] of pontos) {
      const de = document.elementFromPoint(x, y);
      if (!de || !barra.contains(de)) return `${nome} está tapado por ${de ? `${de.tagName.toLowerCase()}.${String(de.className).slice(0, 40)}` : 'nada'}`;
    }
    return '';
  });
const longeDoFim = (page) => page.locator('[data-conversa]').evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
const ordemNaTela = (page) => page.locator('[data-caso-da-fila]').evaluateAll((ls) => ls.map((l) => l.dataset.casoDaFila));
const naOrdem = async (page, ids) => ate(async () => JSON.stringify(await ordemNaTela(page)) === JSON.stringify(ids));
const focoNaMarca = (page, marca, valor) => ate(async () => (await page.evaluate((m) => document.activeElement?.getAttribute(m) ?? '', marca)) === valor, 3000);
const menuDentro = (page) =>
  page.locator('[role="menu"]').evaluate((m) => {
    const r = m.getBoundingClientRect();
    return r.left >= -1 && r.top >= -1 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1 && m.scrollWidth <= m.clientWidth + 1;
  });

export default async function roteiroAtendimentoLimpo({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);

  async function abrir(w, h, o = {}) {
    const S = {
      casos: casosDaFila(),
      /** O que a tela mandou do atendimento e do WhatsApp, na ordem: "POST /atendimento/c-livre/pegar". */
      mandou: [],
      enviadas: [],
      noChat: [],
      recados: [],
      passou: [],
      recusaAoAssumir: null,
      /** A leitura do histórico: `null` = responde; senão, [código, mensagem]. */
      historicoFalha: null,
      historicos: { ...HISTORICOS },
      avisos: [aviso()],
      mensagens: {
        [NUMERO['c-rua']]: conversaComprida(),
        [NUMERO['c-cancel']]: curta('Quero cancelar o pedido, por favor'),
        [NUMERO['c-livre']]: curta('Oi, queria falar com alguém da loja'),
        [NUMERO['c-espera']]: curta('Já volto'),
      },
      chat: [{ id: 'x1', direcao: 'entrada', autor: 'cliente', texto: 'Oi, cadê o meu pedido?', estado: 'recebida', erro: null, motivo: null, quem: null, enviadoEm: null, roboIa: false, em: em(-8) }],
    };
    const toque = w < 900;
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: toque });
    await ctx.addInitScript(
      ({ jwt, deToque }) => {
        localStorage.setItem('regen_token', jwt);
        // "Tela de toque sem mouse?" varia com a máquina do navegador, e é o que decide o Enter: aqui, quem diz é o roteiro.
        const perguntar = window.matchMedia.bind(window);
        window.matchMedia = (q) => {
          const r = perguntar(q);
          if (/hover:\s*none/.test(q) && /pointer:\s*coarse/.test(q)) Object.defineProperty(r, 'matches', { value: deToque, configurable: true });
          return r;
        };
      },
      { jwt: GERENTE, deToque: toque },
    );
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', (route) => atender(route, S));
    await page.goto(`${base}/atendimento${o.busca ?? ''}`);
    await page.locator('[data-caso-da-fila="c-rua"]').waitFor({ state: 'attached', timeout: 30000 });
    return { ctx, page, erros, S };
  }

  function atender(route, S) {
    const req = route.request();
    const u = new URL(req.url());
    const p = u.pathname.replace(/^.*\/api\/v1/, '');
    const manda = req.method() !== 'GET';
    if (p === '/atendimento/fila') {
      const de = (situacao) => S.casos.filter((c) => c.situacao === situacao).length;
      const contagens = { abertos: S.casos.length, comPrazo: 1, naFila: de('fila'), comigo: S.casos.filter((c) => c.responsavelId === 'u1').length, aguardando: de('aguardando'), resolvidosHoje: 1 };
      return responder(route, { casos: S.casos, contagens, eu: 'u1', triagem: { alvos: { 2: 5, 3: 15, 4: 30, 5: 'dia' }, subir: true, teto: 2 }, equipe: null, ponte: PONTE() });
    }
    if (p === '/atendimento/fila/resolvidos') return responder(route, [RESOLVIDO()]);
    if (p === '/atendimento/equipe') return responder(route, EQUIPE);
    if (p === '/atendimento/conversas-agora') return responder(route, { conversas: [CONVERSA_COM_O_ROBO()], roboResponde: true });
    if (p === '/whatsapp/conversas') {
      const numero = u.searchParams.get('busca');
      return responder(route, S.mensagens[numero] ? [{ jids: [`${numero}@s.whatsapp.net`], telefone: numero, nome: null, ultimaMensagem: '', naoLidas: 0, chamado: null }] : []);
    }
    if (p === '/whatsapp/mensagens') return responder(route, S.mensagens[(u.searchParams.get('jids') ?? '').split('@')[0]] ?? []);
    if (manda && /^\/(atendimento|whatsapp)\//.test(p)) S.mandou.push(`${req.method()} ${p}`);
    const corpo = manda ? JSON.parse(req.postData() || '{}') : null;
    if (p === '/whatsapp/enviar' && manda) {
      S.enviadas.push(corpo);
      S.mensagens[corpo.jid]?.push({ id: `e${S.enviadas.length}`, fromMe: true, texto: corpo.texto, midia: null, midiaKey: null, timestamp: Math.floor(Date.now() / 1000) });
      return responder(route, { ok: true });
    }
    const [, id, parte] = p.match(/^\/atendimento\/([^/]+)\/(pedido|historico|entregador|chat|pegar|passar)$/) ?? [];
    const c = S.casos.find((x) => x.id === id);
    if (parte === 'pedido') return responder(route, PEDIDOS[id]?.() ?? pedidoDoCaso(null));
    if (parte === 'historico') {
      const [codigo, message] = S.historicoFalha ?? [];
      return codigo ? responder(route, { statusCode: codigo, message }, codigo) : responder(route, S.historicos[id]?.() ?? historicoDoCaso());
    }
    if (parte === 'pegar') {
      const quem = S.recusaAoAssumir ? { responsavelId: 'u2', responsavelNome: 'Bruno' } : { responsavelId: 'u1', responsavelNome: 'Ana' };
      Object.assign(c, quem, { situacao: 'com_alguem', pegoEm: em(0), posicao: null });
      return S.recusaAoAssumir ? responder(route, { statusCode: 409, message: S.recusaAoAssumir }, 409) : responder(route, { ok: true, id });
    }
    if (parte === 'passar') {
      S.passou.push({ id, ...corpo });
      Object.assign(c, { responsavelId: corpo.para, responsavelNome: EQUIPE.find((e) => e.id === corpo.para)?.nome ?? null, situacao: corpo.para ? 'com_alguem' : 'fila' });
      return responder(route, { ok: true, id });
    }
    if (parte === 'entregador' && manda) {
      S.recados.push(corpo);
      S.avisos.unshift(aviso({ id: `a${S.avisos.length + 1}`, rotulo: 'Outro recado', texto: corpo.nota ?? null, em: em(0), vistoEm: null, respondidoEm: null, resposta: null, respostaSaiu: null }));
      return responder(route, { ok: true, appLigado: true });
    }
    if (parte === 'entregador')
      return responder(route, {
        entregador: { id: 'e1', nome: 'Caio Prado' }, appLigado: true, podeAvisar: true, porQueNao: null,
        motivos: [{ valor: 'cade', rotulo: 'O cliente pergunta pelo pedido' }, { valor: 'outro', rotulo: 'Outro recado' }],
        avisos: S.avisos,
      });
    if (parte === 'chat' && manda) {
      S.noChat.push(corpo);
      S.chat.push({ id: `x${S.chat.length + 1}`, direcao: 'saida', autor: 'equipe', texto: corpo.texto, estado: 'pendente', erro: null, motivo: null, quem: 'Ana', enviadoEm: null, roboIa: false, em: em(0) });
      return responder(route, { ok: true });
    }
    if (parte === 'chat') return responder(route, { disponivel: true, canal: 'ifood', ponte: { ligada: true, responde: true }, mensagens: S.chat });
    return responder(route, {});
  }

  const linha = (page, id) => page.locator(`[data-caso-da-fila="${id}"]`);
  const doCaso = (page, id) => page.locator(`[data-caso-aberto="${id}"]`);
  const campo = (page, id) => doCaso(page, id).locator('form[data-escrever] textarea');
  const barraAVista = async (page, rotulo) => {
    let tapada = '';
    await ate(async () => !(tapada = await barraTapada(page)), 4000);
    ok(!tapada, `${rotulo}: a barra de escrever está à vista${tapada ? ` (${tapada})` : ''}`);
  };
  const semRolar = async (page, rotulo) => {
    let achados = [];
    await ate(async () => !(achados = await paradas(page)).length, 3000);
    ok(!achados.length, `${rotulo}: a página não rola para baixo${achados.length ? ` (${umaLinha(achados.join('; '))})` : ''}`);
  };
  const semErros = (erros, rotulo) => ok(!erros.length, `${rotulo}: nenhum erro de script${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
  const escolherNoMenu = async (page, abrirCom, menu, item) => {
    await abrirCom.click();
    const m = page.getByRole('menu', { name: menu, exact: true });
    await m.waitFor({ timeout: 10000 });
    const dentro = await ate(() => menuDentro(page), 2000);
    await item(m).click();
    return dentro && (await sumiu(m));
  };
  /** O que está escrito e desenhado em cada linha, e o que saiu do lugar: o telefone fora da linha do nome, o logotipo que não carregou. */
  const deOndeVieram = (page) =>
    page.locator('[data-caso-da-fila]').evaluateAll((linhas) =>
      linhas.map((l) => {
        const logo = l.querySelector('[data-logo]');
        const origem = l.querySelector('[data-origem]');
        const [nome, telefone] = origem.parentElement.previousElementSibling.children;
        const centro = (e) => e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2;
        const caixa = logo.getBoundingClientRect();
        const erros = [];
        if (logo.tagName === 'IMG' && !(logo.complete && logo.naturalWidth > 0)) erros.push('o logotipo não carregou');
        if (Math.round(caixa.width) !== 40 || Math.round(caixa.height) !== 40) erros.push(`o logotipo tem ${Math.round(caixa.width)}×${Math.round(caixa.height)}`);
        if (telefone && Math.abs(centro(telefone) - centro(nome)) > 8) erros.push('o telefone caiu para outra linha');
        if (telefone && telefone.scrollWidth > telefone.clientWidth + 1 && telefone.clientWidth) erros.push('o telefone está cortado');
        if (origem.scrollWidth > origem.clientWidth + 1) erros.push('a origem está cortada');
        return { id: l.dataset.casoDaFila, logo: logo.dataset.logo, origem: origem.textContent.replace(/\s+/g, ' ').trim(), telefone: telefone?.textContent ?? '', erros };
      }),
    );
  const menuDoCaso = (page, id, item) =>
    escolherNoMenu(page, botao(doCaso(page, id), 'Mais opções do caso'), 'Opções do caso', (m) => m.getByRole('menuitem', { name: item, exact: true }));
  const abrirPassar = async (page, id) => {
    await escolherNoMenu(page, botao(doCaso(page, id), 'Mais opções do caso'), 'Opções do caso', (m) => m.getByRole('menuitem', { name: 'Passar o caso', exact: true }));
    const dialogo = painel(page, 'Passar o caso');
    const bruno = dialogo.getByRole('radio', { name: 'Bruno', exact: true });
    await bruno.check();
    return { dialogo, bruno };
  };

  // ── cada largura: a fila, o caso, as gavetas e a decisão, abertos e medidos ───────────────────────────────────────────────────
  for (const w of larguras) {
    const fotografar = async (page, nome) => (w === 390 || w === 1440) && (await page.screenshot({ path: foto(`${nome}-${w}.png`) }));
    const { ctx, page, erros } = await abrir(w, w < 860 ? 740 : 800);
    const fila = aFila(page);
    // O menu lateral toma 240 px: o caso ao lado da fila só cabe daqui para cima.
    const duas = w >= 1280;
    const rua = doCaso(page, 'c-rua');
    ok(
      (await ate(async () => (await fila.isVisible()) && (await rua.isVisible()) === duas, 8000)) && (await page.locator('[data-caso-aberto]').count()) === (duas ? 1 : 0),
      `${w}px · ${duas ? 'a fila e, ao lado, o primeiro caso já aberto' : 'só a fila, e nenhum caso aberto por cima'}`,
    );
    let linhas = [];
    await ate(async () => (linhas = await deOndeVieram(page)).length === TODOS.length && linhas.every((l) => !l.erros.length));
    const erradas = linhas.filter((l) => l.erros.length || JSON.stringify([l.logo, l.origem, l.telefone]) !== JSON.stringify(DE_ONDE[l.id]));
    ok(
      linhas.length === TODOS.length && !erradas.length,
      `${w}px · cada linha diz de onde veio, com o logotipo e o número, e o telefone ao lado do nome (${umaLinha(JSON.stringify(erradas.length ? erradas : linhas.map((l) => l.origem)), 300)})`,
    );
    await conferir(page, `${w}px · a fila`, fila, 'main');
    await semRolar(page, `${w}px · a fila`);
    await fotografar(page, 'fila');

    await abrirCaso(page, 'c-rua');
    ok(await ate(async () => (await fila.isVisible()) === duas), `${w}px · com o caso aberto, a fila ${duas ? 'continua ao lado' : 'dá lugar a ele'}`);
    const fim = page.locator('[data-conversa]').getByText(RECADO, { exact: true });
    ok((await ate(() => fim.isVisible())) && (await ate(async () => (await longeDoFim(page)) < 48)), `${w}px · a conversa de 40 mensagens abre na última`);
    const doEntregador = page.locator('[data-contexto="entregador"]');
    await doEntregador.waitFor({ timeout: 15000 });
    ok(
      (await ate(async () => (await doEntregador.locator('[data-respondeu]').count()) === 1)) && espacos(await doEntregador.textContent()).startsWith('Entregador respondeu'),
      `${w}px · o entregador respondeu ao aviso: a faixa mostra sem abrir a gaveta (${umaLinha(espacos(await doEntregador.textContent()))})`,
    );
    const doHistorico = page.locator('[data-contexto="historico"]');
    ok(
      (await ate(() => doHistorico.isVisible())) && espacos(await doHistorico.innerText()).endsWith('12 pedidos · 2 reclamações'),
      `${w}px · a faixa diz que o cliente tem histórico (${umaLinha(espacos(await doHistorico.innerText()))})`,
    );
    // Com quem o caso está nunca some: ou o botão diz, ou vem escrito ao lado do canal.
    const semDono = await rua.locator('[data-com-quem]').allInnerTexts();
    ok(
      (await botao(rua, 'Assumir').count()) + semDono.length === 1 && (!semDono.length || espacos(semDono[0]).includes('sem responsável')),
      `${w}px · o caso livre diz que não tem responsável (${semDono.map(espacos).join() || 'botão "Assumir"'})`,
    );
    await conferir(page, `${w}px · o caso com 40 mensagens`, rua, 'main');
    await barraAVista(page, `${w}px · com 40 mensagens`);
    await semRolar(page, `${w}px · o caso`);
    await fotografar(page, 'caso');

    for (const [qual, nome, trechos] of GAVETAS) {
      await page.locator(`[data-contexto="${qual}"]`).click();
      const gaveta = painel(page, nome);
      await gaveta.waitFor({ timeout: 15000 });
      const lida = await chega(gaveta, trechos);
      ok(lida.ok, `${w}px · "${nome}" diz o que promete${lida.ok ? '' : ` (falta ${lida.faltam.join(', ')} em: ${umaLinha(lida.t, 240)})`}`);
      await conferir(page, `${w}px · a gaveta "${nome}"`, gaveta);
      if (qual === 'pedido') {
        const partidos = await valoresPartidos(page, '[role="dialog"]');
        ok(!partidos.length, `${w}px · nenhum valor do pedido partido em duas linhas${partidos.length ? ` (${partidos.join('; ')})` : ''}`);
      }
      await fotografar(page, `gaveta-${qual}`);
      await esc(page, gaveta, rua, `${w}px · "${nome}"`);
      ok(await focoNaMarca(page, 'data-contexto', qual), `${w}px · fechada "${nome}", o foco volta ao botão que a abriu`);
    }
    ok(await ate(async () => (await doEntregador.locator('[data-respondeu]').count()) === 0), `${w}px · vista a resposta do entregador, o sinal sai da faixa`);

    // A decisão recolhe: o relógio do prazo continua à vista, e a conversa ganha o espaço.
    await abrirCaso(page, 'c-cancel');
    const cancelar = doCaso(page, 'c-cancel');
    const decisao = cancelar.locator('[data-decisao]');
    const alca = decisao.locator('h3 button');
    const corpo = decisao.locator('[data-corpo-da-decisao]');
    const alturaDaConversa = () => cancelar.locator('[data-conversa]').evaluate((el) => el.clientHeight);
    await cancelar.getByText('Quero cancelar o pedido, por favor', { exact: true }).waitFor({ timeout: 15000 });
    ok(
      (await corpo.isVisible()) && (await botao(decisao, 'Aceitar o cancelamento').isVisible()) && (await alca.getAttribute('aria-expanded')) === 'true',
      `${w}px · a decisão abre com o caso (${umaLinha(espacos(await decisao.innerText()))})`,
    );
    ok(espacos(await cancelar.locator('[data-com-quem]').innerText()).includes('com você'), `${w}px · no pedido de cancelamento, sem o botão do responsável, o cabeçalho diz com quem está`);
    const parte = await decisao.evaluate((d) => d.getBoundingClientRect().height / d.parentElement.clientHeight);
    ok(parte <= 0.55, `${w}px · a decisão aberta não passa de 54% do lugar da conversa (${Math.round(parte * 100)}%)`);
    await conferir(page, `${w}px · o caso com a decisão aberta`, cancelar, 'main');
    await barraAVista(page, `${w}px · com a decisão aberta`);
    await fotografar(page, 'decisao');
    const antes = await alturaDaConversa();
    await alca.click();
    ok(
      (await ate(async () => !(await corpo.isVisible()))) && (await alca.getAttribute('aria-expanded')) === 'false' && /\d\d:\d\d/.test(await alca.innerText()) && (await alturaDaConversa()) > antes,
      `${w}px · recolhida, o prazo continua à vista e a conversa cresce (${antes} → ${await alturaDaConversa()} px)`,
    );
    await barraAVista(page, `${w}px · com a decisão recolhida`);
    await semRolar(page, `${w}px · a decisão`);
    await alca.click();
    ok(await ate(() => corpo.isVisible()), `${w}px · e ela abre de novo`);

    const voltar = botao(page.locator('main'), 'Voltar à fila');
    const soOCaso = botao(page, 'Só o atendimento');
    ok((await soOCaso.count()) === (duas ? 1 : 0), `${w}px · "Só o atendimento" ${duas ? 'aparece com as duas regiões lado a lado' : 'não aparece com uma região só'}`);
    if (duas) {
      ok((await voltar.count()) === 0, `${w}px · com as duas regiões, não há "Voltar à fila"`);
      const largura = () => cancelar.evaluate((el) => el.clientWidth);
      const comAFila = await largura();
      await soOCaso.click();
      ok(
        (await ate(async () => !(await fila.isVisible()))) && (await soOCaso.getAttribute('aria-pressed')) === 'true' && (await largura()) > comAFila,
        `${w}px · "Só o atendimento" esconde a fila, e o caso ganha o lugar dela (${comAFila} → ${await largura()} px)`,
      );
      await conferir(page, `${w}px · só o atendimento`, cancelar, 'main');
      await barraAVista(page, `${w}px · só o atendimento`);
      await fotografar(page, 'so-o-atendimento');
      await voltar.click();
      ok((await ate(() => fila.isVisible())) && (await cancelar.isVisible()) && (await soOCaso.getAttribute('aria-pressed')) === 'false', `${w}px · "Voltar à fila" traz a fila, com o mesmo caso aberto`);
      await soOCaso.click();
      await ate(async () => !(await fila.isVisible()));
      await soOCaso.click();
      ok(await ate(() => fila.isVisible()), `${w}px · e o mesmo botão também a traz de volta`);
    } else {
      await voltar.click();
      ok((await ate(() => fila.isVisible())) && !(await cancelar.isVisible()), `${w}px · "Voltar à fila" traz a fila de volta`);
      ok(await focoNaMarca(page, 'data-caso-da-fila', 'c-cancel'), `${w}px · e o foco volta à linha do caso`);
    }
    semErros(erros, `${w}px`);
    await ctx.close();
  }

  // ── a fila: abas, ordem, busca, filtro e o menu do título ─────────────────────────────────────────────────────────────────────
  for (const w of [390, 1440]) {
    const { ctx, page, erros } = await abrir(w, 800);
    await linha(page, 'c-rua').waitFor({ timeout: 15000 });
    const abas = page.locator('[data-aba]');
    ok(
      (await naOrdem(page, TODOS)) && (await abas.allTextContents()).map(espacos).join(' ') === 'Abertos5 Comigo1 Aguardando1',
      `${w}px · a fila na ordem do servidor, e as abas com a contagem (${(await abas.allTextContents()).join(' ')})`,
    );
    const daEspera = espacos(await linha(page, 'c-espera').textContent());
    ok(daEspera.includes('sem pedido') && daEspera.includes('Aguardando') && /98888/.test(daEspera), `${w}px · sem o nome, a linha traz o telefone (${umaLinha(daEspera)})`);
    await page.locator('[data-aba="comigo"]').click();
    ok((await naOrdem(page, ['c-cancel'])) && (await page.locator('[data-aba="comigo"]').getAttribute('aria-pressed')) === 'true', `${w}px · "Comigo" só com os meus`);
    await page.locator('[data-aba="aguardando"]').click();
    ok(await naOrdem(page, ['c-espera']), `${w}px · "Aguardando" só com quem espera o cliente`);
    await page.locator('[data-aba="abertos"]').click();
    ok(await naOrdem(page, TODOS), `${w}px · "Abertos" traz todos de volta`);

    const ordenar = (nome) => escolherNoMenu(page, page.getByRole('button', { name: /^Ordem da fila: / }), 'Ordem da fila', (m) => m.getByRole('menuitemradio', { name: nome, exact: true }));
    ok((await ordenar('Maior espera')) && (await naOrdem(page, DA_ESPERA)), `${w}px · "Maior espera": o prazo primeiro e, depois, quem chegou antes (${(await ordemNaTela(page)).join(', ')})`);
    ok((await ordenar('Mais recentes')) && (await naOrdem(page, RECENTES)), `${w}px · "Mais recentes": o prazo continua primeiro, e o resto ao contrário (${(await ordemNaTela(page)).join(', ')})`);
    ok((await ordenar('Prioridade e espera')) && (await naOrdem(page, TODOS)), `${w}px · "Prioridade e espera" volta à ordem do servidor`);

    // No largo, de dentro da conversa: o atalho leva à busca de qualquer lugar da tela.
    if (w === 1440) await page.locator('[data-caso-aberto] form[data-escrever] textarea').click();
    const buscar = async (texto) => {
      await page.keyboard.press('Control+k');
      const noCampo = await focoEm(page, 'busca-atendimento');
      await page.keyboard.type(texto);
      return noCampo;
    };
    ok((await buscar('5501')) && (await naOrdem(page, ['c-chat'])), `${w}px · Ctrl+K leva à busca, e o número da plataforma acha o caso`);
    ok((await buscar('joana')) && (await naOrdem(page, ['c-rua'])), `${w}px · Ctrl+K de novo marca o texto: a busca nova entra no lugar da antiga`);
    ok((await buscar('98888')) && (await naOrdem(page, ['c-espera'])), `${w}px · um pedaço do telefone acha o caso`);
    ok((await buscar('anota')) && (await naOrdem(page, ['c-cancel'])), `${w}px · o nome de onde veio o pedido também acha`);
    await buscar('zzz');
    ok(await ate(() => page.getByText('Nenhum caso com este filtro.', { exact: true }).isVisible()), `${w}px · nada encontrado: a fila diz`);
    await botao(aFila(page), 'Ver fila completa').click();
    ok((await naOrdem(page, TODOS)) && (await page.locator('#busca-atendimento').inputValue()) === '', `${w}px · "Ver fila completa" limpa a busca`);

    // O filtro: vale na hora, vira etiqueta, e a etiqueta tira.
    await page.click('#bt-filtro-atendimento');
    const filtro = painel(page, 'Filtrar a fila');
    await filtro.waitFor({ timeout: 10000 });
    await filtro.getByRole('group', { name: 'Prioridade' }).locator('button[aria-pressed]').filter({ hasText: /^Urgente/ }).click();
    ok(await ate(() => botao(filtro, 'Ver 2 casos').isVisible()), `${w}px · "Urgente": o botão já diz quantos sobram`);
    await filtro.locator('#filtro-canal').selectOption('ifood');
    await conferir(page, `${w}px · o filtro`, filtro);
    await page.keyboard.press('Control+k');
    ok(await filtro.evaluate((d) => d.contains(document.activeElement)), `${w}px · com o filtro aberto, o Ctrl+K não tira o foco dele`);
    await page.screenshot({ path: foto(`filtro-${w}.png`) });
    await botao(filtro, 'Ver 1 caso').click();
    const etiquetas = page.locator('[data-filtro]');
    ok(
      (await naOrdem(page, ['c-chat'])) && (await etiquetas.allInnerTexts()).map(espacos).join(' | ') === 'Urgente | iFood' && (await botao(aFila(page), 'Filtrar a fila: 2 filtros ligados').isVisible()),
      `${w}px · os dois filtros viram etiqueta (${(await etiquetas.allInnerTexts()).join(' | ')})`,
    );
    await page.locator('[data-filtro="canal"]').click();
    ok((await naOrdem(page, ['c-chat', 'c-cancel'])) && (await etiquetas.count()) === 1, `${w}px · a etiqueta tira só o filtro dela`);
    await page.locator('[data-filtro="nivel"]').click();
    ok((await naOrdem(page, TODOS)) && (await etiquetas.count()) === 0 && (await botao(aFila(page), 'Filtrar a fila').isVisible()), `${w}px · sem etiqueta, a fila inteira`);

    const mostrar = (vista) => escolherNoMenu(page, page.locator('#titulo-fila'), 'O que mostrar', (m) => m.locator(`[data-vista="${vista}"]`));
    ok((await mostrar('resolvidos')) && (await naOrdem(page, ['c-feito'])) && (await abas.count()) === 0, `${w}px · o título leva aos resolvidos de hoje`);
    const [feito] = await deOndeVieram(page);
    ok(
      espacos(await page.locator('#titulo-fila').innerText()) === 'Resolvidos hoje' && feito?.logo === '99food' && feito.origem === '99Food · #302214',
      `${w}px · e diz o que está mostrando, também com a origem do pedido (${umaLinha(JSON.stringify(feito))})`,
    );
    ok((await mostrar('fila')) && (await naOrdem(page, TODOS)), `${w}px · e volta à fila`);

    await page.locator('[data-aba="comigo"]').click();
    await page.click('#bt-filtro-atendimento');
    await filtro.waitFor({ timeout: 10000 });
    await filtro.getByRole('group', { name: 'Prioridade' }).locator('button[aria-pressed]').filter({ hasText: /^Urgente/ }).click();
    await botao(filtro, 'Ver 1 caso').click();
    ok((await mostrar('conversas')) && (await ate(() => aFila(page).getByText('Bia L.').first().isVisible())), `${w}px · "Conversas agora" traz quem está com o robô`);
    await conferir(page, `${w}px · as conversas agora`, aFila(page), 'main');
    await page.locator('#busca-atendimento').fill('zzz');
    await botao(aFila(page), 'Limpar filtros').click();
    ok((await ate(() => aFila(page).getByText('Bia L.').first().isVisible())) && (await page.locator('#busca-atendimento').inputValue()) === '', `${w}px · o "Limpar filtros" delas limpa a busca`);
    ok(
      (await mostrar('fila')) && (await naOrdem(page, ['c-cancel'])) && (await page.locator('[data-aba="comigo"]').getAttribute('aria-pressed')) === 'true' && (await etiquetas.count()) === 1,
      `${w}px · e não mexe na aba nem no filtro da fila`,
    );
    await page.locator('[data-filtro="nivel"]').click();
    await page.locator('[data-aba="abertos"]').click();
    ok(await naOrdem(page, TODOS), `${w}px · de volta à fila inteira`);

    // O que saiu da frente mora no "Mais".
    await page.click('#bt-mais-atendimento');
    const mais = page.locator('[role="menu"]');
    const itens = await chega(mais, ['Testar o atendente', 'Números do atendimento', 'Todas as conversas do WhatsApp', 'Por onde o chat passa']);
    ok(itens.ok && (await ate(() => menuDentro(page), 2000)), `${w}px · "Mais" com o que saiu da frente, dentro da janela (${umaLinha(itens.t, 240)})`);
    await page.screenshot({ path: foto(`mais-${w}.png`) });
    await page.keyboard.press('Escape');
    ok((await sumiu(mais)) && (await focoEm(page, 'bt-mais-atendimento')), `${w}px · o Esc fecha o "Mais" e devolve o foco`);
    semErros(erros, `${w}px · a fila`);
    await ctx.close();
  }

  // ── responder: o texto de cada caso, assumir antes de mandar e as teclas ──────────────────────────────────────────────────────
  for (const w of [390, 1440]) {
    const { ctx, page, erros, S } = await abrir(w, 800);
    await abrirCaso(page, 'c-rua');
    await campo(page, 'c-rua').pressSequentially('Oi, Joana');
    await abrirCaso(page, 'c-livre');
    ok((await campo(page, 'c-livre').inputValue()) === '', `${w}px · o texto de um caso não vai para o outro`);
    await campo(page, 'c-livre').pressSequentially('Boa noite');
    await abrirCaso(page, 'c-rua');
    const daJoana = await campo(page, 'c-rua').inputValue();
    ok(daJoana === 'Oi, Joana', `${w}px · trocar de caso e voltar guarda o texto começado ("${daJoana}")`);
    ok(espacos(await linha(page, 'c-livre').textContent()).includes('Rascunho') && !S.mandou.length, `${w}px · a linha avisa do rascunho, e nada foi mandado`);
    await abrirCaso(page, 'c-livre');
    ok((await campo(page, 'c-livre').inputValue()) === 'Boa noite', `${w}px · cada caso com o seu texto`);

    // O Enter: no computador manda; no toque quebra a linha, como o Shift+Enter, e quem manda é o botão.
    const toque = w === 390;
    await campo(page, 'c-livre').press('Control+End');
    await campo(page, 'c-livre').press(toque ? 'Enter' : 'Shift+Enter');
    await campo(page, 'c-livre').pressSequentially('Aqui é a Ana');
    const texto = 'Boa noite\nAqui é a Ana';
    ok((await campo(page, 'c-livre').inputValue()) === texto && !S.enviadas.length, `${w}px · ${toque ? 'no toque, o Enter' : 'Shift+Enter'} quebra a linha e não manda`);
    if (toque) await botao(doCaso(page, 'c-livre'), 'Enviar').click();
    else await campo(page, 'c-livre').press('Enter');
    ok(
      (await ate(() => S.enviadas.length === 1)) && S.enviadas[0].texto === texto && S.enviadas[0].jid === NUMERO['c-livre'],
      `${w}px · ${toque ? 'o botão' : 'o Enter'} manda (${umaLinha(JSON.stringify(S.enviadas))})`,
    );
    ok(S.mandou.join(' > ') === 'POST /atendimento/c-livre/pegar > POST /whatsapp/enviar', `${w}px · assume o caso ANTES de mandar (${S.mandou.join(' > ')})`);
    ok(await ate(async () => (await campo(page, 'c-livre').inputValue()) === ''), `${w}px · o campo esvazia`);
    ok(await ate(() => doCaso(page, 'c-livre').locator('[data-conversa]').getByText('Aqui é a Ana').first().isVisible()), `${w}px · e a mensagem aparece na conversa`);
    ok(await ate(async () => (await page.evaluate(() => document.activeElement?.tagName)) === 'TEXTAREA', 3000), `${w}px · o foco continua no campo`);
    ok(await ate(async () => espacos(await linha(page, 'c-livre').textContent()).includes('Comigo')), `${w}px · a fila passa a mostrar o caso com quem respondeu`);
    await campo(page, 'c-livre').pressSequentially('Em que posso ajudar?');
    await botao(doCaso(page, 'c-livre'), 'Enviar').click();
    ok((await ate(() => S.enviadas.length === 2)) && S.mandou.filter((m) => m.endsWith('/pegar')).length === 1, `${w}px · a segunda mensagem não assume de novo`);

    // Outra pessoa pegou no meio: nada sai, e o texto fica.
    S.recusaAoAssumir = 'Bruno já pegou este caso.';
    await abrirCaso(page, 'c-rua');
    await botao(doCaso(page, 'c-rua'), 'Enviar').click();
    ok(await avisou(page, 'Bruno já pegou este caso.'), `${w}px · 409: a tela diz quem pegou`);
    ok(S.enviadas.length === 2 && (await campo(page, 'c-rua').inputValue()) === 'Oi, Joana', `${w}px · 409: nada foi mandado e o texto continua no campo`);
    await semAvisos(page);
    // A fila foi relida: o caso já é de outra pessoa, e "Assumir" sai das opções.
    await botao(doCaso(page, 'c-rua'), 'Mais opções do caso').click();
    const opcoes = page.getByRole('menu', { name: 'Opções do caso', exact: true });
    await opcoes.getByRole('menuitem', { name: 'Passar o caso', exact: true }).waitFor({ timeout: 10000 });
    ok(await ate(async () => (await opcoes.getByRole('menuitem', { name: 'Assumir', exact: true }).count()) === 0), `${w}px · 409: a fila é relida, e o caso já não se oferece para assumir`);
    await page.keyboard.press('Escape');
    await sumiu(opcoes);
    if (!toque) ok(await ate(() => botao(doCaso(page, 'c-rua'), 'O caso está com Bruno').isVisible()), `${w}px · e mostra com quem está`);
    semErros(erros, `${w}px · responder`);
    await ctx.close();
  }

  // ── o histórico do cliente: na faixa só quando há; no menu, sempre; e quando a leitura não vem ───────────────────────────────
  for (const w of [390, 1440]) {
    const { ctx, page, erros, S } = await abrir(w, 800);
    const naFaixa = page.locator('[data-contexto="historico"]');
    const gaveta = painel(page, 'Histórico do cliente');
    const voltar = async () => {
      await botao(gaveta, 'Voltar ao caso').click();
      await sumiu(gaveta);
    };
    await abrirCaso(page, 'c-rua');
    await naFaixa.waitFor({ timeout: 15000 });
    await abrirCaso(page, 'c-cancel');
    ok(await ate(async () => (await naFaixa.count()) === 1 && espacos(await naFaixa.innerText()).endsWith('1 pedido')), `${w}px · outro cliente, outro histórico: só um pedido, sem falar em reclamação`);
    await conferir(page, `${w}px · a faixa com três partes`, doCaso(page, 'c-cancel'), 'main');

    await abrirCaso(page, 'c-livre');
    await dormir(400);
    ok((await naFaixa.count()) === 0 && (await page.locator('[data-contexto]').count()) === 2, `${w}px · cliente sem histórico: a faixa não fala dele`);
    await menuDoCaso(page, 'c-livre', 'Histórico do cliente');
    let lida = await chega(gaveta, ['Téo M.', '(21) 96666-0000', 'Nenhum outro pedido nem reclamação deste cliente.']);
    ok(lida.ok, `${w}px · pelo menu, a gaveta diz que não há nada (${umaLinha(lida.t)})`);
    await conferir(page, `${w}px · o histórico vazio`, gaveta);
    await voltar();

    S.historicoFalha = [500, 'Erro interno. Tente de novo.'];
    await menuDoCaso(page, 'c-livre', 'Histórico do cliente');
    lida = await chega(gaveta, ['Não consegui atualizar agora', 'Tentar de novo']);
    ok(lida.ok, `${w}px · a leitura falhou com a anterior na tela: a gaveta diz, e guarda a última (${umaLinha(lida.t)})`);
    await voltar();
    // Outro caso, sem nada lido ainda: o servidor da loja que não conhece a rota.
    S.historicoFalha = [404, 'Cannot GET /api/v1/atendimento/c-espera/historico'];
    await abrirCaso(page, 'c-espera');
    await menuDoCaso(page, 'c-espera', 'Histórico do cliente');
    lida = await chega(gaveta, ['ele precisa ser atualizado', 'Delivery › Clientes', 'Tentar de novo']);
    ok(lida.ok && !lida.t.includes('Cannot GET'), `${w}px · com o servidor antigo, a gaveta diz o que fazer (${umaLinha(lida.t)})`);
    S.historicoFalha = null;
    S.historicos['c-espera'] = () => historicoDoCaso({ pedidos: { total: 1, lista: [pedidoAntigo(1)] }, soDosUltimosDias: 7 });
    await botao(gaveta, 'Tentar de novo').click();
    lida = await chega(gaveta, ['estão só os últimos 7 dias', 'Pedidos (1)', 'Cardápio Regem · #901']);
    ok(lida.ok && (await ate(async () => (await naFaixa.count()) === 1)), `${w}px · "Tentar de novo" traz, diz que são só os dias guardados na loja, e a faixa passa a mostrar (${umaLinha(lida.t)})`);
    await conferir(page, `${w}px · o histórico só da loja`, gaveta);
    await voltar();
    // A resposta fora do formato, no caso que ainda não foi aberto: o atendimento continua de pé.
    S.historicos['c-chat'] = () => ({});
    await abrirCaso(page, 'c-chat');
    await menuDoCaso(page, 'c-chat', 'Histórico do cliente');
    lida = await chega(gaveta, ['Não foi possível ler o histórico agora.', 'Tentar de novo']);
    ok(lida.ok && !(await page.getByText('Algo deu errado').count()), `${w}px · uma resposta vazia no histórico não derruba a tela (${umaLinha(lida.t)})`);
    await voltar();
    ok(!S.mandou.length, `${w}px · ver o histórico não muda nada no caso`);
    semErros(erros, `${w}px · histórico`);
    await ctx.close();
  }

  // ── abrir o caso e escrever na hora, num aparelho lento: o foco que a tela põe chega depois do toque no campo (ERR-2138) ──────
  {
    const { ctx, page, erros } = await abrir(390, 800);
    await page.evaluate(() => (window.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 500)));
    await abrirCaso(page, 'c-livre');
    await campo(page, 'c-livre').evaluate((el) => el.focus());
    await dormir(800);
    ok((await page.evaluate(() => document.activeElement?.tagName)) === 'TEXTAREA', '390px · quem tocou logo no campo continua nele');
    await page.keyboard.type('Boa noite');
    ok((await campo(page, 'c-livre').inputValue()) === 'Boa noite', '390px · e nenhuma letra se perde');
    semErros(erros, '390px · escrever na hora');
    await ctx.close();
  }

  // ── "Encaminhar": a mensagem do cliente vai à gaveta do entregador, e a pessoa confere antes ──────────────────────────────────
  for (const w of [390, 1440]) {
    const { ctx, page, erros, S } = await abrir(w, 800);
    await abrirCaso(page, 'c-rua');
    await campo(page, 'c-rua').pressSequentially('Só um instante');
    await botao(doCaso(page, 'c-rua').locator('[data-conversa]'), 'Encaminhar').last().click();
    const gaveta = painel(page, 'Encaminhar mensagem');
    const nota = gaveta.locator('#aviso-nota-c-rua');
    await nota.waitFor({ timeout: 15000 });
    ok((await nota.inputValue()) === RECADO && !S.mandou.length, `${w}px · a gaveta abre com a mensagem do cliente, e nada foi mandado (${umaLinha(await nota.inputValue())})`);
    await conferir(page, `${w}px · encaminhar`, gaveta);
    await page.screenshot({ path: foto(`encaminhar-${w}.png`) });
    const mudado = 'A campainha não funciona: bata no portão azul';
    await nota.fill(mudado);
    await botao(gaveta, 'Enviar ao entregador').click();
    ok(
      (await sumiu(gaveta)) && S.mandou.join() === 'POST /atendimento/c-rua/entregador' && JSON.stringify(S.recados) === JSON.stringify([{ motivo: 'outro', nota: mudado }]),
      `${w}px · vai só ao entregador, com o texto que a pessoa deixou (${umaLinha(JSON.stringify(S.recados))})`,
    );
    ok(await avisou(page, 'Aviso enviado ao app do entregador.'), `${w}px · e a tela confirma`);
    await semAvisos(page);
    ok((await campo(page, 'c-rua').inputValue()) === 'Só um instante' && !S.enviadas.length, `${w}px · o texto para o cliente continua no campo, sem ir`);
    await page.locator('[data-contexto="entregador"]').click();
    const conversa = painel(page, 'Conversa com o entregador');
    const lida = await chega(conversa, [mudado, 'Esperando o entregador abrir o aviso']);
    ok(lida.ok, `${w}px · o aviso aparece na conversa com o entregador (${umaLinha(lida.t, 240)})`);
    ok(await botao(conversa, 'Enviar ao entregador').isDisabled(), `${w}px · recado sem assunto e sem texto não vai`);
    semErros(erros, `${w}px · encaminhar`);
    await ctx.close();
  }

  // ── `?caso=<id>` (o sino) e o chat do iFood ───────────────────────────────────────────────────────────────────────────────────
  for (const w of [390, 1440]) {
    const { ctx, page, erros, S } = await abrir(w, 800, { busca: '?caso=c-chat' });
    const chat = doCaso(page, 'c-chat');
    ok((await ate(() => chat.isVisible(), 15000)) && (await aFila(page).isVisible()) === (w === 1440), `${w}px · ?caso= abre o caso pedido`);
    ok(await ate(() => new URL(page.url()).search === ''), `${w}px · e sai do endereço, para o sino poder pedir de novo (${page.url().replace(base, '')})`);
    ok(await ate(() => chat.getByRole('region', { name: 'Chat do iFood com Marcos A.', exact: true }).isVisible()), `${w}px · com a conversa da plataforma`);
    await barraAVista(page, `${w}px · o chat do iFood`);
    await campo(page, 'c-chat').pressSequentially('Ele está chegando');
    await botao(chat, 'Enviar pelo iFood').click();
    ok(
      (await ate(() => S.noChat.length === 1)) && S.noChat[0].texto === 'Ele está chegando' && S.mandou.join(' > ') === 'POST /atendimento/c-chat/pegar > POST /atendimento/c-chat/chat',
      `${w}px · no chat também assume antes de mandar (${S.mandou.join(' > ')})`,
    );
    semErros(erros, `${w}px · ?caso=`);
    await ctx.close();
  }

  // ── a janela baixa: o texto comprido cresce até o limite, e a barra continua à vista ──────────────────────────────────────────
  for (const [w, h] of [[360, 600], [1280, 600]]) {
    const { ctx, page, erros } = await abrir(w, h);
    await abrirCaso(page, 'c-rua');
    await campo(page, 'c-rua').fill(Array.from({ length: 12 }, (_, i) => `Linha ${i + 1}`).join('\n'));
    const altura = await campo(page, 'c-rua').evaluate((el) => el.offsetHeight);
    ok(altura > 60 && altura <= 141, `${w}×${h} · o campo cresce com o texto e para em 140 px (${altura})`);
    await barraAVista(page, `${w}×${h} · com 12 linhas escritas`);
    await abrirCaso(page, 'c-cancel');
    await botao(doCaso(page, 'c-cancel'), 'Aceitar o cancelamento').waitFor({ timeout: 15000 });
    await barraAVista(page, `${w}×${h} · com a decisão aberta`);
    await semRolar(page, `${w}×${h}`);
    semErros(erros, `${w}×${h}`);
    await ctx.close();
  }

  // ── girar a tela com um diálogo aberto: ele fica, com a escolha feita; fechou, vale a largura de agora (ERR-347) ──────────────
  {
    const { ctx, page, erros, S } = await abrir(1440, 900);
    await abrirCaso(page, 'c-livre');
    const aberto = doCaso(page, 'c-livre');
    let { dialogo, bruno } = await abrirPassar(page, 'c-livre');
    await page.setViewportSize({ width: 820, height: 1100 });
    await dormir(600);
    ok((await dialogo.isVisible()) && (await bruno.isChecked()), 'girar para o estreito com "Passar o caso" aberto: o diálogo fica, com a escolha feita');
    ok(await aFila(page).isVisible(), 'e o que está embaixo não troca de arranjo com ele aberto');
    await conferir(page, 'girado para 820 px, "Passar o caso"', dialogo);
    await botao(dialogo, 'Voltar').click();
    ok((await sumiu(dialogo)) && (await ate(async () => (await aberto.isVisible()) && !(await aFila(page).isVisible()))), 'fechado, a tela passa a uma região, com o caso que estava aberto');
    ({ dialogo, bruno } = await abrirPassar(page, 'c-livre'));
    await page.setViewportSize({ width: 1440, height: 900 });
    await dormir(600);
    ok((await dialogo.isVisible()) && (await bruno.isChecked()), 'girar de volta para o largo: o diálogo também fica');
    await botao(dialogo, 'Passar').click();
    ok((await sumiu(dialogo)) && JSON.stringify(S.passou) === JSON.stringify([{ id: 'c-livre', para: 'u2' }]), `e passa o caso à pessoa escolhida (${JSON.stringify(S.passou)})`);
    ok(await ate(async () => (await aberto.isVisible()) && (await aFila(page).isVisible())), 'fechado, as duas regiões voltam');
    semErros(erros, 'girar');
    await ctx.close();
  }

  // ── quem subiu para ler não é levado ao fim quando chega mensagem ─────────────────────────────────────────────────────────────
  {
    const { ctx, page, erros, S } = await abrir(1440, 900);
    await abrirCaso(page, 'c-rua');
    const conversa = page.locator('[data-conversa]');
    await conversa.getByText(RECADO, { exact: true }).waitFor({ timeout: 15000 });
    await ate(async () => (await longeDoFim(page)) < 48);
    await conversa.evaluate((el) => (el.scrollTop = 0));
    await dormir(300);
    S.mensagens[NUMERO['c-rua']].push({ id: 'm47', fromMe: false, texto: 'Ele já chegou, obrigada', midia: null, midiaKey: null, timestamp: Math.floor(Date.now() / 1000) });
    const nova = botao(doCaso(page, 'c-rua'), 'Mensagem nova');
    ok((await ate(() => nova.isVisible(), 15000)) && (await conversa.evaluate((el) => el.scrollTop)) < 5, 'chegou mensagem com a pessoa lendo lá em cima: a conversa não desce, e aparece "Mensagem nova"');
    await nova.click();
    ok((await ate(async () => (await longeDoFim(page)) < 48)) && (await conversa.getByText('Ele já chegou, obrigada', { exact: true }).isVisible()), '"Mensagem nova" leva até ela');
    semErros(erros, 'mensagem nova');
    await ctx.close();
  }
}
