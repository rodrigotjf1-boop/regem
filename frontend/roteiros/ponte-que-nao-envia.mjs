// Roteiro de tela da PONTE DO CHAT QUE PAROU DE ENVIAR (ERR-1942) e do ENTREGADOR SEM O APP ABERTO (ERR-1943), na Central de
// Atendimento. A API simulada. Confere, em cada largura:
//  • a faixa do canal que lê o cliente e não envia nada — uma por canal, numa linha: desde quando e por onde responder. "O que fazer" abre
//    o resto: o que acontece com a conversa sem resposta e, na 99, a janela que ficou aberta na frente do chat e como fechá-la no PC da ponte;
//  • a gaveta do entregador com o aviso de que o app dele não dá sinal, antes do "Enviar ao entregador";
//  • nenhuma barra para o lado, nada esmagado nem fora da janela, com as duas faixas fechadas e abertas e com a gaveta aberta.
//  • a página do iFood que não abriu no PC da ponte (ERR-2103): a faixa diz que não é o login e o que fazer.
// Numa largura só: o canal sem PC respondendo fica só com a faixa "sem sinal" (a causa é essa); o servidor antigo, sem a lista,
// não mostra nada; a janela da 99 sem o nome dela; o app do entregador aberto não mostra o aviso; e o que a tela diz depois de
// avisar, com o app aberto e com ele fechado.
import { abrirCaso, pedidoDoCaso, historicoDoCaso, responder, tokenFalso, umaLinha } from './comum.mjs';

const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Ana' });
const agora = Date.now();
const em = (min) => new Date(agora + min * 60_000).toISOString();

const CASO = {
  id: 'c-chat',
  tipo: 'chat',
  canal: 'ifood',
  telefone: null,
  cliente: 'Joana R.',
  mensagem: 'O cliente perguntou pelo pedido e a resposta do Regem não saiu pelo chat do iFood. Responda pelo Gestor de Pedidos do iFood.',
  prioridade: 'normal',
  status: 'aberto',
  pedidoId: 'p-1204',
  pedidoNumero: '1204',
  pedidoNaPlataforma: '5501',
  pedidoStatus: 'despachado',
  responsavelId: null,
  responsavelNome: null,
  pegoEm: null,
  aguardandoDesde: null,
  prazoEm: null,
  situacao: 'fila',
  detalhe: null,
  criadoEm: em(-6),
  posicao: 1,
  triagem: { nivel: 2, nome: 'Muito urgente', base: 2, ia: null, sinais: [], subiuPelaEspera: 0, alvoEm: em(4), manual: null, porque: '', historico: [] },
};
const FILA = {
  casos: [CASO],
  contagens: { abertos: 1, comPrazo: 0, naFila: 1, comigo: 0, aguardando: 0, resolvidosHoje: 0 },
  eu: 'u1',
  triagem: { alvos: { 2: 5, 3: 15, 4: 30, 5: 'dia' }, subir: true, teto: 2 },
  equipe: null,
};
const PC = { nome: 'PC do servidor', maquina: 'LOJA-01' };
const PONTE = {
  ligada: true,
  pontes: 1,
  canais: { ifood: { responde: PC, reservas: [], lendo: [] }, '99food': { responde: PC, reservas: [], lendo: [] } },
  pausadas: [],
  chat99SemAbrir: 0,
  ultimaMensagemEm: em(-4),
};
// O "há 12 min" da faixa conta do instante em que a página abre (a rodada inteira passa de dois minutos); o meio minuto é a folga.
const desdeHa = (min) => new Date(Date.now() - (min + 0.5) * 60_000).toISOString();
const mudoIfood = () => ({ canal: 'ifood', desde: desdeHa(95), caixa: null });
const mudo99 = (caixa = 'Avisos importantes da 99') => ({ canal: '99food', desde: desdeHa(12), caixa });
const ENTREGADOR = {
  entregador: { id: 'e1', nome: 'Caio Prado' },
  appLigado: false,
  podeAvisar: true,
  porQueNao: null,
  motivos: [
    { valor: 'cade', rotulo: 'O cliente pergunta pelo pedido' },
    { valor: 'outro', rotulo: 'Outro recado' },
  ],
  avisos: [],
};

