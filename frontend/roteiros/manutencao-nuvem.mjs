// Roteiro de tela — A MANUTENÇÃO PREVENTIVA, O QUE É SÓ DA NUVEM (fases M2 e M3, mig 641 — `mockups/regem-manutencao-preventiva.html`): o que
// cada aparelho já custou e a conta "Consertar ou trocar?", os orçamentos lado a lado, "Queimou com a luz" e os ajustes dos dois lados.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `manutencao-nuvem-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela
// `manutencao-nuvem-roteiro-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). As da agenda e dos
// aparelhos ("da agenda · …") saem do mesmo banco. Nomes e números são inventados.
//
//  • Em cada largura, com CADA peça ABERTA: a agenda com "O que pede você" dos dois lados, os aparelhos com a conta, a ficha, os orçamentos,
//    pedir e mandar com o PIN, a luz com a pergunta, o caso em cada momento, cada diálogo e os ajustes juntos — sem barra para o lado, nada
//    fora da janela, nenhum texto vazando nem esmagado, com o valor de um milhão; o Esc fecha só o painel de cima.
//  • Numa largura: o corpo de cada envio, campo a campo (V100, V158); a resposta que se perdeu, repetida com o mesmo id (V149) e, no envio às
//    empresas, com a mesma tentativa (V142); quem chegou depois (V141); a falha da nuvem que não tira a agenda da tela (V37); só a leitura
//    mais nova (V64); para onde vai o foco; quem pode o quê; e o ajuste que só um dos lados salvou.
//
// Cada parte corre sozinha: a que para não esconde o resultado das outras. `SO_A_PARTE=conserto` roda só as partes com esse nome.
import { readFileSync } from 'node:fs';
import { PIN, fraseDe, noPasso, oPin } from './compras-simuladas.mjs';
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { comOFoco, corpoDo, fotoDoVisor, provas, segurar } from './cozinha.mjs';
import { ate, avisou, botao, chega, conferencias, dormir, focoEm, painel, relogioEm, semAvisos, sumiu } from './medidas.mjs';

const R = JSON.parse(readFileSync(new URL('./manutencao-nuvem-respostas.json', import.meta.url), 'utf8'));
/** O relógio do navegador fica no dia das respostas: quinta, 28/01/2027, às 10:40; e, na manhã da queda, quarta às 09:10. */
const [HOJE, ONTEM] = [R['caso · vistoria hoje'].hoje, R['caso · falta pedir'].hoje];
const AGORA = Date.parse(`${HOJE}T10:40:00-03:00`);
const NA_MANHA = Date.parse(`${ONTEM}T09:10:00-03:00`);
const LARGURAS_DA_FOTO = [320, 375, 1440];
const alturaDe = (w) => (w < 700 ? 820 : 900);
const EXATO = { exact: true };

const [CENTRO, NORTE] = R['da agenda · agenda · hoje'].lojas;
const [MOLHOS, BATATA, FORNO] = ['conserto · molhos', 'conserto · batata', 'conserto · nada ainda'].map((x) => R[x].id);
const [DUTO, GORDURA] = ['duto', 'gordura'].map((x) => R[`da agenda · servico · ${x}`].id);
const DO_FORNO = R['orcamento · sem o envio'].id;
const O_CASO = R['caso · vistoria hoje'].id;
const [Q_CENTRO, Q_NORTE] = R['luz · com a pergunta'].perguntas;
const FOTO_NOVA = 'https://arquivos.exemplo/midia/foto-nova.jpg';
const SEM_RESPOSTA = 'Sem conexão com o servidor. Não deu para confirmar: tente de novo, e nada entra duas vezes.';
const TOPO = 'manutencao-topo';

const VE_E_MUDA = { ver: true, editar: true };
const PERM = { meu_dia: VE_E_MUDA, manutencao: VE_E_MUDA };
const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Ana Prado', perm: PERM },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: CENTRO.id, perm: PERM },
  equipe: { cat: 'execucao', perfil: 'execucao', nome: 'Rafael Souza', uni: CENTRO.id, perm: PERM },
};
const DE_QUEM = { presidente: '', gerente: ', da gerente', equipe: ', da equipe' };
/** A mesma resposta com um milhão em cada valor: é o maior que a tela recebe (ERR-2003). */
const comMilhao = (x) => JSON.parse(JSON.stringify(x).replace(/(R\$\s)[\d.]+,\d{2}/g, (_, rs) => `${rs}1.000.000,00`));

// ───────────────────────────────────────────── o servidor simulado ─────────────────
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const N = '/manutencao-nuvem';
const AGENDA = 'GET /manutencao/agenda';
const SERVICO = 'GET /manutencao/agenda/:id';
const APARELHOS = 'GET /manutencao/aparelhos';
const FICHA = 'GET /manutencao/aparelhos/:id';
const PARADA = 'POST /manutencao/aparelhos/:id/parada';
const PEDIDO = 'POST /manutencao';
const FOTO = 'POST /midia/upload';
const PEDE = `GET ${N}/pede`;
const CONSERTOS = `GET ${N}/consertos`;
const CONSERTO = `GET ${N}/consertos/:id`;
const ANOTAR = `POST ${N}/consertos/:id/conserto`;
const PRECO = `POST ${N}/consertos/:id/preco-de-um-novo`;
const DECIDIR = `POST ${N}/consertos/:id/decisao`;
const DESFAZER = `POST ${N}/consertos/:id/desfazer`;
const NOVO = `GET ${N}/orcamentos/novo`;
const EMPRESAS = `GET ${N}/orcamentos/empresas`;
const LER_PIN = `GET ${N}/orcamentos/pin`;
const DO_SERVICO = `GET ${N}/orcamentos/do-servico/:id`;
const ORCAMENTO = `GET ${N}/orcamentos/:id`;
const PEDIR = `POST ${N}/orcamentos`;
const PREVIA = `POST ${N}/orcamentos/:id/previa`;
const MANDAR = `POST ${N}/orcamentos/:id/mandar`;
const RESOLVER = `POST ${N}/orcamentos/:id/resolver`;
const RESPOSTA = `POST ${N}/orcamentos/:id/resposta`;
const ESCOLHER = `POST ${N}/orcamentos/:id/escolher`;
const ENCERRAR = `POST ${N}/orcamentos/:id/encerrar`;
const LUZ = `GET ${N}/luz`;
const CASO_NOVO = `GET ${N}/luz/novo`;
const QUEDA = `POST ${N}/luz/quedas/:id/resposta`;
const ABRIR = `POST ${N}/luz/casos`;
const CASO = `GET ${N}/luz/casos/:id`;
const MUDAR_CASO = `PUT ${N}/luz/casos/:id`;
const PASSO = `POST ${N}/luz/casos/:id/passo`;
const DESFAZER_PASSO = `POST ${N}/luz/casos/:id/desfazer`;
/** Os ajustes dos dois lados: a agenda (que desce à loja) e o que é só da nuvem. */
const AJUSTES = { agenda: 'GET /manutencao/ajustes', nuvem: `GET ${N}/ajustes` };
const SALVAR = { agenda: 'PUT /manutencao/ajustes', nuvem: `PUT ${N}/ajustes` };
const ladoDe = (rotas, rota) => Object.keys(rotas).find((lado) => rotas[lado] === rota);

const chave = (rota, id) => (id ? `${rota} ${id}` : rota);
const resposta = (nome) => (typeof nome === 'string' ? R[nome] : nome);
/** Daqui em diante, cada leitura devolve isto: `[rota, nome gravado ou a resposta, id]`. Sem o id, é o da própria resposta. */
function passaAValer(S, lista) {
  for (const [rota, nome, id] of lista) S.le.set(chave(rota, id ?? (rota.includes(':id') ? resposta(nome).id : null)), resposta(nome));
}
/** O que o servidor responde a cada pessoa em 28/01, antes de qualquer gravação. */
const deHoje = (quem) => {
  const [dela, ficha, servico] = [(x) => `${x}${DE_QUEM[quem]}`, (x) => [FICHA, `da agenda · aparelho · ${x}${DE_QUEM[quem]}`], (x) => [SERVICO, `da agenda · servico · ${x}${DE_QUEM[quem]}`]];
  return [
    [AGENDA, dela('da agenda · agenda · hoje')],
    [APARELHOS, dela('da agenda · aparelhos · hoje')],
    [PEDE, dela('pede · hoje')],
    [CONSERTOS, dela('consertos · hoje')],
    [LUZ, dela('luz · hoje')],
    [CASO, dela('caso · vistoria hoje')],
    ...['molhos', 'batata'].flatMap((x) => [ficha(x), [CONSERTO, dela(`conserto · ${x}`)]]),
    ...['duto', 'gordura'].map(servico),
    [DO_SERVICO, dela('orcamento do servico · duto'), DUTO],
    [DO_SERVICO, dela('orcamento do servico · gordura'), GORDURA],
    [ORCAMENTO, dela('orcamento · duto')],
    [ORCAMENTO, dela('orcamento · molhos')],
    [NOVO, 'orcamento novo · duto, com um aberto', DUTO],
    [NOVO, 'orcamento novo · gordura', GORDURA],
    [NOVO, 'orcamento novo · molhos', MOLHOS],
    [CASO_NOVO, 'caso novo · freezer da batata', BATATA],
    [LER_PIN, 'pin · criado'],
  ];
};
/** Na manhã da queda, 27/01: a pergunta de pé, e nenhum caso ainda. */
const naManha = (quem) => {
  const s = quem === 'presidente' ? '' : ', da equipe';
  return [
    [LUZ, `luz · com a pergunta${s}`],
    [PEDE, `pede · com a pergunta${s}`],
    [AGENDA, 'da agenda · agenda · na manhã da queda, da equipe'],
    [APARELHOS, 'da agenda · aparelhos · na manhã da queda, da equipe'],
    [FICHA, 'da agenda · aparelho · batata, na manhã da queda, da equipe'],
    [CONSERTO, 'conserto · batata, na manhã da queda, da equipe'],
  ];
};
function servidor({ quem = 'presidente', vale = [], ...mudou } = {}) {
  const S = {
    quem,
    relogio: AGORA,
    le: new Map(),
    ajustes: {
      agenda: { [CENTRO.id]: R['da agenda · ajustes · Loja Centro'], [NORTE.id]: R['da agenda · ajustes · Loja Norte'] },
      nuvem: { [CENTRO.id]: R['ajustes · Loja Centro'], [NORTE.id]: R['ajustes · Loja Norte'] },
    },
    /** Cada chamada que chegou: a rota (com `:id`), a consulta e a loja do cabeçalho. */
    pedidos: [],
    /** Cada envio que chegou, com o corpo campo a campo. */
    envios: [],
    /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
    desconhecidos: [],
    /** rota → a promessa que a PRÓXIMA chamada espera (`segurar`). */
    portoes: {},
    /** rota → quantas vezes ainda responde 500. */
    falhas: {},
    /** rota → quantas vezes o pedido ainda chega e a resposta se perde. */
    cortes: {},
    /** rota → o que as próximas gravações devolvem (`vaiResponder`). */
    proximas: {},
    ...mudou,
  };
  passaAValer(S, [...deHoje(quem), ...vale]);
  return S;
}
/** A próxima gravação da rota devolve isto, e daí em diante as leituras são as de `vale` (uma função recebe o corpo que chegou). */
const vaiResponder = (S, rota, nome, vale = []) => (S.proximas[rota] ??= []).push({ corpo: resposta(nome), vale });
/** Os ajustes gravados com o que a tela mandou: só os campos que vieram mudam, e a versão anda. */
function gravarAjustes(S, lado, { versao, lojaId, ...mudou }) {
  const antes = S.ajustes[lado][lojaId];
  return (S.ajustes[lado][lojaId] = { ...antes, ajustes: { ...antes.ajustes, ...mudou, versao: String(BigInt(versao) + 1n) } });
}

