// Roteiro de tela — a MANUTENÇÃO PREVENTIVA (fase M1, mig 627 — `mockups/regem-manutencao-preventiva.html`): Tarefas › Manutenção com os
// Pedidos, a Agenda e os Aparelhos, Configurações › Manutenção e o bloco da manutenção em Tarefas.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `manutencao-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela
// `manutencao-roteiro-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). Nomes e números são inventados.
// Só a gravação dos ajustes é refeita aqui, por cima do que foi gravado, e a primeira parte prova que ela dá os mesmos valores.
//
//  • Em cada largura, com CADA peça ABERTA: a agenda e os aparelhos das duas lojas, as gavetas, os formulários e os diálogos, o que saiu da
//    agenda e o que saiu de uso, a primeira vez, a leitura que falhou, Tarefas, os ajustes e os pedidos — sem barra para o lado, nada fora
//    da janela, nenhum texto vazando nem esmagado, com o valor de um milhão; o Esc fecha só o painel de cima.
//  • A virada da tabela para os cartões, de 1 em 1 px (ERR-2031).
//  • Numa largura: o corpo de cada envio, campo a campo (V100, V158); a resposta que se perdeu, repetida com o mesmo id (V149); quem chegou
//    depois (V141); só a leitura mais nova (V64); a releitura que falhou e a que foi recusada (V37); para onde vai o foco quando o botão some;
//    quem pode o quê; e quem só usa os pedidos não pede nada da agenda.
import { readFileSync } from 'node:fs';
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { comOFoco, corpoDo, fotoDoVisor, provas, segurar } from './cozinha.mjs';
import { formaDaLista } from './listas-largas.mjs';
import { ate, avisou, botao, chega, conferencias, dormir, focoEm, painel, relogioEm, semAvisos, sumiu } from './medidas.mjs';

const R = JSON.parse(readFileSync(new URL('./manutencao-respostas.json', import.meta.url), 'utf8'));
const daTela = (tela, nome) => R[`${tela} · ${nome}`];
/** O relógio do navegador fica no dia das respostas: quinta, 28/01/2027, às 10:40. */
const HOJE = R['servico · gordura'].feito.max;
const AGORA = Date.parse(`${HOJE}T10:40:00-03:00`);
const LARGURAS_DA_FOTO = [320, 375, 1440];
const alturaDe = (w) => (w < 700 ? 820 : 900);
const EXATO = { exact: true };

const [CENTRO, NORTE] = R['agenda · das duas lojas'].lojas;
const [GORDURA, DUTO] = ['gordura', 'duto'].map((x) => daTela('servico', x).id);
const FORNO = R['aparelho · forno'].id;
const RECIBO = 'https://arquivos.exemplo/midia/recibo.jpg';
const SEM_RESPOSTA = 'Sem conexão com o servidor. Não deu para confirmar: tente de novo, e nada entra duas vezes.';
const TOPO = 'manutencao-topo';

const VE_E_MUDA = { ver: true, editar: true };
const PERM = { meu_dia: VE_E_MUDA, manutencao: VE_E_MUDA };
/** Quem entra: a presidente vê as lojas todas; a gerente e a equipe, só a delas. */
const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Ana Prado', perm: PERM },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: CENTRO.id, perm: PERM },
  equipe: { cat: 'execucao', perfil: 'execucao', nome: 'Rafael Souza', uni: CENTRO.id, perm: PERM },
};
/** O que o servidor responde a cada uma, antes de qualquer gravação. */
const DE_QUEM = {
  presidente: {
    telas: { agenda: 'das duas lojas', turno: 'da presidente', aparelhos: 'das duas lojas' },
    servicos: ['gordura, da presidente', 'duto, da presidente', 'termometron, da presidente'],
    fichas: ['ar2, da presidente', 'forno, da presidente'],
  },
  gerente: {
    telas: { agenda: 'da gerente', turno: 'da equipe', aparelhos: 'da gerente' },
    servicos: ['gordura', 'duto', 'degelo', 'termometro', 'oleo', 'geral', 'revisao'],
    fichas: ['batata', 'molhos', 'carnes', 'ar1', 'forno'],
  },
  equipe: {
    telas: { agenda: 'da equipe', turno: 'da equipe', aparelhos: 'da equipe' },
    servicos: ['gordura, da equipe', 'degelo, da equipe', 'oleo, da equipe'],
    fichas: ['batata, da equipe', 'molhos, da equipe'],
  },
};
/** A mesma resposta com um milhão em cada valor: é o maior que a tela recebe (ERR-2003). */
const comMilhao = (x) => JSON.parse(JSON.stringify(x).replace(/(R\$\s)[\d.]+,\d{2}/g, (_, rs) => `${rs}1.000.000,00`));

// ───────────────────────────────────────────── o servidor simulado ─────────────────
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const AGENDA = 'GET /manutencao/agenda';
const TURNO = 'GET /manutencao/agenda/turno';
const OPCOES = 'GET /manutencao/agenda/opcoes';
const SERVICO = 'GET /manutencao/agenda/:id';
const INCLUIR = 'POST /manutencao/agenda';
const MUDAR = 'PUT /manutencao/agenda/:id';
const FEITO = 'POST /manutencao/agenda/:id/feito';
const FALHA = 'POST /manutencao/agenda/:id/falha';
const DESFAZER = 'POST /manutencao/agenda/:id/desfazer';
const APARELHOS = 'GET /manutencao/aparelhos';
const FICHA = 'GET /manutencao/aparelhos/:id';
const CADASTRAR = 'POST /manutencao/aparelhos';
const MUDAR_FICHA = 'PUT /manutencao/aparelhos/:id';
const PARADA = 'POST /manutencao/aparelhos/:id/parada';
const DE_LOJA = 'POST /manutencao/aparelhos/:id/loja';
const ETIQUETA = 'POST /manutencao/aparelhos/etiqueta';
const AJUSTES = 'GET /manutencao/ajustes';
const SALVAR = 'PUT /manutencao/ajustes';
const PROCURAR = 'GET /manutencao/ajustes/procurar';
const PEDIDOS = 'GET /manutencao';
const CONSERTO = 'POST /manutencao';
const FOTO = 'POST /midia/upload';

const porId = (tela, nomes) => new Map(nomes.map((nome) => [daTela(tela, nome).id, daTela(tela, nome)]));
function servidor({ quem = 'presidente', ...mudou } = {}) {
  const { telas, servicos, fichas } = DE_QUEM[quem];
  return {
    quem,
    /** A loja escolhida no alto da tela, que só a presidente escolhe. Nula = nenhuma: ela vê as duas. */
    noAlto: null,
    /** Mais o que vai no acesso da pessoa, além do de sempre. */
    acesso: {},
    ...Object.fromEntries(Object.entries(telas).map(([tela, nome]) => [tela, daTela(tela, nome)])),
    servicos: porId('servico', servicos),
    fichas: porId('aparelho', fichas),
    ajustes: { [CENTRO.id]: R['ajustes · Loja Centro'], [NORTE.id]: R['ajustes · Loja Norte'] },
    etiqueta: 'lida',
    /** Cada chamada que chegou: a rota (com `:id`), a consulta e a loja do cabeçalho. */
    pedidos: [],
    /** Cada envio que chegou, com o corpo campo a campo. */
    envios: [],
    /** Cada chamada que a tela tentou, também a que não chegou. */
    tentativas: [],
    /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
    desconhecidos: [],
    /** rota → a promessa que a PRÓXIMA chamada espera (`segurar`). */
    portoes: {},
    /** rota → quantas vezes ainda responde 500. */
    falhas: {},
    /** rota → quantas vezes o pedido ainda chega e a resposta se perde. */
    cortes: {},
    /** rota → o que as próximas chamadas devolvem, no lugar do de sempre (`vaiResponder`). */
    proximas: {},
    /** O aparelho sem conexão com o servidor: nada da manutenção chega. */
    semRede: false,
    ...mudou,
  };
}
/** A próxima chamada da rota devolve esta resposta gravada (com o id que a tela mandou), e daí em diante as leituras são as de `vale`. */
const vaiResponder = (S, rota, nome, vale = {}) => (S.proximas[rota] ??= []).push({ resposta: R[nome], vale });
function passaAValer(S, { servico, ficha, ...telas }, idNovo) {
  for (const [tela, nome] of Object.entries(telas)) S[tela] = daTela(tela, nome);
  if (servico) S.servicos.set(daTela('servico', servico).id, daTela('servico', servico));
  if (ficha) S.fichas.set(idNovo ?? daTela('aparelho', ficha).id, { ...daTela('aparelho', ficha), ...(idNovo ? { id: idNovo } : {}) });
}
/** Os ajustes gravados com o que a tela mandou: só os campos que vieram mudam, e a versão anda. */
function gravarAjustes(S, { versao, lojaId, ...mudou }) {
  const antes = S.ajustes[lojaId];
  return (S.ajustes[lojaId] = { ...antes, ajustes: { ...antes.ajustes, ...mudou, versao: String(BigInt(versao) + 1n) }, mudado: R['ajustes · salvos'].mudado });
}
const opcoesDe = (S, lojaId) => daTela('opcoes', S.quem === 'gerente' ? 'da gerente' : ({ [CENTRO.id]: 'Loja Centro', [NORTE.id]: 'Loja Norte' }[lojaId] ?? 'antes da loja'));

/** O que o servidor responde a esta chamada, na hora em que ela chega. Nada = não conhece. */
function aoChegar(S, rota, { id, q, corpo, cortada }) {
  const proxima = cortada ? S.proximas[rota]?.[0] : S.proximas[rota]?.shift();
  if (proxima) {
    passaAValer(S, proxima.vale, rota === CADASTRAR ? corpo.id : null);
    // O que já entrou, mandado de novo com o mesmo id: a resposta diz que é repetido.
    if (cortada) proxima.resposta = { ...proxima.resposta, repetido: true };
    return corpo?.id && !proxima.resposta.code ? { ...proxima.resposta, id: corpo.id } : proxima.resposta;
  }
  switch (rota) {
    case AGENDA:
      return S.agenda;
    case TURNO:
      return S.turno;
    case APARELHOS:
      return S.aparelhos;
    case SERVICO:
      return S.servicos.get(id);
    case FICHA:
      return S.fichas.get(id);
    case OPCOES:
      return opcoesDe(S, q.get('lojaId'));
    case AJUSTES:
      return S.ajustes[q.get('lojaId')] ?? Object.values(S.ajustes)[0];
    case SALVAR:
      return gravarAjustes(S, corpo);
    case PROCURAR:
      return daTela('procurar', { '': 'tudo', freezer: 'freezer' }[q.get('busca') ?? ''] ?? 'nada');
    case ETIQUETA:
      return daTela('etiqueta', S.etiqueta);
    case FOTO:
      return { url: RECIBO, path: 'midia/recibo.jpg', mime: 'image/jpeg', tamanho: 1 };
    case PEDIDOS:
      return R['pedidos · da loja'];
  }
}
const menosUma = (contas, rota) => contas[rota] > 0 && !!contas[rota]--;