// A conversa do caso como o serviço devolve (`ChatDoCasoService.conversaDaEmpresa`): a pergunta do cliente e a resposta que não saiu.
const mensagem = (o) => ({ erro: null, motivo: null, quem: null, enviadoEm: null, roboIa: false, ...o });
const CONVERSA = {
  disponivel: true,
  canal: 'ifood',
  ponte: { ligada: true, responde: true },
  mensagens: [
    mensagem({ id: 'm1', direcao: 'entrada', autor: 'cliente', texto: 'Oi, cadê o meu pedido?', estado: 'recebida', em: em(-8) }),
    mensagem({ id: 'm2', direcao: 'saida', autor: 'robo', texto: 'Ele já saiu para a entrega.', estado: 'falhou', erro: 'o resumo do pedido não abriu', em: em(-7), roboIa: true }),
  ],
};

const NO_PC = 'no PC da ponte: ícone da ponte perto do relógio › Abrir a 99 (conta principal), e feche a janela que ficou aberta';
/** `linha` fica à vista; `detalhe`, a um toque em "O que fazer". */
const FRASE = {
  ifood: {
    linha: '⚠️ O chat do iFood não está enviando há 1 h. Responda pelo Gestor de Pedidos do iFood.',
    detalhe: 'O que o Regem escreve não chega ao cliente. As conversas sem resposta entram nesta fila.',
  },
  '99food': {
    linha: '⚠️ O chat da 99 não está enviando há 12 min. Responda pelo portal da 99.',
    detalhe: `O que o Regem escreve não chega ao cliente. As conversas sem resposta entram nesta fila. Há uma janela da 99 aberta na frente do chat ("Avisos importantes da 99"). Para voltar, ${NO_PC}.`,
  },
};
const REABRIR = 'ícone da ponte perto do relógio › Sair da ponte, e abra de novo o Regem Ponte do chat pelo atalho da Área de trabalho';
const ESPERA = 'O que o Regem manda no chat (saiu para entrega, entregador chegando) espera a ponte voltar; o que passar de 30 min não sai mais.';
/** A faixa do canal que nenhum PC responde. Aqui, com a 99 respondendo por outro PC. */
const semPc = (o = {}) => ({ canais: { ifood: { responde: null, reservas: [], lendo: [], ...o }, '99food': PONTE.canais['99food'] }, mudos: [] });
const FRASE_SEM_PC = {
  naoAbriu: {
    linha: '⚠️ A página do iFood não abriu. O que o Regem manda no chat espera a ponte voltar.',
    detalhe: `${ESPERA} A página do iFood não abriu no PC da ponte. Não é o login: a ponte tenta de novo sozinha. Se demorar, feche e abra o programa: ${REABRIR}. · 99 pela ponte do PC do servidor`,
  },
  semSinal: {
    linha: '⚠️ Ponte do chat sem sinal no iFood. O que o Regem manda no chat espera a ponte voltar.',
    detalhe: `${ESPERA} No PC da ponte, abra o programa Regem · Ponte do chat e entre no iFood. Janela em branco não é falta de login: ${REABRIR}. · 99 pela ponte do PC do servidor`,
  },
};
const APP_FECHADO = '⚠️ O app dele não dá sinal há mais de 10 minutos: ele pode não ver o aviso. Se for urgente, ligue para ele.';

const limpo = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const oQueFazer = (faixa) => faixa.getByRole('button', { name: 'O que fazer', exact: true });
/** A linha à vista e, depois do toque em "O que fazer", o detalhe — que nasce escondido. */
async function lerFaixa(faixa) {
  const detalhe = faixa.locator('p').nth(1);
  const linha = limpo(await faixa.locator('p').first().innerText());
  const nasceFechado = !(await detalhe.isVisible());
  await oQueFazer(faixa).click();
  await detalhe.waitFor({ timeout: 5000 });
  return { linha, nasceFechado, detalhe: limpo(await detalhe.innerText()) };
}
const mesmaFaixa = (dito, frase) => dito.nasceFechado && dito.linha === frase.linha && dito.detalhe === frase.detalhe;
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