/** O que o servidor responde a esta chamada, na hora em que ela chega. Nada = não conhece. */
function aoChegar(S, rota, { id, q, corpo, cortada }) {
  const proxima = cortada ? S.proximas[rota]?.[0] : S.proximas[rota]?.shift();
  if (proxima) {
    passaAValer(S, typeof proxima.vale === 'function' ? proxima.vale(corpo) : proxima.vale);
    // O que já entrou, mandado de novo com o mesmo id: a resposta diz que é repetido.
    if (cortada) proxima.corpo = { ...proxima.corpo, repetido: true };
    return proxima.corpo;
  }
  if (rota === FOTO) return { url: FOTO_NOVA, path: 'midia/foto-nova.jpg', mime: 'image/jpeg', tamanho: 1 };
  if (rota === EMPRESAS) return R[`empresas · ${{ '': 'tudo', exa: 'exa' }[q.get('busca') ?? ''] ?? 'nada'}`];
  if (rota === PREVIA) return R[corpo.empresas.length > 1 ? 'previa · as três, com o PIN' : 'previa · uma, conhecida'];
  const [lido, salvo] = [ladoDe(AJUSTES, rota), ladoDe(SALVAR, rota)];
  if (lido) return S.ajustes[lido][q.get('lojaId')] ?? Object.values(S.ajustes[lido])[0];
  if (salvo) return gravarAjustes(S, salvo, corpo);
  return S.le.get(chave(rota, id ?? q.get('servicoId') ?? q.get('aparelhoId')));
}
const menosUma = (contas, rota) => contas[rota] > 0 && !!contas[rota]--;

async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  const metodo = req.method();
  const rota = `${metodo} ${p.replace(UUID, ':id')}`;
  if (!/^\/manutencao(-nuvem)?(\/|$)/.test(p) && rota !== FOTO) return doResto(route, metodo, p);
  const loja = req.headers()['x-unidade-id'] ?? null;
  const corpo = metodo === 'GET' ? null : corpoDo(req);
  const id = p.match(UUID)?.[0] ?? null;
  S.pedidos.push({ rota, id, q: Object.fromEntries(u.searchParams), loja });
  if (corpo) S.envios.push({ rota, id, corpo, loja });
  // A resposta é a da hora em que o pedido chegou: a leitura segurada volta com o que valia antes.
  const falhou = menosUma(S.falhas, rota);
  const cortada = !falhou && menosUma(S.cortes, rota);
  const r = falhou ? null : aoChegar(S, rota, { id, q: u.searchParams, corpo, cortada });
  if (S.portoes[rota]) {
    const portao = S.portoes[rota];
    delete S.portoes[rota];
    await portao;
  }
  if (cortada) return route.abort('connectionreset');
  if (falhou) return responder(route, { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }, 500);
  if (!r) {
    S.desconhecidos.push(`${metodo} ${p}${u.search}`);
    return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
  }
  if (r.code) {
    const { status, ...recusa } = r;
    return responder(route, { statusCode: status, ...recusa }, status);
  }
  return responder(route, r, metodo === 'POST' ? 201 : 200);
}
/** O resto do app, vazio. */
function doResto(route, metodo, p) {
  if (p === '/modulos/meus') return responder(route, {});
  if (p === '/tarefas-instancias/politica-foto') return responder(route, { conclusao: false, parcial: false });
  return responder(route, metodo === 'GET' ? [] : {});
}
const corpos = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
const lidas = (S, rota) => S.pedidos.filter((x) => x.rota === rota);