async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  const metodo = req.method();
  const rota = `${metodo} ${p.replace(UUID, ':id')}`;
  if (!/^\/manutencao(\/|$)/.test(p) && rota !== FOTO) return doResto(route, S, metodo, p);
  S.tentativas.push(rota);
  if (S.semRede) return route.abort('internetdisconnected');

  const loja = req.headers()['x-unidade-id'] ?? null;
  const corpo = metodo === 'GET' ? null : corpoDo(req);
  S.pedidos.push({ rota, q: Object.fromEntries(u.searchParams), loja });
  if (corpo) S.envios.push({ rota, id: p.match(UUID)?.[0] ?? null, corpo, loja });
  // A resposta é a da hora em que o pedido chegou: a leitura segurada volta com o que valia antes.
  const falhou = menosUma(S.falhas, rota);
  const cortada = !falhou && menosUma(S.cortes, rota);
  const resposta = falhou ? null : aoChegar(S, rota, { id: p.match(UUID)?.[0], q: u.searchParams, corpo, cortada });
  if (S.portoes[rota]) {
    const portao = S.portoes[rota];
    delete S.portoes[rota];
    await portao;
  }
  if (cortada) return route.abort('connectionreset');
  if (falhou) return responder(route, { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }, 500);
  if (!resposta) {
    S.desconhecidos.push(`${metodo} ${p}`);
    return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
  }
  if (resposta.code) {
    const { status, ...recusa } = resposta;
    return responder(route, { statusCode: status, ...recusa }, status);
  }
  return responder(route, resposta, metodo === 'POST' ? 201 : 200);
}
/** O resto do app, vazio. */
function doResto(route, S, metodo, p) {
  if (p === '/modulos/meus') return responder(route, {});
  if (p === '/unidades') return responder(route, S.noAlto ? [{ ...CENTRO, tipo: 'matriz' }, { ...NORTE, tipo: 'filial' }] : []);
  if (p === '/tarefas-instancias/politica-foto') return responder(route, { conclusao: false, parcial: false });
  return responder(route, metodo === 'GET' ? [] : {});
}
const corpos = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
const lidas = (S, rota) => S.pedidos.filter((x) => x.rota === rota);