export default async function roteiroPonteQueNaoEnvia({ nav, base, ok, foto: arquivoFoto, larguras }) {
  /** Abre a Central. `o.ponte` muda a situação da ponte; `o.entregador`, a do entregador do pedido. */
  async function abrir(w, h, o = {}) {
    const avisos = [];
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), GERENTE);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    const ponte = { ...PONTE, ...(o.ponte ?? { mudos: [mudoIfood(), mudo99()] }) };
    const entregador = { ...ENTREGADOR, ...(o.entregador ?? {}) };
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const p = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
      if (/^\/atendimento\/[^/]+\/historico$/.test(p)) return responder(route, historicoDoCaso());
      if (p === '/atendimento/fila') return responder(route, { ...FILA, ponte });
      if (p === '/atendimento/c-chat/entregador') {
        if (req.method() !== 'POST') return responder(route, entregador);
        avisos.push(JSON.parse(req.postData() || '{}'));
        return responder(route, { ok: true, appLigado: entregador.appLigado });
      }
      if (p === '/atendimento/c-chat/chat') return responder(route, CONVERSA);
      if (p === '/atendimento/c-chat/pedido') return responder(route, pedidoDoCaso({ id: 'p-1204', numero: '5501', canal: 'ifood' }));
      if (p === '/atendimento/conversas-agora') return responder(route, { conversas: [], roboResponde: false });
      return responder(route, {});
    });
    await page.goto(base + '/atendimento');
    await page.waitForSelector('[data-nivel="2"]', { timeout: 30000 });
    return { ctx, page, erros, avisos, mudo: (canal) => page.locator(`[data-ponte="mudo-${canal}"]`), appFechado: page.locator('[data-entregador="app-fechado"]') };
  }
  /** O caso e, nele, a conversa com o entregador do pedido (a faixa só a mostra com o pedido na rua). */
  const abrirOEntregador = async (page) => {
    await abrirCaso(page, 'c-chat');
    await page.locator('[data-contexto="entregador"]').click();
    const gaveta = page.getByRole('dialog', { name: 'Conversa com o entregador', exact: true });
    await gaveta.waitFor({ timeout: 15000 });
    return gaveta;
  };
  const erroDe = (achados) => (achados.length ? ` (${umaLinha(achados.join(' | '), 400)})` : '');

  for (const w of larguras) {
    const { ctx, page, erros, mudo, appFechado } = await abrir(w, 900);
    await mudo('ifood').waitFor({ timeout: 15000 });
    let achados = await medir(page);
    ok(achados.length === 0, `${w}px · com as duas faixas: sem barra para o lado, nada esmagado nem fora da janela${erroDe(achados)}`);
    if (w === 390 || w === 1440) await page.screenshot({ path: arquivoFoto(`ponte-nao-envia-${w}.png`) });
    for (const canal of ['ifood', '99food']) {
      const dito = await lerFaixa(mudo(canal));
      ok(mesmaFaixa(dito, FRASE[canal]), `${w}px · a faixa do ${canal} que não envia: a linha à vista e, em "O que fazer", o resto (${umaLinha(`${dito.linha} | ${dito.nasceFechado ? '' : 'JÁ ABERTO '}${dito.detalhe}`, 460)})`);
      ok((await mudo(canal).getAttribute('role')) === 'alert', `${w}px · a do ${canal} é um alerta para o leitor de tela`);
    }
    achados = await medir(page);
    ok(achados.length === 0, `${w}px · com as duas abertas: sem barra para o lado, nada esmagado nem fora da janela${erroDe(achados)}`);
    if (w === 390 || w === 1440) await page.screenshot({ path: arquivoFoto(`ponte-nao-envia-aberta-${w}.png`) });
    for (const canal of ['ifood', '99food']) await oQueFazer(mudo(canal)).click();
    ok(!(await mudo('ifood').locator('p').nth(1).isVisible()) && !(await mudo('99food').locator('p').nth(1).isVisible()), `${w}px · e o mesmo botão fecha o detalhe`);

    // A conversa com o entregador, na gaveta dela: o aviso do app vem antes do botão de enviar.
    const gaveta = await abrirOEntregador(page);
    await appFechado.waitFor({ timeout: 15000 });
    ok(limpo(await appFechado.innerText()) === APP_FECHADO, `${w}px · o app do entregador sem sinal, na conversa com ele (${umaLinha(await appFechado.innerText())})`);
    ok((await gaveta.getByRole('button', { name: 'Enviar ao entregador' }).count()) === 1, `${w}px · e o "Enviar ao entregador" segue ali: o recado fica gravado no app`);
    achados = await medir(page);
    ok(achados.length === 0, `${w}px · com a gaveta aberta: sem barra para o lado, nada esmagado nem fora da janela${erroDe(achados)}`);
    if (w === 390 || w === 1440) await gaveta.screenshot({ path: arquivoFoto(`entregador-sem-app-${w}.png`) });
    ok(erros.length === 0, `${w}px · nenhum erro de script${erroDe(erros)}`);
    await ctx.close();
  }

  // O iFood sem PC respondendo: a página que não abriu e, no lugar dela, a falta de sinal ou de login (os dois textos inteiros).
  for (const w of larguras) {
    for (const [qual, ponte] of [['naoAbriu', semPc({ naoAbriu: true })], ['semSinal', semPc()]]) {
      const { ctx, page, erros } = await abrir(w, 900, { ponte });
      const faixa = page.locator('[data-ponte="sem-sinal"]');
      await faixa.waitFor({ timeout: 15000 });
      let achados = await medir(page);
      ok(achados.length === 0, `${w}px · ${qual}: sem barra para o lado, nada esmagado nem fora da janela${erroDe(achados)}`);
      const dito = await lerFaixa(faixa);
      ok(mesmaFaixa(dito, FRASE_SEM_PC[qual]), `${w}px · a faixa do iFood sem PC (${qual}): a linha à vista e, em "O que fazer", o resto (${umaLinha(`${dito.linha} | ${dito.nasceFechado ? '' : 'JÁ ABERTO '}${dito.detalhe}`, 560)})`);
      achados = await medir(page);
      ok(achados.length === 0, `${w}px · ${qual}, com o que fazer aberto: sem barra para o lado, nada esmagado nem fora da janela${erroDe(achados)}`);
      if (w === 390 || w === 1440) await faixa.screenshot({ path: arquivoFoto(`ponte-sem-pc-${qual}-${w}.png`) });
      ok(erros.length === 0, `${w}px · ${qual}: nenhum erro de script${erroDe(erros)}`);
      await ctx.close();
    }
  }
  // O canal sem PC respondendo: a causa é essa, e a faixa dele já diz o que fazer — a de "não está enviando" fica só com o outro.
  {
    const { ctx, page, mudo } = await abrir(1280, 900, {
      ponte: { canais: { ifood: { responde: null, reservas: [], lendo: [] }, '99food': PONTE.canais['99food'] }, mudos: [mudoIfood(), mudo99()] },
    });
    await page.locator('[data-ponte="sem-sinal"]').waitFor({ timeout: 15000 });
    ok((await mudo('ifood').count()) === 0 && (await mudo('99food').count()) === 1, 'sem PC respondendo no iFood: só a faixa "sem sinal" dele, e a da 99 que não envia');
    await ctx.close();
  }
  // O servidor antigo não manda a lista: a ponte ligada, sem nenhuma faixa vermelha. Por onde o chat passa fica no "Mais" da tela.
  {
    const { ctx, page } = await abrir(1280, 900, { ponte: {} });
    await page.click('#bt-mais-atendimento');
    await page.locator('[data-ponte="ligada"]').waitFor({ timeout: 15000 });
    ok((await page.locator('[data-ponte="ligada"]').innerText()).includes('Por onde o chat passa') && (await page.locator('[data-ponte^="mudo-"]').count()) === 0, 'sem a lista (servidor antigo): nenhuma faixa, só o "Por onde o chat passa" no Mais');
    await ctx.close();
  }
  // A janela da 99 sem o nome dela: a frase sem os parênteses.
  {
    const { ctx, mudo } = await abrir(1280, 900, { ponte: { mudos: [mudo99('')] } });
    await mudo('99food').waitFor({ timeout: 15000 });
    const { detalhe } = await lerFaixa(mudo('99food'));
    ok(detalhe.endsWith(`Há uma janela da 99 aberta na frente do chat. Para voltar, ${NO_PC}.`), `a janela sem nome: a frase sem os parênteses (${umaLinha(detalhe, 400)})`);
    await ctx.close();
  }
  // Avisar o entregador: com o app aberto, "enviado"; fechado, a tela pede para ligar. O corpo é o mesmo nos dois.
  for (const appLigado of [true, false]) {
    const { ctx, page, avisos, appFechado } = await abrir(1280, 900, { entregador: { appLigado } });
    const gaveta = await abrirOEntregador(page);
    const enviar = gaveta.getByRole('button', { name: 'Enviar ao entregador' });
    await enviar.waitFor({ timeout: 15000 });
    ok((await appFechado.count()) === (appLigado ? 0 : 1), `app do entregador ${appLigado ? 'aberto: nenhum aviso' : 'fechado: o aviso'} na conversa com ele`);
    await page.selectOption('#aviso-motivo-c-chat', 'cade');
    await enviar.click();
    const frase = appLigado ? 'Aviso enviado ao app do entregador.' : 'O aviso ficou no app do entregador, mas o app dele não está aberto. Ligue para ele.';
    const disse = await page
      .getByText(frase, { exact: true })
      .first()
      .waitFor({ timeout: 10000 })
      .then(() => true, () => false);
    ok(disse && avisos.length === 1 && avisos[0].motivo === 'cade', `app ${appLigado ? 'aberto' : 'fechado'}: depois de avisar, a tela diz "${frase}"`);
    await ctx.close();
  }
}
