// Roteiro de tela da CONVERSA DO PEDIDO (/atendimento?pedido=…, 31/12/2026): o botão do pedido do iFood e da 99 no Painel do Delivery abre o
// Atendimento na conversa dele. A API simulada. Confere, em cada largura, a gaveta com as mensagens do pedido, sem barra para o lado nem
// texto fora. Numa largura só: "Assumir a conversa" manda o canal e a chave e abre o caso; com caso aberto, a tela vai direto a ele, sem
// gaveta; o caso que ainda não chegou à fila da loja abre o chat na própria gaveta, e "Ver o caso inteiro" leva o texto começado
// (ERR-2196); o pedido em que ninguém escreveu ("Escrever ao cliente"); a ponte desligada, o pedido antigo e nenhum PC com a ponte, cada um com
// o seu aviso; a leitura que falha e o "Tentar de novo"; a Execução, que lê e não assume; e fechar tira o pedido do endereço.
import { comALojaEscolhida, historicoDoCaso, pedidoDoCaso, responder, tokenFalso, umaLinha } from './comum.mjs';

const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Ana', perm: { pedidos: true, delivery: true } });
const EXECUCAO = tokenFalso({ cat: 'execucao', perfil: 'execucao', nome: 'Léo', perm: { pedidos: true, delivery: true } });
const PEDIDO = '7d1f5a70-3c0e-4c58-9a51-0a5b7f1f0001';
const ha = (min) => new Date(Date.now() - min * 60_000).toISOString();

const mensagem = (o) => ({ erro: null, motivo: null, quem: null, enviadoEm: null, roboIa: false, ...o });
const FALOU = 'Boa noite! O entregador pode deixar na portaria do bloco B? O interfone do apartamento 1102 não está funcionando.';
const RESPONDEU = 'Oi, Mariana! Já deixei o recado para a entrega.';
const mensagens = () => [
  mensagem({ id: 'm1', direcao: 'entrada', autor: 'cliente', texto: FALOU, estado: 'recebida', em: ha(80) }),
  mensagem({ id: 'm2', direcao: 'saida', autor: 'robo', texto: RESPONDEU, estado: 'enviada', em: ha(79), enviadoEm: ha(79) }),
];
/** Como `ChatDoCasoService.conversaDoPedidoDaEmpresa` devolve. */
const resposta = (o = {}, daConversa = {}) => ({
  disponivel: true,
  casoId: null,
  ponte: { ligada: true, responde: true },
  aberta: true,
  conversa: {
    canal: 'ifood',
    chave: 'ext:ped-ifood-9',
    ultima: ha(79),
    cliente: 'Mariana Albuquerque de Souza Prado',
    pedidoId: PEDIDO,
    pedidoNumero: '4821',
    pedidoStatus: 'despachado',
    mensagens: mensagens(),
    comRobo: true,
    ...daConversa,
  },
  ...o,
});
const casoDoPedido = (o = {}) => ({
  id: 'c-ped',
  tipo: 'chat',
  canal: 'ifood',
  telefone: null,
  cliente: 'Mariana Albuquerque de Souza Prado',
  mensagem: FALOU,
  prioridade: 'normal',
  status: 'aberto',
  pedidoId: PEDIDO,
  pedidoNumero: '281',
  pedidoNaPlataforma: '4821',
  pedidoStatus: 'despachado',
  responsavelId: 'u1',
  responsavelNome: 'Ana',
  pegoEm: ha(0),
  aguardandoDesde: null,
  prazoEm: null,
  situacao: 'com_alguem',
  detalhe: { assumida: true, chat: { chave: 'ext:ped-ifood-9', pedidoExterno: 'ped-ifood-9', pedidoNumero: '4821', ultimaEm: ha(79) } },
  criadoEm: ha(0),
  posicao: 2,
  ...o,
});
/** Outro caso da fila, mais urgente: a tela não pode abrir este no lugar do pedido. */
const OUTRO = casoDoPedido({ id: 'c-outro', cliente: 'Paulo Tavares', pedidoId: 'p-outro', pedidoNaPlataforma: '4700', mensagem: 'Cadê o meu pedido?', posicao: 1, detalhe: { chat: { chave: 'ext:outro' } } });

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('[role="dialog"], [role="dialog"] *')) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      const dito = (el.textContent || '').trim().slice(0, 24);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) achados.push(`rola ${el.tagName.toLowerCase()} ${el.scrollWidth}>${el.clientWidth}`);
      if (r.right > window.innerWidth + 1) achados.push(`fora da janela ${el.tagName.toLowerCase()}: ${dito}`);
      if (cs.display !== 'inline' && el.children.length === 0 && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 1) achados.push(`texto vaza ${el.tagName.toLowerCase()}: ${dito}`);
    }
    return achados;
  });

