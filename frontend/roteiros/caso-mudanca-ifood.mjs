// Roteiro de tela do PEDIDO DE MUDANÇA QUE O CLIENTE FAZ PELO APP DO iFOOD (ERR-1961), na Central de Atendimento. A API simulada.
// Confere, em cada largura, o caso aberto:
//  • o relógio com a frase dele (aceitar ou recusar no Gestor; sem resposta, o pedido segue como estava);
//  • o que o cliente pediu e se a cozinha já sabe, linha a linha, na gaveta "Detalhes do atendimento";
//  • a conversa do pedido dentro do caso, com quem fica com ela;
//  • nenhuma barra para o lado, nada esmagado nem fora da janela, com a gaveta fechada e aberta.
// Numa largura só: responder assume o caso e manda o texto; assumido, a frase de quem fica com a conversa sai e a conversa fica; o caso
// que a integração abre só traz essa frase com a chave da conversa (ERR-1974); a conversa aparece também sem a situação da ponte (a
// fila do servidor da loja); a mudança pedida pelo WhatsApp não ganha o chat da plataforma; e o relógio dos outros casos segue com a
// frase de antes.
import { abrirCaso, abrirDetalhes, pedidoDoCaso, historicoDoCaso, responder, tokenFalso, umaLinha } from './comum.mjs';

const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Ana' });
const emMin = (min) => new Date(Date.now() + min * 60_000).toISOString();
const horaDaLoja = (iso) => new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).format(new Date(iso));

/** O caso como a fila o devolve (`mudanca-pelo-app.ts`), montado ao abrir: a rodada inteira passa dos 4 minutos que faltam. */
function casoDaMudanca(o = {}) {
  const em = emMin(-1);
  const ate = emMin(4);
  return {
    id: 'c-mud',
    tipo: 'mudanca',
    canal: 'ifood',
    telefone: null,
    cliente: 'Joana R.',
    mensagem: [
      'O cliente pediu no app do iFood para pôr uma observação no pedido:',
      '"sem picles"',
      `Aceite ou recuse no Gestor de Pedidos do iFood até ${horaDaLoja(ate)}. Sem resposta, o iFood mantém o pedido como estava.`,
      'A cozinha já foi avisada: o recado está no cartão do pedido.',
    ].join('\n'),
    prioridade: 'normal',
    status: 'aberto',
    pedidoId: 'p-1204',
    pedidoNumero: '1204',
    pedidoNaPlataforma: '5501',
    pedidoStatus: 'confirmado',
    responsavelId: null,
    responsavelNome: null,
    pegoEm: null,
    aguardandoDesde: null,
    prazoEm: ate,
    situacao: 'fila',
    detalhe: {
      plataforma: 'ifood',
      naoCala: true,
      chat: { chave: 'ext:ped-ifood-1', pedidoExterno: 'ped-ifood-1', pedidoNumero: '5501', ultimaEm: em },
      mudancaPeloApp: { tipo: 'observacao', pedido: 'sem picles', em, ate, cozinha: 'cozinha' },
    },
    criadoEm: em,
    posicao: 1,
    triagem: {
      nivel: 1,
      nome: 'Imediato',
      base: 3,
      ia: null,
      sinais: [{ codigo: 'prazo_5', nivel: 1, texto: 'Prazo da plataforma com 5 min ou menos' }],
      subiuPelaEspera: 0,
      alvoEm: null,
      manual: null,
      porque: 'Prazo da plataforma com 5 min ou menos',
      historico: [],
    },
    ...o,
  };
}

const PC = { nome: 'PC do servidor', maquina: 'LOJA-01' };
const PONTE = {
  ligada: true,
  pontes: 1,
  canais: { ifood: { responde: PC, reservas: [], lendo: [] }, '99food': { responde: PC, reservas: [], lendo: [] } },
  pausadas: [],
  chat99SemAbrir: 0,
  ultimaMensagemEm: emMin(-1),
  mudos: [],
};

