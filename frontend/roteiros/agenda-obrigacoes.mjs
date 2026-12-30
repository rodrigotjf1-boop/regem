// Roteiro de tela — Financeiro › IMPOSTOS E OBRIGAÇÕES (fase O2, mig 620 — `mockups/regem-agenda-obrigacoes.html`, AO-1 a AO-16): a lista
// com os quadros do alto, a gaveta da obrigação, "Enviar a guia", o mês com o contador e os ajustes; e, em Pessoas, a recusa do contato novo
// do contador, que agora pede o PIN. Com a agenda desligada, o Financeiro é o de sempre.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `agenda-obrigacoes-respostas.json` guarda o que a API devolveu num banco de teste, na ordem em que uma
// pessoa usaria, gravado pela `agenda-obrigacoes-respostas-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47,
// ERR-1919). Cada envio aceito foi gravado com o corpo dele: a tela tem de mandar o MESMO corpo, com a versão que a resposta de antes
// trouxe, senão a simulação não reconhece e o roteiro reprova. Nomes e números são inventados. Só o filtro da lista é refeito aqui, e a
// primeira parte prova que ele bate com o gravado.
//
//  • Em cada largura, com CADA peça ABERTA: a lista com o dinheiro do alto, a legenda, as gavetas (guia segurada, guia para lançar, janela
//    com a conta, paga, sem a guia), os diálogos, o que falta, a leitura da guia passo a passo (lendo, os campos, bate, segurada, de outro
//    mês, só por Pix, papel de saúde), o mês com o contador, os ajustes e a vista do gerente — sem barra para o lado, nada fora da janela,
//    nenhum texto vazando nem esmagado, nenhum valor partido na lista; o Esc fecha só o painel de cima.
//  • Numa largura: o corpo de cada envio, campo a campo; o PIN errado; a guia de outro mês sem o botão de lançar; "conferir lá"; só a
//    resposta da última pergunta (V64); a falha que não vira "vazio" (V37); o que outra pessoa já mudou (V141); o toque duplo (V149); o
//    WhatsApp com o link que o servidor montou; a pergunta que sai pela loja, uma vez só e para o contato que a pessoa viu; o lembrete do
//    13º, que só promete o que chega; o pedido do gerente ao presidente; nenhum botão que paga.
import { readFileSync } from 'node:fs';
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { ligarServidor, outraConta, servidor as contasDaLoja } from './contas-simuladas.mjs';
import { alerta, ate, avisou, botao, chega, conferencias, dormir, igual, painel, relogioEm, semAvisos, sumiu } from './medidas.mjs';

const R = JSON.parse(readFileSync(new URL('./agenda-obrigacoes-respostas.json', import.meta.url), 'utf8'));
/** O relógio do navegador fica no dia das respostas: o "hoje" da tela sai dele. */
const AGORA = Date.parse(`${R.hoje}T10:00:00-03:00`);
const LARGURAS_DA_FOTO = [320, 375, 1440];
const alturaDe = (w) => (w < 700 ? 820 : 900);

const [CENTRO, PRAIA] = R.lojas;
const PIN = R['guia · lançar'].corpo.pin;
const PIN_ERRADO = R['recusa · PIN errado'].corpo.pin;
const daResposta = (nome) => R[nome].resposta.obrigacao;
const DAS = R['das · sem a guia'];
const SALARIO = R['salário · sem a folha'];
const ATRASADO = R['salário · atrasado'];
const JANELA = R['janela · IBS e CBS'];
/** O salário como o gerente o vê depois de pedir que o presidente olhe. */
const PEDIDO = R['salário · gerente depois de avisar'];

const PERM = { financeiro: { ver: true, criar: true, editar: true }, ponto_gerencial: { ver: true, editar: true }, ponto: { ver: true, editar: true }, ver_financeiro: true };
const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Paulo Exemplo', perm: PERM });
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Gerson Exemplo', uni: CENTRO.id, perm: { ...PERM, ver_financeiro: false } });
const GERENTE_COM_VALORES = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Greta Exemplo', uni: PRAIA.id, perm: PERM });