export default async function roteiroManutencao({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  const { mostra, semOTrecho, foi, mandou } = provas(ok);

  const ONDE = {
    agenda: ['/manutencao?parte=agenda', '#agenda-titulo'],
    aparelhos: ['/manutencao?parte=aparelhos', '#aparelhos-titulo'],
    pedidos: ['/manutencao', 'text="Freezer da batata: parou de funcionar"'],
    tarefas: ['/meu-dia', '#manutencao-do-turno'],
    ajustes: ['/config/manutencao', '#manutencao-ajustes-titulo'],
  };
  async function abrir(w, onde, S = servidor(), { caminho = ONDE[onde][0], espera = ONDE[onde][1] } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    if (S.noAlto) await comALojaEscolhida(ctx, S.noAlto);
    await relogioEm(ctx, AGORA);
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), tokenFalso({ ...PESSOAS[S.quem], ...S.acesso }));
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('https://arquivos.exemplo/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: fotoDoVisor().buffer }));
    // Um erro aqui dentro deixaria a tela esperando para sempre: ele aparece no fim da parte.
    await page.route('**/api/v1/**', (route) =>
      atender(route, S).catch((e) => {
        if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 120));
      }),
    );
    await page.goto(base + caminho);
    await page
      .locator(espera)
      .first()
      .waitFor({ state: 'visible', timeout: 20000 })
      .catch(async (e) => {
        // A tela que não abriu diz o que mostrava: só "passou o tempo" não conta o motivo.
        const naTela = umaLinha(await page.locator('body').innerText().catch(() => ''), 300);
        const motivos = umaLinha([...erros, ...S.desconhecidos].join(' | '), 300);
        throw new Error(`a tela não abriu (${caminho}, em ${w} px, esperando ${espera}). Na tela: ${naTela || 'nada'}. Erros: ${motivos || 'nenhum'}.`, { cause: e });
      });
    return { ctx, page, erros, S, main: page.locator('main') };
  }
  /** O fim de cada parte: nenhum erro na página e nada pedido fora do que o servidor tem. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 300)})` : ''}`);
    await page.close();
    await ctx.close();
  }

  /** Toca no botão, espera o painel com os trechos e mede com ele aberto. */
  async function abrirPainel(page, alvo, nome, rotulo, trechos = []) {
    await alvo.click();
    const g = painel(page, nome);
    await mostra(g, trechos, `${rotulo}: o que está escrito`);
    await conferir(page, rotulo, g);
    return g;
  }
  const parte = (page, nome) => botao(page.getByRole('group', { name: 'Partes de Manutenção', ...EXATO }), nome).click();
  const situacao = (main, nome) => botao(main.getByRole('group', { name: 'Situação', ...EXATO }), nome);
  const escolhaPeloNome = (g, nome) => g.getByRole('radio', { name: new RegExp(`^${nome}`) });
  /** Escolhe a foto pelo botão da tela, como a pessoa faz. */
  async function escolherFoto(page, d, rotulo) {
    const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 8000 }), d.getByText(rotulo, EXATO).click()]);
    await fc.setFiles([fotoDoVisor()]);
  }
  /** O campo tem este valor, até o prazo. */
  async function comValor(campo, esperado, rotulo) {
    let veio = '';
    const certo = await ate(async () => (veio = await campo.inputValue().catch(() => '')) === esperado, 3000);
    ok(certo, `${rotulo}${certo ? '' : ` (está: ${umaLinha(JSON.stringify(veio), 300)})`}`);
  }
  const semOBotao = async (loc, nome, rotulo) => ok((await botao(loc, nome).count()) === 0, rotulo);
  /** O aviso no canto, com o texto. Ele sai da frente: fica por cima do pé dos painéis. */
  /** O aviso do canto. `foco` = onde ele tem de estar depois da resposta: olhado com o aviso ainda na tela, que fechá-lo já leva o foco embora. */
  async function comAviso(page, texto, rotulo, foco = null) {
    ok(await avisou(page, texto), `${rotulo}: o aviso`);
    if (foco) ok(await focoEm(page, foco), `${rotulo}: o que foi tocado some, e o foco vai para "${foco}"`);
    await semAvisos(page);
  }
  /** A lista numa forma só: a tabela, ou os cartões com o mesmo nome. */
  async function umaForma(main, legenda, w) {
    let [cartoes, tabela] = [0, 0];
    const uma = await ate(async () => {
      cartoes = await main.locator(`ul[aria-label="${legenda}"]`).count();
      tabela = await main.locator('table caption', { hasText: legenda }).count();
      return cartoes + tabela === 1;
    }, 3000);
    ok(uma && (w >= 640 || cartoes === 1), `${w}: "${legenda}" numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
  }

  // ───────────────────────────────────────────── o servidor simulado é fiel ao gravado ─────────────
  {
    const { versao } = R['ajustes · Loja Centro'].ajustes;
    const { ajustes } = gravarAjustes(servidor(), { versao, lojaId: CENTRO.id, folgaEquipe: 7, prazoCurto: 'avisar', gerenteVeValor: true });
    await foi({ ...ajustes, versao: '' }, { ...R['ajustes · salvos'].ajustes, versao: '' }, 'gravar os ajustes aqui dá os mesmos valores que o servidor gravou');
  }

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    const tirar = async (page, nome, altura) => {
      if (!LARGURAS_DA_FOTO.includes(w)) return;
      if (altura) await page.setViewportSize({ width: w, height: altura });
      await page.screenshot({ path: foto(`${nome}-${w}.png`) });
      if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
    };
    /** Abre, confere, faz o que `dentro` pede com o painel aberto, e fecha com o Esc: o de baixo continua. */
    const olhar = async (page, alvo, nome, rotulo, trechos, { embaixo = null, dentro = null } = {}) => {
      const d = await abrirPainel(page, alvo, nome, `${w}: ${rotulo}`, trechos);
      await dentro?.(d);
      await esc(page, d, embaixo, `${w}: ${rotulo}`);
    };

    // a agenda da presidente, com as duas lojas e o valor de um milhão
    const S = servidor();
    S.servicos.set(GORDURA, comMilhao(S.servicos.get(GORDURA)));
    let t = await abrir(w, 'agenda', S);
    let { page, main } = t;
    await mostra(
      main,
      [
        '2 manutenções atrasadas, e chegou a hora de mais 5', 'Caixa de gordura (Loja Centro), há 6 dias; Freezer dos hambúrgueres (Loja Centro), há 2 dias.', 'O que pede você',
        'Era em sexta, 22/01. O prazo de 90 dias não está dando.', 'E mais 4, na lista abaixo.', 'Todo dia, em Tarefas', 'Ontem, às 23:10, por Rafael S.', 'Não foi feito', '14 manutenções',
        'Referência dos bombeiros do Rio', 'Regra do estado do Rio de Janeiro', 'Quando encher', 'Ninguém informou a última vez', 'Falta dizer o prazo',
      ],
      `${w}: a agenda das duas lojas`,
    );
    await umaForma(main, 'A agenda de manutenção', w);
    await conferir(page, `${w}: a agenda`, page.locator('#agenda-titulo'), 'main');
    await tirar(page, 'agenda', w < 700 ? 6200 : 2300);
    await olhar(
      page,
      botao(main, 'Abrir: Caixa de gordura, Limpeza, Loja Centro'),
      'Caixa de gordura',
      'a gaveta de uma manutenção',
      [
        'Limpeza · Loja Centro', 'Era em sexta, 22/01', 'Há 6 dias.', 'O prazo não está dando', 'Nas duas últimas vezes, entupiu antes da hora: com 74 e com 81 dias.', 'A cada 90 dias',
        'Referência dos bombeiros do Rio: até 3 meses', 'É referência, não lei.', 'Abrir a fonte', 'Com 10 dias de folga: a empresa leva dias para marcar.', 'Sábado, 24/10/2026', 'Esgoto Fácil', 'R$ 1.000.000,00',
        'O que foi anotado', 'Entupiu: sexta, 23/10/2026', 'Feito: segunda, 03/08/2026',
      ],
      {
        dentro: async (g) => {
          const embaixo = g;
          await tirar(page, 'manutencao', w < 700 ? 2300 : 1900);
          await olhar(page, botao(g, 'Mudar para 60 dias'), 'Mudar para 60 dias?', 'a proposta do prazo menor', ['A cada 90 dias, 4 limpezas por ano', 'A cada 60 dias, 6 limpezas por ano', 'A mais por ano', 'R$ 1.000.000,00', 'Pelo preço da última', 'Já passou: seria em quarta, 23/12/2026'], { embaixo });
          await olhar(page, botao(g, 'Entupiu antes da hora'), 'Entupiu antes da hora?', 'a falha antes da hora', ['Quando foi', 'O que aconteceu (opcional)', 'A data da agenda não muda. Com duas vezes antes da hora, eu aviso que o prazo não está dando.'], { embaixo });
          await olhar(page, botao(g, 'Já foi feito'), 'Já foi feito?', 'o "já foi feito"', ['Caixa de gordura. Limpeza.', 'A próxima fica para quarta, 28/04.', 'Quem fez (opcional)', 'Quanto custou (opcional)', 'Observação (opcional)'], {
            embaixo,
            dentro: async (d) => {
              await escolherFoto(page, d, 'Foto do recibo');
              await d.getByLabel('Quanto custou (opcional)', EXATO).pressSequentially('100000000');
              await mostra(d, ['A foto vai junto com esta anotação.', 'Tirar outra foto', 'Tirar a foto daqui'], `${w}: a foto do recibo chegou`);
              await conferir(page, `${w}: o "já foi feito" com a foto e o valor`, d.getByAltText('Foto do recibo', EXATO));
              await tirar(page, 'feito', w < 700 ? 1000 : undefined);
            },
          });
          await olhar(page, botao(g, 'Ver a foto'), 'A foto da última vez: Sábado, 24/10/2026', 'a foto da última vez', [], {
            embaixo,
            dentro: async (d) => ok(await ate(() => d.locator('img').evaluate((i) => i.naturalWidth > 0), 5000), `${w}: a foto da última vez abre`),
          });
          await olhar(page, botao(g, 'Desfazer: feito, sábado, 24/10/2026'), 'Desfazer esta anotação?', 'desfazer', ['Por que desfazer', 'Ela continua à vista, com este motivo, e a data volta ao que era antes dela.'], { embaixo });
          await olhar(page, botao(g, 'Mudar'), 'Mudar a manutenção', 'mudar a manutenção', ['Caixa de gordura. Limpeza. Loja Centro.', 'O que vai ser cuidado', 'Referência dos bombeiros do Rio: até 3 meses. É referência, não lei.', 'Nome da empresa (opcional)', 'Quantos dias antes chamar', 'Num prazo curto, chega a hora na metade dele.', 'A última vez, antes da agenda (opcional)'], {
            embaixo,
            dentro: async (f) => {
              await escolhaPeloNome(f, 'Outro prazo').check();
              await conferir(page, `${w}: mudar, com o prazo da loja`, f.getByLabel('Dias ou meses', EXATO));
            },
          });
          await olhar(page, botao(g, 'Tirar da agenda'), 'Tirar da agenda?', 'tirar da agenda', ['Ela sai da lista, e ninguém é avisado dela.'], { embaixo });
        },
      },
    );
    await olhar(page, botao(main, '＋ Nova manutenção'), 'Nova manutenção', 'a manutenção nova', ['Escolha a loja'], {
      dentro: async (g) => {
        await g.getByLabel('Loja', EXATO).selectOption(CENTRO.id);
        await mostra(g, ['De qual aparelho', 'Da loja, sem um aparelho da lista', 'Escolha o serviço'], `${w}: as opções desta loja`);
        await g.getByLabel('Serviço', EXATO).selectOption('gordura');
        await escolhaPeloNome(g, 'Outro prazo').check();
        await mostra(g, ['A regra nacional pede a limpeza de tempos em tempos, sem dizer o número.', 'O que o manual diz', 'Ainda não sei', 'Abrir a fonte da referência', 'Quando foi (opcional)'], `${w}: a caixa de gordura, com a referência e o prazo da loja`);
        await conferir(page, `${w}: a manutenção nova, com o prazo da loja`, g.getByLabel('Dias ou meses', EXATO));
        await tirar(page, 'nova', w < 700 ? 1700 : 1600);
        await g.getByLabel('Serviço', EXATO).selectOption('oleo');
        await mostra(g, ['Quando encher', 'Sem este número eu não sei quando enche, e a coleta fica "Sem data".', 'O dia em que levaram o óleo pela última vez.'], `${w}: o óleo, que não tem prazo`);
        await conferir(page, `${w}: a manutenção nova do óleo`, g.getByLabel('Quantos litros cabem no recipiente', EXATO));
      },
    });

    // os aparelhos das duas lojas
    await parte(page, 'Aparelhos');
    await mostra(
      main,
      [
        'Freezer da batata está sem funcionar', 'Desde terça, 26/01, Loja Centro.', '13 aparelhos', 'Faltam 23 dias', 'Sem a foto da etiqueta', 'Loja Centro: 72.000 BTU/h', 'Passa de 60.000', 'Loja Norte: 30.000 BTU/h',
        'Não achei se vale somar aparelhos separados: confirme com o técnico.',
      ],
      `${w}: os aparelhos das duas lojas`,
    );
    await umaForma(main, 'Os aparelhos das lojas', w);
    await conferir(page, `${w}: os aparelhos`, page.locator('#aparelhos-titulo'), 'main');
    await tirar(page, 'aparelhos', w < 700 ? 4600 : 1700);
    await olhar(page, botao(main, 'Abrir a ficha: Ar-condicionado do fundo, Loja Centro'), 'Ar-condicionado do fundo', 'a ficha do ar-condicionado', ['Ar-condicionado · Loja Centro', 'Brisa 36', 'Acabou em 01/12/2023', '12 meses', '36.000 BTU/h', 'Lavar os filtros', 'Quinta, 04/02', 'Nada anotado até agora.'], {
      dentro: async (g) => {
        const embaixo = g;
        await olhar(page, botao(g, 'Mudar de loja'), 'Mudar de loja', 'mudar de loja', ['Hoje em Loja Centro.', 'Vai para', 'Loja Norte', 'Nome na outra loja (opcional)', 'O que foi anotado continua na loja de antes.'], { embaixo });
        await olhar(page, botao(g, 'Tirar de uso'), 'Tirar de uso?', 'tirar de uso', ['As manutenções dele saem da agenda, e ninguém é avisado delas.'], { embaixo });
        await olhar(page, botao(g, 'Mudar a ficha'), 'Mudar a ficha', 'mudar a ficha', ['Foto da etiqueta', 'Potência, em BTU/h', 'Garantia, em meses'], { embaixo });
      },
    });
    await olhar(page, botao(main, '＋ Aparelho pela foto'), 'Cadastrar pela foto', 'o cadastro pela foto', ['Escolha a loja', 'Eu leio, e você confere.', 'Número de série (opcional)', 'Sem garantia, escreva 0.'], {
      dentro: async (g) => {
        await escolherFoto(page, g, 'Foto da etiqueta');
        await mostra(g, ['Li a etiqueta. Confira antes de guardar.', 'Tirar outra foto', 'Tirar a foto daqui'], `${w}: a etiqueta lida`);
        await g.getByLabel('Loja', EXATO).selectOption(CENTRO.id);
        await g.getByLabel('Tipo', EXATO).selectOption('gelo');
        await mostra(g, ['A cozinha desta loja mede a temperatura: este aparelho entra nas medidas'], `${w}: o aparelho que a cozinha mede`);
        await conferir(page, `${w}: o cadastro com a foto lida`, g.getByAltText('Foto da etiqueta', EXATO));
        await tirar(page, 'cadastro', w < 700 ? 1500 : 1300);
        await g.getByLabel('Tipo', EXATO).selectOption('ar');
        await conferir(page, `${w}: o cadastro do ar-condicionado`, g.getByLabel('Potência, em BTU/h', EXATO));
      },
    });
    await fim(t, `${w}: a presidente`);

    // a gerente: as outras gavetas, com o que é de cada serviço e de cada aparelho
    t = await abrir(w, 'agenda', servidor({ quem: 'gerente' }));
    ({ page, main } = t);
    await olhar(page, botao(main, 'Abrir: Freezer dos hambúrgueres, Tirar o gelo e limpar'), 'Freezer dos hambúrgueres', 'o que a equipe faz', ['Era em terça, 26/01', 'Todo mês', 'Manual do fabricante', '3 dias antes: a equipe faz.', 'Dito no cadastro, sem anotação', 'Encheu de gelo antes da hora'], {
      dentro: (g) => olhar(page, botao(g, 'Já foi feito'), 'Já foi feito?', 'o que a equipe fez', ['Foto de como ficou'], { embaixo: g, dentro: (d) => semOTrecho(d, 'Quanto custou', `${w}: o que a própria equipe faz não pede valor`) }),
    });
    await olhar(page, botao(main, 'Abrir: Óleo usado, Chamar a coleta'), 'Óleo usado', 'o óleo', ['Próxima: terça, 02/02', '84 de 100 litros', 'Visto em quinta, 28/01', '3,2 litros', 'Informado pela loja', 'Faltam 5 dias', 'Óleo nunca vai para o ralo. Guarde o recibo da coleta.'], {
      dentro: async (g) => {
        const embaixo = g;
        await olhar(page, botao(g, 'Dizer quanto tem agora'), 'Quantos litros tem agora?', 'quanto óleo tem', ['Litros guardados', 'Cabem 100 litros.', 'A data em que enche passa a contar daqui.'], { embaixo });
        await olhar(page, botao(g, 'Mudar'), 'Mudar a manutenção', 'mudar o óleo', ['Quando encher', 'Quantos litros entram por dia (opcional)'], { embaixo });
      },
    });
    await olhar(page, botao(main, 'Abrir: Coifa e duto, Limpeza do duto, com laudo'), 'Coifa e duto', 'o que tem papel em Vencimentos', ['Próxima: quarta, 10/02', 'Faltam 13 dias. A empresa leva dias para marcar.', 'Referência dos bombeiros do Rio: até 6 meses', 'Está em Vencimentos', 'Vale até 10/08/2027', 'Abrir o papel'], {
      dentro: (g) => olhar(page, botao(g, 'Mudar'), 'Mudar a manutenção', 'mudar, com os papéis', ['O papel em Vencimentos', 'O que vence por último', 'Laudo do duto dos fundos, até 10/08/2027'], { embaixo: g }),
    });
    await olhar(page, botao(main, 'Abrir: Termômetro espeto, Calibração, com certificado'), 'Termômetro espeto', 'o que ainda não tem papel', ['Próxima: sexta, 05/02', 'A loja escolheu: a regra nacional não dá número', 'Ainda não está em Vencimentos', 'Sem ele, o fiscal não tem o que ver', 'Guardar em Vencimentos']);
    await olhar(page, botao(main, 'Abrir: Ar-condicionado do salão, Limpeza geral'), 'Ar-condicionado do salão', 'o prazo que é regra', ['Regra do estado do Rio de Janeiro: Lei estadual 4.192/2003, art. 1º', 'Abrir a norma', 'Deu problema antes da hora']);
    await parte(page, 'Aparelhos');
    await olhar(page, botao(main, 'Abrir a ficha: Freezer da batata'), 'Freezer da batata', 'o aparelho parado', ['Parado desde terça, 26/01', 'Quando voltar a funcionar, anote: o dia fica guardado.', 'Já há um pedido aberto desde 26/01', 'Acompanhe em Tarefas › Manutenção, em Pedidos.', 'A luz acabou, e ele não ligou mais.'], {
      dentro: async (g) => {
        await tirar(page, 'parado', w < 700 ? 1500 : 1300);
        await olhar(page, botao(g, 'Voltou a funcionar'), 'Voltou a funcionar?', 'voltou a funcionar', ['Desde quando funciona', 'Observação (opcional)'], { embaixo: g });
      },
    });
    await olhar(page, botao(main, 'Abrir a ficha: Geladeira das carnes'), 'Geladeira das carnes', 'a garantia no fim', ['A garantia acaba em sábado, 20/02', 'Se algo está estranho, peça a visita antes. Depois, o conserto é seu.', 'Mandar a foto da etiqueta'], {
      dentro: (g) =>
        olhar(page, botao(g, 'Abrir pedido de conserto'), 'Pedido de conserto', 'o pedido de conserto', ['O que é', 'Prioridade', 'O que já se sabe (opcional)'], {
          embaixo: g,
          dentro: (d) => comValor(d.getByLabel('O que já se sabe (opcional)', EXATO), R['aparelho · carnes'].conserto.pedido.descricao, `${w}: o pedido já leva a marca e a garantia`),
        }),
    });
    await olhar(page, botao(main, 'Abrir a ficha: Geladeira dos molhos'), 'Geladeira dos molhos', 'a ficha completa', ['GF4-00871', 'Revisão do técnico', 'Quarta, 14/04', 'Voltou a funcionar: quarta, 14/10/2026', 'O visor está apagado.'], {
      dentro: async (g) => {
        const embaixo = g;
        await olhar(page, botao(g, 'Ver a foto da etiqueta'), 'Etiqueta: Geladeira dos molhos', 'a foto da etiqueta', [], { embaixo });
        await olhar(page, botao(g, 'Parou de funcionar'), 'Parou de funcionar?', 'parou de funcionar', ['Desde quando está parado', 'É só a anotação. Para chamar alguém, abra o pedido de conserto na ficha.'], { embaixo });
        await olhar(page, botao(g, '＋ Nova manutenção'), 'Nova manutenção', 'a manutenção nova de um aparelho', ['De qual aparelho', 'Tirar o gelo e limpar'], { embaixo });
      },
    });
    // o que saiu da agenda e o que saiu de uso
    t.S.agenda = R['agenda · termometro fora'];
    t.S.aparelhos = R['aparelhos · forno fora de uso'];
    await parte(page, 'Agenda');
    await mostra(main, ['8 manutenções', 'Fora da agenda', 'Termômetro espeto', 'Ninguém é avisado destas. Abra para ver o que foi anotado, ou para trazer de volta.'], `${w}: o que está fora da agenda`);
    await conferir(page, `${w}: a agenda com o que está fora`, botao(main, 'Abrir: Termômetro espeto, Calibração, com certificado'), 'main');
    await parte(page, 'Aparelhos');
    await mostra(main, ['9 aparelhos', 'Fora de uso', 'Forno', 'As manutenções deles estão fora da agenda. O que foi anotado continua guardado.'], `${w}: o que está fora de uso`);
    await conferir(page, `${w}: os aparelhos com o que está fora de uso`, botao(main, 'Voltar a usar: Forno'), 'main');
    // a leitura que falhou
    t.S.falhas[AGENDA] = 1;
    await parte(page, 'Agenda');
    await mostra(main, ['Não consegui carregar a agenda agora. Nenhuma data foi mudada.'], `${w}: a leitura que falhou`);
    await conferir(page, `${w}: a leitura que falhou`, botao(main, 'Tentar de novo'), 'main');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['8 manutenções'], `${w}: tentar de novo traz a agenda`);
    await fim(t, `${w}: a gerente`);

    // a primeira vez
    t = await abrir(w, 'agenda', servidor({ agenda: R['agenda · primeira vez'], aparelhos: R['aparelhos · primeira vez'] }), { espera: 'text="Nenhum aparelho cadastrado ainda"' });
    await mostra(t.main, ['Comece pelas geladeiras: uma foto da etiqueta de cada uma basta.', 'Fotografar a primeira', '＋ Nova manutenção'], `${w}: a primeira vez`);
    await conferir(t.page, `${w}: a agenda, na primeira vez`, botao(t.main, 'Fotografar a primeira'), 'main');
    await tirar(t.page, 'primeira-vez');
    await parte(t.page, 'Aparelhos');
    await mostra(t.main, ['Nenhum aparelho cadastrado ainda', 'Eu leio, e você confere.'], `${w}: os aparelhos, na primeira vez`);
    await conferir(t.page, `${w}: os aparelhos, na primeira vez`, botao(t.main, 'Fotografar a primeira'), 'main');
    await fim(t, `${w}: a primeira vez`);

    // Tarefas, para quem está no turno
    t = await abrir(w, 'tarefas', servidor({ quem: 'equipe' }));
    ({ page, main } = t);
    await mostra(main.getByRole('region', { name: 'Manutenção', ...EXATO }), ['Atrasada', 'Limpeza · Sexta, 22/01 · Há 6 dias. Empresa', 'Moedor de carne', 'Quarta, 10/02', 'Ver a agenda'], `${w}: a manutenção em Tarefas`);
    await conferir(page, `${w}: Tarefas`, page.locator('#manutencao-do-turno'), 'main');
    await tirar(page, 'tarefas', w < 700 ? 1500 : undefined);
    await olhar(page, botao(main, 'Abrir: Caixa de gordura, Limpeza'), 'Caixa de gordura', 'a gaveta aberta em Tarefas', ['Limpeza · Loja Centro', 'Já foi feito']);
    await fim(t, `${w}: Tarefas`);

    // os ajustes, da presidente, e a página para quem não é
    t = await abrir(w, 'ajustes');
    ({ page, main } = t);
    await mostra(main, ['5 ajustes em 3 grupos', 'Lembrar da manutenção de cada aparelho', 'O gerente vê quanto custou', 'Porta, borracha e gelo dos freezers', 'Última mudança dos ajustes: Ana Prado'], `${w}: os ajustes`);
    await olhar(page, botao(main, 'Escolher as tarefas'), 'As tarefas de todo dia', 'escolher as tarefas', ['4 escolhidas.', 'Conferir o estoque de gás', 'Apareceu em 1 dia, dos últimos 60', 'Usar estas']);
    await main.locator('#manutencao-ajustes-folgaEquipe').selectOption('7');
    await mostra(main, ['1 alteração ainda não salva', 'Para trocar de loja, resolva antes as alterações que estão na barra do pé da tela.'], `${w}: a alteração por salvar`);
    await conferir(page, `${w}: os ajustes, com a barra`, botao(main, 'Salvar alterações'), 'main');
    await tirar(page, 'ajustes', w < 700 ? 1900 : 1200);
    await fim(t, `${w}: os ajustes`);
    t = await abrir(w, 'ajustes', servidor({ ajustes: { [R['ajustes · primeira vez'].loja.id]: R['ajustes · primeira vez'] } }));
    await mostra(t.main, ['Ligue depois de cadastrar o primeiro aparelho.', 'Nenhuma escolhida: o quadro "Todo dia" não aparece na agenda.'], `${w}: os ajustes, na primeira vez`);
    await conferir(t.page, `${w}: os ajustes, na primeira vez`, t.page.locator('#manutencao-ajustes-titulo'), 'main');
    await fim(t, `${w}: os ajustes, na primeira vez`);
    t = await abrir(w, 'ajustes', servidor({ quem: 'gerente' }), { espera: 'text="Estes ajustes são do presidente"' });
    await conferir(t.page, `${w}: os ajustes, para a gerente`, t.main.getByRole('link', { name: 'Abrir Manutenção', ...EXATO }), 'main');
    await fim(t, `${w}: os ajustes, para a gerente`);

    // os pedidos, como sempre foram, com as três partes no alto
    t = await abrir(w, 'pedidos');
    await conferir(t.page, `${w}: os pedidos`, botao(t.page.getByRole('group', { name: 'Partes de Manutenção', ...EXATO }), 'Pedidos'), 'main');
    await botao(t.page, 'Novo pedido').click();
    await conferir(t.page, `${w}: o pedido novo`, botao(t.main, 'Abrir pedido'), 'main');
    await fim(t, `${w}: os pedidos`);
  }

  // ───────────────────────────────────────────── a virada da tabela para os cartões, 1 px por vez ─────────────
  for (const onde of ['agenda', 'aparelhos']) {
    const t = await abrir(1720, onde);
    const rolaram = [];
    const em = async (w) => {
      await t.page.setViewportSize({ width: w, height: 900 });
      let f = await formaDaLista(t.page);
      // A barra do instante antes da medida não conta: ela tem de sumir.
      for (let i = 0; i < 20 && f.rolam.length; i++) {
        await dormir(25);
        f = await formaDaLista(t.page);
      }
      if (f.rolam.length) rolaram.push(`${w}: ${f.rolam[0]}`);
      return f.tabela;
    };
    const viradas = [];
    let antes = await em(1720);
    for (let w = 1712; w >= 648; w -= 8) {
      const agora = await em(w);
      if (agora !== antes) viradas.push(w);
      antes = agora;
    }
    for (const v of viradas) for (let w = v + 10; w >= v - 2; w--) await em(w);
    ok(viradas.length > 0, `${onde}: a lista muda de forma pela largura (em ${viradas.join(', ') || 'nenhuma'})`);
    ok(!rolaram.length, `${onde}: em volta da mudança, 1 px por vez, nenhuma barra ${rolaram.slice(0, 5).join(' | ')}`);
    await fim(t, `${onde}, na mudança`);
  }

  // ───────────────────────────────────────────── "já foi feito", com quem está na loja ─────────────
  {
    const S = servidor({ quem: 'equipe' });
    const t = await abrir(1280, 'agenda', S);
    const { page, main } = t;
    const [antes, feita] = [R['servico · gordura, da equipe'], R['servico · gordura, feita, da equipe']];
    const linha = botao(main, 'Abrir: Caixa de gordura, Limpeza');
    await semOBotao(main, '＋ Nova manutenção', 'a equipe não inclui manutenção');
    const g = await abrirPainel(page, linha, 'Caixa de gordura', 'feito: a gaveta', ['Limpeza · Loja Centro', 'Nas duas últimas vezes, entupiu antes da hora']);
    for (const nome of ['Mudar', 'Tirar da agenda', 'Mudar para 60 dias', 'Desfazer: feito, sábado, 24/10/2026']) await semOBotao(g, nome, `a equipe não tem "${nome}"`);
    ok((await botao(g, 'Desfazer: entupiu, sexta, 23/10/2026').count()) === 1, 'a equipe desfaz o que ela anotou');
    await semOTrecho(g, 'R$', 'a equipe não vê quanto custou');

    // o dia, a foto a caminho e a resposta que se perdeu
    await botao(g, 'Já foi feito').click();
    let d = painel(page, 'Já foi feito?');
    const quando = d.getByLabel('Quando', EXATO);
    ok(await comOFoco(quando), 'feito: o foco começa no dia');
    await comValor(quando, HOJE, 'feito: vem com o dia de hoje');
    for (const [dia, frase] of [['2027-01-29', 'Este dia ainda não chegou.'], ['2026-11-01', 'A próxima data aparece na agenda depois de guardar.'], ['2027-01-27', 'A próxima fica para terça, 27/04.'], [HOJE, 'A próxima fica para quarta, 28/04.']]) {
      await quando.fill(dia);
      await mostra(d, [frase], `feito: em ${dia}, "${frase}"`);
    }
    const soltar = segurar(S, FOTO);
    await escolherFoto(page, d, 'Foto do recibo');
    await mostra(d, ['Mandando a foto…', 'Seguir sem a foto'], 'feito: a foto a caminho');
    ok(await botao(d, 'Guardar').isDisabled(), 'feito: com a foto a caminho, "Guardar" espera');
    soltar();
    await mostra(d, ['A foto vai junto com esta anotação.'], 'feito: a foto chegou');
    await comValor(d.getByLabel('Quem fez (opcional)', EXATO), 'Esgoto Fácil', 'feito: quem fez já vem escrito');
    await d.getByLabel('Quanto custou (opcional)', EXATO).pressSequentially('45000');
    await comValor(d.getByLabel('Quanto custou (opcional)', EXATO), '450,00', 'feito: o valor em reais');
    await d.getByLabel('Observação (opcional)', EXATO).pressSequentially('Saiu muita gordura.');
    S.cortes[FEITO] = 1;
    vaiResponder(S, FEITO, 'gravado · feito', { agenda: 'gordura feita, da equipe', servico: 'gordura, feita, da equipe' });
    await botao(d, 'Guardar').click();
    await mostra(d, [SEM_RESPOSTA], 'feito: a resposta que se perdeu');
    await botao(d, 'Guardar').click();
    const id = await mandou(() => corpos(S, FEITO), { versao: antes.versao, dia: HOJE, quemFez: 'Esgoto Fácil', valorCentavos: 45000, fotoRef: RECIBO, nota: 'Saiu muita gordura.' }, 'feito: o corpo do envio repetido', 2);
    ok(corpos(S, FEITO)[0].id === id, 'feito: a repetição leva o mesmo id');
    await comAviso(page, 'Guardado, com a data e quem anotou.', 'feito');
    ok(await sumiu(d), 'feito: o quadro fecha');
    await mostra(g, ['Próxima: quarta, 28/04', 'Feito: quinta, 28/01', 'Anotado por Rafael S., às 10:42.'], 'feito: a gaveta relê');
    await mostra(main, ['1 manutenção atrasada, e chegou a hora de mais 4'], 'feito: a lista relê junto');

    // desfazer é mais uma linha, com o motivo
    await botao(g, 'Desfazer: feito, quinta, 28/01').click();
    d = painel(page, 'Desfazer esta anotação?');
    const motivo = d.getByLabel('Por que desfazer', EXATO);
    ok(await comOFoco(motivo), 'desfazer: o foco começa no motivo');
    await motivo.pressSequentially('A ');
    await comValor(motivo, 'A ', 'desfazer: o começo do motivo');
    ok(await botao(d, 'Desfazer').isDisabled(), 'desfazer: sem motivo, o botão espera');
    await motivo.pressSequentially('empresa não veio.');
    vaiResponder(S, DESFAZER, 'gravado · desfeito', { agenda: 'da equipe', servico: 'gordura, desfeita, da equipe' });
    await botao(d, 'Desfazer').click();
    await mandou(() => corpos(S, DESFAZER), { versao: feita.versao, registroId: feita.antes[0].id, motivo: 'A empresa não veio.' }, 'desfazer: o corpo do envio');
    await comAviso(page, 'Desfeito. A data voltou ao que era antes desta anotação.', 'desfazer', TOPO);
    await mostra(g, ['Desfeita por Rafael S., às 10:42: A empresa não veio.', 'Era em sexta, 22/01'], 'desfazer: a anotação continua à vista');

    // outra pessoa anotou antes, e a conexão que caiu
    vaiResponder(S, FEITO, 'recusa · a manutenção mudou', { agenda: 'gordura feita, da equipe', servico: 'gordura, feita, da equipe' });
    await botao(g, 'Já foi feito').click();
    await botao(d = painel(page, 'Já foi feito?'), 'Guardar').click();
    await comAviso(page, 'Rafael S. já anotou como feita, às 10:42. Nada foi gravado em dobro: confira como está agora.', 'quem chegou depois');
    ok(await sumiu(d), 'quem chegou depois: o quadro fecha');
    await mostra(g, ['Próxima: quarta, 28/04'], 'quem chegou depois: a gaveta mostra como ficou');
    S.semRede = true;
    await botao(g, 'Já foi feito').click();
    await botao(d, 'Guardar').click();
    await mostra(d, [SEM_RESPOSTA], 'sem conexão: o que a pessoa escreveu continua no quadro');
    ok(S.tentativas.filter((x) => x === FEITO).length === 4 && corpos(S, FEITO).length === 3, 'sem conexão: a tela tentou, e nada chegou');
    S.semRede = false;
    vaiResponder(S, FEITO, 'recusa · já anotado');
    await botao(d, 'Guardar').click();
    await comAviso(page, 'Já está anotado em quinta, 28/01. Se foi engano, desfaça a outra antes.', 'já anotado');
    await esc(page, g, null, 'a gaveta');
    ok(await comOFoco(linha), 'fechada a gaveta, o foco volta à linha que a abriu');
    await fim(t, 'já foi feito');
  }

  // ───────────────────────────────────────────── em Tarefas, a última do turno ─────────────
  {
    const doTurno = R['turno · da equipe'];
    const S = servidor({ quem: 'equipe', turno: { ...doTurno, itens: doTurno.itens.slice(0, 1) } });
    const t = await abrir(1280, 'tarefas', S);
    const { page, main } = t;
    const cartao = main.getByRole('region', { name: 'Manutenção', ...EXATO });
    ok((await cartao.getByRole('link', { name: 'Ver a agenda', ...EXATO }).getAttribute('href')) === '/manutencao?parte=agenda', 'Tarefas: o cartão leva à agenda');
    await botao(cartao, 'Abrir: Caixa de gordura, Limpeza').click();
    const g = painel(page, 'Caixa de gordura');
    await botao(g, 'Já foi feito').click();
    vaiResponder(S, FEITO, 'gravado · feito', { turno: 'nada', servico: 'gordura, feita, da equipe' });
    await botao(painel(page, 'Já foi feito?'), 'Guardar').click();
    await mandou(() => corpos(S, FEITO), { versao: R['servico · gordura, da equipe'].versao, dia: HOJE, quemFez: 'Esgoto Fácil' }, 'Tarefas: só o que a pessoa disse');
    await comAviso(page, 'Guardado, com a data e quem anotou.', 'Tarefas');
    await mostra(cartao, ['Nenhuma manutenção pede alguém agora.'], 'Tarefas: a última feita, o cartão diz que acabou');
    await mostra(g, ['Próxima: quarta, 28/04'], 'Tarefas: a gaveta continua aberta, com a próxima data');
    await esc(page, g, null, 'Tarefas: a gaveta');
    ok(await focoEm(page, 'manutencao-do-turno'), 'Tarefas: a linha saiu, e o foco vai ao título do cartão');
    await fim(t, 'Tarefas, a última do turno');
  }
  {
    // com o lembrete desligado, ou sem nada na hora, Tarefas fica como sempre foi
    const S = servidor({ quem: 'equipe', turno: R['turno · nada'] });
    const t = await abrir(1280, 'tarefas', S, { espera: 'main' });
    ok(await ate(() => lidas(S, TURNO).length > 0), 'Tarefas: a leitura do turno chegou');
    await dormir(300);
    ok((await t.page.locator('#manutencao-do-turno').count()) === 0, 'Tarefas: sem nada na hora, nenhum cartão');
    await fim(t, 'Tarefas, sem nada na hora');
  }

  // ───────────────────────────────────────────── o prazo, o óleo e a agenda, com a gerente ─────────────
  {
    const S = servidor({ quem: 'gerente' });
    const t = await abrir(1280, 'agenda', S);
    const { page, main } = t;
    let g = await abrirPainel(page, botao(main, 'Abrir: Caixa de gordura, Limpeza'), 'Caixa de gordura', 'prazo: a gaveta', ['O prazo não está dando']);
    await semOTrecho(g, 'R$', 'a gerente não vê quanto custou');
    await botao(g, 'Mudar para 60 dias').click();
    let d = painel(page, 'Mudar para 60 dias?');
    await mostra(d, ['A cada 60 dias, 6 limpezas por ano'], 'prazo: a prévia');
    await semOTrecho(d, 'A mais por ano', 'prazo: a prévia da gerente não tem valor');
    vaiResponder(S, MUDAR, 'gravado · prazo mudado', { agenda: 'gordura com 60 dias', servico: 'gordura, com 60 dias' });
    await botao(d, 'Mudar').click();
    await foi(() => corpos(S, MUDAR), [{ versao: R['servico · gordura'].versao, origem: 'loja', prazoN: 60, prazoUnidade: 'dia' }], 'prazo: o corpo do envio');
    await comAviso(page, 'Prazo mudado.', 'prazo', TOPO);
    await mostra(g, ['Era em quarta, 23/12/2026', 'A cada 60 dias', 'A loja escolheu: com o de antes, entupiu duas vezes antes da hora'], 'prazo: a gaveta relê');
    await mostra(main, ['Era em quarta, 23/12/2026.'], 'prazo: a lista relê junto');
    await esc(page, g, null, 'prazo: a gaveta');

    // o óleo: o que não é número e o que não cabe ficam no quadro
    g = await abrirPainel(page, botao(main, 'Abrir: Óleo usado, Chamar a coleta'), 'Óleo usado', 'óleo: a gaveta', ['84 de 100 litros']);
    await botao(g, 'Dizer quanto tem agora').click();
    d = painel(page, 'Quantos litros tem agora?');
    const litros = d.getByLabel('Litros guardados', EXATO);
    ok(await comOFoco(litros), 'óleo: o foco começa nos litros');
    for (const [escrito, frase] of [['uns 90', 'Escreva só o número, sem ponto de milhar. Exemplo: 30 ou 7,5.'], ['120', 'Cabem 100 litros: confira o número.']]) {
      await litros.fill(escrito);
      await botao(d, 'Guardar').click();
      await mostra(d, [frase], `óleo: "${escrito}" não vai`);
    }
    await litros.fill('90');
    vaiResponder(S, MUDAR, 'gravado · guardado', { servico: 'oleo, com 90 litros' });
    await botao(d, 'Guardar').click();
    await foi(() => corpos(S, MUDAR).slice(1), [{ versao: R['servico · oleo'].versao, tem: 90 }], 'óleo: um envio só, com o número');
    await comAviso(page, 'Guardado.', 'óleo');
    await mostra(g, ['90 de 100 litros', 'Domingo, 31/01'], 'óleo: a data em que enche conta do que tem agora');
    await esc(page, g, null, 'óleo: a gaveta');

    // antes da hora, anotado: a data não muda
    g = await abrirPainel(page, botao(main, 'Abrir: Freezer dos hambúrgueres, Tirar o gelo e limpar'), 'Freezer dos hambúrgueres', 'antes da hora: a gaveta', ['Era em terça, 26/01']);
    await botao(g, 'Encheu de gelo antes da hora').click();
    d = painel(page, 'Encheu de gelo antes da hora?');
    vaiResponder(S, FALHA, 'gravado · falha', { servico: 'degelo, com a falha' });
    await botao(d, 'Anotar').click();
    await mandou(() => corpos(S, FALHA), { versao: R['servico · degelo'].versao, dia: HOJE }, 'antes da hora: o corpo do envio');
    await comAviso(page, 'Anotado, com a data e quem anotou.', 'antes da hora');
    await mostra(g, ['Encheu de gelo: quinta, 28/01', 'Anotado por Marina L., às 10:42.', 'Era em terça, 26/01'], 'antes da hora: entra na lista, e a data não muda');
    await esc(page, g, null, 'antes da hora: a gaveta');

    // o papel: a ligação e a escolha de outro
    g = await abrirPainel(page, botao(main, 'Abrir: Coifa e duto, Limpeza do duto, com laudo'), 'Coifa e duto', 'papel: a gaveta', ['Está em Vencimentos']);
    ok((await g.getByRole('link', { name: 'Abrir o papel', ...EXATO }).getAttribute('href')) === R['servico · duto'].papel.abrir, 'papel: o botão leva ao papel em Vencimentos');
    const daFrente = R['servico · duto'].edicao.papeis[1];
    await botao(g, 'Mudar').click();
    let f = painel(page, 'Mudar a manutenção');
    await f.getByLabel('O papel em Vencimentos', EXATO).selectOption(daFrente.id);
    vaiResponder(S, MUDAR, 'gravado · guardado');
    await botao(f, 'Salvar').click();
    await foi(() => corpos(S, MUDAR).slice(2), [{ versao: R['servico · duto'].versao, papelId: daFrente.id }], 'papel: só o que mudou');
    await comAviso(page, 'Guardado.', 'papel');
    ok(await sumiu(f), 'papel: o formulário fecha');
    await botao(g, 'Mudar').click();
    f = painel(page, 'Mudar a manutenção');
    await mostra(f, ['O papel em Vencimentos'], 'sem mudar nada: o formulário');
    const quantos = S.envios.length;
    await botao(f, 'Salvar').click();
    ok((await sumiu(f)) && S.envios.length === quantos, 'sem mudar nada: fecha, e nenhum envio sai');
    await esc(page, g, null, 'papel: a gaveta');

    // fora da agenda, e de volta
    g = await abrirPainel(page, botao(main, 'Abrir: Termômetro espeto, Calibração, com certificado'), 'Termômetro espeto', 'fora da agenda: a gaveta', ['Próxima: sexta, 05/02']);
    await botao(g, 'Tirar da agenda').click();
    d = painel(page, 'Tirar da agenda?');
    vaiResponder(S, MUDAR, 'gravado · fora da agenda', { agenda: 'termometro fora', servico: 'termometro, fora da agenda' });
    await botao(d, 'Tirar da agenda').click();
    await foi(() => corpos(S, MUDAR).at(-1), { versao: R['servico · termometro'].versao, emUso: false }, 'fora da agenda: o corpo do envio');
    await comAviso(page, 'Fora da agenda. O que foi anotado continua guardado.', 'fora da agenda');
    await mostra(g, ['Fora da agenda', 'Não aparece na lista e ninguém é avisado. O que foi anotado continua guardado.', 'Voltar para a agenda'], 'fora da agenda: a gaveta diz');
    await semOBotao(g, 'Já foi feito', 'fora da agenda: não se anota');
    await mostra(main, ['8 manutenções', 'Ninguém é avisado destas.'], 'fora da agenda: sai da lista e fica à mão');
    vaiResponder(S, MUDAR, 'gravado · de volta à agenda', { agenda: 'da gerente', servico: 'termometro, de volta' });
    await botao(g, 'Voltar para a agenda').click();
    await foi(() => corpos(S, MUDAR).at(-1), { versao: R['servico · termometro, fora da agenda'].versao, emUso: true }, 'de volta: o corpo do envio');
    await comAviso(page, 'De volta à agenda.', 'de volta', TOPO);
    await mostra(g, ['Próxima: sexta, 05/02', 'Já foi feito'], 'de volta: a gaveta relê');
    await fim(t, 'a agenda, com a gerente');
  }

  // ───────────────────────────────────────────── a ficha, com a gerente ─────────────
  {
    const S = servidor({ quem: 'gerente' });
    const t = await abrir(1280, 'aparelhos', S);
    const { page, main } = t;
    const g = await abrirPainel(page, botao(main, 'Abrir a ficha: Forno'), 'Forno', 'ficha: a gaveta', ['Uma foto da etiqueta resolve quase tudo.', 'Nenhuma manutenção com data. O manual diz de quanto em quanto tempo?']);
    await semOBotao(g, 'Mudar de loja', 'a gerente não muda o aparelho de loja');

    // a primeira manutenção dele, sem o prazo que ninguém sabe
    await botao(g, '＋ Nova manutenção').click();
    let f = painel(page, 'Nova manutenção');
    await comValor(f.getByLabel('De qual aparelho', EXATO), FORNO, 'nova: já vem com o aparelho de onde a pessoa veio');
    await botao(f, 'Incluir na agenda').click();
    await mostra(f, ['Escolha o serviço.'], 'nova: sem o serviço, não vai');
    await f.getByLabel('Serviço', EXATO).selectOption('revisao');
    await comValor(f.getByLabel('Quantos dias antes chamar', EXATO), '15', 'nova: a folga da empresa vem pronta');
    await botao(f, 'Incluir na agenda').click();
    await mostra(f, ['Diga de quanto em quanto tempo, ou que ainda não sabe.'], 'nova: o prazo não vem escolhido');
    await escolhaPeloNome(f, 'Ainda não sei').check();
    vaiResponder(S, INCLUIR, 'gravado · na agenda', { agenda: 'com a revisão do forno', ficha: 'forno, com a revisão' });
    await botao(f, 'Incluir na agenda').click();
    await mandou(() => corpos(S, INCLUIR), { lojaId: CENTRO.id, chave: 'revisao', empresa: true, aparelhoId: FORNO, folga: 15 }, 'nova: um envio só, sem prazo inventado');
    await comAviso(page, 'Está na agenda.', 'nova');
    await mostra(g, ['Revisão do técnico', 'Sem data'], 'nova: aparece na ficha');

    // a ficha: só o que mudou, e o que outra pessoa mudou antes
    await botao(g, 'Mudar a ficha').click();
    f = painel(page, 'Mudar a ficha');
    await f.getByLabel('Marca e modelo', EXATO).pressSequentially('Calorato FN-4');
    await f.getByLabel('Data da compra', EXATO).fill('2026-11-03');
    await f.getByLabel('Garantia, em meses', EXATO).fill('doze');
    await botao(f, 'Salvar').click();
    await mostra(f, ['A garantia vai de 0 a 120 meses. Em branco, ela fica por informar.'], 'ficha: a garantia que não é número');
    await f.getByLabel('Garantia, em meses', EXATO).fill('12');
    vaiResponder(S, MUDAR_FICHA, 'gravado · a ficha', { ficha: 'forno, com a ficha' });
    await botao(f, 'Salvar').click();
    await foi(() => corpos(S, MUDAR_FICHA), [{ versao: R['aparelho · forno, com a revisão'].versao, marcaModelo: 'Calorato FN-4', compradoEm: '2026-11-03', garantiaMeses: 12 }], 'ficha: um envio só, com o que mudou');
    await comAviso(page, 'Guardado.', 'ficha');
    await mostra(g, ['Calorato FN-4', 'Até 03/11/2027', '12 meses'], 'ficha: a garantia calculada');
    await botao(g, 'Mudar a ficha').click();
    f = painel(page, 'Mudar a ficha');
    await f.getByLabel('Número de série (opcional)', EXATO).fill('FN4-1');
    vaiResponder(S, MUDAR_FICHA, 'recusa · a ficha mudou');
    await botao(f, 'Salvar').click();
    await comAviso(page, 'Alguém mudou este aparelho enquanto você olhava. Confira como está agora e tente de novo.', 'a ficha que mudou');
    ok(await sumiu(f), 'a ficha que mudou: o formulário fecha, e a gaveta relê');

    // fora de uso, e de volta pela lista
    await botao(g, 'Tirar de uso').click();
    vaiResponder(S, MUDAR_FICHA, 'gravado · fora de uso', { aparelhos: 'forno fora de uso', ficha: 'forno, fora de uso' });
    await botao(painel(page, 'Tirar de uso?'), 'Tirar de uso').click();
    await foi(() => corpos(S, MUDAR_FICHA).at(-1), { versao: R['aparelho · forno, com a ficha'].versao, emUso: false }, 'fora de uso: o corpo do envio');
    await comAviso(page, 'Fora de uso. As manutenções dele saíram da agenda.', 'fora de uso');
    await mostra(g, ['Fora de uso', 'As manutenções dele saíram da agenda, e voltam quando ele voltar.', 'Voltar a usar'], 'fora de uso: a ficha diz');
    for (const nome of ['Abrir pedido de conserto', 'Parou de funcionar', '＋ Nova manutenção']) await semOBotao(g, nome, `fora de uso: sem "${nome}"`);
    await esc(page, g, null, 'fora de uso: a gaveta');
    ok(await focoEm(page, 'aparelhos-titulo'), 'fora de uso: a linha saiu, e o foco vai ao título da lista');
    vaiResponder(S, MUDAR_FICHA, 'gravado · de volta ao uso', { aparelhos: 'da gerente' });
    await botao(main, 'Voltar a usar: Forno').click();
    await foi(() => corpos(S, MUDAR_FICHA).at(-1), { versao: R['aparelhos · forno fora de uso'].foraDeUso[0].versao, emUso: true }, 'de volta ao uso: o corpo do envio');
    await comAviso(page, 'De volta, com as manutenções dele na agenda.', 'de volta ao uso', 'aparelhos-titulo');
    await mostra(main, ['10 aparelhos'], 'de volta ao uso: volta à lista');

    // o pedido de conserto leva a ficha, e abre na loja do aparelho
    const m = await abrirPainel(page, botao(main, 'Abrir a ficha: Geladeira dos molhos'), 'Geladeira dos molhos', 'conserto: a ficha', ['Frigobom GF-400']);
    await botao(m, 'Abrir pedido de conserto').click();
    const d = painel(page, 'Pedido de conserto');
    const oQueE = d.getByLabel('O que é', EXATO);
    ok(await comOFoco(oQueE), 'conserto: o foco começa no que é');
    ok(await botao(d, 'Abrir o pedido').isDisabled(), 'conserto: sem dizer o que é, o botão espera');
    await oQueE.pressSequentially('A porta não fecha direito');
    await d.getByLabel('Prioridade', EXATO).selectOption('alta');
    vaiResponder(S, CONSERTO, 'pedido · aberto', { ficha: 'molhos, com o pedido' });
    await botao(d, 'Abrir o pedido').click();
    await mandou(() => corpos(S, CONSERTO), { ...R['aparelho · molhos'].conserto.pedido, titulo: 'A porta não fecha direito', prioridade: 'alta' }, 'conserto: o corpo do envio, com a ficha');
    ok(S.envios.at(-1).loja === CENTRO.id, 'conserto: o pedido nasce na loja do aparelho');
    await comAviso(page, 'Pedido aberto. Acompanhe em Tarefas › Manutenção, em Pedidos.', 'conserto');
    await mostra(m, ['Já há um pedido aberto desde hoje, às 10:44'], 'conserto: a ficha mostra o pedido');
    await semOBotao(m, 'Abrir pedido de conserto', 'conserto: um pedido aberto por vez');
    await fim(t, 'a ficha, com a gerente');
  }

  // ───────────────────────────────────────────── parou e voltou, com quem está na loja ─────────────
  {
    const S = servidor({ quem: 'equipe' });
    const t = await abrir(1280, 'aparelhos', S);
    const { page, main } = t;
    await semOBotao(main, '＋ Aparelho pela foto', 'a equipe não cadastra aparelho');
    const g = await abrirPainel(page, botao(main, 'Abrir a ficha: Geladeira dos molhos'), 'Geladeira dos molhos', 'parou: a ficha', ['GF4-00871']);
    for (const nome of ['Mudar a ficha', '＋ Nova manutenção', 'Tirar de uso']) await semOBotao(g, nome, `a equipe não tem "${nome}" na ficha`);
    await botao(g, 'Parou de funcionar').click();
    let d = painel(page, 'Parou de funcionar?');
    await comValor(d.getByLabel('Desde quando está parado', EXATO), HOJE, 'parou: vem com o dia de hoje');
    vaiResponder(S, PARADA, 'gravado · parou', { aparelhos: 'molhos parado, da equipe', ficha: 'molhos parado, da equipe' });
    await botao(d, 'Anotar').click();
    await mandou(() => corpos(S, PARADA), { versao: R['aparelho · molhos, da equipe'].versao, tipo: 'parou', dia: HOJE }, 'parou: o corpo do envio');
    await comAviso(page, 'Anotado: parou em 28/01.', 'parou');
    await mostra(g, ['Parado desde quinta, 28/01', 'Voltou a funcionar'], 'parou: a ficha diz');
    await mostra(main, ['Geladeira dos molhos está sem funcionar'], 'parou: a lista avisa no alto');
    await botao(g, 'Abrir pedido de conserto').click();
    d = painel(page, 'Pedido de conserto');
    await comValor(d.getByLabel('O que é', EXATO), 'Geladeira dos molhos: parou de funcionar', 'parado, o pedido já vem escrito');
    await comValor(d.getByLabel('Prioridade', EXATO), 'alta', 'parado, o pedido vem com prioridade alta');
    await esc(page, d, g, 'o pedido do aparelho parado');
    await botao(g, 'Voltou a funcionar').click();
    d = painel(page, 'Voltou a funcionar?');
    await d.getByLabel('Observação (opcional)', EXATO).fill('Era o disjuntor.');
    vaiResponder(S, PARADA, 'gravado · voltou', { aparelhos: 'da equipe', ficha: 'molhos voltou, da equipe' });
    await botao(d, 'Anotar').click();
    await mandou(() => corpos(S, PARADA), { versao: R['aparelho · molhos parado, da equipe'].versao, tipo: 'voltou', dia: HOJE, nota: 'Era o disjuntor.' }, 'voltou: o corpo do envio', 2);
    await comAviso(page, 'Anotado: voltou a funcionar em 28/01.', 'voltou');
    await mostra(g, ['Sem novidade', 'Parou de funcionar'], 'voltou: a ficha diz');
    vaiResponder(S, PARADA, 'recusa · já está parado', { ficha: 'molhos parado, da equipe' });
    await botao(g, 'Parou de funcionar').click();
    await botao(painel(page, 'Parou de funcionar?'), 'Anotar').click();
    await comAviso(page, 'Já está anotado como parado desde quinta, 28/01.', 'parou de novo');
    await mostra(g, ['Parado desde quinta, 28/01'], 'parou de novo: a ficha relê');
    await fim(t, 'parou e voltou');
  }

  // ───────────────────────────────────────────── a manutenção nova e a outra loja, com a presidente ─────────────
  {
    const S = servidor();
    const t = await abrir(1280, 'agenda', S);
    const { page, main } = t;
    await botao(main, '＋ Nova manutenção').click();
    const f = painel(page, 'Nova manutenção');
    await mostra(f, ['Escolha a loja'], 'nova da loja: a loja não vem escolhida');
    ok(await botao(f, 'Incluir na agenda').isDisabled(), 'nova da loja: sem a loja, o botão espera');
    await f.getByLabel('Loja', EXATO).selectOption(CENTRO.id);
    await f.getByLabel('Serviço', EXATO).selectOption('gordura');
    await escolhaPeloNome(f, 'A cada 90 dias').check();
    vaiResponder(S, INCLUIR, 'recusa · a mesma manutenção');
    await botao(f, 'Incluir na agenda').click();
    await mostra(f, ['Esta manutenção já está na agenda desta loja.'], 'nova da loja: a repetida não entra, e o formulário fica');
    const id = await mandou(() => corpos(S, INCLUIR), { lojaId: CENTRO.id, chave: 'gordura', empresa: true, nome: 'Caixa de gordura', origem: 'referencia', prazoN: 90, prazoUnidade: 'dia', folga: 10 }, 'nova da loja: a referência vai como referência');
    await f.getByLabel('Serviço', EXATO).selectOption('oleo');
    await f.getByLabel('Quantos litros cabem no recipiente', EXATO).fill('100');
    await f.getByLabel('Quantos litros tem agora', EXATO).fill('140');
    await botao(f, 'Incluir na agenda').click();
    await mostra(f, ['Tem mais do que cabe: confira os dois números.'], 'o óleo: tem mais do que cabe');
    await f.getByLabel('Quantos litros tem agora', EXATO).fill('40,5');
    await f.getByLabel('Quantos litros entram por dia (opcional)', EXATO).fill('3');
    vaiResponder(S, INCLUIR, 'gravado · na agenda');
    await botao(f, 'Incluir na agenda').click();
    await mandou(() => corpos(S, INCLUIR), { lojaId: CENTRO.id, chave: 'oleo', empresa: true, nome: 'Óleo usado', folga: 7, cabe: 100, tem: 40.5, porDia: 3 }, 'o óleo: sem prazo, com os litros', 2);
    ok(corpos(S, INCLUIR)[1]?.id === id, 'nova da loja: a tentativa seguinte leva o mesmo id');
    await comAviso(page, 'Está na agenda.', 'nova da loja');

    // o aparelho que vai para a outra loja, onde já há um com o mesmo nome
    await parte(page, 'Aparelhos');
    const g = await abrirPainel(page, botao(main, 'Abrir a ficha: Ar-condicionado do fundo, Loja Centro'), 'Ar-condicionado do fundo', 'outra loja: a ficha', ['Brisa 36']);
    await botao(g, 'Mudar de loja').click();
    const d = painel(page, 'Mudar de loja');
    await comValor(d.getByLabel('Vai para', EXATO), NORTE.id, 'outra loja: com uma só, ela já vem');
    vaiResponder(S, DE_LOJA, 'recusa · nome repetido');
    await botao(d, 'Mudar').click();
    await mostra(d, ['Já existe um aparelho com este nome nesta loja.'], 'outra loja: o nome repetido fica no quadro');
    await d.getByLabel('Nome na outra loja (opcional)', EXATO).pressSequentially('Ar-condicionado do estoque');
    vaiResponder(S, DE_LOJA, 'gravado · mudou de loja', { aparelhos: 'com o ar na Loja Norte' });
    await botao(d, 'Mudar').click();
    await mandou(() => corpos(S, DE_LOJA), { versao: R['aparelho · ar2, da presidente'].versao, lojaId: NORTE.id, nome: 'Ar-condicionado do estoque' }, 'outra loja: o corpo do envio', 2);
    ok(corpos(S, DE_LOJA)[0].id === corpos(S, DE_LOJA)[1]?.id, 'outra loja: a tentativa seguinte leva o mesmo id');
    await comAviso(page, 'Agora é da Loja Norte. O que foi anotado antes continua na loja de onde ele saiu.', 'outra loja', 'aparelhos-titulo');
    ok(await sumiu(g), 'outra loja: a ficha fecha');
    await mostra(main, ['Loja Centro: 36.000 BTU/h', 'Loja Norte: 66.000 BTU/h', 'Fora de uso'], 'outra loja: a soma de cada loja muda');
    await fim(t, 'a manutenção nova e a outra loja');
  }

  // ───────────────────────────────────────────── a primeira vez: o cadastro pela foto ─────────────
  {
    const [loja] = R['aparelhos · primeira vez'].lojas;
    const S = servidor({ agenda: R['agenda · primeira vez'], aparelhos: R['aparelhos · primeira vez'] });
    const t = await abrir(1280, 'agenda', S, { espera: 'text="Nenhum aparelho cadastrado ainda"' });
    const { page, main } = t;
    await botao(main, 'Fotografar a primeira').click();
    const f = painel(page, 'Cadastrar pela foto');
    const soltar = segurar(S, ETIQUETA);
    await escolherFoto(page, f, 'Foto da etiqueta');
    await mostra(f, ['Lendo a etiqueta…', 'Seguir sem a foto'], 'cadastro: a foto sendo lida');
    await f.getByLabel('Nome', EXATO).pressSequentially('Geladeira da cozinha');
    await f.getByLabel('Tipo', EXATO).selectOption('frio');
    await f.getByLabel('Marca e modelo', EXATO).pressSequentially('Nevasul 600');
    await botao(f, 'Cadastrar').click();
    await mostra(f, ['A foto ainda está sendo lida. Espere um instante, ou toque em "Seguir sem a foto".'], 'cadastro: com a foto sendo lida, espera');
    soltar();
    await mostra(f, ['Li a etiqueta. Confira antes de guardar.'], 'cadastro: a etiqueta lida');
    await comValor(f.getByLabel('Número de série (opcional)', EXATO), 'RS6-20417', 'cadastro: a leitura entra no campo em branco');
    await comValor(f.getByLabel('Marca e modelo', EXATO), 'Nevasul 600', 'cadastro: o que a pessoa escreveu não é trocado');
    await f.getByLabel('Garantia, em meses', EXATO).pressSequentially('12');
    vaiResponder(S, CADASTRAR, 'gravado · o primeiro aparelho', { agenda: 'só o aparelho', aparelhos: 'só o primeiro', ficha: 'o primeiro' });
    await botao(f, 'Cadastrar').click();
    await mandou(
      () => corpos(S, CADASTRAR),
      { lojaId: loja.id, nome: 'Geladeira da cozinha', tipo: 'frio', marcaModelo: 'Nevasul 600', serie: 'RS6-20417', garantiaMeses: 12, etiquetaRef: R['etiqueta · lida'].etiquetaRef },
      'cadastro: um envio só, com a foto e o que foi conferido',
    );
    await comAviso(page, 'Aparelho cadastrado.', 'cadastro');
    const g = painel(page, 'Geladeira da cozinha');
    await mostra(g, ['Sem a data da compra. Está na nota ou no manual.', 'Ver a foto da etiqueta', '＋ Nova manutenção'], 'cadastro: a ficha dele abre, e de lá se inclui a manutenção');
    await esc(page, g, null, 'cadastro: a ficha');
    await mostra(main, ['Nenhuma manutenção na agenda ainda', 'Inclua a primeira: a caixa de gordura, a coifa, o filtro do ar-condicionado.'], 'cadastro: a agenda, ainda sem manutenção');
    ok(await focoEm(page, 'agenda-titulo'), 'cadastro: o botão da primeira vez sumiu, e o foco vai ao título da lista');
    // a foto que não deu para ler também fica guardada
    S.etiqueta = 'sem leitura';
    await parte(page, 'Aparelhos');
    await botao(main, '＋ Aparelho pela foto').click();
    await escolherFoto(page, f, 'Foto da etiqueta');
    await mostra(f, ['Não consegui ler agora. A foto fica guardada: escreva a marca e o modelo.'], 'cadastro: a foto que não deu para ler');
    await comValor(f.getByLabel('Marca e modelo', EXATO), '', 'cadastro: sem leitura, nada é inventado');
    await esc(page, f, null, 'cadastro: a segunda foto');
    await fim(t, 'a primeira vez');
  }

  // ───────────────────────────────────────────── a lista: os filtros, a leitura mais nova e a que falhou ─────────────
  {
    const S = servidor();
    const t = await abrir(1280, 'agenda', S);
    const { page, main } = t;
    await situacao(main, 'Atrasadas 2').click();
    await mostra(main, ['2 de 14 manutenções'], 'filtros: a situação');
    await main.locator('#agenda-busca').pressSequentially('GORDURA');
    await mostra(main, ['1 de 14 manutenções'], 'filtros: a busca, sem ligar para maiúscula nem acento');
    ok((await situacao(main, 'Todas 2').count()) === 1, 'filtros: a contagem acompanha a busca');
    await main.locator('#agenda-loja').selectOption(NORTE.id);
    await mostra(main, ['Nada com esse filtro', 'Mude a busca, a loja ou a situação.'], 'filtros: nada com os três');
    await situacao(main, 'Todas 1').click();
    ok(await ate(async () => (await botao(main, 'Abrir: Caixa de gordura, Limpeza, Loja Norte').count()) === 1), 'filtros: a da outra loja aparece');
    await fim(t, 'os filtros');
  }
  /** A aba some e volta: a tela relê na hora, sem esperar o minuto. */
  const voltarAAba = (page) =>
    page.evaluate(() => {
      for (const estado of ['hidden', 'visible']) {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => estado });
        document.dispatchEvent(new Event('visibilitychange'));
      }
    });
  {
    const S = servidor({ quem: 'gerente' });
    const t = await abrir(1280, 'agenda', S);
    const { page, main } = t;
    const antes = lidas(S, AGENDA).length;
    const soltar = segurar(S, AGENDA);
    await voltarAAba(page);
    ok(await ate(() => lidas(S, AGENDA).length === antes + 1), 'releitura: a primeira chegou, e a resposta demora');
    S.agenda = R['agenda · gordura com 60 dias'];
    await voltarAAba(page);
    await mostra(main, ['Era em quarta, 23/12/2026.'], 'releitura: a segunda mostra o que mudou');
    soltar();
    await dormir(400);
    await mostra(main, ['Era em quarta, 23/12/2026.'], 'releitura: a velha chega depois, e não volta por cima', 0);
    // sem conexão, a lista fica, com o aviso; a recusa tira
    S.semRede = true;
    await voltarAAba(page);
    await mostra(main, ['Sem conexão com o servidor. A lista é a da leitura de antes.', '9 manutenções'], 'releitura: sem conexão, a lista fica com o aviso');
    S.semRede = false;
    await botao(main, 'Tentar de novo').click();
    ok(await ate(async () => (await botao(main, 'Tentar de novo').count()) === 0), 'releitura: a conexão voltou, e o aviso sai');
    vaiResponder(S, AGENDA, 'recusa · sem acesso');
    await voltarAAba(page);
    await mostra(main, [R['recusa · sem acesso'].message], 'releitura: quem perdeu o acesso lê o motivo');
    ok((await page.locator('#agenda-titulo').count()) === 0, 'releitura: e a lista sai da tela');
    await fim(t, 'a releitura');
  }

  // ───────────────────────────────────────────── por onde se chega, e quem vê o quê ─────────────
  {
    // o endereço que abre direto na gaveta
    const S = servidor({ quem: 'gerente' });
    let t = await abrir(1280, 'agenda', S, { caminho: `/manutencao?parte=agenda&abrir=${DUTO}` });
    await mostra(painel(t.page, 'Coifa e duto'), ['Próxima: quarta, 10/02'], 'o endereço de um aviso abre a gaveta da manutenção');
    await fim(t, 'o endereço que abre');

    // a loja escolhida no alto da tela vale para tudo
    const doNorte = servidor({ noAlto: NORTE.id, agenda: R['agenda · a loja do seletor'] });
    t = await abrir(1280, 'agenda', doNorte);
    await mostra(t.main, ['Chegou a hora de 1 manutenção', 'Nada atrasado.', '5 manutenções'], 'a loja do alto: só o que é dela');
    ok((await t.main.locator('#agenda-loja').count()) === 0, 'a loja do alto: com uma loja só, não há o que escolher');
    ok(doNorte.pedidos.length > 0 && doNorte.pedidos.every((x) => x.loja === NORTE.id), 'a loja do alto: toda chamada diz a loja');
    await fim(t, 'a loja do alto');

    // quem só usa os pedidos não pede nada da agenda
    const soPedidos = servidor();
    t = await abrir(1280, 'pedidos', soPedidos);
    await foi([...new Set(soPedidos.tentativas)], [PEDIDOS], 'nos pedidos, nada da agenda é lido');
    ok((await botao(t.page, 'Novo pedido').count()) === 1, 'nos pedidos, "Novo pedido" continua');
    await parte(t.page, 'Agenda');
    await mostra(t.main, ['14 manutenções'], 'dos pedidos à agenda');
    await semOBotao(t.page, 'Novo pedido', 'na agenda, "Novo pedido" não aparece');
    await fim(t, 'os pedidos');

    // Configurações › Manutenção é da presidente: a gerente não tem o item, e a página diz por quê a quem chegar pelo endereço
    const noMenu = (page) => page.locator('aside a[href="/config/manutencao"] >> visible=true');
    t = await abrir(1280, 'ajustes');
    ok(await ate(async () => (await noMenu(t.page).count()) === 1), 'a presidente tem Configurações › Manutenção no menu');
    await fim(t, 'os ajustes, no menu da presidente');
    const daGerente = servidor({ quem: 'gerente', acesso: { perm: { ...PERM, checklist: VE_E_MUDA } } });
    t = await abrir(1280, 'ajustes', daGerente, { espera: 'text="Estes ajustes são do presidente"' });
    await botao(t.page.locator('aside'), 'Configurações').click();
    ok(await ate(async () => (await t.page.locator('aside a[href="/config/cozinha"] >> visible=true').count()) === 1), 'a gerente vê os ajustes que são dela no menu');
    ok((await noMenu(t.page).count()) === 0, 'e não vê os da manutenção');
    ok(!daGerente.tentativas.length, 'na página que não é dela, nada é pedido ao servidor');
    await fim(t, 'os ajustes, no menu da gerente');
  }

  // ───────────────────────────────────────────── os ajustes ─────────────
  {
    const S = servidor();
    const t = await abrir(1280, 'ajustes', S);
    const { page, main } = t;
    const campo = (chave) => main.locator(`#manutencao-ajustes-${chave}`);
    const versaoDe = (loja) => S.ajustes[loja.id].ajustes.versao;
    const salvar = botao(main, 'Salvar alterações');
    let versao = versaoDe(CENTRO);
    await campo('folgaEquipe').selectOption('7');
    await campo('prazoCurto').selectOption('avisar');
    await campo('gerenteVeValor').click();
    await mostra(main, ['3 alterações ainda não salvas'], 'ajustes: as três por salvar');
    ok(await main.getByLabel('Loja', EXATO).isDisabled(), 'ajustes: com alteração por salvar, a loja não troca');

    // o que a pessoa mexe enquanto salva continua na tela
    const soltar = segurar(S, SALVAR);
    await salvar.click();
    ok(await ate(() => corpos(S, SALVAR).length === 1), 'ajustes: o envio saiu');
    await campo('lembrar').click();
    soltar();
    await comAviso(page, 'Ajustes salvos.', 'ajustes');
    await foi(corpos(S, SALVAR), [{ versao, lojaId: CENTRO.id, folgaEquipe: 7, prazoCurto: 'avisar', gerenteVeValor: true }], 'ajustes: um envio só, com o que mudou');
    await mostra(main, ['1 alteração ainda não salva'], 'ajustes: o que mudou no meio do salvar continua por salvar');
    await botao(main, 'Descartar').click();
    ok(await focoEm(page, 'manutencao-ajustes-titulo'), 'ajustes: a barra some, e o foco vai ao título');

    // outra pessoa mudou antes: a tela relê, e o que esta mexeu fica
    const tres = R['ajustes · Loja Centro'].ajustes.tarefas.slice(0, 3);
    gravarAjustes(S, { versao: versaoDe(CENTRO), lojaId: CENTRO.id, tarefas: tres });
    await campo('folgaEquipe').selectOption('1');
    vaiResponder(S, SALVAR, 'recusa · os ajustes mudaram');
    await salvar.click();
    await mostra(main, ['Não foi possível salvar: alguém mudou os ajustes enquanto você estava aqui. O que você mexeu continua na tela: confira e salve de novo.'], 'ajustes que mudaram: o motivo');
    ok(await ate(async () => (await botao(main, 'Tirar: Lavar a lixeira').count()) === 0), 'ajustes que mudaram: a tela relê');
    await comValor(campo('folgaEquipe'), '1', 'ajustes que mudaram: o que a pessoa mexeu fica');
    versao = versaoDe(CENTRO);
    await salvar.click();
    await foi(() => corpos(S, SALVAR).at(-1), { versao, lojaId: CENTRO.id, folgaEquipe: 1 }, 'ajustes que mudaram: salva por cima da versão nova');
    await comAviso(page, 'Ajustes salvos.', 'ajustes que mudaram');

    // as tarefas de todo dia: a busca espera a pessoa parar de escrever
    await botao(main, 'Escolher as tarefas').click();
    const d = painel(page, 'As tarefas de todo dia');
    await mostra(d, ['3 escolhidas.', 'Conferir o estoque de gás'], 'tarefas: a escolha');
    const busca = d.getByLabel('Tarefa', EXATO);
    ok(await comOFoco(busca), 'tarefas: o foco começa na busca');
    const procuradas = lidas(S, PROCURAR).length;
    await busca.pressSequentially('freezer', { delay: 40 });
    ok(await ate(async () => (await d.getByRole('checkbox').count()) === 1), 'tarefas: a busca acha uma');
    await foi(lidas(S, PROCURAR).slice(procuradas).map((x) => x.q), [{ lojaId: CENTRO.id, busca: 'freezer' }], 'tarefas: um pedido só, quando a pessoa para de escrever');
    await busca.fill('');
    await d.getByRole('checkbox', { name: /^Conferir o estoque de gás/ }).check();
    await mostra(d, ['4 escolhidas.'], 'tarefas: mais uma');
    await botao(d, 'Usar estas').click();
    await botao(main, `Tirar: ${tres[2]}`).click();
    versao = versaoDe(CENTRO);
    await salvar.click();
    await foi(() => corpos(S, SALVAR).at(-1), { versao, lojaId: CENTRO.id, tarefas: [tres[0], tres[1], 'Conferir o estoque de gás'] }, 'tarefas: a lista inteira vai no envio');
    await comAviso(page, 'Ajustes salvos.', 'tarefas');

    // a outra loja, que nunca ligou
    await main.getByLabel('Loja', EXATO).selectOption(NORTE.id);
    await mostra(main, ['Nenhuma escolhida: o quadro "Todo dia" não aparece na agenda.'], 'a outra loja: os ajustes dela');
    await campo('lembrar').click();
    await salvar.click();
    await foi(() => corpos(S, SALVAR).at(-1), { versao: '0', lojaId: NORTE.id, lembrar: true }, 'a outra loja: o lembrete ligado só nela');
    await comAviso(page, 'Lembrete ligado para esta loja.', 'a outra loja');
    await fim(t, 'os ajustes');
  }
}