// A conversa como o serviço devolve (`ChatDoCasoService.conversaDaEmpresa`): o pedido do cliente e o que o robô respondeu.
const mensagem = (o) => ({ erro: null, motivo: null, quem: null, enviadoEm: null, roboIa: false, ...o });
const PEDIU = 'Quero adicionar observação do pedido: sem picles';
const ROBO = 'Oi, Joana! Recebemos a sua observação e já avisamos a loja. A resposta chega pelo app do iFood em alguns minutos.';
const conversa = () => [
  mensagem({ id: 'm1', direcao: 'entrada', autor: 'cliente', texto: PEDIU, estado: 'recebida', em: emMin(-1) }),
  mensagem({ id: 'm2', direcao: 'saida', autor: 'robo', texto: ROBO, estado: 'enviada', em: emMin(-0.5), enviadoEm: emMin(-0.4) }),
];

const QUEM_PEGA = 'Quem pega este caso, ou escreve por aqui, fica com a conversa: o robô se cala até o caso ser resolvido.';

const limpo = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    for (const el of document.querySelectorAll('main p, main button, main h4, [role="dialog"] p, [role="dialog"] h4, [role="dialog"] label, [role="dialog"] button')) {
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      const lh = parseFloat(getComputedStyle(el).lineHeight) || 20;
      const dito = (el.textContent || '').trim();
      if (r.width < 60 && r.height > lh * 3.2 && dito.length > 12) achados.push(`esmagado ${el.tagName.toLowerCase()} ${Math.round(r.width)}px: ${dito.slice(0, 24)}`);
      if (r.right > window.innerWidth + 1) achados.push(`fora da janela ${el.tagName.toLowerCase()}: ${dito.slice(0, 24)}`);
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') achados.push(`texto vaza ${el.tagName.toLowerCase()} ${el.scrollWidth}>${el.clientWidth}: ${dito.slice(0, 24)}`);
    }
    return achados;
  });