const pdf = (nome) => ({ name: nome, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4 ${nome}`) });

// ── o servidor simulado ──────────────────────────────────────────────────────────────────────────────────────────
const LISTA = 'GET /agenda-obrigacoes';
const ABRIR = 'GET /agenda-obrigacoes/:id';
const CONTA_DA_JANELA = 'GET /agenda-obrigacoes/:id/conta';
const DECIMO = 'GET /agenda-obrigacoes/decimo-terceiro';
const CAIXA = 'GET /agenda-obrigacoes/caixa';
const AJUSTES = 'GET /agenda-obrigacoes/ajustes';
const MUDAR_AJUSTES = 'PUT /agenda-obrigacoes/ajustes';
const MUDAR_CONTADOR = 'PUT /agenda-obrigacoes/contador';
const RESPONDER = 'PUT /agenda-obrigacoes/perguntas';
const MES = 'GET /agenda-obrigacoes/mes/:mes';
const MANDEI = 'POST /agenda-obrigacoes/mes/:mes/mandei';
const CONFERIR = 'POST /agenda-obrigacoes/mes/:mes/conferir';
const LER = 'POST /agenda-obrigacoes/guias/ler';
const GUARDAR = 'POST /agenda-obrigacoes/arquivos';
const GUIAS = 'POST /agenda-obrigacoes/guias';
const LANCAR = 'POST /agenda-obrigacoes/guias/:guia/lancar';
const DESCARTAR = 'POST /agenda-obrigacoes/guias/:guia/descartar';
const FOLHA = 'PUT /agenda-obrigacoes/:id/folha';
const BAIXA = 'POST /agenda-obrigacoes/:id/baixa';
const DESFAZER_BAIXA = 'POST /agenda-obrigacoes/:id/desfazer-baixa';
const RECIBO = 'POST /agenda-obrigacoes/:id/recibo';
const DESFAZER_RECIBO = 'POST /agenda-obrigacoes/:id/desfazer-recibo';
const PERGUNTAR = 'POST /agenda-obrigacoes/:id/perguntar';
const MANDAR_PERGUNTA = 'POST /agenda-obrigacoes/:id/mandar-pergunta';
const AVISAR = 'POST /agenda-obrigacoes/:id/avisar-presidente';

/** Que leitura volta, pelo nome do arquivo que a pessoa escolheu. */
const LEITURA_DE = {
  'das.pdf': 'ler · DAS', 'das-dezembro.pdf': 'ler · DAS de dezembro', 'das-outubro.pdf': 'ler · DAS de outubro', 'darf.pdf': 'ler · DARF sem o CNPJ', 'fgts.pdf': 'ler · FGTS',
  'exame.pdf': 'ler · exame', 'recibo.pdf': 'ler · recibo', 'comprovante.pdf': 'ler · comprovante', 'cardapio.pdf': 'ler · outro papel', 'sem-ia.pdf': 'ler · sem a IA',
};
/** Os envios gravados de cada porta: a resposta é a do que tem o MESMO corpo. */
const GRAVADOS = {
  [GUIAS]: ['recusa · código', 'guia · bate', 'guia · de outra obrigação', 'guia · na certa', 'guia · outro mês', 'guia · segurada', 'guia · FGTS'],
  [LANCAR]: ['guia · lançar', 'guia · lançar com o contador', 'guia · lançar o FGTS'],
  [DESCARTAR]: ['guia · descartar'],
  [FOLHA]: ['folha · informar'],
  [BAIXA]: ['baixa · dar'],
  [DESFAZER_BAIXA]: ['baixa · desfazer'],
  [RECIBO]: ['recibo · juntar'],
  [DESFAZER_RECIBO]: ['recibo · desfazer'],
  [PERGUNTAR]: ['pergunta · mandar'],
  [MANDAR_PERGUNTA]: ['pergunta · pelo Regem'],
  [MUDAR_CONTADOR]: ['contador · confirmar', 'contador · com a Rita', 'contador · voltar ao de antes'],
  [MUDAR_AJUSTES]: ['ajustes · salvar', 'lembrete · ligar'],
  [RESPONDER]: ['pergunta · consignado', 'pergunta · DeSTDA', 'pergunta · regime'],
  [CONFERIR]: ['mês · conferir'],
};
/** A ordem das datas no corpo do mês é a da tela, e a do gravado é a do teste: comparadas pelo id. */
const semOrdem = (c) => (Array.isArray(c?.itens) ? { ...c, itens: [...c.itens].sort((a, b) => a.id.localeCompare(b.id)) } : c);
const gravadoDe = (rota, corpo) => (GRAVADOS[rota] ?? []).find((nome) => igual(semOrdem(R[nome].corpo), semOrdem(corpo)));

const porId = (...abertas) => new Map(abertas.map((o) => [o.id, o]));
const SEMPRE = [R['esocial · atrasado'], R['dctfweb · do contador'], R.defis, R.taxa, JANELA, R['janela · Simples'], R['inss do 13º'], R['13º · 2ª parcela']];
/** A agenda que acabou de ligar: nada informado, nenhuma guia. */
const comeco = (mudou = {}) => ({ lista: R['lista · começo'], abertas: porId(...SEMPRE, DAS, SALARIO, ATRASADO, daResposta('guia · descartar')), ajustes: R['ajustes · começo'], mes: R['mês · começo'], ...mudou });
/** A agenda em uso: guias lançadas, uma segurada em Contas a pagar, uma para lançar, a folha informada e o contato confirmado. */
const emUso = (mudou = {}) => ({
  lista: R.lista, ajustes: R.ajustes, mes: R['mês'],
  abertas: porId(...SEMPRE, R.destda, daResposta('guia · lançar'), daResposta('guia · lançar com o contador'), R['fgts · segurado nas contas'], daResposta('guia · na certa'), R['salário · o caixa não cobre'], R['salário · pago']),
  ...mudou,
});
const servidor = (mudou = {}) => ({
  ligada: true,
  /** Cada chamada, com a consulta: "GET /agenda-obrigacoes?quem=loja". */
  pedidos: [],
  /** Cada envio: a rota (com `:id`), o caminho e o corpo. */
  envios: [],
  /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
  desconhecidos: [],
  decimo: R['13º'], caixa: R.caixa, conta: R['conta · pronta'], pin: R.pin,
  /** O que volta para o gerente que pede que o presidente olhe. */
  aviso: R['avisar · combinado'],
  /** rota → a promessa que a PRÓXIMA chamada espera (`segurar`). */
  portoes: {},
  /** rota → quantas vezes ainda responde 500. */
  falhas: {},
  /** rota → as recusas gravadas que as próximas chamadas devolvem. */
  recusas: {},
  ...emUso(),
  ...mudou,
});
/** A próxima chamada da rota fica sem resposta até o `soltar()`. */
function segurar(S, rota) {
  let soltar;
  S.portoes[rota] = new Promise((r) => {
    soltar = r;
  });
  return soltar;
}

const semAcento = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** O filtro da lista, como o do servidor: a busca, o mês, quem faz e a loja valem para tudo; a contagem ignora só a situação. */
function listar(lista, q) {
  const busca = semAcento(q.get('busca') ?? '');
  const mes = q.get('periodo') ?? '';
  const loja = q.get('loja');
  const base = lista.itens.filter(
    (i) =>
      (!busca || semAcento(`${i.nome} ${i.sub ?? ''} ${i.escopo}`).includes(busca)) &&
      (!mes || (mes === 'depois' ? i.vence.slice(0, 7) > lista.periodos.at(-2).valor : i.vence.startsWith(mes))) &&
      (!q.get('quem') || i.quemFaz === q.get('quem')) &&
      (!loja || (loja === 'empresa' ? !i.lojaId : i.lojaId === loja)),
  );
  const situacao = q.get('situacao') ?? 'todas';
  const itens = situacao === 'todas' ? base : base.filter((i) => i.situacao === situacao);
  const pagina = Number(q.get('pagina') ?? 1);
  const filtros = lista.filtros.map((f) => ({ ...f, n: f.situacao === 'todas' ? base.length : base.filter((i) => i.situacao === f.situacao).length }));
  return { ...lista, itens: itens.slice((pagina - 1) * lista.porPagina, pagina * lista.porPagina), total: itens.length, pagina, filtros };
}

/** O corpo do envio: o multipart lido campo a campo (o arquivo vira o nome dele) ou o JSON. */
function corpoDo(req) {
  const cru = req.postDataBuffer();
  if (!cru?.length) return {};
  const fronteira = /boundary=(.+)$/.exec(req.headers()['content-type'] ?? '')?.[1];
  if (!fronteira) return JSON.parse(cru.toString('utf8'));
  const campos = {};
  for (const parte of cru.toString('latin1').split(`--${fronteira}`)) {
    const m = /name="([^"]+)"(?:; filename="([^"]*)")?[\s\S]*?\r\n\r\n([\s\S]*)\r\n$/.exec(parte);
    if (m) campos[m[1]] = Buffer.from(m[2] ?? m[3], 'latin1').toString('utf8');
  }
  return campos;
}
/** A recusa gravada leva a situação dela; o resto é 200. */
function devolver(route, r) {
  if (!r?.code) return responder(route, r);
  const { status, ...corpo } = r;
  return responder(route, { statusCode: status, ...corpo }, status);
}
/** "/agenda-obrigacoes/das.2026-11.empresa/baixa" → "/agenda-obrigacoes/:id/baixa". */
const rotaDe = (metodo, p) =>
  `${metodo} ${p.replace(/^(\/agenda-obrigacoes)\/guias\/[0-9a-f-]{36}/, '$1/guias/:guia').replace(/^(\/agenda-obrigacoes)\/mes\/[^/]+/, '$1/mes/:mes').replace(/^(\/agenda-obrigacoes)\/[a-z_0-9]+\.[^/]+/, '$1/:id')}`;

/** O envio aceito é o que foi gravado com o mesmo corpo. O PIN de outro jeito é recusado com a frase do servidor. */
function enviado(S, rota, corpo) {
  if (corpo.pin && corpo.pin !== PIN) return R['recusa · PIN errado'].resposta;
  // "É de …: conferir lá" manda a mesma guia para a obrigação que o servidor disse: aqui, vale a da certa.
  const paraACerta = rota === GUIAS && corpo.obrigacaoId === R['guia · de outra obrigação'].resposta.pertenceA.id;
  const nome = paraACerta ? 'guia · na certa' : gravadoDe(rota, corpo);
  if (!nome) {
    S.desconhecidos.push(`${rota} ${umaLinha(JSON.stringify(corpo), 400)}`);
    return { status: 400, code: 'CORPO_INVALIDO', message: 'O roteiro não conhece este corpo.' };
  }
  const r = R[nome].resposta;
  if (r.obrigacao) S.abertas.set(r.obrigacao.id, r.obrigacao);
  if (r.ajustes) S.ajustes = r.ajustes;
  if (rota === CONFERIR) S.mes = r;
  if (nome === 'pergunta · consignado') S.lista = R['lista · consignado respondido'];
  if (nome === 'lembrete · ligar') S.decimo = R['13º · com o lembrete'];
  return r;
}

async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  if (p === '/unidades') return responder(route, R.lojas.map((l) => ({ ...l, cidade: null, endereco: null })));
  if (!p.startsWith('/agenda-obrigacoes')) return route.fallback();
  const rota = rotaDe(req.method(), decodeURIComponent(p));
  S.pedidos.push(`${req.method()} ${p}${u.search}`);
  const corpo = req.method() === 'GET' ? null : corpoDo(req);
  if (corpo) S.envios.push({ rota, p, corpo });
  if (S.portoes[rota]) {
    const portao = S.portoes[rota];
    delete S.portoes[rota];
    await portao;
  }
  if (S.falhas[rota] > 0) {
    S.falhas[rota]--;
    return responder(route, { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }, 500);
  }
  if (S.recusas[rota]?.length) return devolver(route, S.recusas[rota].shift());

  switch (rota) {
    case LISTA:
      return responder(route, S.ligada ? listar(S.lista, u.searchParams) : R['lista · desligada']);
    case ABRIR: {
      const o = S.abertas.get(p.slice('/agenda-obrigacoes/'.length));
      return o ? responder(route, o) : devolver(route, R['recusa · obrigação de outro']);
    }
    case CONTA_DA_JANELA:
      return responder(route, S.conta);
    case 'GET /agenda-obrigacoes/pin':
      return responder(route, S.pin);
    case DECIMO:
      return responder(route, S.decimo);
    case CAIXA:
      return responder(route, S.caixa);
    case AJUSTES:
      return responder(route, S.ajustes);
    case MES:
      return responder(route, S.mes);
    case MANDEI:
      S.mes = R['mês · mandado'];
      return responder(route, S.mes);
    case LER:
      return responder(route, R[LEITURA_DE[corpo.arquivo]]);
    case GUARDAR:
      return responder(route, R.arquivo);
    case AVISAR:
      if (S.aviso.avisado) S.abertas.set(PEDIDO.id, PEDIDO);
      return responder(route, S.aviso);
  }
  if (GRAVADOS[rota]) return devolver(route, enviado(S, rota, corpo));
  S.desconhecidos.push(rota);
  return responder(route, { statusCode: 404, message: `Cannot ${req.method()} /api/v1${p}` }, 404);
}

const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
/** As consultas da lista, em ordem: {}, { quem: 'loja' }, { busca: 'fgts' }… */
const consultas = (S) => S.pedidos.filter((x) => /^GET \/agenda-obrigacoes(\?|$)/.test(x)).map((x) => Object.fromEntries(new URLSearchParams(x.split('?')[1] ?? '')));

const regiao = (page, nome) => page.getByRole('region', { name: nome, exact: true });
const situacao = (page, nome) => page.locator('main [role="group"][aria-label="Situação"]').getByRole('button', { name: new RegExp(`^${nome} \\d+$`) });
const aAba = (page) => page.getByRole('group', { name: 'Partes do Financeiro', exact: true }).getByRole('button', { name: 'Impostos e obrigações', exact: true });
const oPin = (d) => d.locator('input[id$="-pin"]');
const PAGA_OU_TRANSMITE = /^(pagar|transmitir|recolher|quitar|enviar ao governo)\b/i;

export default async function roteiroAgendaObrigacoes({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  /** Os trechos na tela, até o prazo. */
  const mostra = async (loc, trechos, rotulo, prazo) => {
    const r = await chega(loc, trechos, prazo);
    ok(r.ok, `${rotulo}${r.ok ? '' : ` (falta: ${umaLinha(r.faltam.join(' | '), 300)})`}`);
  };
  /** O corpo de um envio, campo a campo. */
  const foi = (veio, esperado, rotulo) => ok(igual(semOrdem(veio), semOrdem(esperado)), `${rotulo}${igual(semOrdem(veio), semOrdem(esperado)) ? '' : ` (foi: ${umaLinha(JSON.stringify(veio), 420)})`}`);

  /** O último envio da rota, com o prazo dele: o pedido sai um instante depois do que se vê na tela (ERR-1988). */
  const levou = async (S, rota, esperado, rotulo) => {
    await ate(() => igual(semOrdem(envios(S, rota).at(-1)), semOrdem(esperado)));
    foi(envios(S, rota).at(-1), esperado, rotulo);
  };

  // ── o servidor simulado é fiel ao gravado ──
  for (const nome of ['lista', 'lista · começo', 'lista · gerente', 'lista · outro regime']) foi(listar(R[nome], new URLSearchParams()), R[nome], `a "${nome}", sem filtro, conta como a gravada`);
  foi(listar(R.lista, new URLSearchParams('situacao=paga')), R['lista · pagas'], 'e o filtro da situação devolve o mesmo que o servidor');

  // O presidente também entra com uma loja escolhida: o seletor do alto não tem "todas", e sem uma loja da lista ele grava a matriz e recarrega.
  async function abrir(w, { S = servidor(), token = PRESIDENTE, loja = token === GERENTE_COM_VALORES ? PRAIA.id : CENTRO.id, caminho = '/financeiro', espera, contas = contasDaLoja({ ligada: false }) } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx, loja);
    await relogioEm(ctx, AGORA);
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    // O WhatsApp abre numa janela à parte: aqui, ela só anota o endereço.
    const zaps = [];
    await ctx.route('https://wa.me/**', (r) => {
      zaps.push(r.request().url());
      return r.fulfill({ status: 200, contentType: 'text/html', body: '<title>WhatsApp de exemplo</title>' });
    });
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    // O resto do app (e as contas a pagar) é o da simulação delas; o que é da agenda passa antes por aqui.
    await ligarServidor(page, contas);
    // Um erro aqui dentro deixaria a tela esperando para sempre: ele aparece no fim da parte.
    await page.route('**/api/v1/**', (route) =>
      atender(route, S).catch((e) => {
        if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 120));
      }),
    );
    await page.goto(base + caminho);
    if (espera) await page.locator(espera).first().waitFor({ state: 'visible', timeout: 20000 });
    else {
      await aAba(page).waitFor({ state: 'visible', timeout: 20000 });
      if ((await aAba(page).getAttribute('aria-pressed')) !== 'true') await aAba(page).click();
      await page.locator('#agenda-titulo').waitFor({ state: 'visible', timeout: 20000 });
    }
    return { ctx, page, erros, zaps, S, contas, main: page.locator('main') };
  }
  /** O fim de cada parte: nenhum erro na página e nada pedido fora do que o servidor tem. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas nem com outro corpo${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 500)})` : ''}`);
    await page.close();
    await ctx.close();
  }
  /** Abre uma obrigação pela lista. */
  async function abrirNaLista(page, o) {
    await botao(page, `Abrir: ${o.nome} (${o.escopo})`).first().click();
    const g = painel(page, o.nome);
    await g.locator('[data-obrigacao]').waitFor({ state: 'visible', timeout: 8000 });
    return g;
  }
  const passo = (g, nome) => g.locator(`[data-passo="${nome}"]`).waitFor({ state: 'visible', timeout: 8000 });
  /** "Enviar a guia" pelo alto da lista, com o PDF: a leitura começa sozinha. */
  async function enviarGuia(page, arquivo) {
    await botao(page, 'Enviar a guia').first().click();
    const g = painel(page, 'Enviar a guia');
    await passo(g, 'foto');
    if (arquivo) await escolherArquivo(g, arquivo);
    return g;
  }
  const escolherArquivo = (g, arquivo) => g.locator('label', { hasText: /^Escolher arquivo|^Trocar o arquivo/ }).locator('input[type="file"]').setInputFiles(pdf(arquivo));
  /** …até a guia ao lado da agenda. */
  async function conferirGuia(g) {
    await passo(g, 'campos');
    await botao(g, 'Conferir com a agenda').click();
    await passo(g, 'resultado');
  }

  // ── em cada largura, cada peça aberta ────────────────────────────────────────────────────────────────────────
  for (const w of larguras) {
    // a agenda em uso
    const t = await abrir(w);
    const { page, main } = t;
    const tirar = async (nome, altura, naPagina = page) => {
      if (!LARGURAS_DA_FOTO.includes(w)) return;
      if (altura) await naPagina.setViewportSize({ width: w, height: altura });
      await naPagina.screenshot({ path: foto(`${nome}-${w}.png`) });
      if (altura) await naPagina.setViewportSize({ width: w, height: alturaDe(w) });
    };
    await mostra(
      main,
      [
        R.lista.cabecalho[0], '24 obrigações', 'O que pede você', R.lista.pede.frase, 'Responda uma vez só', `Quanto guardar para o 13º de ${R['13º'].ano}`, R['13º'].conta.frase, 'O caixa dia a dia até 20/01/2027',
        R.caixa.conta.faixa.titulo, R.caixa.conta.avisos[0], R.caixa.dica, 'O caixa não cobre', 'Guia segurada', 'Guia para lançar', 'R$ 14.862,35', 'há 2 dias',
      ],
      `${w}: a lista, o que pede a pessoa, o 13º e o caixa dia a dia`,
    );
    ok(!(await situacao(page, 'Confirmadas no governo').count()) && (await situacao(page, 'Atrasadas').count()) === 1, `${w}: "Confirmadas no governo" só aparece quando houver alguma`);
    let [cartoes, tabela] = [0, 0];
    const umaForma = await ate(async () => {
      cartoes = await main.locator('ul[aria-label="Impostos e obrigações"]').count();
      tabela = await main.locator('table caption').filter({ hasText: /^Impostos e obrigações$/ }).count();
      return cartoes + tabela === 1;
    }, 3000);
    ok(umaForma, `${w}: a lista numa forma só (${cartoes} em cartões e ${tabela} em tabela)`);
    await main.locator('summary', { hasText: 'O que cada situação quer dizer' }).click();
    await conferir(page, `${w}: a lista, com a legenda aberta`, main.getByText(R.lista.legenda[1].texto, { exact: true }), 'main');
    // O navegador quebra a linha depois do hífen: o "-" ficava sozinho em cima, e o que falta no caixa lia como o que sobra.
    const partidos = await page.evaluate(() => {
      const achados = [];
      const textos = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
      while (textos.nextNode())
        for (const m of textos.currentNode.textContent.matchAll(/-?R\$\s?[\d.]+,\d{2}/g)) {
          const r = document.createRange();
          r.setStart(textos.currentNode, m.index);
          r.setEnd(textos.currentNode, m.index + m[0].length);
          if (new Set([...r.getClientRects()].filter((c) => c.width > 0).map((c) => Math.round(c.top))).size > 1) achados.push(m[0]);
        }
      return achados;
    });
    ok(partidos.length === 0, `${w}: nenhum valor partido em duas linhas, nem o sinal longe do número (${partidos.join(' | ')})`);
    await tirar('lista', w < 700 ? 9000 : 4200);

    let g = await abrirNaLista(page, R['fgts · segurado nas contas']);
    await mostra(g, [R['fgts · segurado nas contas'].faixa.titulo, 'A data', 'Quanto', 'Quem faz', 'A guia', 'Segurada em Contas a pagar', 'Só Pix', 'O consignado vai nesta guia', 'Se atrasar', 'De onde vem a data', 'O que aconteceu'], `${w}: a obrigação inteira, com a guia segurada`);
    await conferir(page, `${w}: a guia segurada em Contas a pagar`, g.locator('[data-guia]'));
    await tirar('obrigacao', w < 700 ? 4200 : 2600);
    await esc(page, g, null, `${w}: a obrigação`);

    g = await abrirNaLista(page, daResposta('guia · na certa'));
    await conferir(page, `${w}: a guia que bate com a agenda`, botao(g, 'Lançar com o PIN'));
    await botao(g, 'Lançar com o PIN').click();
    let d = painel(page, 'Lançar a guia?');
    await mostra(d, ['DAS de dezembro (Empresa toda) · R$ 21.450,00 · vence 20/01/2027', 'Lançar não paga', R.pin.frase, 'Digite o seu PIN de aprovação'], `${w}: lançar diz o que vai fazer e pede o PIN`);
    await conferir(page, `${w}: lançar com o PIN`, oPin(d));
    await tirar('lancar');
    await esc(page, d, g, `${w}: lançar`);
    await esc(page, g, null, `${w}: a guia que bate`);

    g = await abrirNaLista(page, JANELA);
    await mostra(g, ['Por dentro × por fora, com os números da loja', R['conta · pronta'].conta.titulo, R['conta · pronta'].conta.naoSabe[0], 'Ver a conta inteira', 'Só o contador diz'.slice(3)], `${w}: a janela com a conta e o que ela não sabe`);
    await conferir(page, `${w}: a janela de escolha`, g.getByText(R['conta · pronta'].conta.titulo, { exact: true }));
    await tirar('janela', w < 700 ? 4200 : 2600);
    await botao(g, 'As perguntas para o contador').click();
    d = painel(page, 'As perguntas para o contador');
    await conferir(page, `${w}: as perguntas da janela`, d.getByLabel('A mensagem', { exact: true }));
    await esc(page, d, g, `${w}: as perguntas da janela`);
    await esc(page, g, null, `${w}: a janela`);

    g = await abrirNaLista(page, R['salário · pago']);
    await mostra(g, ['Paga em 04/12/2026', 'Declarada com o PIN por Paulo'], `${w}: a paga diz quando e por quem`);
    await botao(g, 'Desfazer a baixa').click();
    d = painel(page, 'Desfazer a baixa?');
    await conferir(page, `${w}: desfazer a baixa`, d);
    await esc(page, d, g, `${w}: desfazer a baixa`);
    await esc(page, g, null, `${w}: a paga`);

    // os ajustes, com alteração pendente
    await botao(page, 'Ajustes').click();
    await mostra(main, ['Ajustes da agenda', 'O contador', 'As datas que a loja confirma', 'A consulta oficial (Serpro)', 'Ainda não está em uso.', 'Consulta R$ 0,24 e guia R$ 0,32', 'Quando avisar', 'Sempre', 'A taxa da prefeitura'], `${w}: os cinco grupos dos ajustes`);
    await page.getByLabel('Quando o contador costuma mandar as guias', { exact: true }).selectOption('18');
    await page.getByRole('switch', { name: 'Conferir o mês com o contador', exact: true }).click();
    await mostra(page.locator('body'), ['2 alterações ainda não salvas'], `${w}: a barra conta o que falta salvar`);
    await conferir(page, `${w}: os ajustes`, botao(page, 'Salvar alterações'), 'main');
    await tirar('ajustes', w < 700 ? 6000 : 3200);
    await botao(page, 'Salvar alterações').click();
    d = painel(page, 'Salvar 2 alterações?');
    await mostra(d, ['Quando o contador costuma mandar as guias: Até o dia 10 → Até o dia 18', 'Conferir o mês com o contador: ligado → desligado'], `${w}: salvar mostra de quanto para quanto`);
    ok(!(await oPin(d).count()), `${w}: sem mexer no contato, não pede o PIN`);
    await conferir(page, `${w}: salvar os ajustes`, d);
    await esc(page, d, null, `${w}: salvar os ajustes`);
    await botao(page, 'Voltar à agenda').click();
    d = alerta(page, 'Sair sem salvar?');
    await conferir(page, `${w}: sair sem salvar`, d);
    await botao(d, 'Sair sem salvar').click();
    ok(await ate(async () => (await main.locator('#agenda-busca').count()) === 1), `${w}: e volta à lista`);
    await fim(t, `${w}, a agenda em uso`);

    // a agenda que acabou de ligar
    const S = servidor(comeco({ decimo: R['13º · falta'], caixa: R['caixa · falta'] }));
    const c = await abrir(w, { S });
    const doComeco = (nome, altura) => tirar(nome, altura, c.page);
    await mostra(c.main, [R['13º · falta'].faltam[0].texto, R['caixa · falta'].faltam[0].texto, 'Abrir Financeiro › Banco e repasses', 'falta o valor'], `${w}: o que falta é dito, com o caminho`);
    await conferir(c.page, `${w}: a agenda sem nada informado`, regiao(c.page, 'Responda uma vez só'), 'main');
    await doComeco('comeco', w < 700 ? 9000 : 4200);
    g = await abrirNaLista(c.page, DAS);
    await conferir(c.page, `${w}: a atrasada sem a guia`, botao(g, 'Já foi paga: dar baixa'));
    await botao(g, 'Já foi paga: dar baixa').click();
    d = painel(c.page, 'Dar baixa com o PIN');
    await conferir(c.page, `${w}: dar baixa`, oPin(d));
    await doComeco('baixa');
    await esc(c.page, d, g, `${w}: dar baixa`);
    await botao(g, 'Perguntar ao contador').click();
    d = painel(c.page, 'Perguntar ao contador');
    await mostra(d, ['Confira o número antes de mandar', DAS.pergunta.numero, 'O Regem manda agora'], `${w}: o contato não confirmado aparece com o número`);
    await conferir(c.page, `${w}: perguntar ao contador`, botao(d, 'Mandar do meu WhatsApp'));
    await doComeco('perguntar');
    await esc(c.page, d, g, `${w}: perguntar ao contador`);
    await esc(c.page, g, null, `${w}: a atrasada`);
    g = await abrirNaLista(c.page, SALARIO);
    await botao(g, 'Informar o total da folha').click();
    d = painel(c.page, 'O total da folha');
    await conferir(c.page, `${w}: o total da folha`, d.getByLabel('O total bruto da folha', { exact: true }));
    await esc(c.page, d, g, `${w}: o total da folha`);
    await esc(c.page, g, null, `${w}: o salário`);
    g = await abrirNaLista(c.page, R['esocial · atrasado']);
    await botao(g, 'Juntar o recibo').click();
    d = painel(c.page, 'Juntar o recibo');
    await conferir(c.page, `${w}: juntar o recibo`, d.getByLabel('Número do recibo', { exact: true }));
    await esc(c.page, d, g, `${w}: juntar o recibo`);
    await esc(c.page, g, null, `${w}: a declaração`);

    // enviar a guia, passo a passo
    g = await enviarGuia(c.page);
    await conferir(c.page, `${w}: a foto ou o PDF da guia`, g.getByText('A guia que o contador mandou', { exact: true }));
    const soltar = segurar(S, LER);
    await escolherArquivo(g, 'das.pdf');
    await passo(g, 'lendo');
    await conferir(c.page, `${w}: lendo a guia`, g.getByText('Lendo a guia…', { exact: true }));
    soltar();
    await passo(g, 'campos');
    await conferir(c.page, `${w}: os campos lidos`, g.getByLabel('Pix copia e cola', { exact: true }));
    await doComeco('campos', w < 700 ? 1700 : 1300);
    await conferirGuia(g);
    await mostra(g, ['Bate com a agenda', 'Confere', 'Confira com o contador', 'Lançar põe a guia em Contas a pagar, com os avisos. Não paga.'], `${w}: a guia ao lado da agenda`);
    await conferir(c.page, `${w}: a guia que bate`, g.locator('[data-confere="confere"]'));
    await doComeco('guia-bate', w < 700 ? 2200 : 1300);
    await botao(g, 'Descartar').click();
    d = painel(c.page, 'Descartar esta guia?');
    await conferir(c.page, `${w}: descartar a guia`, d);
    await esc(c.page, d, g, `${w}: descartar a guia`);
    await botao(g, 'Agora não').click();
    await sumiu(g);

    g = await enviarGuia(c.page, 'das-outubro.pdf');
    await passo(g, 'campos');
    await g.getByLabel('De qual obrigação é', { exact: true }).selectOption(R['guia · outro mês'].corpo.obrigacaoId);
    await conferirGuia(g);
    await mostra(g, [R['guia · outro mês'].resposta.guia.titulo, 'Diferente', 'Perguntar ao contador'], `${w}: a guia de outro mês diz por quê`);
    ok(!(await g.getByRole('button', { name: /lançar/i }).count()), `${w}: e não tem o botão de lançar`);
    await conferir(c.page, `${w}: a guia de outro mês`, g.locator('[data-confere="nunca"]'));
    await doComeco('guia-outro-mes', w < 700 ? 2200 : 1300);
    await botao(g, 'Fechar').first().click();
    await sumiu(g);

    g = await enviarGuia(c.page, 'darf.pdf');
    await conferirGuia(g);
    await botao(g, 'O contador confirmou: lançar').click();
    d = painel(c.page, 'Lançar a guia?');
    await mostra(d, ['Segurei esta guia', 'Falei com o contador, e ele confirmou esta guia.'], `${w}: a segurada pede a palavra do contador`);
    await conferir(c.page, `${w}: lançar a segurada`, oPin(d));
    await doComeco('lancar-segurada', w < 700 ? 1300 : 1000);
    await esc(c.page, d, g, `${w}: lançar a segurada`);
    await esc(c.page, g, null, `${w}: a segurada`);

    g = await enviarGuia(c.page, 'exame.pdf');
    await passo(g, 'parou');
    await conferir(c.page, `${w}: o papel de saúde`, g.getByText(R['ler · exame'].texto));
    await esc(c.page, g, null, `${w}: o papel de saúde`);

    // o mês com o contador
    await botao(c.page, 'Mandar dezembro ao contador').click();
    g = painel(c.page, `O mês com o contador: ${R['mês · começo'].nome}`);
    await g.locator('summary', { hasText: 'Ler a mensagem' }).click();
    await g.getByLabel('O que o contador disse', { exact: true }).first().selectOption('outra_data');
    await mostra(g, ['Confira o número antes de mandar', 'As perguntas de uma vez só', 'Diga a data que o contador passou.'], `${w}: o mês com o contador`);
    await conferir(c.page, `${w}: o mês, com a mensagem e a data que ele passou`, g.getByLabel('A data que ele passou', { exact: true }));
    await doComeco('mes', w < 700 ? 5200 : 2600);
    await esc(c.page, g, null, `${w}: o mês com o contador`);

    // o contato que ninguém confirmou e o que mudou por fora
    await botao(c.page, 'Ajustes').click();
    await botao(c.page, 'É este mesmo: confirmar com o PIN').click();
    d = painel(c.page, 'Confirmar o contato do contador');
    await conferir(c.page, `${w}: confirmar o contato`, oPin(d));
    await esc(c.page, d, null, `${w}: confirmar o contato`);
    await botao(c.page, 'Voltar à agenda').click();
    await c.main.locator('#agenda-busca').waitFor({ state: 'visible', timeout: 8000 });
    S.ajustes = R['ajustes · contato mudou'];
    await botao(c.page, 'Ajustes').click();
    await mostra(c.main, ['O contato do contador mudou', 'Confirmado antes', '(11) 90000-0000', 'Agora', '(11) 92222-2222'], `${w}: o contato que mudou, antes e agora`);
    await conferir(c.page, `${w}: o contato que mudou`, botao(c.page, 'Voltar ao de antes'), 'main');
    await fim(c, `${w}, a agenda que acabou de ligar`);

    // o gerente, sem os valores
    const doGerente = await abrir(w, { token: GERENTE, S: servidor({ lista: R['lista · gerente'], abertas: porId(R['salário · gerente'], R['taxa · gerente']) }) });
    await mostra(doGerente.main, [R['lista · gerente'].cabecalho[0], '4 obrigações', 'Os valores seguem a permissão "Ver valores em R$"'], `${w}: o gerente vê o que é da loja dele`);
    await conferir(doGerente.page, `${w}: a lista do gerente`, doGerente.page.locator('#agenda-titulo'), 'main');
    await tirar('gerente', w < 700 ? 3000 : 1400, doGerente.page);
    g = await abrirNaLista(doGerente.page, R['taxa · gerente']);
    await conferir(doGerente.page, `${w}: a obrigação do gerente`, botao(g, 'Avisar o presidente'));
    await fim(doGerente, `${w}, o gerente`);
  }

  // ── numa largura: o contato confirmado, as respostas e os ajustes ─────────────────────────────────────────────
  {
    const S = servidor(comeco({ decimo: R['13º · falta'], caixa: R['caixa · falta'] }));
    const t = await abrir(1280, { S });
    const { page, main } = t;
    await botao(regiao(page, `Quanto guardar para o 13º de ${R['13º · falta'].ano}`), 'Informar').first().click();
    let g = painel(page, ATRASADO.nome);
    await mostra(g, [ATRASADO.faixa.titulo], 'o que falta para o 13º abre a obrigação em que se informa');
    await esc(page, g, null, 'o que falta para o 13º');
    await botao(regiao(page, 'O que pede você'), `Mostrar as ${R['lista · começo'].pede.itens.length}`).click();
    ok(await ate(async () => (await regiao(page, 'O que pede você').getByRole('listitem').count()) === R['lista · começo'].pede.itens.length), '"Mostrar as 10" mostra todas');

    // a pergunta respondida uma vez só
    const consignado = page.getByRole('group', { name: /consignado descontado do salário/ });
    await botao(consignado, 'Sim').click();
    ok(await avisou(page, 'Anotado. A agenda já mudou.'), 'responder uma pergunta avisa que a agenda mudou');
    await levou(S, RESPONDER, R['pergunta · consignado'].corpo, 'a resposta vai com a pergunta, o lugar e quem respondeu');
    ok(await sumiu(consignado), 'e a pergunta sai da tela quando a lista volta');
    await semAvisos(page);

    // o contato do contador, com o PIN
    await botao(page, 'Ajustes').click();
    await botao(page, 'É este mesmo: confirmar com o PIN').click();
    let d = painel(page, 'Confirmar o contato do contador');
    ok(await botao(d, 'Confirmar com o PIN').isDisabled(), 'sem o PIN, não confirma');
    await oPin(d).fill(PIN_ERRADO);
    await botao(d, 'Confirmar com o PIN').click();
    await mostra(d, [R['recusa · PIN errado'].resposta.message], 'o PIN errado aparece no campo, com o que resta');
    ok(await ate(async () => (await oPin(d).inputValue()) === ''), 'e o campo se apaga');
    await oPin(d).fill(PIN);
    await botao(d, 'Confirmar com o PIN').click();
    ok(await sumiu(d), 'com o PIN certo, o contato fica confirmado');
    await levou(S, MUDAR_CONTADOR, R['contador · confirmar'].corpo, 'confirmar leva o contato que estava à vista, a versão e o PIN');
    ok(await sumiu(main.getByText('Confirme o contato do contador', { exact: true })), 'e a faixa sai');
    await semAvisos(page);
    await botao(page.getByRole('group', { name: 'Regime de imposto', exact: true }), 'Está certo').click();
    await levou(S, RESPONDER, R['pergunta · regime'].corpo, 'o regime confirmado é anotado como resposta do contador');
    await semAvisos(page);
    await page.getByLabel('Quem atende', { exact: true }).fill('Rita');
    await page.getByLabel('E-mail', { exact: true }).fill(R['contador · com a Rita'].corpo.email);
    await botao(page, 'Salvar alterações').click();
    d = painel(page, 'Salvar 2 alterações?');
    await oPin(d).fill(PIN);
    await botao(d, 'Salvar com o PIN').click();
    ok(await avisou(page, 'Salvo com o PIN.'), 'mudar o e-mail do contador pede o PIN');
    await levou(S, MUDAR_CONTADOR, R['contador · com a Rita'].corpo, 'e vai com a versão que a confirmação devolveu');
    await semAvisos(page);

    // os outros ajustes: a recusa de quem chegou depois e o que foi salvo
    await page.getByLabel('Quando o contador costuma mandar as guias', { exact: true }).selectOption('10');
    await page.getByLabel('DAS', { exact: true }).selectOption('15-18');
    await page.getByRole('switch', { name: 'O mês em que o caixa não cobre a folha', exact: true }).click();
    S.recusas[MUDAR_AJUSTES] = [R['recusa · ajustes mudaram'].resposta];
    await botao(page, 'Salvar alterações').click();
    d = painel(page, 'Salvar 3 alterações?');
    await botao(d, 'Salvar').click();
    ok(await avisou(page, R['recusa · ajustes mudaram'].resposta.message), 'os ajustes que outra pessoa mudou são lidos de novo');
    ok(await sumiu(d), 'e o diálogo fecha');
    await mostra(page.locator('body'), ['3 alterações ainda não salvas'], 'sem perder o que a pessoa tinha mudado');
    await semAvisos(page);
    await botao(page, 'Salvar alterações').click();
    await botao(painel(page, 'Salvar 3 alterações?'), 'Salvar').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'salva sem o PIN o que não é o contato');
    await levou(S, MUDAR_AJUSTES, R['ajustes · salvar'].corpo, 'e só vai o que mudou');
    await semAvisos(page);

    // o contato mudado por fora: nada sai para ele até confirmar
    S.ajustes = R['ajustes · contato mudou'];
    S.mes = R['mês · contato mudou'];
    S.abertas = porId(R['das · contato mudou']);
    await botao(page, 'Voltar à agenda').click();
    await botao(page, 'Mandar dezembro ao contador').click();
    g = painel(page, `O mês com o contador: ${R['mês'].nome}`);
    await mostra(g, ['O contato do contador mudou', 'Nada sai para ele até você confirmar de novo'], 'com o contato mudado, o mês não sai');
    ok(!(await botao(g, 'Abrir o WhatsApp').count()), 'e não há botão que abra o WhatsApp');
    await esc(page, g, null, 'o mês com o contato mudado');
    g = await abrirNaLista(page, DAS);
    await botao(g, 'Perguntar ao contador').click();
    d = painel(page, 'Perguntar ao contador');
    ok(!(await d.getByLabel('A mensagem', { exact: true }).count()), 'nem a pergunta: ela leva aos ajustes');
    await botao(d, 'Ir aos ajustes').click();
    await botao(page, 'Voltar ao de antes').click();
    ok(await ate(async () => (await page.getByLabel('Telefone do WhatsApp', { exact: true }).inputValue()) === '(11) 90000-0000'), '"Voltar ao de antes" põe o número confirmado');
    await botao(page, 'Salvar alterações').click();
    d = painel(page, 'Salvar 1 alteração?');
    ok(!(await oPin(d).count()), 'voltar ao contato que já estava confirmado não pede o PIN');
    await botao(d, 'Salvar').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'e fica salvo');
    await levou(S, MUDAR_CONTADOR, R['contador · voltar ao de antes'].corpo, 'volta o contato que estava confirmado');
    ok(t.zaps.length === 0, 'e nenhum WhatsApp abriu no caminho');
    await fim(t, 'o contador e os ajustes');
  }

  // ── o mês com o contador ─────────────────────────────────────────────────────────────────────────────────────
  {
    const S = servidor();
    const t = await abrir(1280, { S });
    const { page } = t;
    await botao(page, 'Mandar dezembro ao contador').click();
    const g = painel(page, `O mês com o contador: ${R['mês'].nome}`);
    await mostra(g, ['Contábil de Teste', '(11) 90000-0000', 'Faltam 12 respostas.'], 'o mês diz para quem vai e quantas respostas faltam');
    await botao(g, 'Abrir o WhatsApp').click();
    ok(await avisou(page, 'O texto está pronto no WhatsApp. Falta você enviar.'), 'mandar avisa que quem envia é a pessoa');
    ok(await ate(() => t.zaps.length === 1), 'e o WhatsApp abre uma vez só');
    ok(decodeURIComponent(t.zaps[0] ?? '') === decodeURIComponent(R['mês'].link), 'com o texto e o número que o servidor montou');
    await mostra(g, ['Mandar de novo pelo WhatsApp', 'Mandado'], 'o mês fica como mandado');
    await semAvisos(page);

    const itens = R['mês'].itens;
    const resposta = (id) => g.getByLabel('O que o contador disse', { exact: true }).nth(itens.findIndex((i) => i.id === id));
    await resposta('das.2026-11.empresa').selectOption('confere');
    await resposta('dctfweb_13.2026.empresa').selectOption('nao_tem');
    await resposta('fgts.2026-11.empresa').selectOption('outra_data');
    ok(await botao(g, 'Guardar as 3 respostas').isDisabled(), 'a "outra data" sem a data não guarda');
    await g.getByLabel('A data que ele passou', { exact: true }).fill('2026-12-17');
    S.recusas[CONFERIR] = [R['recusa · mês mudou'].resposta];
    await botao(g, 'Guardar as 3 respostas').click();
    await mostra(g, [R['recusa · mês mudou'].resposta.message], 'a agenda que mudou no meio é dita');
    ok((await resposta('das.2026-11.empresa').inputValue()) === 'confere', 'e o que a pessoa marcou continua marcado');
    await botao(g, 'Guardar as 3 respostas').click();
    ok(await avisou(page, 'Anotado. Faltam 9 respostas.'), 'guardar diz quantas ainda faltam');
    await levou(S, CONFERIR, R['mês · conferir'].corpo, 'só as três respostas vão, com a versão do mês');
    ok(await botao(g, 'Guardar a resposta').isDisabled(), 'sem resposta nova, não há o que guardar');
    await botao(g, 'Ele disse que as 9 datas conferem').click();
    ok(await botao(g, 'Guardar as 9 respostas').isEnabled(), '"as 9 datas conferem" marca só as que faltavam');
    await fim(t, 'o mês com o contador');
  }

  // ── a guia: ler, conferir, lançar ────────────────────────────────────────────────────────────────────────────
  {
    const contaId = R['guia · lançar'].resposta.conta.id;
    const contas = contasDaLoja();
    contas.contas.push(outraConta(40, { id: contaId, base: 'lancada', quem: 'Receita Federal do Brasil', descricao: 'DAS de novembro', valorCentavos: 1486235, vencimento: '2026-12-21', categoria: 'outra' }));
    const S = servidor(comeco());
    const t = await abrir(1280, { S, contas });
    const { page } = t;

    // da obrigação, com o DAS que bate
    let g = await abrirNaLista(page, DAS);
    await botao(g, 'Enviar a guia').click();
    ok(await sumiu(g), 'enviar a guia fecha a obrigação: uma gaveta por vez');
    g = painel(page, 'Enviar a guia');
    await escolherArquivo(g, 'das.pdf');
    await passo(g, 'campos');
    await levou(S, LER, { obrigacaoId: DAS.id, arquivo: 'das.pdf' }, 'a leitura leva o arquivo e a obrigação de onde a pessoa veio');
    ok(!envios(S, GUARDAR).length, 'ler não guarda o arquivo');
    const codigo = g.getByLabel('Código de barras', { exact: true });
    await codigo.fill(R['recusa · código'].corpo.linhaDigitavel);
    await botao(g, 'Conferir com a agenda').click();
    await mostra(g, [R['recusa · código'].resposta.message], 'o número errado do código é dito, com a guia na tela');
    await codigo.fill(R['guia · bate'].corpo.linhaDigitavel);
    await conferirGuia(g);
    await levou(S, GUIAS, R['guia · bate'].corpo, 'a guia vai com os campos conferidos e o arquivo guardado');
    ok(envios(S, GUARDAR).length === 1, 'e o arquivo foi guardado uma vez só, nas duas tentativas');
    await botao(g, 'Lançar com o PIN').click();
    let d = painel(page, 'Lançar a guia?');
    ok(await botao(d, 'Lançar').isDisabled(), 'sem o PIN, não lança');
    await oPin(d).fill(PIN_ERRADO);
    await botao(d, 'Lançar').click();
    await mostra(d, [R['recusa · PIN errado'].resposta.message], 'o PIN errado fica no diálogo');
    const soltar = segurar(S, LANCAR);
    await oPin(d).fill(PIN);
    await botao(d, 'Lançar').dblclick();
    await dormir(200);
    soltar();
    ok(await avisou(page, 'Lançada. Os avisos de vencimento estão ligados.'), 'lança com o PIN certo');
    foi(envios(S, LANCAR).slice(1), [R['guia · lançar'].corpo], 'uma vez só, com a versão da guia e sem dizer que o contador confirmou');
    g = painel(page, DAS.nome);
    await mostra(g, ['Em Contas a pagar', 'Lançada em', 'A baixa se dá em Contas a pagar'], 'e a obrigação volta com a conta lançada');
    await semAvisos(page);
    await botao(g, 'Ver em Contas a pagar').click();
    await mostra(painel(page, 'Receita Federal do Brasil'), ['R$ 14.862,35'], '"Ver em Contas a pagar" abre a conta dela');
    ok(await ate(() => new URL(page.url()).searchParams.get('conta') === contaId), 'pelo endereço da conta');
    await page.keyboard.press('Escape');
    await aAba(page).click();
    await page.locator('#agenda-titulo').waitFor({ state: 'visible', timeout: 8000 });

    // a guia de outra obrigação: "conferir lá", com o id que o servidor disse
    g = await enviarGuia(page, 'das-dezembro.pdf');
    await passo(g, 'campos');
    ok((await g.getByLabel('De qual obrigação é', { exact: true }).inputValue()) === 'das.2026-12.empresa', 'a leitura já escolhe a obrigação certa');
    await g.getByLabel('De qual obrigação é', { exact: true }).selectOption(R['guia · de outra obrigação'].corpo.obrigacaoId);
    await conferirGuia(g);
    const certa = R['guia · de outra obrigação'].resposta.pertenceA;
    ok(!(await g.getByRole('button', { name: /lançar/i }).count()), 'a guia de outra obrigação não tem o botão de lançar');
    await botao(g, `É de ${certa.nome}: conferir lá`).click();
    await mostra(g, ['Bate com a agenda'], 'e vai para a certa com um toque');
    await levou(S, GUIAS, { ...R['guia · de outra obrigação'].corpo, obrigacaoId: certa.id }, 'é a mesma guia, com o id que o servidor disse');
    await botao(g, 'Agora não').click();
    await sumiu(g);

    // a de outro mês, descartada
    g = await enviarGuia(page, 'das-outubro.pdf');
    await passo(g, 'campos');
    await g.getByLabel('De qual obrigação é', { exact: true }).selectOption(R['guia · outro mês'].corpo.obrigacaoId);
    await conferirGuia(g);
    await botao(g, 'Descartar').click();
    d = painel(page, 'Descartar esta guia?');
    ok(!(await oPin(d).count()), 'descartar não pede o PIN');
    await botao(d, 'Descartar').click();
    ok(await avisou(page, 'Guia descartada: não virou conta.'), 'a guia de outro mês é descartada');
    await levou(S, DESCARTAR, R['guia · descartar'].corpo, 'com a versão dela');
    await semAvisos(page);
    await esc(page, painel(page, daResposta('guia · descartar').nome), null, 'a obrigação, depois de descartar');

    // a segurada: só com a marca de que o contador confirmou
    g = await enviarGuia(page, 'darf.pdf');
    await conferirGuia(g);
    await botao(g, 'O contador confirmou: lançar').click();
    d = painel(page, 'Lançar a guia?');
    await oPin(d).fill(PIN);
    ok(await botao(d, 'Lançar').isDisabled(), 'a segurada não sai sem a marca de que o contador confirmou');
    await d.getByLabel('Falei com o contador, e ele confirmou esta guia.', { exact: true }).check();
    await botao(d, 'Lançar').click();
    ok(await avisou(page, 'Lançada. Os avisos de vencimento estão ligados.'), 'com a marca e o PIN, lança');
    await levou(S, LANCAR, R['guia · lançar com o contador'].corpo, 'dizendo que o contador confirmou');
    await semAvisos(page);
    await esc(page, painel(page, daResposta('guia · lançar com o contador').nome), null, 'a segurada, já lançada');

    // o FGTS: só por Pix, e a conferência de quem recebe que segura na hora de lançar
    g = await enviarGuia(page, 'fgts.pdf');
    await conferirGuia(g);
    await levou(S, GUIAS, R['guia · FGTS'].corpo, 'o FGTS vai com o Pix copia e cola que veio nele');
    await mostra(g, ['Só Pix'], 'e a tela diz que ele só se paga por Pix');
    S.recusas[LANCAR] = [R['recusa · segurada nas contas'].resposta];
    S.abertas.set(R['fgts · segurado nas contas'].id, R['fgts · segurado nas contas']);
    await botao(g, 'Lançar com o PIN').click();
    d = painel(page, 'Lançar a guia?');
    await oPin(d).fill(PIN);
    await botao(d, 'Lançar').click();
    ok(await avisou(page, 'A guia ficou segurada em Contas a pagar'), 'quem recebe não bate: a conta fica segurada, e a tela diz onde se libera');
    g = painel(page, R['fgts · segurado nas contas'].nome);
    await mostra(g, ['Segurada em Contas a pagar'], 'e a obrigação mostra a guia segurada');
    await fim(t, 'a guia');
  }

  // ── o que não é guia, e à mão ────────────────────────────────────────────────────────────────────────────────
  {
    const S = servidor(comeco());
    const t = await abrir(1280, { S });
    const { page } = t;
    const g = await enviarGuia(page);
    for (const [arquivo, nome] of [['recibo.pdf', 'ler · recibo'], ['comprovante.pdf', 'ler · comprovante'], ['cardapio.pdf', 'ler · outro papel']]) {
      await escolherArquivo(g, arquivo);
      await passo(g, 'parou');
      await mostra(g, [R[nome].titulo, R[nome].texto], `${arquivo}: diz o que é e para onde vai`);
      await botao(g, 'Escolher outro arquivo').click();
      await passo(g, 'foto');
    }
    await escolherArquivo(g, 'exame.pdf');
    await passo(g, 'parou');
    await botao(g, 'Preencher à mão').click();
    await passo(g, 'campos');
    ok(!(await g.getByText('vai junto com a guia').count()), 'o exame não vai junto com a guia');
    await botao(g, 'Escolher outro arquivo').click();
    await escolherArquivo(g, 'sem-ia.pdf');
    await passo(g, 'campos');
    await mostra(g, ['Preencha os campos da guia', 'O arquivo sem-ia.pdf vai junto com a guia.'], 'sem a IA, a pessoa preenche, e o arquivo segue junto');
    S.falhas[LER] = 1;
    await botao(g, 'Escolher outro arquivo').click();
    await escolherArquivo(g, 'das.pdf');
    await mostra(g, ['Não consegui ler o arquivo agora. Tente de novo, ou preencha os campos.'], 'a falha da leitura é dita e volta à escolha');
    await g.locator('label', { hasText: 'Escolher arquivo' }).locator('input[type="file"]').setInputFiles({ name: 'planilha.xlsx', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from('x') });
    await mostra(g, ['Mande uma foto (JPG, PNG ou WebP) ou o PDF.'], 'o arquivo de outro tipo é recusado aqui mesmo');
    ok(!envios(S, GUARDAR).length && !envios(S, GUIAS).length, 'e nada foi guardado');

    // fechar no meio da leitura: a resposta que chega depois não abre nada
    const soltar = segurar(S, LER);
    await escolherArquivo(g, 'das.pdf');
    await passo(g, 'lendo');
    await page.keyboard.press('Escape');
    soltar();
    await dormir(300);
    ok(!(await painel(page, 'Enviar a guia').count()), 'fechada no meio da leitura, a gaveta não volta sozinha');
    await fim(t, 'o que não é guia');
  }

  // ── a folha, a baixa e o recibo ──────────────────────────────────────────────────────────────────────────────
  {
    const S = servidor(comeco());
    const t = await abrir(1280, { S });
    const { page } = t;
    let g = await abrirNaLista(page, SALARIO);
    await botao(g, 'Informar o total da folha').click();
    let d = painel(page, 'O total da folha');
    ok(await botao(d, 'Salvar').isDisabled(), 'sem nenhum total, não salva');
    await d.getByLabel('O total bruto da folha', { exact: true }).fill('37500,00');
    await d.getByLabel('O que cai na conta das pessoas', { exact: true }).fill('40000,00');
    await mostra(d, ['O que cai na conta das pessoas não pode passar do total bruto.'], 'o líquido maior que o bruto é dito antes de mandar');
    await d.getByLabel('O que cai na conta das pessoas', { exact: true }).fill('30000,00');
    await botao(d, 'Salvar').click();
    ok(await avisou(page, 'Total guardado. O caixa e os avisos já contam com ele.'), 'o total da folha fica guardado');
    await levou(S, FOLHA, R['folha · informar'].corpo, 'em centavos, com a versão da obrigação');
    await mostra(g, ['R$ 30.000,00', 'Folha bruta', 'R$ 37.500,00', 'Mudar o total da folha'], 'e a obrigação já mostra o valor');
    await semAvisos(page);
    await esc(page, g, null, 'o salário');

    g = await abrirNaLista(page, ATRASADO);
    await botao(g, 'Já foi paga: dar baixa').click();
    d = painel(page, 'Dar baixa com o PIN');
    ok((await d.getByLabel('Pago em', { exact: true }).inputValue()) === R.hoje, 'a baixa começa no dia de hoje');
    await d.getByLabel('Pago em', { exact: true }).fill(R['baixa · dar'].corpo.pagoEm);
    await d.getByLabel('Quanto foi pago (opcional)', { exact: true }).fill('29000,00');
    await oPin(d).fill(PIN);
    await botao(d, 'Dar a baixa').click();
    ok(await avisou(page, 'Baixa feita, com o seu PIN.'), 'a baixa sai com o PIN');
    await levou(S, BAIXA, R['baixa · dar'].corpo, 'com o dia, o valor, a versão e o PIN');
    await mostra(g, ['Paga em 07/12/2026', 'Declarada com o PIN por Paulo'], 'e a obrigação diz quem declarou');
    await semAvisos(page);
    await botao(g, 'Desfazer a baixa').click();
    await botao(painel(page, 'Desfazer a baixa?'), 'Desfazer a baixa').click();
    ok(await avisou(page, 'Baixa desfeita. A obrigação voltou para a agenda.'), 'e dá para desfazer');
    await levou(S, DESFAZER_BAIXA, R['baixa · desfazer'].corpo, 'com a versão que a baixa devolveu');
    await semAvisos(page);
    await esc(page, g, null, 'o salário atrasado');

    g = await abrirNaLista(page, R['esocial · atrasado']);
    await botao(g, 'Juntar o recibo').click();
    d = painel(page, 'Juntar o recibo');
    ok(await botao(d, 'Juntar o recibo').isDisabled(), 'só com a data, o recibo não vale: pede o número ou a foto');
    await d.getByLabel('Entregue em', { exact: true }).fill(R['recibo · juntar'].corpo.entregueEm);
    await d.getByLabel('Número do recibo', { exact: true }).fill(R['recibo · juntar'].corpo.recibo);
    // a obrigação que outra pessoa mudou no meio: o diálogo fecha e ela é lida de novo
    S.recusas[RECIBO] = [{ status: 409, code: 'OBRIGACAO_MUDOU', message: 'Esta obrigação mudou enquanto você olhava. Veja como ela está agora.' }];
    const leituras = S.pedidos.filter((x) => x === `GET /agenda-obrigacoes/${R['esocial · atrasado'].id}`).length;
    await botao(d, 'Juntar o recibo').click();
    ok(await avisou(page, 'Esta obrigação mudou enquanto você olhava.'), 'a obrigação que mudou no meio é dita');
    ok((await sumiu(d)) && (await ate(() => S.pedidos.filter((x) => x === `GET /agenda-obrigacoes/${R['esocial · atrasado'].id}`).length > leituras)), 'o diálogo fecha, e a obrigação é lida de novo');
    await semAvisos(page);
    await botao(g, 'Juntar o recibo').click();
    d = painel(page, 'Juntar o recibo');
    await d.getByLabel('Entregue em', { exact: true }).fill(R['recibo · juntar'].corpo.entregueEm);
    await d.getByLabel('Número do recibo', { exact: true }).fill(R['recibo · juntar'].corpo.recibo);
    await botao(d, 'Juntar o recibo').click();
    ok(await avisou(page, 'Recibo guardado. A declaração ficou como entregue.'), 'com o número, a declaração fica entregue');
    await levou(S, RECIBO, R['recibo · juntar'].corpo, 'o recibo vai com o dia, o número e a versão');
    await semAvisos(page);
    await botao(g, 'Tirar o recibo').click();
    await botao(painel(page, 'Tirar o recibo?'), 'Tirar o recibo').click();
    ok(await avisou(page, 'Recibo tirado. A declaração voltou para a agenda.'), 'e dá para tirar');
    await levou(S, DESFAZER_RECIBO, R['recibo · desfazer'].corpo, 'com a versão de agora');
    await fim(t, 'a folha, a baixa e o recibo');
  }

  // ── perguntar ao contador, a janela e a conta ────────────────────────────────────────────────────────────────
  {
    const S = servidor();
    const t = await abrir(1280, { S });
    const { page, main } = t;
    let g = await abrirNaLista(page, R['dctfweb · do contador']);
    const d = painel(page, 'Perguntar ao contador');
    const perguntar = async (como, { corpo } = R['pergunta · pelo Regem']) => {
      await botao(g, 'Perguntar ao contador').click();
      await d.getByLabel('A mensagem', { exact: true }).fill(corpo.texto);
      await botao(d, como).click();
    };
    const pelaLoja = R['pergunta · pelo Regem'];
    const soltarAPergunta = segurar(S, MANDAR_PERGUNTA);
    await perguntar('Mandar ao contador');
    ok(!(await d.getByText('Confira o número antes de mandar').count()), 'com o contato confirmado, sem aviso no diálogo');
    ok(await ate(() => botao(d, 'Mandar do meu WhatsApp').isDisabled()), 'enquanto a pergunta sai, não dá para mandar outra pelo outro caminho');
    soltarAPergunta();
    ok(await avisou(page, `A pergunta foi para ${pelaLoja.resposta.para}, pelo WhatsApp da loja.`), 'o Regem manda a pergunta, e diz a quem');
    foi(envios(S, MANDAR_PERGUNTA), [pelaLoja.corpo], 'uma vez só, com o texto que a pessoa deixou e a marca do contato que ela viu');
    ok(!t.zaps.length && !envios(S, PERGUNTAR).length, 'e nenhum WhatsApp abre no aparelho dela');
    await semAvisos(page);
    // o segundo toque, a anotação que falhou e o contato que mudou com a tela aberta
    for (const [resposta, aviso, rotulo] of [
      [R['pergunta · pelo Regem, de novo'].resposta, 'Esta pergunta acabou de sair. Não mandei de novo.', 'a pergunta que acabou de sair não vai de novo'],
      [{ ...pelaLoja.resposta, anotada: false }, 'Não mande de novo.', 'a que foi sem ficar anotada pede para não repetir'],
      [R['recusa · confira o contato'].resposta, R['recusa · confira o contato'].resposta.message, 'o contato que mudou não recebe, e a tela diz qual é o de agora'],
    ]) {
      const leituras = S.pedidos.filter((x) => x === `GET /agenda-obrigacoes/${pelaLoja.resposta.obrigacao.id}`).length;
      S.recusas[MANDAR_PERGUNTA] = [resposta];
      await perguntar('Mandar ao contador');
      ok(await avisou(page, aviso), rotulo);
      ok(await sumiu(d), 'e o diálogo fecha');
      if (resposta.code) ok(await ate(() => S.pedidos.filter((x) => x === `GET /agenda-obrigacoes/${pelaLoja.resposta.obrigacao.id}`).length > leituras), 'com a obrigação lida de novo, já com o contato certo');
      await semAvisos(page);
    }
    // a loja sem WhatsApp ligado: o motivo fica no diálogo, com o outro caminho ao lado
    S.recusas[MANDAR_PERGUNTA] = [{ status: 409, code: 'LOJA_SEM_WHATSAPP', message: 'O WhatsApp da loja não está ligado.' }];
    await perguntar('Mandar ao contador', R['pergunta · mandar']);
    await mostra(d, ['O WhatsApp da loja não está ligado.'], 'a pergunta que não saiu diz o motivo no diálogo');
    await botao(d, 'Mandar do meu WhatsApp').click();
    ok(await avisou(page, 'O texto está pronto no WhatsApp. Falta você enviar.'), 'e dá para mandar do próprio WhatsApp');
    await levou(S, PERGUNTAR, R['pergunta · mandar'].corpo, 'e o texto que a pessoa deixou é o que fica anotado');
    ok(await ate(() => decodeURIComponent(t.zaps.at(-1) ?? '') === decodeURIComponent(R['pergunta · mandar'].resposta.link)), 'pelo link que o servidor montou');
    await semAvisos(page);
    await esc(page, g, null, 'a declaração do contador');

    S.conta = R['conta · falta a receita'];
    g = await abrirNaLista(page, JANELA);
    await mostra(g, [R['conta · falta a receita'].conta.titulo, 'Abrir Financeiro › Configuração'], 'a conta que não dá para fazer diz o que falta e onde informar');
    await esc(page, g, null, 'a janela sem a receita');
    S.conta = R['conta · não é janela'];
    g = await abrirNaLista(page, JANELA);
    await mostra(g, ['O que pesa na escolha'], 'com a conferência fiscal desligada, a janela continua');
    ok(!(await g.getByText('Por dentro × por fora, com os números da loja').count()), 'sem números inventados');
    S.falhas[CONTA_DA_JANELA] = 1;
    await esc(page, g, null, 'a janela sem a conta');
    S.conta = R['conta · pronta'];
    g = await abrirNaLista(page, JANELA);
    await botao(g, 'Tentar de novo').click();
    await mostra(g, [R['conta · pronta'].conta.titulo], 'a conta que falhou se tenta de novo');
    ok((await g.getByRole('link', { name: 'Ver a conta inteira' }).getAttribute('href')) === R['conta · pronta'].conta.onde.rota, '"Ver a conta inteira" leva ao Fiscal');
    await esc(page, g, null, 'a janela com a conta');

    // nenhum botão desta área paga nem entrega nada ao governo
    const rotulos = await page.evaluate(() => [...document.querySelectorAll('main button, main a, [role="dialog"] button, [role="dialog"] a')].map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()));
    ok(!rotulos.some((x) => PAGA_OU_TRANSMITE.test(x)), 'nenhum botão da agenda paga nem transmite');
    ok((await main.getByText('Financeiro › Impostos e obrigações › Ajustes').count()) === 0, 'e a lista não é a dos ajustes');
    await fim(t, 'perguntar e a janela');
  }

  // ── os filtros, a última pergunta e as falhas ────────────────────────────────────────────────────────────────
  {
    const S = servidor({ lista: { ...R.lista, porPagina: 10 } });
    const t = await abrir(1280, { S });
    const { page, main } = t;
    const linhas = () => main.locator('table').filter({ has: page.locator('caption', { hasText: /^Impostos e obrigações$/ }) }).locator('tbody tr').count();
    ok((await consultas(S)).length === 1, 'a lista é lida uma vez só na entrada');
    await mostra(main.getByRole('navigation', { name: 'Páginas da agenda' }), ['Página 1 de 3'], 'com muitas obrigações, a lista vem em páginas');
    await botao(main, 'Próxima').click();
    await mostra(main.getByRole('navigation', { name: 'Páginas da agenda' }), ['Página 2 de 3'], 'e a próxima vem do servidor');
    await situacao(page, 'Pagas').click();
    ok(await ate(async () => (await linhas()) === 5), 'a situação filtra e volta à primeira página');
    ok(await ate(() => igual(consultas(S).at(-1), { situacao: 'paga' })), 'pela consulta');
    await main.getByLabel('Quem faz', { exact: true }).selectOption('contador');
    await mostra(main, ['Nenhuma obrigação nesta situação', 'Limpar os filtros'], 'sem nada, diz o que mudar');
    ok((await situacao(page, 'Atrasadas').textContent()).includes('1'), 'e as contagens das outras situações continuam');
    await botao(main, 'Limpar os filtros').click();
    ok(await ate(() => igual(consultas(S).at(-1), {})), 'limpar volta à lista inteira');
    await main.getByLabel('Período', { exact: true }).selectOption('2027-01');
    await main.getByLabel('Loja', { exact: true }).selectOption(CENTRO.id);
    ok(await ate(() => igual(consultas(S).at(-1), { periodo: '2027-01', loja: CENTRO.id })), 'o período e a loja vão juntos ao servidor');
    await botao(main, 'Abrir: Salários de dezembro (Centro)').waitFor({ state: 'visible', timeout: 8000 });
    await main.getByLabel('Período', { exact: true }).selectOption('');
    await main.getByLabel('Loja', { exact: true }).selectOption('');
    await ate(async () => (await linhas()) === 10);

    // a busca espera a pessoa parar, e só a resposta da última pergunta vale
    const antes = consultas(S).length;
    const soltar = segurar(S, LISTA);
    await main.locator('#agenda-busca').pressSequentially('das', { delay: 40 });
    await ate(() => consultas(S).length === antes + 1);
    await main.locator('#agenda-busca').fill('fgts');
    ok(await ate(async () => (await linhas()) === 2), 'a busca mostra só o que foi pedido por último');
    soltar();
    await dormir(300);
    ok((await linhas()) === 2 && consultas(S).length === antes + 2, 'a resposta atrasada não troca a lista, e a busca pergunta uma vez por pausa');
    await main.locator('#agenda-busca').fill('');
    await ate(async () => (await linhas()) === 10);

    // a falha não vira "vazio"
    S.falhas[LISTA] = 1;
    await situacao(page, 'Atrasadas').click();
    await mostra(main, ['Não consegui abrir a agenda agora. Os avisos obrigatórios do último dia seguro continuam saindo pelo Mister.'], 'a falha é dita, sem virar lista vazia');
    ok((await main.locator('#agenda-busca').count()) === 1, 'com os filtros à mão');
    await botao(main, 'Tentar de novo').click();
    ok(await ate(async () => (await linhas()) === 4), 'e tentar de novo traz a lista');
    // depois de uma ação, a releitura que falha guarda a lista de antes
    S.falhas[LISTA] = 1;
    await botao(regiao(page, 'Responda uma vez só'), 'Sim').first().waitFor({ state: 'visible' });
    S.recusas[RESPONDER] = [{ ok: true, perguntas: R.lista.perguntas }];
    await botao(regiao(page, 'Responda uma vez só'), 'Sim').first().click();
    await mostra(main, ['A lista é a da leitura de antes.'], 'a releitura que falha deixa a lista de antes na tela');
    ok((await linhas()) === 4, 'com as linhas dela');
    await fim(t, 'os filtros e as falhas');
  }
  {
    // cada quadro falha sozinho
    const S = servidor();
    S.falhas[DECIMO] = 1;
    S.falhas[CAIXA] = 1;
    const t = await abrir(1280, { S });
    const { page, main } = t;
    await mostra(main, ['Não consegui fazer a conta do 13º agora.', 'Não consegui montar o caixa agora.', '24 obrigações'], 'o quadro que falha não leva a lista junto');
    ok(!(await main.getByText('O caixa não cobre', { exact: true }).count()), 'sem a leitura do caixa, nenhuma linha diz que ele não cobre');
    await botao(regiao(page, 'O caixa dia a dia'), 'Tentar de novo').click();
    await mostra(main, [R.caixa.conta.faixa.titulo, 'O caixa não cobre'], 'e cada um se tenta de novo');
    await fim(t, 'os quadros que falham');
  }

  // ── o lembrete do 13º ────────────────────────────────────────────────────────────────────────────────────────
  {
    const S = servidor({ decimo: R['13º · sem o lembrete'] });
    const t = await abrir(1280, { S });
    const quadro = regiao(t.page, `Quanto guardar para o 13º de ${R['13º'].ano}`);
    const lembrar = botao(quadro, 'Me lembrar todo dia 5');
    // os ajustes mudaram noutra tela: ela diz, e o quadro é lido de novo com a versão certa
    S.recusas[MUDAR_AJUSTES] = [R['recusa · ajustes mudaram'].resposta];
    await lembrar.click();
    ok(await avisou(t.page, R['recusa · ajustes mudaram'].resposta.message), 'os ajustes que mudaram noutra tela são ditos');
    ok(await ate(() => S.pedidos.filter((x) => x === DECIMO).length === 2), 'e o quadro é lido de novo');
    await semAvisos(t.page);
    await lembrar.click();
    ok(await avisou(t.page, 'Lembrete ligado. Separar o dinheiro é com você, no banco.'), '"Me lembrar todo dia 5" liga o lembrete');
    await levou(S, MUDAR_AJUSTES, R['lembrete · ligar'].corpo, 'que é o aviso do 13º, dos ajustes');
    await mostra(quadro, ['Todo dia 5, de janeiro a novembro, o Mister lembra quanto separar.'], 'e o quadro passa a dizer quando ele vem');
    ok(await sumiu(lembrar), 'sem o botão de ligar');
    await fim(t, 'o lembrete do 13º');
    const calado = await abrir(1280, { S: servidor() });
    await mostra(calado.main, ['O lembrete de todo dia 5 está ligado, mas hoje nenhum presidente recebe este aviso.'], 'ligado, e sem ninguém ligado ao Mister, a tela não promete');
    await fim(calado, 'o lembrete que não chega');
    const falta = await abrir(1280, { S: servidor({ decimo: R['13º · falta'] }) });
    await mostra(falta.main, [R['13º · falta'].faltam[0].texto], 'sem a conta, o quadro diz o que falta');
    ok(!(await falta.main.getByText('todo dia 5').count()), 'e não fala do lembrete');
    await fim(falta, 'o 13º sem a conta');
  }

  // ── o título do caixa quando a folha é que fica descoberta ──
  {
    const falta = { ...R.caixa.conta.falta, dia: '2027-01-07', folha: true };
    const t = await abrir(1280, { S: servidor({ caixa: { ...R.caixa, conta: { ...R.caixa.conta, falta } } }) });
    await mostra(t.main, ['O mês em que o caixa não cobre a folha'], 'quando falta para a folha, o quadro diz isso no título');
    await fim(t, 'o caixa e a folha');
  }

  // ── pelo link, e o que não é desta pessoa ────────────────────────────────────────────────────────────────────
  {
    const S = servidor(comeco());
    const soltar = segurar(S, LISTA);
    const t = await abrir(1280, { S, caminho: `/financeiro?obrigacao=${DAS.id}`, espera: 'main' });
    const { page, main } = t;
    await mostra(main, ['Carregando a agenda…'], 'pelo link, a aba diz que está carregando');
    soltar();
    await mostra(painel(page, DAS.nome), [DAS.faixa.titulo], 'e abre a obrigação do aviso');
    await page.keyboard.press('Escape');
    ok(await ate(() => !new URL(page.url()).search), 'fechada, o endereço fica limpo');
    await page.goto(`${base}/financeiro?obrigacao=das.2026-01.empresa`);
    await mostra(painel(page, 'Obrigação'), [R['recusa · obrigação de outro'].message], 'a que não está na agenda da pessoa diz isso');
    await page.goto(`${base}/financeiro?impostos=ajustes`);
    await mostra(main, ['Ajustes da agenda'], 'o link dos ajustes abre neles');
    await fim(t, 'pelo link');
  }
  {
    const S = servidor();
    S.falhas[LISTA] = 1;
    const t = await abrir(1280, { S, espera: '[aria-label="Partes do Financeiro"]' });
    await aAba(t.page).click();
    await mostra(t.main, ['Não consegui abrir a agenda de impostos agora.'], 'a agenda que não abriu diz isso, sem sumir do menu');
    await botao(t.main, 'Tentar de novo').click();
    await mostra(t.main, ['24 obrigações'], 'e se tenta de novo');
    await fim(t, 'a agenda que não abriu');
  }

  // ── vazia, de outro regime e com uma loja no seletor ─────────────────────────────────────────────────────────
  {
    const t = await abrir(1280, { S: servidor({ lista: R['lista · vazia'], ajustes: R['ajustes · sem contador'] }) });
    await mostra(t.main, [R['lista · vazia'].cabecalho[0], 'A agenda ainda está vazia', 'Com o contador nos ajustes, o Regem monta o mês e manda a ele conferir.'], 'a agenda vazia diz como começar');
    await botao(t.main, 'Ir aos ajustes').last().click();
    await mostra(t.main, ['Ajustes da agenda', 'Falta o contato do contador'], 'e leva aos ajustes');
    await fim(t, 'a agenda vazia');
  }
  {
    const outro = R['lista · outro regime'];
    const t = await abrir(1280, { S: servidor({ lista: outro }) });
    await mostra(t.main, [outro.cabecalho[0], outro.faltam[0].texto, '4 obrigações'], 'fora do Simples, a tela diz o que ainda não cobre e mostra a folha e a taxa');
    await fim(t, 'outro regime');
  }
  {
    const S = servidor({ lista: R['lista · uma loja no seletor'] });
    S.abertas.set(DAS.id, R['das · com outra loja no seletor']);
    const t = await abrir(1280, { S, loja: PRAIA.id });
    await mostra(t.main, [R['lista · uma loja no seletor'].cabecalho.at(-1)], 'com outra loja no alto, a lista diz o que ela não mostra');
    const g = await abrirNaLista(t.page, DAS);
    await mostra(g, ['Para ver esta conta em Contas a pagar, escolha "Centro" no alto da página.'], 'e a conta da empresa toda, que é da matriz, diz onde aparece');
    ok(!(await botao(g, 'Ver em Contas a pagar').count()) && !(await botao(g, 'Abrir esta conta').count()), 'sem um botão que não chegaria a ela');
    await fim(t, 'com outra loja no alto');
  }

  // ── quem ainda não criou o PIN de aprovação ──────────────────────────────────────────────────────────────────
  {
    const t = await abrir(375, { S: servidor(comeco({ pin: R['pin · criar'] })) });
    const g = await abrirNaLista(t.page, DAS);
    await botao(g, 'Já foi paga: dar baixa').click();
    const d = painel(t.page, 'Dar baixa com o PIN');
    await mostra(d, ['Dar baixa pede o seu PIN de aprovação, e você ainda não criou.'], 'sem o PIN de aprovação, a tela oferece criar');
    ok((await botao(d, 'Criar o PIN de aprovação').count()) === 1 && !(await botao(d, 'Dar a baixa').count()), 'e não oferece a baixa');
    await fim(t, 'sem o PIN de aprovação');
  }

  // ── o gerente ────────────────────────────────────────────────────────────────────────────────────────────────
  for (const [nome, token, lista] of [['sem valores', GERENTE, 'lista · gerente'], ['com valores', GERENTE_COM_VALORES, 'lista · gerente com valores']]) {
    const S = servidor({ lista: R[lista], abertas: porId(R['salário · gerente'], R['taxa · gerente']) });
    const t = await abrir(1280, { S, token });
    const { page, main } = t;
    await mostra(main, ['4 obrigações', R[lista].cabecalho[0]], `o gerente ${nome}: só o que é da loja dele`);
    const texto = (await main.textContent()) ?? '';
    ok(!/\b(DAS|FGTS|INSS|DCTFWeb|eSocial|DeSTDA|Defis)\b/.test(texto), `o gerente ${nome}: nenhum imposto da empresa na tela`);
    ok(!(await main.getByRole('button', { name: /Enviar a guia|Ajustes|ao contador/ }).count()), `o gerente ${nome}: nem os botões do presidente`);
    ok(!(await main.locator('#agenda-quem, #agenda-loja').count()), `o gerente ${nome}: nem filtro de quem faz e de loja`);
    ok(!S.pedidos.some((p) => /caixa|decimo-terceiro|ajustes/.test(p)), `o gerente ${nome}: e a tela nem pergunta pelo caixa, pelo 13º e pelos ajustes`);
    if (token === GERENTE) {
      const g = await abrirNaLista(page, R['salário · gerente']);
      await mostra(g, [R['salário · gerente'].faixa.titulo], 'o gerente abre o salário da loja');
      ok((await g.getByRole('button').count()) === 2 && (await botao(g, 'Avisar o presidente').count()) === 1, 'e só pode fechar ou avisar o presidente');
      const pediu = PEDIDO.oQueAconteceu.at(-1).texto;
      ok(!R['salário · gerente'].oQueAconteceu.some((x) => x.texto === pediu), 'antes do pedido, "O que aconteceu" não fala dele');
      S.aviso = R['avisar · ninguém recebe'];
      await botao(g, 'Avisar o presidente').click();
      ok(await avisou(page, S.aviso.frase), 'quando nenhum presidente recebe pelo Mister, a tela não promete');
      await semAvisos(page);
      S.aviso = R['avisar · combinado'];
      const soltar = segurar(S, AVISAR);
      await botao(g, 'Avisar o presidente').click();
      ok(await ate(() => botao(g, 'Um instante…').isDisabled()), 'enquanto o pedido vai, o botão espera');
      soltar();
      ok(await avisou(page, S.aviso.frase), 'e o pedido feito é dito');
      await mostra(g, [pediu], 'com ele em "O que aconteceu"');
      ok(envios(S, AVISAR).length === 2 && envios(S, AVISAR).every((c) => !Object.keys(c).length), 'cada toque é um pedido, sem levar nada junto');
      await semAvisos(page);
    }
    await fim(t, `o gerente ${nome}`);
  }

  // ── desligada: o Financeiro de hoje, com as contas conferidas ligadas ou não ──────────────────────────────────
  for (const ligada of [true, false]) {
    const S = servidor({ ligada: false });
    const t = await abrir(1280, { S, contas: contasDaLoja({ ligada }), espera: ligada ? '#contas-titulo' : 'main form' });
    await ate(() => consultas(S).length === 1);
    await dormir(200);
    ok(!(await t.main.getByText('Impostos e obrigações').count()), `com a agenda desligada e as contas ${ligada ? 'conferidas' : 'de sempre'}, a aba não existe`);
    ok(S.pedidos.length === 1, 'e a tela só pergunta uma vez se ela está ligada');
    await fim(t, `desligada, contas ${ligada ? 'conferidas' : 'de sempre'}`);
  }

  // ── Pessoas: o contato do contador agora pede o PIN, na agenda ───────────────────────────────────────────────
  for (const w of [320, 1280]) {
    const S = servidor();
    const recusa = { statusCode: 409, code: 'CONTADOR_PEDE_PIN', message: 'Quem cadastra ou muda o contato do contador é o presidente, com o PIN de aprovação, em Financeiro › Impostos e obrigações › Ajustes.' };
    const t = await abrir(w, { S, caminho: '/pessoas', espera: 'main button:has-text("Desligamento de colaborador")' });
    const { page, main } = t;
    await page.route('**/api/v1/contadores', (r) => (r.request().method() === 'PUT' ? responder(r, recusa, 409) : responder(r, [])));
    await page.route('**/api/v1/ponto/fechamentos', (r) => responder(r, [{ competencia: '2026-11', status: 'aberto', totalPendencias: 0, totalColaboradores: 6, pendencias: [] }]));
    await page.route('**/api/v1/ponto/fechamentos/*/enviar', (r) => (corpoDo(r.request()).telefone ? responder(r, recusa, 409) : responder(r, { precisaResponsavel: true })));
    await page.reload();
    await main.getByRole('button', { name: /Desligamento de colaborador/ }).click();
    const nome = main.getByPlaceholder('Nome do contador / escritório');
    await nome.fill('Contábil de Teste');
    await main.getByPlaceholder('WhatsApp (com DDD)').fill('(11) 90000-0000');
    await botao(main, 'Adicionar contador').click();
    const caminho = main.getByRole('link', { name: 'Abrir os ajustes da agenda' });
    await mostra(main, [recusa.message], `${w}: Pessoas diz onde se cadastra o contador`);
    ok((await caminho.getAttribute('href')) === '/financeiro?impostos=ajustes' && (await nome.inputValue()) === 'Contábil de Teste', `${w}: com o caminho, e sem perder o que a pessoa digitou`);
    await conferir(page, `${w}: a recusa em Pessoas`, caminho, 'main [role="status"], main [role="alert"]');
    await botao(main, 'Encaminhar ao RH').click();
    await main.getByLabel('Nome', { exact: true }).fill('Contábil de Teste');
    await main.getByLabel('WhatsApp', { exact: true }).fill('(11) 90000-0000');
    await botao(main, 'Enviar ao RH').click();
    ok(await ate(async () => (await caminho.count()) === 2), `${w}: e o envio do ponto também, sem mandar nada`);
    await fim(t, `${w}, Pessoas`);
  }
}