export default async function roteiroConversaDoPedido({ nav, base, ok, foto, larguras }) {
  async function abrir(w, { token = GERENTE, corpo = resposta(), casos = [OUTRO], falhar = 0, demora = false } = {}) {
    const fila = [...casos];
    const assumidos = [];
    const lidas = [];
    const conta = { falhar };
    const enviados = [];
    /** O caso nasceu na nuvem e ainda não está na fila da loja: chega quando o roteiro manda. */
    const chegar = () => fila.push(casoDoPedido());
    const ctx = await nav.newContext({ viewport: { width: w, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx);
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const p = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p === '/atendimento/fila')
        return responder(route, {
          casos: fila,
          contagens: { abertos: fila.length, comPrazo: 0, naFila: 0, comigo: fila.length, aguardando: 0, resolvidosHoje: 0 },
          eu: 'u1',
          equipe: null,
        });
      if (p === `/atendimento/conversa-do-pedido/${PEDIDO}`) {
        lidas.push(p);
        if (conta.falhar-- > 0) return responder(route, { message: 'A nuvem não respondeu agora. Tente de novo em instantes.' }, 502);
        return responder(route, corpo);
      }
      if (p === '/atendimento/conversas-agora/assumir') {
        assumidos.push(JSON.parse(req.postData() || '{}'));
        if (!demora) chegar();
        return responder(route, { ok: true, id: 'c-ped' }, 201);
      }
      if (p === '/atendimento/conversas-agora') return responder(route, { conversas: [], roboResponde: true, whatsapp: null, instagram: null, messenger: null });
      if (p === '/atendimento/c-ped/chat' && req.method() === 'POST') {
        enviados.push(JSON.parse(req.postData() || '{}'));
        return responder(route, { ok: true }, 201);
      }
      if (/^\/atendimento\/c-\w+\/chat$/.test(p)) return responder(route, { disponivel: true, canal: 'ifood', ponte: { ligada: true, responde: true }, mensagens: mensagens() });
      if (/^\/atendimento\/c-\w+\/pedido$/.test(p)) return responder(route, { pedido: pedidoDoCaso() });
      if (/^\/atendimento\/c-\w+\/historico$/.test(p)) return responder(route, historicoDoCaso());
      if (/^\/atendimento\/c-\w+\/entregador$/.test(p)) return responder(route, { entregador: null, appLigado: false, podeAvisar: false, porQueNao: null, motivos: [], avisos: [] });
      return responder(route, {});
    });
    await page.goto(`${base}/atendimento?pedido=${PEDIDO}`);
    const gaveta = page.locator('[role="dialog"]', { has: page.locator('[data-conversa-do-pedido-aberta]') });
    return { ctx, page, erros, gaveta, assumidos, lidas, enviados, chegar };
  }
  const chegou = (l, prazo = 15000) => l.first().waitFor({ timeout: prazo }).then(() => true, () => false);

  for (const w of larguras) {
    const { ctx, page, erros, gaveta } = await abrir(w);
    const veio = await chegou(gaveta.getByText(FALOU, { exact: true }));
    ok(veio, `${w}: a conversa do pedido abre, com o que o cliente escreveu`);
    ok((await gaveta.getByText(RESPONDEU, { exact: true }).count()) === 1, `${w}: e o que o robô respondeu`);
    ok((await gaveta.getByRole('button', { name: 'Assumir a conversa' }).count()) === 1, `${w}: com o "Assumir a conversa"`);
    const achados = await medir(page);
    ok(achados.length === 0, `${w}: sem barra para o lado nem texto fora (${umaLinha(achados.join(' | '), 300)})`);
    if (w === 375 || w === 1280) await page.screenshot({ path: foto(`conversa-do-pedido-${w}.png`) });
    ok(erros.length === 0, `${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // Assumir: manda o canal e a chave da conversa, a gaveta fecha e o caso do pedido abre — não o primeiro da fila.
  for (const w of [375, 1280]) {
    const { ctx, page, gaveta, assumidos } = await abrir(w);
    await gaveta.getByRole('button', { name: 'Assumir a conversa' }).click();
    const abriu = await chegou(page.getByRole('textbox', { name: /Escrever para Mariana .* no chat do iFood/ }));
    ok(abriu, `${w}: assumida, o caso do pedido abre pronto para responder`);
    ok(JSON.stringify(assumidos) === JSON.stringify([{ canal: 'ifood', chave: 'ext:ped-ifood-9' }]), `${w}: assumir manda o canal e a chave (${JSON.stringify(assumidos)})`);
    ok((await page.locator('[data-conversa-do-pedido-aberta]').count()) === 0, `${w}: e a gaveta da conversa sai`);
    ok(new URL(page.url()).search === '', `${w}: o pedido sai do endereço (${page.url()})`);
    await ctx.close();
  }

  // Com caso aberto, direto a ele.
  for (const w of [375, 1280]) {
    const { ctx, page, assumidos } = await abrir(w, { corpo: resposta({ casoId: 'c-ped', conversa: null }), casos: [OUTRO, casoDoPedido()] });
    ok(await chegou(page.getByRole('textbox', { name: /Escrever para Mariana .* no chat do iFood/ })), `${w}: com caso aberto do pedido, a tela vai direto a ele`);
    ok((await page.locator('[data-conversa-do-pedido-aberta]').count()) === 0 && assumidos.length === 0, `${w}: sem a gaveta e sem assumir nada`);
    await ctx.close();
  }

  // O caso nasce na nuvem e só entra na fila da loja na volta seguinte do sincronismo: até lá, escreve-se na própria gaveta (ERR-2196).
  for (const w of [320, 375, 768, 1280]) {
    const direto = w === 375 || w === 1280; // o caso já aberto na nuvem; nas outras larguras, o que nasce do "Assumir"
    const corpo = direto ? resposta({ casoId: 'c-ped' }, { mensagens: [], ultima: null, comRobo: false }) : resposta();
    const { ctx, page, erros, gaveta, enviados, chegar } = await abrir(w, { corpo, demora: true });
    if (!direto) await gaveta.getByRole('button', { name: 'Assumir a conversa' }).click();
    const janela = page.locator('[role="dialog"]', { has: page.locator('[data-chat-do-pedido="ifood"]') });
    const campo = janela.getByRole('textbox', { name: /Escrever para Mariana .* no chat do iFood/ });
    ok(await chegou(campo), `${w}: o caso ainda não está na fila, e o chat do pedido abre assim mesmo`);
    ok(await chegou(janela.getByText(FALOU, { exact: true })), `${w}: com o que o cliente escreveu`);
    ok((await janela.getByText(/O caso ainda está chegando à fila/).count()) === 1, `${w}: e o aviso de que o caso está chegando`);
    const achados = await medir(page);
    ok(achados.length === 0, `${w}: sem barra para o lado nem texto fora no chat (${umaLinha(achados.join(' | '), 300)})`);
    if (w === 375 || w === 1280) await page.screenshot({ path: foto(`conversa-do-pedido-chegando-${w}.png`) });
    await campo.fill('Oi, Mariana! O entregador já está no seu bloco.');
    await janela.getByRole('button', { name: 'Enviar pelo iFood' }).click();
    const limpou = await page.waitForFunction(() => document.querySelector('[data-chat-do-pedido] textarea')?.value === '', null, { timeout: 8000 }).then(() => true, () => false);
    ok(limpou && enviados.length === 1 && enviados[0].texto.startsWith('Oi, Mariana!'), `${w}: a mensagem sai dali (${enviados.length})`);
    await campo.fill('Ele deixou na portaria');
    chegar();
    const ver = janela.getByRole('button', { name: 'Ver o caso inteiro' });
    ok(await chegou(ver, 25000), `${w}: quando o caso chega à fila, aparece "Ver o caso inteiro"`);
    await ver.click();
    const noCaso = page.getByRole('textbox', { name: /Escrever para Mariana .* no chat do iFood/ });
    ok(await chegou(noCaso), `${w}: que abre o caso do pedido`);
    ok((await noCaso.inputValue()) === 'Ele deixou na portaria', `${w}: com o texto que a pessoa tinha começado`);
    ok(new URL(page.url()).search === '' && erros.length === 0, `${w}: sem o pedido no endereço e sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // Ninguém escreveu ainda: quem começa é a loja.
  {
    const { ctx, gaveta, page, assumidos } = await abrir(1280, { corpo: resposta({}, { mensagens: [], ultima: null }) });
    ok(await chegou(gaveta.getByText('Ninguém escreveu no chat deste pedido ainda.')), 'sem mensagem: a tela diz que ninguém escreveu ainda');
    await gaveta.getByRole('button', { name: 'Escrever ao cliente' }).click();
    ok(await chegou(page.getByRole('textbox', { name: /Escrever para Mariana .* no chat do iFood/ })), 'e "Escrever ao cliente" abre o caso com quem tocou');
    ok(assumidos.length === 1 && assumidos[0].chave === 'ext:ped-ifood-9', 'com a chave do pedido');
    await ctx.close();
  }

  // Não dá para falar por aqui: o motivo e o lugar certo, com a conversa para ler.
  for (const [quando, corpo, frase] of [
    ['a ponte desligada', resposta({ ponte: { ligada: false, responde: false } }), 'A ponte do chat está desligada. Para falar com o cliente, use o Gestor de Pedidos do iFood.'],
    ['o pedido da 99 de mais de um dia', resposta({ aberta: false }, { canal: '99food' }), 'Este pedido tem mais de um dia. Para falar com o cliente, use o portal da 99.'],
  ]) {
    const { ctx, gaveta } = await abrir(375, { corpo });
    ok(await chegou(gaveta.getByText(frase, { exact: true })), `${quando}: diz por que e onde falar`);
    ok((await gaveta.getByText(FALOU, { exact: true }).count()) === 1, `${quando}: a conversa continua para ler`);
    ok((await gaveta.getByRole('button', { name: /Assumir a conversa|Escrever ao cliente/ }).count()) === 0, `${quando}: sem o botão de assumir`);
    ok((await gaveta.getByText('é a gerência ou a supervisão').count()) === 0, `${quando}: e sem mandar chamar a gerência, que é quem está na tela`);
    await ctx.close();
  }
  {
    const { ctx, gaveta } = await abrir(375, { corpo: resposta({ ponte: { ligada: true, responde: false } }) });
    ok(await chegou(gaveta.getByText(/Nenhum PC da loja está com a ponte do iFood agora\./)), 'nenhum PC com a ponte: a tela avisa que a mensagem espera');
    ok((await gaveta.getByRole('button', { name: 'Assumir a conversa' }).count()) === 1, 'e continua dando para assumir');
    await ctx.close();
  }

  // A leitura que falha não vira "sem conversa": o motivo e o "Tentar de novo".
  {
    const { ctx, gaveta, page, lidas } = await abrir(375, { falhar: 1 });
    ok(await chegou(page.getByText('A nuvem não respondeu agora. Tente de novo em instantes.')), 'a leitura que falha diz o motivo');
    await gaveta.getByRole('button', { name: 'Tentar de novo' }).click();
    ok(await chegou(gaveta.getByText(FALOU, { exact: true })), 'e "Tentar de novo" traz a conversa');
    ok(lidas.length === 2, `com uma leitura por toque (${lidas.length})`);
    await gaveta.getByRole('button', { name: 'Fechar' }).first().click();
    const saiu = await gaveta.waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false);
    ok(saiu && new URL(page.url()).search === '', 'fechar tira a gaveta e o pedido do endereço: recarregar não reabre');
    await ctx.close();
  }

  // A Execução lê a conversa; quem responde no chat da plataforma é a gestão.
  {
    const { ctx, gaveta } = await abrir(375, { token: EXECUCAO });
    ok(await chegou(gaveta.getByText(FALOU, { exact: true })), 'a Execução lê a conversa do pedido');
    ok((await gaveta.getByRole('button', { name: 'Assumir a conversa' }).count()) === 0, 'e não vê o "Assumir a conversa"');
    ok((await gaveta.getByText('Quem responde no chat é a gerência ou a supervisão.').count()) === 1, 'com quem chamar');
    await ctx.close();
  }
}