export default async function roteiroCasoMudancaIfood({ nav, base, ok, foto: arquivoFoto, larguras }) {
  /** Abre a Central com um caso só. `caso` muda o caso; `ponte: null` é a fila sem a situação da ponte. */
  async function abrir(w, h, { caso = {}, ponte = PONTE } = {}) {
    const mandados = [];
    const c = casoDaMudanca(caso);
    const mensagens = conversa();
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), GERENTE);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const p = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
      const comigo = c.responsavelId === 'u1';
      if (/^\/atendimento\/[^/]+\/historico$/.test(p)) return responder(route, historicoDoCaso());
      if (p === '/atendimento/fila')
        return responder(route, {
          casos: [c],
          contagens: { abertos: 1, comPrazo: 1, naFila: comigo ? 0 : 1, comigo: comigo ? 1 : 0, aguardando: 0, resolvidosHoje: 0 },
          eu: 'u1',
          triagem: { alvos: { 2: 5, 3: 15, 4: 30, 5: 'dia' }, subir: true, teto: 2 },
          equipe: null,
          ...(ponte ? { ponte } : {}),
        });
      if (p === '/atendimento/c-mud/pegar') {
        Object.assign(c, { responsavelId: 'u1', responsavelNome: 'Ana', pegoEm: new Date().toISOString(), situacao: 'com_alguem' });
        return responder(route, { ok: true, id: 'c-mud', responsavelId: 'u1' }, 201);
      }
      if (p === '/atendimento/c-mud/pedido')
        return responder(route, pedidoDoCaso({ id: 'p-1204', numero: '5501', canal: 'ifood', situacao: 'confirmado', prontoEm: null, saiuEm: null, entregador: null }));
      if (p === '/atendimento/c-mud/entregador') return responder(route, { entregador: null, appLigado: false, podeAvisar: false, porQueNao: null, motivos: [], avisos: [] });
      if (p === '/atendimento/c-mud/chat') {
        if (req.method() !== 'POST') return responder(route, { disponivel: true, canal: 'ifood', ponte: { ligada: true, responde: true }, mensagens });
        const corpo = JSON.parse(req.postData() || '{}');
        mandados.push(corpo);
        const criadoEm = new Date().toISOString();
        mensagens.push(mensagem({ id: 'm3', direcao: 'saida', autor: 'equipe', quem: 'Ana', texto: corpo.texto, estado: 'pendente', em: criadoEm }));
        return responder(route, { ok: true, id: 'm3', estado: 'pendente', criadoEm }, 201);
      }
      if (p === '/atendimento/conversas-agora') return responder(route, { conversas: [], roboResponde: false });
      return responder(route, {});
    });
    await page.goto(base + '/atendimento');
    await page.waitForSelector('[data-nivel="1"]', { timeout: 30000 });
    await abrirCaso(page, 'c-mud');
    return {
      ctx,
      page,
      erros,
      mandados,
      caso: c,
      chat: page.getByRole('region', { name: /^Chat do iFood com Joana R\./ }),
      // a seção de dentro: sem conversa, ela fica no próprio caso, que também é uma seção
      oQueEle: page.locator('section', { has: page.getByRole('heading', { name: 'O que o cliente precisa' }) }).last(),
      quemPega: page.locator('[data-chat="quem-pega"]'),
    };
  }
  const erroDe = (achados) => (achados.length ? ` (${umaLinha(achados.join(' | '), 400)})` : '');
  const relogio = (c) => `Até ${horaDaLoja(c.prazoEm)} para aceitar ou recusar no Gestor do iFood. Sem resposta, o pedido segue como estava.`;

  for (const w of larguras) {
    const { ctx, page, erros, caso, chat, oQueEle, quemPega } = await abrir(w, 900);
    await chat.getByText(PEDIU, { exact: true }).waitFor({ timeout: 15000 });
    ok((await page.getByText(relogio(caso), { exact: true }).count()) === 1, `${w}px · o relógio com a frase da mudança pelo app`);
    ok((await chat.getByText(ROBO, { exact: true }).count()) === 1, `${w}px · a conversa do pedido dentro do caso, com o que o robô já disse`);
    ok(limpo(await quemPega.innerText()) === QUEM_PEGA, `${w}px · quem fica com a conversa (${umaLinha(await quemPega.innerText())})`);
    let achados = await medir(page);
    ok(achados.length === 0, `${w}px · sem barra para o lado, nada esmagado nem fora da janela${erroDe(achados)}`);
    if (w === 390 || w === 1440) await chat.screenshot({ path: arquivoFoto(`caso-mudanca-chat-${w}.png`) });
    await abrirDetalhes(page);
    const linhas = (await oQueEle.locator('p').innerText()).split('\n').map(limpo);
    ok(JSON.stringify(linhas) === JSON.stringify(caso.mensagem.split('\n')), `${w}px · o que o cliente pediu e se a cozinha sabe, uma linha para cada (${umaLinha(linhas.join('\n'), 400)})`);
    achados = await medir(page);
    ok(achados.length === 0, `${w}px · com a gaveta aberta: sem barra para o lado, nada esmagado nem fora da janela${erroDe(achados)}`);
    if (w === 390 || w === 1440) await page.screenshot({ path: arquivoFoto(`caso-mudanca-${w}.png`) });
    ok(erros.length === 0, `${w}px · nenhum erro de script${erroDe(erros)}`);
    await ctx.close();
  }

  // Responder pelo caso: ele fica com quem respondeu, o texto vai inteiro, e a conversa mostra que está na fila da ponte.
  {
    const { ctx, page, mandados, chat, caso } = await abrir(1280, 900);
    await chat.getByRole('textbox', { name: 'Escrever para Joana R. no chat do iFood' }).fill('Oi! Já pedi para tirar o picles.');
    await chat.getByRole('button', { name: 'Enviar pelo iFood' }).click();
    await page.getByText('Mensagem na fila da ponte: sai pelo iFood.', { exact: true }).first().waitFor({ timeout: 10000 });
    ok(JSON.stringify(mandados) === JSON.stringify([{ texto: 'Oi! Já pedi para tirar o picles.' }]), `responder pelo caso manda só o texto (${umaLinha(JSON.stringify(mandados))})`);
    ok(caso.responsavelId === 'u1', 'e quem respondeu fica com o caso');
    await chat.getByText('Oi! Já pedi para tirar o picles.', { exact: true }).waitFor({ timeout: 10000 });
    ok((await chat.getByText('⏳ na fila da ponte', { exact: true }).count()) === 1, 'e a conversa mostra a mensagem na fila da ponte');
    await ctx.close();
  }
  // Assumido: a conversa já é de alguém — a frase sai, a conversa fica.
  {
    const { ctx, page, chat, quemPega } = await abrir(1280, 900);
    await quemPega.waitFor({ timeout: 15000 });
    await page.getByRole('button', { name: 'Assumir', exact: true }).click();
    const saiu = await quemPega.waitFor({ state: 'detached', timeout: 10000 }).then(() => true, () => false);
    ok(saiu && (await chat.count()) === 1, 'depois de assumido: a frase de quem fica com a conversa sai, e a conversa continua no caso');
    await ctx.close();
  }
  // O caso que a INTEGRAÇÃO abre (aqui, o iFood tirou um item): a conversa aparece nele, e a frase de quem fica com ela só com a chave
  // guardada no caso — sem ela o robô não se cala para quem o pega (o caso de antes do ERR-1974).
  for (const [como, chat, diz] of [
    ['com a chave da conversa', { chave: 'ext:ped-ifood-1', pedidoExterno: 'ped-ifood-1' }, true],
    ['sem a chave, aberto antes da correção', null, false],
  ]) {
    const { ctx, page, chat: bloco, oQueEle, quemPega } = await abrir(1280, 900, {
      caso: {
        mensagem: 'O iFood alterou o pedido.\nSaiu: 1× Batata média.\nSubtotal no iFood agora: R$ 32,00.\nAvise a cozinha e quem embala para não mandar o que saiu. A venda no Regem não muda sozinha.',
        prazoEm: null,
        detalhe: {
          plataforma: 'ifood',
          alteradoIfood: { pedidoExterno: 'ped-ifood-1', tipos: ['DELETE_ITEMS'], tirados: [{ id: 'b', nome: 'Batata média', quantidade: 1, pedido: 1 }], subtotal: 32, incompleto: null },
          ...(chat ? { chat } : {}),
        },
      },
    });
    await bloco.getByText(PEDIU, { exact: true }).waitFor({ timeout: 15000 });
    await abrirDetalhes(page);
    await oQueEle.getByText('O iFood alterou o pedido.').waitFor({ timeout: 15000 });
    ok((await quemPega.count()) === (diz ? 1 : 0), `o caso aberto pela integração, ${como}: ${diz ? 'diz' : 'não diz'} que quem o pega fica com a conversa`);
    await ctx.close();
  }
  // A fila do servidor da loja não traz a situação da ponte: a conversa aparece do mesmo jeito.
  {
    const { ctx, chat } = await abrir(1280, 900, { ponte: null });
    const veio = await chat.getByText(PEDIU, { exact: true }).waitFor({ timeout: 15000 }).then(() => true, () => false);
    ok(veio, 'sem a situação da ponte (a fila do servidor da loja): a conversa aparece no caso');
    await ctx.close();
  }
  // A mudança pedida pelo WhatsApp é outro caso: sem o chat da plataforma, e o relógio com a frase de sempre. Aqui ele não tem o telefone do
  // cliente: sem conversa para abrir, o que ele precisa aparece no próprio caso, sem gaveta.
  {
    const { ctx, page, chat, oQueEle, caso } = await abrir(1280, 900, {
      caso: { canal: 'whatsapp', pedidoNaPlataforma: null, mensagem: 'O cliente quer mudar o endereço do pedido nº 1204.', detalhe: {} },
    });
    await oQueEle.waitFor({ timeout: 15000 });
    ok((await chat.count()) === 0 && (await page.getByRole('region', { name: /^Chat (do iFood|da 99)/ }).count()) === 0, 'a mudança pedida pelo WhatsApp não mostra o chat da plataforma');
    ok(
      (await page.getByText(`Até ${horaDaLoja(caso.prazoEm)} para responder. Passado o prazo, a plataforma decide sozinha.`, { exact: true }).count()) === 1,
      'e o relógio dos outros casos segue com a frase de antes',
    );
    await ctx.close();
  }
}