export default async function roteiroManutencaoNuvem({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  const { mostra, semOTrecho, foi, mandou } = provas(ok);
  const soEsta = process.env.SO_A_PARTE;
  async function passo(nome, fazer) {
    if (soEsta && !nome.includes(soEsta)) return;
    try {
      await fazer();
    } catch (e) {
      ok(false, `${nome}: parou (${umaLinha(e?.message, 600)})`);
    }
  }

  const ONDE = {
    agenda: ['/manutencao?parte=agenda', '#agenda-titulo'],
    aparelhos: ['/manutencao?parte=aparelhos', '#aparelhos-titulo'],
    luz: ['/manutencao?parte=luz', '#luz-titulo'],
    ajustes: ['/config/manutencao', '#manutencao-ajustes-titulo'],
  };
  async function abrir(w, onde, S = servidor(), { caminho = ONDE[onde][0], espera = ONDE[onde][1] } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await relogioEm(ctx, S.relogio);
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), tokenFalso(PESSOAS[S.quem]));
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('https://arquivos.exemplo/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: fotoDoVisor().buffer }));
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
  const escolha = (g, nome) => g.getByRole('radio', { name: new RegExp(`^${nome}`) });
  const caixa = (g, nome) => g.getByRole('checkbox', { name: new RegExp(`^${nome}`) });
  const campo = (g, nome) => g.getByLabel(nome, EXATO);
  async function escolherFoto(page, d, rotulo) {
    const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 8000 }), d.getByText(rotulo, EXATO).click()]);
    await fc.setFiles([fotoDoVisor()]);
  }
  /** O campo tem este valor, até o prazo. */
  async function comValor(onde, esperado, rotulo) {
    let veio = '';
    const certo = await ate(async () => (veio = await onde.inputValue().catch(() => '')) === esperado, 3000);
    ok(certo, `${rotulo}${certo ? '' : ` (está: ${umaLinha(JSON.stringify(veio), 300)})`}`);
  }
  const semOBotao = async (loc, nome, rotulo) => ok((await botao(loc, nome).count()) === 0, rotulo);
  /** O aviso do canto. `foco` = onde ele tem de estar depois da resposta: olhado com o aviso ainda na tela, que fechá-lo já leva o foco embora. */
  async function comAviso(page, texto, rotulo, foco = null) {
    ok(await avisou(page, texto), `${rotulo}: o aviso`);
    if (foco) ok(await focoEm(page, foco), `${rotulo}: o que foi tocado some, e o foco vai para "${foco}"`);
    await semAvisos(page);
  }
  /** A aba some e volta: a tela relê na hora, sem esperar o minuto. */
  const voltarAAba = (page) =>
    page.evaluate(() => {
      for (const estado of ['hidden', 'visible']) {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => estado });
        document.dispatchEvent(new Event('visibilitychange'));
      }
    });
  const OS_MOLHOS = 'Abrir a ficha: Geladeira dos molhos, Loja Centro';
  const O_DA_LUZ = `Abrir o caso: Freezer da batata, Loja Centro, ${R['luz · hoje'].casos[0].queda}`;
  const NA_GAVETA = 'Queimou com a luz: Freezer da batata';

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) await passo(`largura ${w}`, async () => {
    const tirar = async (page, nome, altura) => {
      if (!LARGURAS_DA_FOTO.includes(w)) return;
      if (altura) await page.setViewportSize({ width: w, height: altura });
      await page.screenshot({ path: foto(`${nome}-${w}.png`) });
      if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
    };
    /** Abre, confere, faz o que `dentro` pede com o painel aberto, e fecha com o Esc: o de baixo continua. */
    const olhar = async (page, alvo, nome, rotulo, trechos = [], { embaixo = null, dentro = null } = {}) => {
      const d = await abrirPainel(page, alvo, nome, `${w}: ${rotulo}`, trechos);
      await dentro?.(d);
      await esc(page, d, embaixo, `${w}: ${rotulo}`);
    };

    // a presidente: a agenda com o que os dois lados pedem, e os orçamentos, com o valor de um milhão
    let S = servidor();
    passaAValer(S, [[ORCAMENTO, comMilhao(R['orcamento · duto'])], [CONSERTO, comMilhao(R['conserto · molhos'])], [CONSERTOS, comMilhao(R['consertos · hoje'])]]);
    let t = await abrir(w, 'agenda', S);
    let { page, main } = t;
    await mostra(
      main,
      [
        'O que pede você', 'Freezer da batata: a vistoria é hoje', 'Loja Centro · A distribuidora tem até o fim do dia.', 'Caixa de gordura: limpeza', 'Coifa e duto: 2 orçamentos chegaram',
        'Geladeira dos molhos: consertar ou trocar?', 'Com o conserto de agora, chega a 53% do preço de um novo.',
      ],
      `${w}: a agenda, com o que a nuvem pede`,
    );
    await conferir(page, `${w}: a agenda`, page.locator('#agenda-titulo'), 'main');
    await tirar(page, 'agenda', w < 700 ? 3000 : 1300);
    await olhar(
      page,
      botao(main, 'Abrir: Coifa e duto: 2 orçamentos chegaram, Loja Centro'),
      'Orçamentos: Coifa e duto',
      'os orçamentos lado a lado',
      [
        '2 orçamentos chegaram, 1 sem resposta.', 'Precisa até quarta, 10/02.', 'Duto Limpo', 'Pode vir sábado, 06/02. Duto, exaustor e laudo.', 'R$ 1.000.000,00', 'Exaustec', 'Respondeu',
        'Oi, Ana. Fica R$ 1.000.000,00, com laudo e fotos. Posso ir dia 09/02.', 'Coifa & Cia', 'Sem resposta', 'Eu mostro. Quem escolhe e fecha com a empresa é você.', 'Abrir a manutenção',
      ],
      {
        dentro: async (g) => {
          const embaixo = g;
          await tirar(page, 'orcamentos', w < 700 ? 2300 : 1700);
          for (const s of await g.locator('summary').all()) await s.click();
          await mostra(g, ['Serviço: limpeza do duto, com laudo (coifa e duto)'], `${w}: a mensagem que saiu`);
          await conferir(page, `${w}: os orçamentos, com as mensagens à vista`, g.locator('summary').first());
          await olhar(page, botao(g, 'Escolher: Exaustec'), 'Escolher Exaustec?', 'escolher uma empresa', ['Pode vir terça, 09/02.', 'Anoto a escolha e aviso na véspera.', 'Quem fecha com a empresa é você.'], { embaixo });
          await olhar(page, botao(g, 'Corrigir a resposta: Duto Limpo'), 'O que Duto Limpo respondeu?', 'corrigir uma resposta', ['Dia em que pode vir (opcional)', 'Se ela não cobra, escreva zero.', 'Apagar o que foi anotado'], { embaixo });
          await olhar(page, botao(g, 'Anotar a resposta: Coifa & Cia'), 'O que Coifa & Cia respondeu?', 'anotar uma resposta', ['O que inclui (opcional)', 'Ela disse que não faz este serviço'], { embaixo });
          await olhar(page, botao(g, 'Ver o texto do pedido'), 'O texto do pedido', 'o texto do pedido', ['Para falar com a empresa por fora do Regem.'], { embaixo });
          await olhar(page, botao(g, 'Pedir a mais empresas'), 'Pedir orçamento', 'pedir a mais empresas', ['Já há um pedido aberto', 'As que você escolher agora entram nele, para comparar a mesma coisa.', 'Esgoto Fácil'], { embaixo });
          await olhar(page, botao(g, 'Encerrar'), 'Encerrar este orçamento?', 'encerrar o orçamento', ['O que as empresas responderam continua guardado.'], { embaixo });
        },
      },
    );
    // a gaveta de uma manutenção, sem orçamento ainda: pedir, com a busca e o orçamento que a loja já tem
    await olhar(page, botao(main, 'Abrir: Caixa de gordura, Limpeza, Loja Centro'), 'Caixa de gordura', 'a manutenção, com os orçamentos', ['Os orçamentos', 'Quem escolhe e fecha é você.'], {
      dentro: (g) =>
        olhar(page, botao(g, 'Pedir orçamento'), 'Pedir orçamento', 'pedir orçamento', ['O que é para orçar', 'Em branco, vai escrito que é o quanto antes.', 'Para quem pedir, até 3 de cada vez', 'Fez a última vez. Só o nome: a mensagem você manda por fora'], {
          embaixo: g,
          dentro: async (d) => {
            await tirar(page, 'pedir', w < 700 ? 1500 : 1100);
            await botao(d, '＋ Outra empresa').click();
            await mostra(d, ['Coifa & Cia', 'Já entregou aqui', 'Voltar às sugeridas'], `${w}: procurar no cadastro`);
            await conferir(page, `${w}: procurar no cadastro`, campo(d, 'Nome da empresa'));
            await botao(d, '＋ Cadastrar com o contato').click();
            await conferir(page, `${w}: cadastrar com o contato`, campo(d, 'E-mail'));
            await botao(d, 'Cancelar').first().click();
            await botao(d, 'Voltar às sugeridas').click();
            await escolha(d, 'Já tenho um orçamento').check();
            await mostra(d, ['De qual empresa é', 'Se ela não cobra, escreva zero.'], `${w}: o orçamento que a loja já tem`);
            await conferir(page, `${w}: o orçamento que a loja já tem`, campo(d, 'O que inclui (opcional)'));
          },
        }),
    });

    // os aparelhos: a conta na lista e na ficha
    await parte(page, 'Aparelhos');
    await mostra(main, ['Consertar ou trocar?', 'Geladeira dos molhos, Loja Centro', '3 consertos, R$ 1.000.000,00', '53%', 'A decisão é sua.', 'Repete defeito', 'Muitos consertos', 'Consertos em 2 anos'], `${w}: os aparelhos, com a conta`);
    await conferir(page, `${w}: os aparelhos`, page.locator('#aparelhos-titulo'), 'main');
    await tirar(page, 'aparelhos', w < 700 ? 3300 : 1500);
    await olhar(
      page,
      botao(main, OS_MOLHOS),
      'Geladeira dos molhos',
      'a ficha com a conta',
      ['Repete defeito', '3 consertos em 2 anos.', 'Consertar ou trocar?', 'Frio Total, orçamento de quarta, 27/01', 'É do preço de um novo', 'O que já quebrou', 'Carga de gás', 'Há um pedido de orçamento aberto para este aparelho.', 'A luz caiu e ele não ligou de novo?'],
      {
        dentro: async (g) => {
          const embaixo = g;
          await tirar(page, 'ficha', w < 700 ? 2700 : 2100);
          await olhar(page, botao(g, 'Anotar um conserto'), 'Anotar um conserto', 'anotar um conserto', ['Quando foi', 'Se não souber, deixe em branco: dá para pôr depois.'], { embaixo });
          await olhar(page, botao(g, 'Corrigir: ventilador, segunda, 09/03/2026'), 'Corrigir o conserto', 'corrigir um conserto', [], { embaixo, dentro: (d) => comValor(campo(d, 'Que peça foi (opcional)'), 'Ventilador', `${w}: a peça que já estava anotada`) });
          await olhar(page, botao(g, 'Desfazer: ventilador, segunda, 09/03/2026'), 'Desfazer esta anotação?', 'desfazer um conserto', ['Ela sai da conta deste aparelho.'], { embaixo });
          await olhar(page, botao(g, 'Mudar o preço de um novo'), 'Quanto custa um novo igual?', 'o preço de um novo', ['Quando você viu o preço', 'Depois de 6 meses, eu pergunto se ainda é esse.'], { embaixo });
          await olhar(page, botao(g, 'Vou consertar'), 'Vou consertar', 'vou consertar', ['A pergunta só volta se a conta subir mais.', 'A decisão é sua.'], { embaixo });
          await olhar(page, botao(g, 'Vou trocar'), 'Vou trocar', 'vou trocar', ['Quando o novo chegar, cadastre ele pela foto e tire este de uso.', 'R$ 1.000.000,00'], { embaixo });
        },
      },
    );

    // a luz: o caso de hoje e cada diálogo dele
    await parte(page, 'Queimou com a luz');
    await mostra(main, ['Eu conto os dias, junto as provas e deixo os textos prontos.', 'Casos abertos', 'Eles têm até quinta, 28/01 para vir olhar', 'Loja Centro · Queda de terça, 26/01, das 21:32 às 21:51', 'Esperando a vistoria'], `${w}: a luz`);
    await conferir(page, `${w}: a luz`, page.locator('#luz-titulo'), 'main');
    await tirar(page, 'luz');
    S.le.set(chave(CASO, O_CASO), comMilhao(R['caso · vistoria hoje']));
    await olhar(
      page,
      botao(main, O_DA_LUZ),
      NA_GAVETA,
      'o caso da luz',
      [
        'Hoje é o último dia da vistoria', 'O que fazer agora', 'Impedir a entrada deles é motivo para o não', 'Os prazos deles', 'É 1 dia útil, porque ele guarda comida.', 'Faltam 35 dias', 'Arts. 602, 613, 617 e 618',
        'O que não podem exigir', 'Desconto pela idade do aparelho.', 'O que juntei', '−18,4 °C, às 17:00', '2027.0127.4418', 'A comida perdida', 'Nada escolhido ainda.', 'O que aconteceu',
      ],
      {
        dentro: async (g) => {
          const embaixo = g;
          await tirar(page, 'caso', w < 700 ? 4300 : 3100);
          await olhar(page, botao(g, 'Responder: Vieram olhar o aparelho?'), 'Vieram olhar o aparelho?', 'a vistoria', ['Peça a cópia: é obrigação deles', 'Pergunto de novo no próximo dia'], {
            embaixo,
            dentro: async (d) => {
              await escolha(d, 'Vieram e deixaram o papel').check();
              await escolherFoto(page, d, 'Foto do papel');
              await mostra(d, ['Foto pronta para guardar.'], `${w}: a foto do papel chegou`);
              await conferir(page, `${w}: a vistoria, com a foto do papel`, campo(d, 'Que dia foi'));
            },
          });
          await olhar(page, botao(g, 'Preciso consertar já: Não consertar ainda'), 'Consertar antes da vistoria?', 'consertar antes da vistoria', ['A vistoria ainda não aconteceu', 'O que já se sabe (opcional)'], { embaixo, dentro: () => tirar(page, 'conserto-antes', w < 700 ? 1200 : undefined) });
          await olhar(page, botao(g, 'Escolher: A comida perdida'), 'A comida perdida', 'a comida perdida', ['Marque o que se perdeu por causa da queda.', 'Batata congelada', '24 kg', 'Com foto', 'Não entra no pedido do aparelho'], { embaixo });
          await olhar(page, botao(g, 'Guardar uma foto'), 'Guardar uma foto', 'guardar uma foto', ['Do que é a foto', 'Mostra que ele não liga', 'Tirar a foto'], { embaixo });
          await olhar(page, botao(g, 'Corrigir os dados'), 'Corrigir os dados', 'corrigir os dados', ['Ele guarda comida ou remédio', 'Está na conta de luz, no alto.', 'vale como prova: não se muda.'], { embaixo });
          await olhar(page, botao(g, 'Ver o texto: O pedido à distribuidora'), 'O pedido à distribuidora', 'o texto do pedido à distribuidora', ['Quem manda é uma pessoa da loja, pelo site ou pelo telefone deles.'], { embaixo });
          await olhar(page, botao(g, 'Ver a foto: Foto do visor, Ontem, às 09:55'), 'Foto do visor', 'a foto do visor', [], { embaixo });
          await olhar(page, botao(g, 'Tirar a foto: Foto do visor, Ontem, às 09:55'), 'Tirar esta foto do caso?', 'tirar uma foto', ['Ela deixa de contar como prova.'], { embaixo });
          await olhar(page, botao(g, 'Encerrar o caso'), 'Encerrar o caso?', 'encerrar o caso', ['A loja desistiu', 'Dá para desfazer, se for preciso.'], { embaixo });
        },
      },
    );
    // o caso nos outros momentos, e o que cada um pergunta
    const daOuvidoria = R['caso · disseram não'].textos.find((x) => x.chave === 'ouvidoria').titulo;
    const MOMENTOS = [
      ['falta pedir', ['Peça hoje à distribuidora', 'As datas são as de quem pede hoje.', 'O último dia para pedir é 26/01/2032'], [['Anotar: Anotar o protocolo', 'O protocolo', ['O número (se já tiver)', 'Hora (opcional)']], ['Ver o texto: Fazer o pedido', 'O pedido à distribuidora', ['Já pedi: anotar o protocolo']]]],
      ['esperando a resposta', ['A loja já pode consertar.', 'Faltam 15 dias'], [['Anotar a resposta: Eles responderam?', 'O que eles responderam?', ['O que escreveram (opcional)', 'Foto da resposta']], ['Anotar: Pediram um papel?', 'Que papel eles pediram?', ['Passando de 90 dias assim, eles podem dizer não.']]]],
      ['com a comida', ['Batata congelada', 'Total', 'Mudar a escolha'], [['Ver o texto: A comida perdida', 'A comida perdida', ['O texto']]]],
      ['disseram não', ['A distribuidora disse não', 'ANEEL, telefone 167', 'conta a favor do pedido'], [['Ver o texto: Reclamar na Ouvidoria', daOuvidoria, ['Já reclamei: anotar']], ['Anotar: Anotar a reclamação', 'A reclamação na Ouvidoria', ['O número']], ['Anotar a reclamação: ANEEL, telefone 167', 'A reclamação na ANEEL', ['O telefone é o 167.']]]],
      ['disseram sim', ['A distribuidora disse sim', 'Eles podem pedir as peças, ou o aparelho antigo'], [['Já resolveram: Esperar o conserto, a troca ou o pagamento', 'O que eles fizeram?', ['O caso se encerra com isto.'], 'Deram o dinheiro', 'Quanto veio (opcional)'], ['Desfazer o último passo', 'Desfazer o último passo?', ['As datas voltam a contar como antes dele.']]]],
      ['acabou', ['Caso encerrado', 'Pagaram', 'R$ 1.000.000,00'], []],
    ];
    for (const [nome, trechos, quadros] of MOMENTOS) {
      S.le.set(chave(CASO, O_CASO), comMilhao(R[`caso · ${nome}`]));
      await olhar(page, botao(main, O_DA_LUZ), NA_GAVETA, `o caso (${nome})`, trechos, {
        dentro: async (g) => {
          await tirar(page, `caso-${nome.replaceAll(' ', '-').normalize('NFD').replace(/\p{M}/gu, '')}`, w < 700 ? 3900 : 2900);
          for (const [bt, titulo, escrito, opcao, abre] of quadros)
            await olhar(page, botao(g, bt), titulo, `o caso (${nome}): ${titulo}`, escrito, {
              embaixo: g,
              dentro: async (d) => {
                if (!opcao) return;
                await escolha(d, opcao).check();
                await conferir(page, `${w}: ${titulo} (${opcao})`, campo(d, abre));
              },
            });
        },
      });
    }
    // sem caso nenhum, e a leitura que falhou
    passaAValer(S, [[LUZ, 'luz · nada']]);
    await parte(page, 'Agenda');
    await parte(page, 'Queimou com a luz');
    await mostra(main, ['Nenhum caso aberto', 'abra a ficha dele em Aparelhos e toque em "Queimou com a luz".', 'Ver os aparelhos'], `${w}: a luz, sem caso`);
    await conferir(page, `${w}: a luz, sem caso`, botao(main, 'Ver os aparelhos'), 'main');
    S.falhas[LUZ] = 1;
    await parte(page, 'Agenda');
    await parte(page, 'Queimou com a luz');
    await mostra(main, ['Não consegui carregar os casos agora. Nada foi mudado.'], `${w}: a luz que não carregou`);
    await conferir(page, `${w}: a luz que não carregou`, botao(main, 'Tentar de novo'), 'main');
    await fim(t, `${w}: a presidente`);

    // a manhã da queda: a pergunta de cada loja, qual aparelho e o caso novo
    t = await abrir(w, 'luz', servidor({ relogio: NA_MANHA, vale: naManha('presidente') }));
    ({ page, main } = t);
    await mostra(main, ['Foi queda de luz? Algum aparelho não ligou de novo?', 'Loja Centro. O servidor da loja ficou sem sinal: terça, 26/01, das 21:32 às 21:51.', 'Loja Norte. O servidor', 'A internet que cai também tira o servidor do ar. Por isso eu pergunto.'], `${w}: a pergunta da queda`);
    await conferir(page, `${w}: a pergunta da queda`, main.locator('[data-queda]').first(), 'main');
    await tirar(page, 'pergunta', w < 700 ? 1200 : undefined);
    const qual = await abrirPainel(page, botao(main.locator('[data-queda]').first(), 'Um não ligou'), 'Qual aparelho não ligou de novo?', `${w}: qual aparelho`, ['Se foi mais de um, abra um caso para cada']);
    await campo(qual, 'O aparelho').selectOption(BATATA);
    await olhar(page, botao(qual, 'Seguir'), 'Queimou com a luz', 'o caso novo', ['Quando a luz caiu', 'Ele guarda comida ou remédio', 'Sem marcar, são 10 dias.', 'Anotar na ficha que ele está parado', 'Nada sai daqui para a distribuidora.'], {
      dentro: async (d) => {
        await tirar(page, 'caso-novo', w < 700 ? 1400 : 1000);
        await campo(d, 'Quando a luz caiu').selectOption({ label: 'Foi em outra hora' });
        await conferir(page, `${w}: o caso novo, em outra hora`, campo(d, 'A que horas voltou'));
      },
    });
    await fim(t, `${w}: a manhã da queda`);

    // mandar às três, com o PIN, e o envio que não se sabe se foi
    S = servidor({ relogio: NA_MANHA, vale: [[ORCAMENTO, 'orcamento · duto, falta mandar']] });
    t = await abrir(w, 'agenda', S);
    ({ page, main } = t);
    const g = await abrirPainel(page, botao(main, 'Abrir: Coifa e duto: 2 orçamentos chegaram, Loja Centro'), 'Orçamentos: Coifa e duto', `${w}: os que faltam mandar`, ['Mandar para as 3 que faltam']);
    await olhar(page, botao(g, 'Mandar para as 3 que faltam'), 'Pedir orçamento para 3 empresas?', 'mandar às três', ['Caio, por e-mail', 'coifacia@exemplo.test', 'A mensagem, igual para as 3', 'O PIN entra porque sai para mais de uma empresa, e uma é contato novo (Exaustec).', R['pin · criado'].frase], {
      embaixo: g,
      dentro: async (d) => {
        await tirar(page, 'mandar', w < 700 ? 1500 : 1100);
        await fraseDe(d, '1, 2 e 3').fill('enviar 1, 2 e 3');
        await oPin(d).fill(PIN);
        vaiResponder(S, MANDAR, 'mandado · não sei');
        await botao(d, 'Mandar').click();
        ok(await noPasso(page, 'feito'), `${w}: o envio respondeu`);
      },
    });
    await fim(t, `${w}: mandar`);

    // a gerente: a ficha e os orçamentos, sem nenhum número em reais
    t = await abrir(w, 'aparelhos', servidor({ quem: 'gerente' }));
    ({ page, main } = t);
    await mostra(main, ['Os valores ficam com o presidente.', '3 consertos'], `${w}: os aparelhos da gerente`);
    await conferir(page, `${w}: os aparelhos da gerente`, page.locator('#aparelhos-titulo'), 'main');
    await olhar(page, botao(main, 'Abrir a ficha: Geladeira dos molhos'), 'Geladeira dos molhos', 'a ficha, para a gerente', ['Os valores ficam com o presidente.', 'Ventilador', 'Ver os orçamentos'], {
      dentro: async (ficha) => {
        await semOTrecho(ficha, 'R$', `${w}: a ficha da gerente não tem valor`);
        await botao(ficha, 'Ver os orçamentos').click();
        const o = painel(page, 'Orçamentos: Geladeira dos molhos');
        await mostra(o, ['Frio Total', 'Com o presidente', 'Abrir a ficha'], `${w}: os orçamentos da gerente`);
        await conferir(page, `${w}: os orçamentos da gerente`, o);
        await semOTrecho(o, 'R$', `${w}: os orçamentos da gerente não têm valor`);
        await botao(o, 'Abrir a ficha').click();
        ok(await ate(() => ficha.isVisible()), `${w}: "Abrir a ficha" volta à ficha`);
      },
    });
    await fim(t, `${w}: a gerente`);

    // os ajustes dos dois lados, juntos
    t = await abrir(w, 'ajustes');
    ({ page, main } = t);
    await mostra(
      main,
      ['10 ajustes em 5 grupos', 'Mostrar a conta quando os consertos passarem de', 'O gerente vê quanto custou', 'Quem manda o pedido de orçamento', 'Quantas empresas de cada vez', 'Perguntar se algum aparelho parou', 'A partir de quanto tempo fora', 'Última mudança dos ajustes: Ana Prado'],
      `${w}: os ajustes`,
    );
    await main.locator('#manutencao-ajustes-limitePct').selectOption('60');
    await main.locator('#manutencao-ajustes-folgaEquipe').selectOption('7');
    await mostra(main, ['2 alterações ainda não salvas'], `${w}: uma alteração de cada lado, na mesma barra`);
    await conferir(page, `${w}: os ajustes, com a barra`, botao(main, 'Salvar alterações'), 'main');
    await tirar(page, 'ajustes', w < 700 ? 2700 : 1700);
    await fim(t, `${w}: os ajustes`);
  });

  // ───────────────────────────────────────────── quanto o aparelho já custou ─────────────
  await passo('conserto', async () => {
    const S = servidor();
    const t = await abrir(1280, 'aparelhos', S);
    const { page, main } = t;
    const linha = botao(main, OS_MOLHOS);
    const g = await abrirPainel(page, linha, 'Geladeira dos molhos', 'conserto: a ficha', ['3 consertos, R$ 1.290,00', 'É do preço de um novo']);
    const [antes, decidido, comMais] = ['conserto · molhos', 'conserto · molhos, vai consertar', 'conserto · molhos, com o termostato'].map((x) => R[x]);

    // a decisão fica anotada, com a conta que a pessoa viu
    await botao(g, 'Vou consertar').click();
    vaiResponder(S, DECIDIR, 'gravado · vou consertar', [[CONSERTO, decidido]]);
    await botao(painel(page, 'Vou consertar'), 'Anotar').click();
    await mandou(() => corpos(S, DECIDIR), { versao: antes.versao, decisao: 'consertar', pct: 53 }, 'decisão: o corpo do envio');
    await comAviso(page, 'Anotado. A pergunta só volta se a conta subir mais.', 'decisão', TOPO);
    await mostra(g, ['Ana P. vai consertar. Anotado em quinta, 28/01, com a conta em 53%.', 'Desfazer a decisão'], 'decisão: a ficha relê');
    await semOBotao(g, 'Vou trocar', 'decidido, a pergunta sai');

    // o conserto feito, com a resposta que se perdeu
    await botao(g, 'Anotar um conserto').click();
    let d = painel(page, 'Anotar um conserto');
    ok(await comOFoco(campo(d, 'Quando foi')), 'conserto: o foco começa no dia');
    await comValor(campo(d, 'Quando foi'), HOJE, 'conserto: vem com o dia de hoje');
    await campo(d, 'Que peça foi (opcional)').pressSequentially('Termostato');
    await campo(d, 'Quanto custou (opcional)').pressSequentially('21000');
    await comValor(campo(d, 'Quanto custou (opcional)'), '210,00', 'conserto: o valor em reais');
    S.cortes[ANOTAR] = 1;
    vaiResponder(S, ANOTAR, 'gravado · conserto anotado', [[CONSERTO, comMais]]);
    await botao(d, 'Guardar').click();
    await mostra(d, [SEM_RESPOSTA], 'conserto: a resposta que se perdeu');
    await botao(d, 'Guardar').click();
    const id = await mandou(() => corpos(S, ANOTAR), { versao: decidido.versao, dia: HOJE, peca: 'Termostato', valorCentavos: 21000 }, 'conserto: o corpo do envio repetido', 2);
    ok(corpos(S, ANOTAR)[0].id === id, 'conserto: a repetição leva o mesmo id');
    await comAviso(page, 'Guardado. Entra na conta dos 2 anos deste aparelho.', 'conserto');
    ok(await sumiu(d), 'conserto: o quadro fecha');
    await mostra(g, ['Termostato', '4 consertos', 'De um, ninguém disse o preço: a soma é de pelo menos isso'], 'conserto: a ficha relê');

    // o preço de um novo é da pessoa, com o dia; em branco não vai
    await botao(g, 'Mudar o preço de um novo').click();
    d = painel(page, 'Quanto custa um novo igual?');
    await comValor(campo(d, 'Preço de um igual'), '5.400,00', 'preço de um novo: vem o que foi dito antes');
    await campo(d, 'Preço de um igual').fill('');
    ok(await ate(() => botao(d, 'Guardar').isDisabled()), 'preço de um novo: em branco, o botão espera');
    await campo(d, 'Preço de um igual').pressSequentially('560000');
    vaiResponder(S, PRECO, 'gravado · preço de um novo');
    await botao(d, 'Guardar').click();
    await mandou(() => corpos(S, PRECO), { versao: comMais.versao, dia: HOJE, valorCentavos: 560000 }, 'preço de um novo: o corpo do envio');
    await comAviso(page, 'Guardado. A conta foi feita com este preço.', 'preço de um novo');

    // corrigir põe uma no lugar da outra; quem chegou depois lê o motivo, e nada se grava por cima
    await botao(g, 'Corrigir: termostato, quinta, 28/01').click();
    d = painel(page, 'Corrigir o conserto');
    await campo(d, 'Que peça foi (opcional)').fill('Termostato novo');
    vaiResponder(S, ANOTAR, 'recusa · a ficha mudou');
    await botao(d, 'Guardar').click();
    await foi(() => corpos(S, ANOTAR).slice(2).map(({ id: _id, ...c }) => c), [{ versao: comMais.versao, dia: HOJE, peca: 'Termostato novo', noLugarDe: comMais.quebrou[0].anotacaoId }], 'corrigir: diz qual é a trocada');
    await comAviso(page, R['recusa · a ficha mudou'].message, 'a ficha mudou');
    ok(await sumiu(d), 'a ficha mudou: o quadro fecha, e a ficha relê');

    await botao(g, 'Desfazer: termostato, quinta, 28/01').click();
    vaiResponder(S, DESFAZER, 'gravado · anotação desfeita', [[CONSERTO, decidido]]);
    await botao(painel(page, 'Desfazer esta anotação?'), 'Desfazer').click();
    await mandou(() => corpos(S, DESFAZER), { versao: comMais.versao, anotacaoId: comMais.quebrou[0].anotacaoId }, 'desfazer: o corpo do envio');
    await comAviso(page, 'Desfeito. A conta voltou ao que era antes desta anotação.', 'desfazer', TOPO);

    // quem decidiu trocar cadastra o novo por ali
    const vaiTrocar = { ...decidido, conta: { ...decidido.conta, decisao: { ...decidido.conta.decisao, decisao: 'trocar', texto: 'Ana P. vai trocar. Anotado em quinta, 28/01, com a conta em 53%.' } } };
    passaAValer(S, [[CONSERTO, vaiTrocar]]);
    await esc(page, g, null, 'conserto: a ficha');
    ok(await comOFoco(linha), 'fechada a ficha, o foco volta à linha que a abriu');
    await linha.click();
    await botao(g, 'Cadastrar o novo pela foto').click();
    ok(await ate(() => painel(page, 'Cadastrar pela foto').isVisible()), 'vou trocar: dali se cadastra o novo');
    await fim(t, 'quanto o aparelho já custou');
  });
  await passo('conserto da equipe', async () => {
    // a equipe anota o dia e a peça, e não vê valor nem o que é de quem decide
    const S = servidor({ quem: 'equipe' });
    const t = await abrir(1280, 'aparelhos', S);
    const { page, main } = t;
    const g = await abrirPainel(page, botao(main, 'Abrir a ficha: Geladeira dos molhos'), 'Geladeira dos molhos', 'a equipe: a ficha', ['O que já quebrou']);
    for (const nome of ['Pedir orçamento', 'Vou consertar', 'Vou trocar', 'Mudar o preço de um novo']) await semOBotao(g, nome, `a equipe não tem "${nome}"`);
    await semOTrecho(g, 'R$', 'a equipe não vê quanto custou');
    await botao(g, 'Anotar um conserto').click();
    const d = painel(page, 'Anotar um conserto');
    ok(await comOFoco(campo(d, 'Quando foi')), 'a equipe: o quadro abre no dia');
    ok((await campo(d, 'Quanto custou (opcional)').count()) === 0, 'a equipe: ninguém pergunta o valor');
    await campo(d, 'Que peça foi (opcional)').fill('Termostato');
    vaiResponder(S, ANOTAR, 'gravado · conserto anotado', [[CONSERTO, 'conserto · molhos, com o termostato, da equipe']]);
    await botao(d, 'Guardar').click();
    await mandou(() => corpos(S, ANOTAR), { versao: R['conserto · molhos, da equipe'].versao, dia: HOJE, peca: 'Termostato' }, 'a equipe: só o dia e a peça');
    await comAviso(page, 'Guardado. Entra na conta dos 2 anos deste aparelho.', 'a equipe');
    await fim(t, 'a ficha, para a equipe');
  });

  // ───────────────────────────────────────────── pedir, mandar, comparar e escolher ─────────────
  await passo('orçamento', async () => {
    const S = servidor({ relogio: NA_MANHA, vale: [[DO_SERVICO, 'orcamento do servico · nenhum', DUTO], [NOVO, 'orcamento novo · duto', DUTO]] });
    const t = await abrir(1280, 'agenda', S);
    const { page, main } = t;
    const servico = await abrirPainel(page, botao(main, 'Abrir: Coifa e duto, Limpeza do duto, com laudo, Loja Centro'), 'Coifa e duto', 'pedir: a manutenção', ['Os orçamentos']);
    await botao(servico, 'Pedir orçamento').click();
    let d = painel(page, 'Pedir orçamento');
    await mostra(d, ['Fez a última vez. Caio', 'Esgoto Fácil'], 'pedir: quem a loja já conhece');
    ok((await caixa(d, 'Duto Limpo').isChecked()) && !(await caixa(d, 'Esgoto Fácil').isChecked()), 'pedir: já vem marcada só quem tem contato');
    // a procura no cadastro espera a pessoa parar de escrever
    await botao(d, '＋ Outra empresa').click();
    const nome = campo(d, 'Nome da empresa');
    ok(await comOFoco(nome), 'pedir: o foco vai ao nome');
    ok(await botao(d, 'Conferir a mensagem').isDisabled(), 'pedir: com a procura aberta, o pedido espera');
    ok(await ate(() => lidas(S, EMPRESAS).length === 1), 'pedir: a procura abre com o cadastro');
    await nome.pressSequentially('exa', { delay: 40 });
    ok(await ate(() => lidas(S, EMPRESAS).length === 2), 'pedir: uma procura, quando a pessoa para de escrever');
    await foi(lidas(S, EMPRESAS).map((x) => x.q), [{}, { busca: 'exa' }], 'pedir: o que se procurou');
    ok(await ate(async () => (await d.getByRole('button', { name: /^Coifa & Cia/ }).count()) === 0), 'pedir: só as que têm este nome');
    await d.getByRole('button', { name: /^Exaustec/ }).click();
    ok(await caixa(d, 'Exaustec').isChecked(), 'pedir: a escolhida entra marcada');
    await botao(d, '＋ Outra empresa').click();
    await d.getByRole('button', { name: /^Coifa & Cia/ }).click();
    // passar do limite da loja não vai
    await caixa(d, 'Esgoto Fácil').check();
    await botao(d, 'Conferir a mensagem').click();
    await mostra(d, ['De cada vez, até 3 empresas. Desmarque uma.'], 'pedir: quatro não vão');
    await caixa(d, 'Esgoto Fácil').uncheck();
    const [doDuto, faltaMandar] = [R['orcamento novo · duto'], R['orcamento · duto, falta mandar']];
    /** O servidor guarda as empresas com os ids que a tela mandou. */
    const comOsIds = (o, corpo) => ({ ...o, empresas: o.empresas.map((e) => ({ ...e, id: corpo.empresas.find((x) => x.fornecedorId === e.fornecedorId)?.id ?? e.id })) });
    let pedido = null;
    vaiResponder(S, PEDIR, 'gravado · orçamento guardado', (corpo) => {
      pedido = corpo;
      return [[ORCAMENTO, comOsIds(faltaMandar, corpo)], [DO_SERVICO, { ...R['orcamento do servico · duto, falta mandar'], orcamento: comOsIds(faltaMandar, corpo) }, DUTO]];
    });
    await botao(d, 'Conferir a mensagem').click();
    ok(await ate(() => !!pedido), 'pedir: o pedido saiu');
    const { id: _doPedido, empresas, ...resto } = pedido;
    await foi(resto, { servicoId: DUTO, oQue: doDuto.oQue, ate: doDuto.ate }, 'pedir: o que é e até quando');
    await foi(empresas.map(({ id: _id, ...e }) => e), ['Duto Limpo', 'Exaustec', 'Coifa & Cia'].map((x) => ({ fornecedorId: faltaMandar.empresas.find((e) => e.nome === x).fornecedorId })), 'pedir: as três, pelo cadastro');

    // guardar não manda nada: a conferência abre sozinha
    d = painel(page, 'Pedir orçamento para 3 empresas?');
    await mostra(d, ['Vai para', 'A mensagem, igual para as 3', R['pin · criado'].frase], 'mandar: a conferência abre sozinha');
    await foi(corpos(S, PREVIA), [{ empresas: faltaMandar.empresas.map((e) => empresas.find((x) => x.fornecedorId === e.fornecedorId).id) }], 'mandar: a prévia das três que acabaram de entrar');
    ok(!corpos(S, MANDAR).length, 'mandar: nada saiu ainda');
    const mandar = botao(d, 'Mandar');
    await fraseDe(d, '1, 2 e 3').fill('enviar 1, 2 e 3');
    ok(await mandar.isDisabled(), 'mandar: com a frase e sem o PIN, não manda');
    await oPin(d).fill(PIN);
    await fraseDe(d, '1, 2 e 3').fill('enviar 1');
    ok(await mandar.isDisabled(), 'mandar: com o PIN e outro número, não manda');
    await fraseDe(d, '1, 2 e 3').fill('enviar 1, 2 e 3');
    await campo(d, 'A mensagem, igual para as 3').fill('Preciso com laudo. Mande o preço e o dia.');
    vaiResponder(S, MANDAR, 'recusa · PIN errado');
    await mandar.click();
    await mostra(d, ['PIN incorreto. Restam 4 tentativas.'], 'mandar: o PIN errado é dito no campo dele');
    ok((await oPin(d).inputValue()) === '' && (await fraseDe(d, '1, 2 e 3').inputValue()) === 'enviar 1, 2 e 3', 'mandar: o PIN sai, e a frase fica');
    // a resposta do envio se perde: a tela pergunta de novo com o MESMO corpo, e nada sai duas vezes
    S.cortes[MANDAR] = 1;
    const umaRespondeu = R['orcamento · duto, uma respondeu'];
    vaiResponder(S, MANDAR, 'mandado · as três', [[ORCAMENTO, umaRespondeu], [DO_SERVICO, { ...R['orcamento do servico · duto, falta mandar'], orcamento: umaRespondeu }, DUTO]]);
    await oPin(d).fill(PIN);
    await oPin(d).press('Enter');
    await comAviso(page, 'Mandado. Mostro as respostas lado a lado.', 'mandar');
    const saidas = corpos(S, MANDAR);
    await foi(saidas.length, 3, 'mandar: o PIN errado, a que se perdeu e a repetição');
    await foi(saidas[1], saidas[2], 'mandar: a repetição é o mesmo corpo, com a mesma tentativa');
    ok(saidas[0].tentativa !== saidas[1].tentativa, 'mandar: o toque seguinte é outra tentativa');
    const { mensagens } = R['previa · as três, com o PIN'];
    await foi({ ...saidas[2], tentativa: null }, { enviar: 'enviar 1, 2 e 3', itens: mensagens.map((m) => ({ id: m.rascunhoId, versao: m.versao, canal: m.canal, para: m.para, texto: 'Preciso com laudo. Mande o preço e o dia.' })), tentativa: null, pin: PIN }, 'mandar: o texto mudado vai às três');
    ok(await sumiu(d), 'mandar: o diálogo fecha');

    // o que ela escreveu vira a sugestão, e a pessoa confere antes de guardar
    const g = painel(page, 'Orçamentos: Coifa e duto');
    await mostra(g, ['Esperando a resposta', 'Exaustec'], 'comparar: a gaveta relê');
    const [daExaustec] = umaRespondeu.empresas.filter((e) => e.nome === 'Exaustec');
    await botao(g, 'Anotar a resposta: Exaustec').click();
    d = painel(page, 'O que Exaustec respondeu?');
    await comValor(campo(d, 'Preço'), '980,00', 'resposta: o preço que ela escreveu, para conferir');
    await campo(d, 'O que inclui (opcional)').fill('Duto, filtros e laudo com foto');
    vaiResponder(S, RESPOSTA, 'gravado · resposta anotada', [[ORCAMENTO, 'orcamento · duto']]);
    await botao(d, 'Guardar').click();
    await foi(() => corpos(S, RESPOSTA), [{ versao: umaRespondeu.versao, empresaId: daExaustec.id, precoCentavos: 98000, vemEm: daExaustec.sugestao.vemEm, inclui: 'Duto, filtros e laudo com foto', naoFaz: false }], 'resposta: o corpo do envio');
    await comAviso(page, 'Guardado. Está lado a lado com os outros.', 'resposta');

    // escolher: quem chegou depois relê, e escolhe de novo
    const { versao, empresas: asDoDuto } = R['orcamento · duto'];
    const exaustec = asDoDuto.find((e) => e.nome === 'Exaustec').id;
    for (const [resp, vale, aviso] of [['recusa · o orçamento mudou', [], R['recusa · o orçamento mudou'].message], ['gravado · empresa escolhida', [[ORCAMENTO, 'orcamento · duto, escolhido']], 'Anotado. Aviso na véspera, segunda, 08/02. Quem fecha com a empresa é você.']]) {
      await botao(g, 'Escolher: Exaustec').click();
      vaiResponder(S, ESCOLHER, resp, vale);
      await botao(painel(page, 'Escolher Exaustec?'), 'Escolher').click();
      await comAviso(page, aviso, `escolher (${resp})`);
      ok(await sumiu(painel(page, 'Escolher Exaustec?')), `escolher (${resp}): o quadro fecha`);
    }
    await foi(corpos(S, ESCOLHER), [{ versao, empresaId: exaustec }, { versao, empresaId: exaustec }], 'escolher: o corpo dos envios');
    vaiResponder(S, ESCOLHER, 'gravado · escolha desfeita', [[ORCAMENTO, 'orcamento · duto']]);
    await botao(g, 'Desfazer a escolha: Exaustec').click();
    await foi(() => corpos(S, ESCOLHER).at(-1), { versao: R['orcamento · duto, escolhido'].versao, empresaId: null }, 'desfazer a escolha: o corpo do envio');
    await comAviso(page, 'Desfeito. Nenhuma está escolhida.', 'desfazer a escolha');
    await botao(g, 'Encerrar').click();
    vaiResponder(S, ENCERRAR, 'gravado · orçamento encerrado');
    await botao(painel(page, 'Encerrar este orçamento?'), 'Encerrar').click();
    await foi(() => corpos(S, ENCERRAR), [{ versao }], 'encerrar: o corpo do envio');
    await comAviso(page, 'Encerrado. O que responderam continua guardado.', 'encerrar');
    await fim(t, 'os orçamentos');
  });
  await passo('não sei se foi', async () => {
    // não se sabe se foi: a pessoa confere com a empresa e diz; a escolhida já vem no "Já foi feito"
    const naoSei = R['orcamento · gordura, não sei se foi'];
    const S = servidor({ vale: [[DO_SERVICO, { orcamento: naoSei, pode: { pedir: true, porque: null } }, GORDURA], [DO_SERVICO, 'orcamento do servico · duto, escolhido', DUTO]] });
    const t = await abrir(1280, 'agenda', S);
    const { page, main } = t;
    let g = await abrirPainel(page, botao(main, 'Abrir: Caixa de gordura, Limpeza, Loja Centro'), 'Caixa de gordura', 'não sei se foi: a manutenção', ['Não sei se foi', 'Confira com o fornecedor antes de mandar de novo.']);
    await semOBotao(g, 'Mandar a mensagem: Duto Limpo', 'não sei se foi: nada sai de novo antes de a pessoa dizer');
    vaiResponder(S, RESOLVER, 'mandado · ela recebeu', [[DO_SERVICO, { orcamento: R['orcamento · gordura, ela recebeu'], pode: { pedir: true, porque: null } }, GORDURA]]);
    await botao(g, 'Ela recebeu: Duto Limpo').click();
    await foi(() => corpos(S, RESOLVER), [{ envioId: naoSei.empresas[0].envio.id, recebeu: true }], 'não sei se foi: o corpo do envio');
    await comAviso(page, 'Anotado: ela recebeu.', 'não sei se foi');
    await mostra(g, ['Esperando a resposta'], 'não sei se foi: a gaveta relê');
    await esc(page, g, null, 'não sei se foi: a manutenção');
    g = await abrirPainel(page, botao(main, 'Abrir: Coifa e duto, Limpeza do duto, com laudo, Loja Centro'), 'Coifa e duto', 'escolhida: a manutenção', ['Escolhida']);
    await botao(g, 'Já foi feito').click();
    await comValor(campo(painel(page, 'Já foi feito?'), 'Quem fez (opcional)'), 'Exaustec', 'escolhida: "Já foi feito" já vem com o nome dela');
    await fim(t, 'não sei se foi');
  });
  await passo('sem resposta', async () => {
    // a resposta do envio não chega nunca: a tela não diz que foi, nem que não foi
    const S = servidor({ relogio: NA_MANHA, vale: [[ORCAMENTO, 'orcamento · duto, falta mandar']] });
    const t = await abrir(1280, 'agenda', S);
    const { page, main } = t;
    const g = await abrirPainel(page, botao(main, 'Abrir: Coifa e duto: 2 orçamentos chegaram, Loja Centro'), 'Orçamentos: Coifa e duto', 'sem resposta: a gaveta');
    await botao(g, 'Mandar a mensagem: Duto Limpo').click();
    const d = painel(page, 'Pedir orçamento para Duto Limpo?');
    ok((await noPasso(page, 'conferir')) && (await oPin(d).count()) === 0, 'para uma só, conhecida, o PIN não entra');
    await fraseDe(d, '1').fill('ENVIAR 1');
    S.cortes[MANDAR] = 6;
    vaiResponder(S, MANDAR, 'mandado · as três');
    await botao(d, 'Mandar').click();
    ok(await ate(() => page.locator('[data-mandar="duvida"]').isVisible(), 30_000), 'sem resposta: depois de seis tentativas, a tela para');
    await mostra(page.locator('[data-mandar]'), ['Ainda não sei se foi.', 'Nada sai de novo sozinho'], 'sem resposta: o que ela diz');
    await botao(page, 'Conferir de novo').click();
    await comAviso(page, 'Mandado. Mostro as respostas lado a lado.', 'sem resposta: conferir de novo');
    ok(new Set(corpos(S, MANDAR).map((c) => c.tentativa)).size === 1 && corpos(S, MANDAR).length === 7, 'sem resposta: sete pedidos, e uma tentativa só');
    await fim(t, 'o envio sem resposta');
  });
  await passo('sem o envio', async () => {
    // com o envio desligado nesta empresa, a tela mostra o texto e diz por quê
    const S = servidor({ quem: 'gerente', vale: [[FICHA, 'da agenda · aparelho · forno'], [CONSERTO, 'conserto · nada ainda'], [NOVO, 'orcamento novo · sem o envio', FORNO]] });
    const t = await abrir(1280, 'aparelhos', S, { caminho: `/manutencao?parte=aparelhos&abrir=${FORNO}` });
    const { page } = t;
    await botao(painel(page, 'Forno'), 'Pedir orçamento').click();
    let d = painel(page, 'Pedir orçamento');
    await mostra(d, [R['orcamento novo · sem o envio'].compras.porque], 'sem o envio: o motivo');
    await semOBotao(d, '＋ Cadastrar com o contato', 'sem o envio: o contato não faz falta');
    await campo(d, 'Nome da empresa').fill('Zé dos Fornos');
    await mostra(d, ['Nenhuma com este nome no cadastro.'], 'sem o envio: não está no cadastro');
    await botao(d, 'Só o nome: Zé dos Fornos').click();
    vaiResponder(S, PEDIR, 'gravado · orçamento guardado', [[ORCAMENTO, 'orcamento · sem o envio']]);
    S.proximas[PEDIR][0].corpo = { ...S.proximas[PEDIR][0].corpo, id: DO_FORNO };
    await botao(d, 'Guardar e ver o texto').click();
    await foi(() => corpos(S, PEDIR).map(({ id: _id, empresas, ...c }) => ({ ...c, empresas: empresas.map((e) => e.nome) })), [{ aparelhoId: FORNO, oQue: 'conserto (forno)', ate: null, empresas: ['Zé dos Fornos'] }], 'sem o envio: o corpo do pedido');
    const g = painel(page, 'Orçamentos: Forno');
    await mostra(g, ['Quando ela responder, anote aqui o preço e o dia.', R['orcamento · sem o envio'].compras.porque], 'sem o envio: a gaveta diz o que fazer');
    ok(!lidas(S, PREVIA).length && !corpos(S, MANDAR).length, 'sem o envio: nada foi preparado para sair');
    await botao(g, 'Ver o texto do pedido').click();
    d = painel(page, 'O texto do pedido');
    await comValor(campo(d, 'A mensagem'), R['orcamento · sem o envio'].texto, 'sem o envio: o texto inteiro, para copiar');
    await fim(t, 'sem o envio');
  });

  // ───────────────────────────────────────────── a pergunta da queda ─────────────
  await passo('pergunta', async () => {
    const comA = R['luz · com a pergunta'];
    const S = servidor({ relogio: NA_MANHA, vale: naManha('presidente') });
    const t = await abrir(1280, 'luz', S);
    const { page, main } = t;
    const [doCentro, doNorte] = [Q_CENTRO, Q_NORTE].map((q) => main.getByRole('region', { name: `${q.titulo} ${q.loja}, ${q.texto}`, ...EXATO }));
    vaiResponder(S, QUEDA, 'gravado · nada parou', [[LUZ, { ...comA, perguntas: [Q_CENTRO] }]]);
    await botao(doNorte, 'Nada parou').click();
    await comAviso(page, 'Guardado: nenhum aparelho parou.', 'nada parou', 'luz-titulo');
    ok(await sumiu(doNorte), 'nada parou: a pergunta sai, e a da outra loja fica');
    vaiResponder(S, QUEDA, 'recusa · a queda foi respondida', [[LUZ, 'luz · falta pedir']]);
    await botao(doCentro, 'Não foi luz').click();
    await comAviso(page, 'Rafael S. já respondeu: um aparelho parou.', 'a queda já respondida');
    await mostra(main, ['Casos abertos', 'Freezer da batata'], 'a queda já respondida: a tela mostra o caso que ele abriu');
    await foi(S.envios.filter((e) => e.rota === QUEDA).map((e) => [e.id, e.corpo]), [[Q_NORTE.id, { versao: 1, resposta: 'nada_parou' }], [Q_CENTRO.id, { versao: 1, resposta: 'nao_foi_luz' }]], 'a pergunta: o corpo de cada resposta');
    await fim(t, 'a pergunta da queda');
  });
  await passo('caso novo', async () => {
    // da agenda à pergunta, e dela ao caso, com quem está na loja
    const S = servidor({ quem: 'equipe', relogio: NA_MANHA, vale: naManha('equipe') });
    const t = await abrir(1280, 'agenda', S);
    const { page, main } = t;
    await main.getByRole('button', { name: /^Abrir: .*(luz|queda)/i }).first().click();
    ok(await ate(() => page.locator('#luz-titulo').isVisible()), 'o que pede você: a queda abre a parte da luz');
    await botao(main, 'Um não ligou').click();
    let d = painel(page, 'Qual aparelho não ligou de novo?');
    ok(await comOFoco(campo(d, 'O aparelho')), 'a queda: o foco começa no aparelho');
    ok(await botao(d, 'Seguir').isDisabled(), 'a queda: sem dizer qual, não segue');
    await campo(d, 'O aparelho').selectOption(BATATA);
    await botao(d, 'Seguir').click();
    d = painel(page, 'Queimou com a luz');
    const queda = campo(d, 'Quando a luz caiu');
    ok(await comOFoco(queda), 'caso novo: o foco começa na queda');
    await comValor(queda, '0', 'caso novo: a queda da pergunta já vem escolhida');
    ok((await caixa(d, 'Ele guarda comida ou remédio').isChecked()) && (await caixa(d, 'Anotar na ficha que ele está parado').isChecked()), 'caso novo: o freezer guarda comida, e a ficha vai junto');
    ok(await botao(d, 'Abrir o caso').isDisabled(), 'caso novo: sem dizer o que aconteceu, não abre');
    await campo(d, 'O que aconteceu com ele').fill('Não liga mais, e o visor ficou apagado');
    vaiResponder(S, ABRIR, 'gravado · caso aberto', [[LUZ, 'luz · falta pedir, da equipe'], [CASO, 'caso · falta pedir, da equipe']]);
    vaiResponder(S, PARADA, 'gravado · parou');
    await botao(d, 'Abrir o caso').click();
    await mandou(() => corpos(S, ABRIR), { aparelhoId: BATATA, quedaId: Q_CENTRO.id, oQueHouve: 'Não liga mais, e o visor ficou apagado', guardaComida: true }, 'caso novo: o corpo do envio');
    await mandou(() => corpos(S, PARADA), { versao: R['caso novo · freezer da batata'].aparelho.versao, tipo: 'parou', dia: Q_CENTRO.id && R['caso novo · freezer da batata'].quedas[0].caiuDia }, 'caso novo: a ficha fica com o dia em que parou');
    await comAviso(page, 'Caso aberto. Peça hoje à distribuidora. O texto está pronto.', 'caso novo');
    const g = painel(page, NA_GAVETA);
    await mostra(g, ['Peça hoje à distribuidora'], 'caso novo: o caso abre em seguida');

    // o texto pronto leva ao protocolo, e o caso anda com o que a pessoa disser
    await botao(g, 'Ver o texto: Fazer o pedido').click();
    d = painel(page, 'O pedido à distribuidora');
    await comValor(campo(d, 'O texto'), R['caso · falta pedir, da equipe'].textos[0].texto, 'o pedido: o texto inteiro');
    ok(!S.envios.some((e) => /texto|mandar/.test(e.rota)), 'o pedido: ver o texto não manda nada');
    await botao(d, 'Já pedi: anotar o protocolo').click();
    d = painel(page, 'O protocolo');
    ok(await comOFoco(campo(d, 'O número (se já tiver)')), 'protocolo: o foco começa no número');
    await campo(d, 'O número (se já tiver)').fill('2027.0127.4418');
    await campo(d, 'Hora (opcional)').fill('09:50');
    vaiResponder(S, PASSO, 'gravado · pedido feito', [[CASO, 'caso · vistoria hoje, da equipe']]);
    await botao(d, 'Guardar').click();
    await mandou(() => corpos(S, PASSO), { versao: R['caso · falta pedir, da equipe'].versao, tipo: 'pedido', dia: ONTEM, hora: '09:50', numero: '2027.0127.4418' }, 'protocolo: o corpo do envio');
    await comAviso(page, 'Guardado. Eles têm até quinta, 28/01 para vir olhar.', 'protocolo');
    await mostra(g, ['Hoje é o último dia da vistoria'], 'protocolo: o caso relê');
    await semOBotao(g, 'Encerrar o caso', 'a equipe não tem "Encerrar o caso"');
    await semOTrecho(g, 'R$', 'a equipe não vê valor no caso');
    await fim(t, 'o caso novo');
  });
  await passo('sem a queda', async () => {
    // sem o servidor na loja, a pessoa informa a hora; a ficha que não anotou é dita, e o caso continua aberto
    const S = servidor({ quem: 'gerente', vale: [[FICHA, 'da agenda · aparelho · forno'], [CONSERTO, 'conserto · nada ainda'], [CASO_NOVO, 'caso novo · sem queda nenhuma', FORNO]] });
    const t = await abrir(1280, 'aparelhos', S, { caminho: `/manutencao?parte=aparelhos&abrir=${FORNO}` });
    const { page } = t;
    await botao(painel(page, 'Forno'), 'Queimou com a luz').click();
    const d = painel(page, 'Queimou com a luz');
    await mostra(d, ['Eu não vi o servidor da loja sair do ar nestes dias. Informe a hora em que a luz caiu.'], 'sem a queda: a pessoa informa');
    ok(await comOFoco(campo(d, 'Dia em que a luz caiu')), 'sem a queda: o foco começa no dia');
    await campo(d, 'O que aconteceu com ele').fill('Não acende');
    const abrirOCaso = botao(d, 'Abrir o caso');
    await campo(d, 'Dia em que a luz caiu').fill(ONTEM);
    await abrirOCaso.click();
    ok((await comOFoco(campo(d, 'A que horas'))) && !corpos(S, ABRIR).length, 'sem a queda: sem a hora, não vai, e o foco fica nela');
    await campo(d, 'A que horas').fill('21:32');
    for (const [rotulo, valor, falta] of [['Dia em que voltou (opcional)', ONTEM, 'Diga o dia e a hora em que a luz voltou, ou deixe os dois em branco.'], ['A que horas voltou', '20:00', 'A luz voltou antes de cair? Confira as horas.']]) {
      await campo(d, rotulo).fill(valor);
      await abrirOCaso.click();
      await mostra(d, [falta], `sem a queda: "${falta}"`);
    }
    await campo(d, 'A que horas voltou').fill('21:51');
    vaiResponder(S, ABRIR, 'gravado · caso aberto', [[CASO, 'caso · falta pedir, da equipe']]);
    S.falhas[PARADA] = 1;
    await abrirOCaso.click();
    await mandou(() => corpos(S, ABRIR), { aparelhoId: FORNO, caiuDia: ONTEM, caiuHora: '21:32', voltouDia: ONTEM, voltouHora: '21:51', oQueHouve: 'Não acende', guardaComida: false }, 'sem a queda: o corpo do envio');
    await comAviso(page, 'Não consegui anotar na ficha que ele está parado: anote por lá.', 'sem a queda: a ficha que não anotou');
    ok(await ate(() => painel(page, NA_GAVETA).isVisible()), 'sem a queda: o caso está aberto do mesmo jeito');
    await fim(t, 'o caso sem a queda');
  });
  await passo('já tem caso', async () => {
    // o aparelho que já tem um caso desta queda leva a ele
    const S = servidor({ quem: 'equipe', relogio: NA_MANHA, vale: [...naManha('equipe'), [CASO_NOVO, 'caso novo · já tem caso', BATATA], [CASO, 'caso · falta pedir, da equipe']] });
    const t = await abrir(1280, 'aparelhos', S);
    const { page, main } = t;
    await botao(main, 'Abrir a ficha: Freezer da batata').click();
    await botao(painel(page, 'Freezer da batata'), 'Queimou com a luz').click();
    const d = painel(page, 'Queimou com a luz');
    await mostra(d, [R['caso novo · já tem caso'].aberto.texto], 'já tem caso: a tela diz');
    await botao(d, 'Ver o caso').click();
    ok(await ate(() => painel(page, NA_GAVETA).isVisible()), 'já tem caso: e leva a ele');
    await fim(t, 'já tem caso');
  });

  // ───────────────────────────────────────────── o caso, passo a passo ─────────────
  await passo('caso da equipe', async () => {
    const S = servidor({ quem: 'equipe' });
    const t = await abrir(1280, 'luz', S, { caminho: `/manutencao?parte=luz&abrir=${O_CASO}` });
    const { page } = t;
    const g = painel(page, NA_GAVETA);
    const { versao, conserto } = R['caso · vistoria hoje, da equipe'];
    await mostra(g, ['Hoje é o último dia da vistoria'], 'o endereço de um aviso abre o caso');

    // ninguém veio: quem chegou depois lê o motivo
    await botao(g, 'Responder: Vieram olhar o aparelho?').click();
    let d = painel(page, 'Vieram olhar o aparelho?');
    await botao(d, 'Guardar').click();
    await mostra(d, ['Escolha uma das opções.'], 'vistoria: sem escolher, não vai');
    await escolha(d, 'Ninguém veio até agora').check();
    vaiResponder(S, PASSO, 'recusa · o caso mudou');
    await botao(d, 'Guardar').click();
    await mandou(() => corpos(S, PASSO), { versao, tipo: 'ninguem_veio', dia: HOJE }, 'ninguém veio: o corpo do envio');
    await comAviso(page, R['recusa · o caso mudou'].message, 'o caso mudou');
    ok(await sumiu(d), 'o caso mudou: o quadro fecha, e o caso relê');

    // consertar antes da vistoria: avisa, anota no caso e abre o pedido; se o pedido falha, repetir não anota duas vezes
    await botao(g, 'Preciso consertar já: Não consertar ainda').click();
    d = painel(page, 'Consertar antes da vistoria?');
    await mostra(d, [conserto.aviso.titulo, conserto.aviso.texto], 'consertar antes: o que a loja vai precisar guardar');
    ok(await comOFoco(campo(d, 'O que é')), 'consertar antes: o foco começa no pedido');
    vaiResponder(S, PASSO, 'gravado · conserto antes da vistoria');
    vaiResponder(S, PASSO, 'gravado · conserto antes da vistoria', [[CASO, 'caso · esperando a resposta, da equipe']]);
    S.falhas[PEDIDO] = 1;
    vaiResponder(S, PEDIDO, 'da agenda · pedido · aberto');
    await botao(d, 'Abrir o pedido').click();
    ok(await ate(() => corpos(S, PEDIDO).length === 1), 'consertar antes: o pedido saiu e falhou');
    ok(await ate(() => botao(d, 'Abrir o pedido').isEnabled()), 'consertar antes: o quadro continua, para tentar de novo');
    await botao(d, 'Abrir o pedido').click();
    await comAviso(page, 'Pedido aberto. Acompanhe em Tarefas › Manutenção, em Pedidos.', 'consertar antes');
    const [, um, outro] = corpos(S, PASSO);
    await foi([um, outro].map(({ id: _id, ...c }) => c), Array(2).fill({ versao, tipo: 'conserto_antes', dia: HOJE }), 'consertar antes: a anotação no caso');
    ok(um.id === outro.id, 'consertar antes: a repetição leva o mesmo id');
    const pedidos = S.envios.filter((e) => e.rota === PEDIDO);
    await foi(pedidos.map(({ corpo: { id: _id, ...c }, loja }) => ({ ...c, loja })), Array(2).fill({ ...conserto.pedido, loja: CENTRO.id }), 'consertar antes: o pedido de conserto, na loja do caso');
    ok(pedidos[0].corpo.id === pedidos[1].corpo.id, 'consertar antes: e o pedido também');

    // eles vieram: quem anota a resposta deles é o gerente ou o presidente
    await mostra(g, ['Vieram olhar', 'Quem anota é o gerente ou o presidente'], 'esperando a resposta: a equipe lê com quem falar');
    await semOBotao(g, 'Anotar a resposta: Eles responderam?', 'a equipe não anota a resposta deles');
    await fim(t, 'o caso, com a equipe');
  });
  await passo('caso da presidente', async () => {
    const S = servidor();
    const t = await abrir(1280, 'luz', S);
    const { page, main } = t;
    const linha = botao(main, O_DA_LUZ);
    const g = await abrirPainel(page, linha, NA_GAVETA, 'o caso: a gaveta', ['Hoje é o último dia da vistoria']);
    const caso = (nome) => R[`caso · ${nome}`];
    const passos = () => corpos(S, PASSO);

    // vieram e deixaram o papel, com a foto; a resposta se perde
    await botao(g, 'Responder: Vieram olhar o aparelho?').click();
    let d = painel(page, 'Vieram olhar o aparelho?');
    ok((await d.getByText('Foto do papel', EXATO).count()) === 0, 'vistoria: sem papel, ninguém pede a foto');
    await escolha(d, 'Vieram e deixaram o papel').check();
    const soltar = segurar(S, FOTO);
    await escolherFoto(page, d, 'Foto do papel');
    await mostra(d, ['Mandando a foto…'], 'vistoria: a foto a caminho');
    await botao(d, 'Guardar').click();
    await mostra(d, ['A foto ainda está subindo.'], 'vistoria: com a foto a caminho, não vai');
    soltar();
    await mostra(d, ['Foto pronta para guardar.'], 'vistoria: a foto chegou');
    S.cortes[PASSO] = 1;
    vaiResponder(S, PASSO, 'gravado · vieram', [[CASO, 'caso · esperando a resposta']]);
    await botao(d, 'Guardar').click();
    await mostra(d, [SEM_RESPOSTA], 'vistoria: a resposta que se perdeu');
    await botao(d, 'Guardar').click();
    const id = await mandou(passos, { versao: caso('vistoria hoje').versao, tipo: 'vistoria', dia: HOJE, como: 'com_papel', fotoRef: FOTO_NOVA }, 'vistoria: o corpo do envio repetido', 2);
    ok(passos()[0].id === id, 'vistoria: a repetição leva o mesmo id');
    await comAviso(page, 'Guardado. Eles têm até sexta, 12/02 para responder.', 'vistoria', TOPO);

    // os dados: a hora do servidor não se muda, e só vai o que mudou
    const esperando = caso('esperando a resposta');
    await botao(g, 'Corrigir os dados').click();
    d = painel(page, 'Corrigir os dados');
    ok(await campo(d, 'Dia em que a luz caiu').isDisabled(), 'dados: a hora que o servidor mostrou não se muda');
    await campo(d, 'Número da instalação (opcional)').fill('4001234567');
    vaiResponder(S, MUDAR_CASO, 'gravado · dados do caso');
    await botao(d, 'Guardar').click();
    await foi(() => corpos(S, MUDAR_CASO), [{ versao: esperando.versao, instalacao: '4001234567' }], 'dados: só o que mudou');
    await comAviso(page, 'Guardado.', 'dados');

    // a comida, item a item, num texto à parte
    await botao(g, 'Escolher no Desperdício').click();
    d = painel(page, 'A comida perdida');
    ok(await botao(d, 'Guardar a escolha').isDisabled(), 'comida: sem mexer, não há o que guardar');
    for (const { nome } of esperando.comida.linhas) await caixa(d, nome).check();
    vaiResponder(S, MUDAR_CASO, 'gravado · comida escolhida', [[CASO, 'caso · com a comida']]);
    await botao(d, 'Guardar a escolha').click();
    await foi(() => corpos(S, MUDAR_CASO).at(-1), { versao: esperando.versao, comida: esperando.comida.linhas.map((x) => x.id) }, 'comida: as escolhidas, pelo id do Desperdício');
    await comAviso(page, 'Guardado.', 'comida');
    await mostra(g, ['R$ 612,40', 'Mudar a escolha', 'Não entra no pedido do aparelho'], 'comida: a soma dela, à parte');

    // disseram sim, e pagaram: o valor é de quem vê valores
    const comida = caso('com a comida');
    await botao(g, 'Anotar a resposta: Eles responderam?').click();
    d = painel(page, 'O que eles responderam?');
    await escolha(d, 'Disseram sim').check();
    vaiResponder(S, PASSO, 'gravado · disseram sim', [[CASO, 'caso · disseram sim']]);
    await botao(d, 'Guardar').click();
    await mandou(passos, { versao: comida.versao, tipo: 'resposta', dia: comida.hoje, como: 'sim' }, 'a resposta deles: o corpo do envio', 3);
    await comAviso(page, 'Guardado. Eles têm até quinta, 04/03 para consertar, trocar ou pagar.', 'a resposta deles', TOPO);
    const sim = caso('disseram sim');
    await botao(g, 'Já resolveram: Esperar o conserto, a troca ou o pagamento').click();
    d = painel(page, 'O que eles fizeram?');
    ok((await campo(d, 'Quanto veio (opcional)').count()) === 0, 'o fim: o valor só se pergunta quando deram o dinheiro');
    await escolha(d, 'Deram o dinheiro').check();
    await campo(d, 'Quanto veio (opcional)').pressSequentially('438000');
    vaiResponder(S, PASSO, 'gravado · pago', [[CASO, 'caso · acabou'], [LUZ, 'luz · acabou']]);
    await botao(d, 'Guardar').click();
    await mandou(passos, { versao: sim.versao, tipo: 'pago', dia: sim.hoje, como: 'pagaram', valorCentavos: 438000 }, 'o fim: o corpo do envio', 4);
    await comAviso(page, 'Guardado. O caso está encerrado.', 'o fim');
    await mostra(g, ['Caso encerrado'], 'o fim: o caso relê');
    await semOBotao(g, 'Encerrar o caso', 'encerrado, não se encerra de novo');
    await mostra(main, ['Encerrados'], 'o fim: a lista relê junto');

    // desfazer o último passo
    const acabou = caso('acabou');
    await botao(g, 'Desfazer o último passo').click();
    vaiResponder(S, DESFAZER_PASSO, 'gravado · passo desfeito', [[CASO, 'caso · disseram sim'], [LUZ, 'luz · hoje']]);
    await botao(painel(page, 'Desfazer o último passo?'), 'Desfazer').click();
    await mandou(() => corpos(S, DESFAZER_PASSO), { versao: acabou.versao, passoId: acabou.pode.desfazer.passoId }, 'desfazer o passo: o corpo do envio');
    await comAviso(page, R['gravado · passo desfeito'].texto, 'desfazer o passo');

    // do caso à ficha, e da ficha ao caso
    await botao(g, 'Abrir a ficha').click();
    const ficha = painel(page, 'Freezer da batata');
    await mostra(ficha, ['O caso deste aparelho está em "Queimou com a luz".'], 'do caso à ficha');
    await botao(ficha, 'Ver o caso').click();
    ok(await ate(() => g.isVisible()), 'e da ficha ao caso');
    await fim(t, 'o caso, com a presidente');
  });
  await passo('caso da gerente', async () => {
    // a gerente anota a resposta e o fim, e ninguém lhe pergunta o valor
    const S = servidor({ quem: 'gerente', vale: [[CASO, { ...R['caso · disseram sim'], pode: { ...R['caso · disseram sim'].pode, valores: false } }]] });
    const t = await abrir(1280, 'luz', S, { caminho: `/manutencao?parte=luz&abrir=${O_CASO}` });
    const { page } = t;
    await botao(painel(page, NA_GAVETA), 'Já resolveram: Esperar o conserto, a troca ou o pagamento').click();
    const d = painel(page, 'O que eles fizeram?');
    await escolha(d, 'Deram o dinheiro').check();
    await dormir(200);
    ok((await campo(d, 'Quanto veio (opcional)').count()) === 0, 'a gerente: o valor não é perguntado');
    vaiResponder(S, PASSO, 'gravado · pago');
    await botao(d, 'Guardar').click();
    await mandou(() => corpos(S, PASSO), { versao: R['caso · disseram sim'].versao, tipo: 'pago', dia: R['caso · disseram sim'].hoje, como: 'pagaram' }, 'a gerente: o corpo vai sem o valor');
    await fim(t, 'o caso, com a gerente');
  });

  // ───────────────────────────────────────────── a nuvem que falha, e a leitura mais nova ─────────────
  await passo('nuvem que falha', async () => {
    const S = servidor({ falhas: { [PEDE]: 1, [CONSERTOS]: 1 } });
    const t = await abrir(1280, 'agenda', S);
    const { page, main } = t;
    const cartao = main.getByRole('region', { name: 'O que pede você', ...EXATO });
    await mostra(cartao, ['Não consegui ver os orçamentos e os casos da luz que esperam você.', 'Caixa de gordura: limpeza'], 'a nuvem falhou: a agenda continua, e a tela diz o que falta');
    await mostra(main, ['2 manutenções'], 'a nuvem falhou: a lista da agenda está inteira');
    await botao(cartao, 'Tentar de novo').click();
    await mostra(cartao, ['Freezer da batata: a vistoria é hoje'], 'tentar de novo traz a outra parte');
    const titulos = await cartao.locator('li b').allTextContents();
    await foi(titulos.map((x) => x.split(':')[0]), ['Freezer da batata', 'Caixa de gordura', 'Coifa e duto', 'Geladeira das carnes', 'Coifa e duto', 'Geladeira dos molhos', 'Geladeira dos molhos'], 'o que pede você: primeiro o prazo de hoje, depois a agenda, e no fim os orçamentos e a conta');
    await parte(page, 'Aparelhos');
    await mostra(main, ['Não consegui ler quanto cada aparelho já custou. A lista continua, sem essa parte.', '5 aparelhos'], 'a nuvem falhou nos aparelhos: a lista continua');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['Consertar ou trocar?'], 'e a conta volta');

    // só a leitura mais nova vale
    await parte(page, 'Queimou com a luz');
    await mostra(main, ['Casos abertos'], 'releitura: os casos');
    const antes = lidas(S, LUZ).length;
    const soltar = segurar(S, LUZ);
    await voltarAAba(page);
    ok(await ate(() => lidas(S, LUZ).length === antes + 1), 'releitura: a primeira chegou, e a resposta demora');
    passaAValer(S, [[LUZ, 'luz · acabou']]);
    await voltarAAba(page);
    await mostra(main, ['Encerrados'], 'releitura: a segunda mostra o que mudou');
    soltar();
    await dormir(400);
    ok((await chega(main, ['Encerrados'], 0)).ok, 'releitura: a velha chega depois, e não volta por cima');
    await fim(t, 'a nuvem que falha');
  });

  // ───────────────────────────────────────────── os ajustes dos dois lados ─────────────
  await passo('ajustes', async () => {
    const S = servidor();
    const t = await abrir(1280, 'ajustes', S);
    const { page, main } = t;
    const doAjuste = (x) => main.locator(`#manutencao-ajustes-${x}`);
    const versaoDe = (lado, loja) => S.ajustes[lado][loja.id].ajustes.versao;
    const salvar = botao(main, 'Salvar alterações');
    const de = { agenda: versaoDe('agenda', CENTRO), nuvem: versaoDe('nuvem', CENTRO) };
    await doAjuste('folgaEquipe').selectOption('7');
    await doAjuste('limitePct').selectOption('60');
    await doAjuste('quemManda').selectOption('presidente');
    await mostra(main, ['3 alterações ainda não salvas'], 'ajustes: as três na mesma barra');
    S.falhas[SALVAR.nuvem] = 1;
    await salvar.click();
    await mostra(main, ['uma parte foi salva, e a que ainda está na barra não:', '2 alterações ainda não salvas'], 'ajustes: um lado salvou, e o outro continua por salvar');
    await comValor(doAjuste('limitePct'), '60', 'ajustes: o que não foi salvo continua na tela');
    await salvar.click();
    await comAviso(page, 'Ajustes salvos.', 'ajustes');
    await foi(corpos(S, SALVAR.agenda), [{ versao: de.agenda, lojaId: CENTRO.id, folgaEquipe: 7 }], 'ajustes: o lado que já salvou não vai de novo');
    await foi(corpos(S, SALVAR.nuvem), Array(2).fill({ versao: de.nuvem, lojaId: CENTRO.id, limitePct: 60, quemManda: 'presidente' }), 'ajustes: o outro vai de novo, só com os campos dele');

    // alguém mudou os da nuvem antes: a tela relê, e o que a pessoa mexeu fica
    gravarAjustes(S, 'nuvem', { versao: versaoDe('nuvem', CENTRO), lojaId: CENTRO.id, quantasEmpresas: 2 });
    await doAjuste('foraMinutos').selectOption('15');
    vaiResponder(S, SALVAR.nuvem, 'recusa · os ajustes mudaram');
    await salvar.click();
    await mostra(main, ['alguém mudou os ajustes enquanto você estava aqui.'], 'ajustes que mudaram: o motivo');
    await comValor(doAjuste('quantasEmpresas'), '2', 'ajustes que mudaram: a tela relê');
    await comValor(doAjuste('foraMinutos'), '15', 'ajustes que mudaram: o que a pessoa mexeu fica');
    await salvar.click();
    await comAviso(page, 'Ajustes salvos.', 'ajustes que mudaram');
    await foi(corpos(S, SALVAR.nuvem).at(-1), { versao: String(BigInt(de.nuvem) + 2n), lojaId: CENTRO.id, foraMinutos: 15 }, 'ajustes que mudaram: salva por cima da versão nova');

    // a outra loja; e, sem o servidor nela, a pergunta desligada diz por quê
    await main.getByLabel('Loja', EXATO).selectOption(NORTE.id);
    await comValor(doAjuste('limitePct'), '50', 'a outra loja: os ajustes dela');
    await fim(t, 'os ajustes dos dois lados');
    const semServidor = R['ajustes · Loja Norte'];
    const outra = servidor();
    outra.ajustes.nuvem[CENTRO.id] = { ...R['ajustes · Loja Centro'], temServidor: false, comprasLigada: false, ajustes: { ...semServidor.ajustes, perguntaQueda: false } };
    const u = await abrir(1280, 'ajustes', outra);
    await mostra(u.main, ['Esta loja não tem o servidor do Regem, e é por ele que se vê a queda.', 'O envio pelo Regem ainda não está ligado nesta empresa'], 'sem o servidor na loja, e sem o envio: a tela diz por quê');
    await fim(u, 'os ajustes sem o servidor');
  });
  await passo('ajustes com falha', async () => {
    // a nuvem não respondeu: os da agenda se mudam do mesmo jeito
    const S = servidor({ falhas: { [AJUSTES.nuvem]: 1 } });
    const t = await abrir(1280, 'ajustes', S);
    const { page, main } = t;
    await mostra(main, ['5 ajustes em 3 grupos', 'Tentar de novo'], 'a nuvem não respondeu: os da agenda estão na tela');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['10 ajustes em 5 grupos'], 'tentar de novo traz os outros');
    await fim(t, 'os ajustes, com a nuvem que falhou');
  });
}
