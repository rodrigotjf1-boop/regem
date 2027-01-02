// Roteiro de tela: Configurações › DADOS E CÂMERAS (fase CD1, mig 624 — `mockups/regem-dados-da-loja.html`, CD-1 a CD-14), a página do link da
// cópia (`/d/…`), o quadro "Pedidos de dados pelo WhatsApp" do Atendimento e por onde a pessoa pede os dados no cardápio e na página de vagas.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `dados-da-loja-respostas.json` guarda o que os serviços devolveram num banco de teste, gravado pela
// `dados-da-loja-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). Nomes e números são inventados. Cada ação
// leva o pedido à gaveta gravada seguinte (`PASSOS`); só o filtro da lista é refeito aqui, e a primeira parte prova que ele bate com o gravado.
//
//  • Em cada largura, com CADA peça ABERTA: a lista, a gaveta de cada pedido e cada diálogo dela, o "Alguém pediu", os ajustes, a parte da
//    gerência, os quatro estados da página do link, o quadro do Atendimento, o cardápio e a página de vagas — sem barra para o lado, nada fora
//    da janela, nenhum texto vazando nem esmagado; o Esc fecha só o painel de cima.
//  • Numa largura: o corpo de cada envio, campo a campo (V100, V158); só a resposta da última leitura (V64); a falha que não vira "vazio"
//    (V37); o que outra pessoa já mudou (V141); o toque repetido, com a mesma chave (V149); o que não tem volta só sai com a frase e o PIN; o
//    gerente nunca vê a lista dos dados.
import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { alerta, ate, avisou, botao, chega, conferencias, dormir, focoEm, igual, medir, painel, relogioEm, semAcento, semAvisos, sumiu } from './medidas.mjs';
import { MENU, TOKEN as LOJA_DO_CARDAPIO } from './cardapio-para-voce.mjs';

const R = JSON.parse(readFileSync(new URL('./dados-da-loja-respostas.json', import.meta.url), 'utf8'));
/** O relógio do navegador fica no dia das respostas: o "hoje" da tela sai dele. */
const AGORA = Date.parse(`${R.hoje}T09:20:00-03:00`);
const LARGURAS_DA_FOTO = [320, 375, 1440];
const alturaDe = (w) => (w < 700 ? 820 : 900);
const PIN = '482913';
const LINK = R['copia · por link'].link;
const ENDERECO = LINK.url.split('/d/')[1];
const SEM_RESPOSTA = 'Não tive resposta do Regem. Confira a internet e toque de novo: o que já foi feito não se repete.';

const [CENTRO, NORTE] = R.lista.lojas;
/** O pedido como a gaveta gravada mostra. */
const G = (nome) => R[`aberto · ${nome}`];
const DE_INICIO = ['caio', 'bruna', 'talita', 'fabi', 'joao', 'renato', 'lia', 'rui', 'ines, conferida'];
const ID = Object.fromEntries(DE_INICIO.map((nome) => [nome.split(',')[0], G(nome).id]));

const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Paulo Reis' });
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Marina Alves', uni: CENTRO.id });
const de = (cat) => tokenFalso({ cat, perfil: cat, nome: 'Ana Exemplo', uni: CENTRO.id });

/** Uma foto de verdade (PNG cinza), para o papel assinado virar JPG na tela. */
export function imagem() {
  const [larg, alt] = [600, 800];
  const bloco = (tipo, dados) => {
    const corpo = Buffer.concat([Buffer.from(tipo, 'latin1'), dados]);
    const [tamanho, soma] = [Buffer.alloc(4), Buffer.alloc(4)];
    tamanho.writeUInt32BE(dados.length);
    soma.writeUInt32BE(crc32(corpo));
    return Buffer.concat([tamanho, corpo, soma]);
  };
  const linhas = Buffer.alloc((larg + 1) * alt, 225);
  for (let y = 0; y < alt; y++) linhas[y * (larg + 1)] = 0;
  const cabeca = Buffer.alloc(13);
  cabeca.writeUInt32BE(larg, 0);
  cabeca.writeUInt32BE(alt, 4);
  cabeca[8] = 8;
  const buffer = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), bloco('IHDR', cabeca), bloco('IDAT', deflateSync(linhas)), bloco('IEND', Buffer.alloc(0))]);
  return { name: 'oficio.png', mimeType: 'image/png', buffer };
}

// ── o servidor simulado ──────────────────────────────────────────────────────────────────────
export const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const LISTA = 'GET /dados-da-loja/pedidos';
const PEDIDO = 'GET /dados-da-loja/pedidos/:id';
const CRIAR = 'POST /dados-da-loja/pedidos';
const NO_PEDIDO = 'POST /dados-da-loja/pedidos/:id/';
const EQUIPE = 'GET /dados-da-loja/equipe';
const DO_PIN = 'GET /dados-da-loja/pin';
const AJUSTES = 'GET /dados-da-loja/ajustes';
const SALVAR = 'PUT /dados-da-loja/ajustes';
const NO_ATENDIMENTO = 'GET /dados-da-loja/no-atendimento';

/** ação → a gaveta de agora → [a resposta gravada, a gaveta que o pedido passa a mostrar]. */
const PASSOS = {
  codigo: { caio: ['codigo · foi', 'caio, código mandado'], 'caio, código mandado': ['codigo · foi', 'caio, código mandado'], lia: ['codigo · não foi', 'lia'] },
  'conferir-codigo': { 'caio, código mandado': ['conferir', 'caio, conferido'], 'caio, código errado': ['conferir', 'caio, conferido'] },
  documento: { lia: ['documento · não é ela', 'lia, sem conferir'], 'lia, sem conferir': ['documento · é ela', 'lia, conferida'] },
  cadastro: { rui: ['cadastro', 'rui, achado'] },
  lembrar: { fabi: ['lembrar · ninguém ligado', 'fabi, lembrada'] },
  // Ao presidente, a resposta não diz se ele recebe o aviso: quem fez foi ele.
  separei: { 'fabi, lembrada': ['conferir', 'fabi, separada'] },
  'entregar-gravacao': { 'fabi, separada': ['entregar gravação', 'fabi, entregue'] },
  cashback: { bruna: ['cashback · foi', 'bruna, avisada'] },
  apagar: {
    bruna: ['apagar · a resposta foi', 'bruna, apagada'],
    'bruna, avisada': ['apagar · a resposta foi', 'bruna, apagada'],
    talita: ['apagar · a resposta não foi', 'talita, apagada'],
  },
  copia: { 'caio, conferido': ['copia · impressa', 'caio, cópia impressa'], 'lia, conferida': ['copia · por link', 'lia, cópia por link'] },
  fechar: { 'ines, conferida': ['corrigi', 'ines, corrigida'], 'rui, conferido': ['fechar', 'rui, encerrado'] },
};
/** O mesmo para a gerência, que só recebe a parte dela: [a resposta, a lista seguinte]. */
const DA_GERENCIA = {
  codigo: ['codigo · gerente', 'lista · gerente, código mandado'],
  'conferir-codigo': ['conferir · gerente', 'lista · gerente, documento visto'],
  documento: ['conferir · gerente', 'lista · gerente, documento visto'],
  separei: ['separei · gerente', 'lista · gerente, tudo feito'],
};

/** O filtro da lista, como o do servidor: a busca e a loja valem para tudo; a contagem ignora só a situação. */
function listar(lista, q) {
  if (lista.papel === 'gerente') return lista;
  const busca = semAcento(q.get('busca'));
  const loja = lista.lojas.find((l) => l.id === q.get('unidadeId'));
  const naBase = lista.itens.filter((i) => (!loja || i.quem.endsWith(`· ${loja.nome}`)) && (!busca || semAcento(`${i.nome} ${i.quem} ${i.quer}`).includes(busca)));
  const contagem = Object.fromEntries(Object.keys(lista.contagem).map((s) => [s, s === 'todos' ? naBase.length : naBase.filter((i) => i.situacao === s).length]));
  const itens = naBase.filter((i) => !q.get('situacao') || i.situacao === q.get('situacao'));
  const pagina = Number(q.get('pagina') ?? 1);
  return { ...lista, contagem, itens: itens.slice((pagina - 1) * lista.porPagina, pagina * lista.porPagina), total: itens.length, pagina };
}

const servidor = (mudou = {}) => {
  const gerente = mudou.nivel === 'gerente';
  return {
    nivel: 'presidente',
    /** Cada chamada, com a consulta: "GET /dados-da-loja/pedidos?situacao=feito". */
    pedidos: [],
    /** Cada envio: a rota (com `:id`), o caminho e o corpo, campo a campo. */
    envios: [],
    /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
    desconhecidos: [],
    /** O pedido → a gaveta gravada que ele mostra agora. */
    gavetas: Object.fromEntries(DE_INICIO.map((nome) => [G(nome).id, nome])),
    lista: gerente ? R['lista · gerente'] : R.lista,
    criar: 'criar · achou',
    pin: 'pin',
    ajustes: R.ajustes,
    noAtendimento: gerente ? 'no atendimento · gerente' : 'no atendimento',
    /** ação → o passo que vale no lugar do da tabela. */
    passos: {},
    /** rota → a promessa que a PRÓXIMA chamada espera (`segurar`). */
    portoes: {},
    /** rota → quantas vezes ainda responde 500. */
    falhas: {},
    /** rota → as recusas gravadas que as próximas chamadas devolvem. */
    recusas: {},
    ...mudou,
  };
};
/** A próxima chamada da rota fica sem resposta até o `soltar()`. */
export function segurar(S, rota) {
  let soltar;
  S.portoes[rota] = new Promise((r) => {
    soltar = r;
  });
  return soltar;
}

/** O corpo do envio: o multipart lido campo a campo (o arquivo vira o nome dele) ou o JSON. */
export function corpoDo(req) {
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
export function devolver(route, r) {
  if (!r.code) return responder(route, r);
  const { status, ...corpo } = r;
  return responder(route, { statusCode: status, ...corpo }, status);
}
export const arquivoPdf = (route) => route.fulfill({ status: 200, contentType: 'application/pdf', body: Buffer.from('%PDF-1.4 exemplo') });
/** O que veio antes da resposta: a espera, a falha ou a recusa marcadas para a rota. `true` = já respondeu. */
export async function antes(route, S, rota) {
  if (S.portoes[rota]) {
    const portao = S.portoes[rota];
    delete S.portoes[rota];
    await portao;
  }
  if (S.falhas[rota] > 0) {
    S.falhas[rota]--;
    await responder(route, { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }, 500);
    return true;
  }
  if (!S.recusas[rota]?.length) return false;
  await devolver(route, S.recusas[rota].shift());
  return true;
}

/** Uma ação no pedido: a versão tem de ser a que está valendo, e a resposta é a gravada, com o número e a versão deste pedido. */
function agir(route, S, id, acao, corpo) {
  if (S.nivel === 'gerente') {
    const [resposta, seguinte] = DA_GERENCIA[acao];
    S.lista = R[seguinte];
    return responder(route, R[resposta]);
  }
  const agora = S.gavetas[id];
  const passo = S.passos[acao] ?? PASSOS[acao]?.[agora];
  if (!passo) return null;
  if (corpo.versao !== undefined && Number(corpo.versao) !== G(agora).versao) return devolver(route, R['recusa · mudou']);
  const [resposta, seguinte] = passo;
  S.gavetas[id] = seguinte;
  const { numero, versao } = G(seguinte);
  return responder(route, { ...R[resposta], ...('versao' in R[resposta] ? { id, numero, versao } : {}) });
}

async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  const metodo = req.method();
  const rota = `${metodo} ${p.replace(UUID, ':id')}`;
  S.pedidos.push(`${metodo} ${p}${u.search}`);
  if (!p.startsWith('/dados-da-loja/')) return responder(route, p === '/modulos/meus' || metodo !== 'GET' ? {} : []);

  const corpo = metodo === 'GET' ? null : corpoDo(req);
  if (corpo) S.envios.push({ rota, p, corpo });
  if (await antes(route, S, rota)) return undefined;

  const id = p.match(UUID)?.[0];
  if (metodo === 'POST' && id) {
    const feito = agir(route, S, id, p.split('/').pop(), corpo);
    if (feito) return feito;
  }
  switch (rota) {
    case LISTA:
      return responder(route, listar(S.lista, u.searchParams));
    case PEDIDO:
    case 'GET /dados-da-loja/saidas/:id':
      if (S.gavetas[id]) return responder(route, G(S.gavetas[id]));
      break;
    case 'GET /dados-da-loja/pedidos/:id/copia':
    case 'GET /dados-da-loja/pedidos/:id/prova':
    case 'GET /dados-da-loja/pedidos/:id/pedido-assinado':
      return arquivoPdf(route);
    case CRIAR:
      return responder(route, R[S.criar]);
    case EQUIPE:
      return responder(route, { itens: R.equipe.itens.filter((x) => semAcento(x.nome).includes(semAcento(u.searchParams.get('busca')))) });
    case DO_PIN:
      return responder(route, R[S.pin]);
    case AJUSTES:
      return responder(route, S.ajustes);
    case SALVAR: {
      const { versao: _, ...mudou } = corpo;
      S.ajustes = { ...R['ajustes · salvos'], ...S.ajustes, ...mudou, versao: S.ajustes.versao + 1, quem: R['ajustes · salvos'].quem, quando: R['ajustes · salvos'].quando };
      return responder(route, S.ajustes);
    }
    case NO_ATENDIMENTO:
      return responder(route, R[S.noAtendimento] ?? S.noAtendimento);
  }
  S.desconhecidos.push(rota);
  return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
}

/** A página do link da cópia: a leitura e a abertura com o código. */
async function atenderOLink(route, S) {
  const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
  const rota = `${route.request().method()} ${p.replace(ENDERECO, ':endereco')}`;
  if (rota === ABRIR) S.envios.push({ rota, p, corpo: corpoDo(route.request()) });
  if (await antes(route, S, rota)) return undefined;
  if (rota === VER) return responder(route, R.link);
  if (rota === ABRIR) return arquivoPdf(route);
  return responder(route, {});
}
const VER = 'GET /publico/dados/:endereco';
const ABRIR = 'POST /publico/dados/:endereco/abrir';

/** O que a parte da gerência conta: o que sumiu, o que os pedidos pedem e o que falta das câmeras. */
const suaParte = (d) => {
  const n = d.casos.length + d.partes.length + d.cameras.length;
  return `Aqui está a sua parte: ${n === 1 ? '1 coisa' : `${n} coisas`} para fazer.`;
};
const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
/** As consultas da lista, em ordem: {}, { situacao: 'feito' }… */
const consultas = (S, rota = LISTA) => S.pedidos.filter((x) => x === rota || x.startsWith(`${rota}?`)).map((x) => Object.fromEntries(new URLSearchParams(x.slice(rota.length))));
const semChave = ({ chave, ...resto }) => resto;

/** Tudo o que o servidor mandou do pedido: a gaveta tem de mostrar cada pedaço. */
const doPedido = (g) =>
  [
    g.subtitulo, g.topo.titulo, g.topo.texto, g.quemE.texto, g.quemE.cadastro?.nome, g.quemE.cadastro?.telefone,
    ...(g.tem.itens.length ? [g.tem.titulo, g.tem.aviso, g.tem.atencao] : []),
    ...[...g.oPedido, ...g.prazo].flatMap((x) => [x.rotulo, x.valor, x.nota]),
    ...g.tem.itens.flatMap((x) => [x.titulo, x.detalhe, x.destino]),
    ...g.aconteceu.flatMap((x) => [x.quando, x.texto]),
  ].filter(Boolean);

// ── por onde a pessoa pede os dados (o cardápio e a página de vagas) ──
const WHATSAPP = '11900000000';
const EMAIL = 'dados@loja.exemplo';
const CAMINHOS = [
  { nome: 'só o WhatsApp', whatsapp: true, email: null, texto: 'WhatsApp da loja' },
  { nome: 'só o e-mail', whatsapp: false, email: EMAIL, texto: EMAIL },
  { nome: 'os dois', whatsapp: true, email: EMAIL, texto: `WhatsApp da loja ou ${EMAIL}` },
  { nome: 'nenhum', whatsapp: false, email: null, texto: null },
];
const HREFS = { whatsapp: `https://wa.me/55${WHATSAPP}?text=Ol%C3%A1!%20%C3%89%20um%20pedido%20sobre%20os%20meus%20dados.`, email: `mailto:${EMAIL}?subject=Pedido%20sobre%20os%20meus%20dados` };
const CARDAPIO = MENU.loja.nome;
const CONTA = 'conta-de-exemplo';
const cardapioCom = (c) => ({ ...MENU, loja: { ...MENU.loja, whatsapp: WHATSAPP, pedirDados: { whatsapp: c.whatsapp, email: c.email } } });
const HORA = { ativa: true, inicio: '17:00', fim: '23:00' };
const vagasCom = (c) => ({
  loja: { nome: 'Lanchonete de demonstração', logoRef: null, logoEmoji: '🍔' },
  cores: { principal: null, destaque: null },
  pagina: {
    titulo: 'Venha trabalhar com a gente', frase: 'Vagas fixas e por hora.', funcoes: [{ codigo: 'chapeiro', nome: 'Chapeiro(a)', salario: 'R$ 1.900,00', lideranca: false }],
    beneficios: ['Vale-refeição'], vagaFixa: true, horista: true, horarios: { '12x36': HORA, '5x2': HORA, horista: { ...HORA, dias: ['sex', 'sab', 'dom'] } },
    idadeMinima: 18, guardaMeses: 12, perguntas: {},
  },
  termos: { guarda: 'Guardamos a sua ficha por 12 meses.', comunicacao: { resumo: 'Avisos de vaga pelo WhatsApp.', texto: ['Você pode sair quando quiser.'] } },
  pedirDados: { whatsapp: c.whatsapp ? WHATSAPP : null, email: c.email },
});

export default async function roteiroDadosDaLoja({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  /** Os trechos na tela, até o prazo. */
  const mostra = async (loc, trechos, rotulo, prazo) => {
    const r = await chega(loc, trechos, prazo);
    ok(r.ok, `${rotulo}${r.ok ? '' : ` (falta: ${umaLinha(r.faltam.join(' | '), 300)})`}`);
  };
  /** O corpo de um envio, campo a campo. */
  const foi = (veio, esperado, rotulo) => ok(igual(veio, esperado), `${rotulo}${igual(veio, esperado) ? '' : ` (foi: ${umaLinha(JSON.stringify(veio), 420)})`}`);
  /** Nenhum destes textos na tela, até o prazo: o que estava lá pode levar um instante para sair. */
  const semNada = async (loc, textos, rotulo) => {
    let achou = textos;
    await ate(async () => {
      const t = (await loc.textContent().catch(() => null)) ?? '';
      achou = textos.filter((x) => t.includes(x));
      return !achou.length;
    }, 4000);
    ok(!achou.length, `${rotulo}${achou.length ? ` (apareceu: ${umaLinha(achou.join(' | '))})` : ''}`);
  };

  // ── o servidor simulado é fiel ao gravado ──
  foi(listar(R.lista, new URLSearchParams()), R.lista, 'a lista, sem filtro, conta como a gravada');

  async function contexto(w, token, loja) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    if (token) await comALojaEscolhida(ctx, loja);
    await relogioEm(ctx, AGORA);
    if (token) await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    return ctx;
  }
  async function naPagina(ctx, S, responde, caminho, espera) {
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    // Um erro aqui dentro deixaria a tela esperando para sempre: ele aparece no fim da parte.
    await page.route('**/api/v1/**', (route) =>
      responde(route, S).catch((e) => {
        if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 120));
      }),
    );
    await page.goto(base + caminho);
    if (espera) await page.locator(espera).first().waitFor({ state: 'visible', timeout: 20000 });
    return { ctx, page, erros, S, main: page.locator('main') };
  }
  async function abrir(w, { S = servidor(), token = S.nivel === 'gerente' ? GERENTE : PRESIDENTE, loja, caminho = '/dados-da-loja', espera = '[aria-label="Partes de Dados e câmeras"]' } = {}) {
    return naPagina(await contexto(w, token, loja ?? (S.nivel === 'gerente' ? CENTRO.id : 'todas')), S, atender, caminho, espera);
  }
  const abrirOLink = async (w, S = servidor()) => naPagina(await contexto(w), S, atenderOLink, `/d/${ENDERECO}`, 'main[data-link-da-copia]');
  /** O fim de cada parte: nenhum erro na página e nada pedido fora do que o servidor tem. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 300)})` : ''}`);
    await page.close();
    await ctx.close();
  }

  /** Uma parte: o erro nela aparece como falha, e as outras seguem. */
  async function parte(nome, abre, passos) {
    let t;
    try {
      t = await abre();
      await passos(t);
      await fim(t, nome);
    } catch (e) {
      ok(false, `${nome}: parou no meio (${umaLinha(e?.message, 300)})`);
      await t?.ctx.close().catch(() => {});
    }
  }

  /** Abre a gaveta de um pedido da lista e espera o que aconteceu, a última parte dela. */
  async function abrirPedido(page, g) {
    await botao(page, `Abrir: ${g.titulo}`).first().click();
    const peca = painel(page, g.titulo);
    await peca.getByRole('heading', { name: 'O que aconteceu', exact: true }).waitFor({ state: 'visible', timeout: 8000 });
    return peca;
  }
  /** O pedido que o endereço abre (o caso no Atendimento e o aviso do Mister chegam assim). */
  async function peloEndereco(w, S, g) {
    const t = await abrir(w, { S, caminho: `/dados-da-loja?pedido=${g.id}` });
    const peca = painel(t.page, g.titulo);
    await peca.getByRole('heading', { name: 'O que aconteceu', exact: true }).waitFor({ state: 'visible', timeout: 8000 });
    return { ...t, peca };
  }
  /** Abre um diálogo pela ação da gaveta. */
  async function dialogo(page, g, acao, titulo) {
    await botao(g, acao).click();
    const d = painel(page, titulo);
    await d.waitFor({ state: 'visible', timeout: 8000 });
    return d;
  }
  const escrever = async (d, id, texto) => {
    await d.locator(`#${id}`).fill('');
    await d.locator(`#${id}`).pressSequentially(texto);
  };
  /** Marca uma das escolhas pela caixa dela: embaixo do rótulo pode haver uma dica. */
  const escolher = (peca, rotulo) => peca.getByRole('radio', { name: new RegExp(`^${rotulo}`) }).check();
  const naParte = (page, nome) => botao(page.getByRole('group', { name: 'Partes de Dados e câmeras' }), nome);

  // ── em cada largura, cada peça aberta ──
  async function naLargura(w) {
    const t = await abrir(w);
    const { page, S, main } = t;
    const tirar = async (nome, altura, naPag = page) => {
      if (!LARGURAS_DA_FOTO.includes(w)) return;
      if (altura) await naPag.setViewportSize({ width: w, height: altura });
      await naPag.screenshot({ path: foto(`${nome}-${w}.png`) });
      if (altura) await naPag.setViewportSize({ width: w, height: alturaDe(w) });
    };

    // a lista
    await mostra(
      main,
      [R.lista.faixa.titulo, R.lista.faixa.texto, 'O que pede você', ...R.lista.pede.flatMap((x) => [x.nome, x.texto]), 'Os próximos dias', ...R.lista.dias.flatMap((x) => [x.dia, x.texto, x.qual]), 'Pedidos das pessoas', ...R.lista.itens.flatMap((x) => [x.nome, x.quem, x.quer, x.nota])],
      `${w}: a lista, o que pede o presidente e os próximos dias`,
    );
    const LEGENDA = 'Pedidos das pessoas, com o último dia e o dia seguro';
    let [cartoes, tabela] = [0, 0];
    const umaForma = await ate(async () => {
      cartoes = await main.locator(`ul[aria-label="${LEGENDA}"]`).count();
      tabela = await main.locator('table caption', { hasText: LEGENDA }).count();
      return w < 1024 ? cartoes === 1 && !tabela : cartoes + tabela === 1;
    }, 3000);
    ok(umaForma, `${w}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
    await conferir(page, `${w}: a lista`, page.locator('#dados-pedidos'), 'main');
    await tirar('lista', w < 700 ? 3400 : 1700);

    // apagar com o cashback no meio, de quem disse que passou mal: a gaveta e os diálogos dela
    S.gavetas[G('bruna').id] = 'bruna, passou mal';
    await botao(page, 'Ver o pedido: Bruna Teles').click();
    let g = painel(page, 'Bruna Teles');
    await mostra(g, doPedido(G('bruna, passou mal')), `${w}: o pedido da Bruna, inteiro`);
    await conferir(page, `${w}: o pedido da Bruna`, g);
    await tirar('pedido', w < 700 ? 2000 : 1500);
    let d = await dialogo(page, g, 'Apagar', 'Apagar os dados');
    const saude = G('bruna, passou mal').tem.atencao;
    await mostra(d, [saude, 'Cashback', 'Some junto', 'Não tem volta.', G('bruna').textos.depois, 'apagar 3', R.pin.frase], `${w}: apagar diz o que sai, o que fica e que não tem volta`);
    await conferir(page, `${w}: apagar`, d);
    await tirar('apagar', w < 700 ? 1100 : undefined);
    await esc(page, d, g, `${w}: apagar`);
    d = await dialogo(page, g, 'Encerrar o pedido', 'Encerrar o pedido');
    await conferir(page, `${w}: encerrar`, d);
    await esc(page, d, g, `${w}: encerrar`);
    S.passos.cashback = ['cashback · não foi', 'bruna'];
    d = await dialogo(page, g, 'Avisar do cashback', 'Avisar do cashback');
    await conferir(page, `${w}: avisar do cashback`, d);
    await escrever(d, 'dados-cashback', 'enviar 3');
    await botao(d, 'Mandar').click();
    d = painel(page, 'O aviso do cashback');
    await mostra(d, ['A mensagem não foi sozinha.', 'Abrir o WhatsApp', 'Copiar o texto'], `${w}: o aviso que não saiu sozinho fica para copiar`);
    await conferir(page, `${w}: o aviso do cashback para copiar`, d);
    await esc(page, d, g, `${w}: o aviso do cashback para copiar`);
    delete S.passos.cashback;
    await esc(page, g, null, `${w}: o pedido da Bruna`);

    // a ficha da vaga apagada, com a resposta que não saiu sozinha
    g = await abrirPedido(page, G('talita'));
    d = await dialogo(page, g, 'Apagar', 'Apagar os dados');
    await escrever(d, 'dados-apagar', 'apagar 5');
    await d.locator('#dados-apagar-pin').fill(PIN);
    await botao(d, 'Apagar').click();
    d = painel(page, 'A resposta à pessoa');
    await mostra(d, ['Apagado. A prova ficou guardada.', 'Mande de onde a pessoa falou com você.'], `${w}: apagado, com a resposta para mandar`);
    await conferir(page, `${w}: a resposta à pessoa`, d);
    await botao(d, 'Fechar').last().click();
    g = painel(page, 'Candidato nº 5');
    await mostra(g, doPedido(G('talita, apagada')), `${w}: depois de apagar, o pedido fica sem o nome`);
    await conferir(page, `${w}: o pedido apagado`, g);
    await semAvisos(page);
    await esc(page, g, null, `${w}: o pedido apagado`);

    // quem é: o código, o documento, o cadastro, a resposta e a cópia
    g = await abrirPedido(page, G('caio'));
    await mostra(g, doPedido(G('caio')), `${w}: o pedido do Caio, inteiro`);
    await conferir(page, `${w}: o pedido do Caio`, g);
    d = await dialogo(page, g, 'Eu vi o documento', 'O documento de Caio Moura');
    await conferir(page, `${w}: o documento`, d);
    await tirar('documento');
    await esc(page, d, g, `${w}: o documento`);
    d = await dialogo(page, g, 'Trocar o cadastro', 'Trocar o cadastro');
    await mostra(d, [R.equipe.itens[0].nome, R.equipe.itens[0].detalhe], `${w}: trocar o cadastro busca na equipe`);
    await conferir(page, `${w}: trocar o cadastro`, d);
    await esc(page, d, g, `${w}: trocar o cadastro`);
    d = await dialogo(page, g, 'Responder', 'Responder à pessoa');
    await conferir(page, `${w}: responder`, d);
    await esc(page, d, g, `${w}: responder`);
    d = await dialogo(page, g, 'Mandar o código', 'Mandar o código');
    await conferir(page, `${w}: mandar o código`, d);
    await botao(d, 'Mandar o código').click();
    d = painel(page, 'Digite o código');
    await mostra(d, ['Peça à pessoa o código que chegou no telefone dela.', 'Três erros fecham este código.'], `${w}: o código foi, e a tela pede ele`);
    await conferir(page, `${w}: digitar o código`, d);
    await tirar('codigo');
    await escrever(d, 'dados-codigo', '123456');
    await botao(d, 'Conferir').click();
    ok(await avisou(page, 'O código bateu. O pedido já pode seguir.'), `${w}: o código bateu`);
    await semAvisos(page);
    d = await dialogo(page, g, 'Entregar a cópia', 'Entregar a cópia');
    await mostra(d, ['Impressa, na loja', 'Por link, com código', 'A cópia nunca vai anexada em conversa nem em e-mail.'], `${w}: a cópia só sai impressa ou por link com código`);
    await conferir(page, `${w}: entregar a cópia`, d);
    await tirar('copia', w < 700 ? 1000 : undefined);
    await esc(page, d, g, `${w}: entregar a cópia`);
    await esc(page, g, null, `${w}: o pedido do Caio`);

    // a gravação
    g = await abrirPedido(page, G('fabi'));
    await mostra(g, doPedido(G('fabi')), `${w}: o pedido da gravação, inteiro`);
    await conferir(page, `${w}: o pedido da gravação`, g);
    d = await dialogo(page, g, 'Já separei', 'A gravação foi separada?');
    await conferir(page, `${w}: a gravação separada`, d);
    await esc(page, d, g, `${w}: a gravação separada`);
    d = await dialogo(page, g, 'Entregar a gravação', 'Entregar a gravação');
    await conferir(page, `${w}: entregar a gravação`, d);
    await tirar('gravacao', w < 700 ? 1300 : 1100);
    await esc(page, d, g, `${w}: entregar a gravação`);
    await esc(page, g, null, `${w}: o pedido da gravação`);

    // quem não quer receber promoção, e a cópia que já saiu
    g = await abrirPedido(page, G('joao'));
    await conferir(page, `${w}: quem parou de receber promoção`, g);
    await esc(page, g, null, `${w}: quem parou de receber promoção`);
    g = await abrirPedido(page, G('renato'));
    await mostra(g, ['Por link, com código', 'O arquivo já saiu do Regem.', 'A pessoa abriu em 22/04, 15:32.'], `${w}: a cópia que já saiu`);
    await conferir(page, `${w}: a cópia que já saiu`, g);
    await esc(page, g, null, `${w}: a cópia que já saiu`);

    // alguém pediu: o formulário mais comprido, com o que falta marcado
    await botao(page, 'Alguém pediu').first().click();
    g = painel(page, 'Alguém pediu');
    await escolher(g, 'Uma gravação da câmera');
    await botao(g, 'Guardar').click();
    await mostra(g, ['Escreva o nome da pessoa.', 'Diga o dia da gravação.', 'Confira os campos marcados.'], `${w}: o que falta fica marcado no campo`);
    await conferir(page, `${w}: alguém pediu, com o que falta`, g);
    await tirar('alguem-pediu', w < 700 ? 1700 : 1400);
    await escolher(g, 'Apagar');
    await g.getByLabel('Ela é', { exact: true }).selectOption('cliente');
    await mostra(g, ['Antes, conte que dá para apagar sozinho'], `${w}: o cardápio oferecido primeiro`);
    await conferir(page, `${w}: alguém pediu, para apagar`, g);
    await esc(page, g, null, `${w}: alguém pediu`);

    // quem ainda não tem o PIN de aprovação
    S.pin = 'pin · sem PIN';
    g = await abrirPedido(page, G('bruna'));
    d = await dialogo(page, g, 'Apagar', 'Apagar os dados');
    await d.locator('[data-crie-o-pin]').waitFor({ state: 'visible', timeout: 8000 });
    await conferir(page, `${w}: apagar sem o PIN criado`, d);
    await botao(d, 'Criar o PIN de aprovação').click();
    await conferir(page, `${w}: criar o PIN de aprovação`, painel(page, 'Criar o PIN de aprovação'));
    S.pin = 'pin';
    await fim(t, `${w}, os pedidos`);

    // os ajustes
    const a = await abrir(w);
    await naParte(a.page, 'Ajustes').click();
    await a.page.locator('#dados-ajustes-porOnde').selectOption('dois');
    await a.page.locator('#dados-ajustes-email').fill(EMAIL);
    await mostra(a.main, ['Por onde as pessoas pedem', 'O e-mail da loja', 'Oferecer primeiro o cardápio', 'Dias de folga antes do último', '15 dias', 'Só presidente e C&O'], `${w}: os ajustes`);
    await conferir(a.page, `${w}: os ajustes`, a.page.locator('#dados-ajustes-titulo'), 'main');
    await tirar('ajustes', w < 700 ? 1400 : undefined, a.page);
    await a.page.getByRole('button', { name: /^Salvar altera/ }).click();
    d = painel(a.page, 'Salvar as alterações?');
    await mostra(d, ['Por onde as pessoas pedem: Os dois', `O e-mail da loja: ${EMAIL}`], `${w}: salvar mostra o que muda`);
    await conferir(a.page, `${w}: salvar os ajustes`, d);
    await esc(a.page, d, null, `${w}: salvar os ajustes`);
    await naParte(a.page, 'Pedidos').click();
    d = alerta(a.page, 'Sair sem salvar?');
    await conferir(a.page, `${w}: sair sem salvar`, d);
    await botao(d, 'Continuar editando').click();
    ok((await a.page.locator('#dados-ajustes-email').inputValue()) === EMAIL, `${w}: continuar editando guarda o que mudou`);
    await fim(a, `${w}, os ajustes`);

    // o nome diferente, o link e o código; achar o cadastro; já corrigi
    const lia = await peloEndereco(w, servidor({ gavetas: { [ID.lia]: 'lia, conferida' } }), G('lia, conferida'));
    await mostra(lia.peca, ['Eulália Campos', 'O nome do cadastro é diferente do nome que a pessoa disse. Confira antes de seguir.'], `${w}: o nome do cadastro que não é o dito`);
    await conferir(lia.page, `${w}: o pedido da Lia`, lia.peca);
    d = await dialogo(lia.page, lia.peca, 'Entregar a cópia', 'Entregar a cópia');
    await escolher(d, 'Por link, com código');
    await escrever(d, 'dados-copia', 'entregar 7');
    await d.locator('#dados-copia-pin').fill(PIN);
    await botao(d, 'Entregar').click();
    d = painel(lia.page, 'O link e o código');
    await mostra(d, [`O link abre até ${LINK.ate}`, 'Mande o link de um jeito e o código de outro. O código não aparece de novo.'], `${w}: o link e o código, um por vez`);
    await conferir(lia.page, `${w}: o link e o código`, d);
    await tirar('link-e-codigo', undefined, lia.page);
    await botao(d, 'Fechar').last().click();
    await mostra(lia.peca, doPedido(G('lia, cópia por link')), `${w}: a cópia por link entregue`);
    await fim(lia, `${w}, o link e o código`);

    const rui = await peloEndereco(w, servidor(), G('rui'));
    d = await dialogo(rui.page, rui.peca, 'Achar o cadastro', 'Achar o cadastro');
    await conferir(rui.page, `${w}: achar o cadastro`, d);
    await fim(rui, `${w}, achar o cadastro`);
    const ines = await peloEndereco(w, servidor(), G('ines, conferida'));
    d = await dialogo(ines.page, ines.peca, 'Já corrigi', 'Já corrigi');
    await conferir(ines.page, `${w}: já corrigi`, d);
    await fim(ines, `${w}, já corrigi`);

    // a parte da gerência
    const m = await abrir(w, { S: servidor({ nivel: 'gerente' }) });
    await mostra(m.main, ['Os dados das pessoas ficam com o presidente', suaParte(R['lista · gerente']), ...[...R['lista · gerente'].partes, ...R['lista · gerente'].cameras].flatMap((x) => [x.titulo, x.texto]), ...R['lista · gerente'].pedidos.flatMap((x) => [x.titulo, x.texto]), 'Falta a sua parte', 'Com o presidente'], `${w}: a parte da gerência`);
    await conferir(m.page, `${w}: a parte da gerência`, m.page.locator('#dados-sua-parte'), 'main');
    await tirar('gerencia', w < 700 ? 1500 : undefined, m.page);
    d = await dialogo(m.page, m.main, 'Já vi', 'O documento de Caio Moura');
    await conferir(m.page, `${w}: a gerência viu o documento`, d);
    await esc(m.page, d, null, `${w}: a gerência viu o documento`);
    d = await dialogo(m.page, m.main, 'Mandar o código', 'Mandar o código');
    await conferir(m.page, `${w}: a gerência manda o código`, d);
    await esc(m.page, d, null, `${w}: a gerência manda o código`);
    d = await dialogo(m.page, m.main, 'Já separei', 'A gravação foi separada?');
    await conferir(m.page, `${w}: a gerência separou`, d);
    await esc(m.page, d, null, `${w}: a gerência separou`);
    await botao(m.page, 'Alguém pediu').first().click();
    await conferir(m.page, `${w}: alguém pediu, para a gerência`, painel(m.page, 'Alguém pediu'));
    await m.page.keyboard.press('Escape');
    await naParte(m.page, 'Ajustes').click();
    await mostra(m.main, ['Estes ajustes são do presidente'], `${w}: a gerência não muda os ajustes`);
    await conferir(m.page, `${w}: os ajustes para a gerência`, m.main, 'main');
    await fim(m, `${w}, a gerência`);

    // a página do link da cópia, nos quatro estados
    const c = servidor();
    const soltar = segurar(c, VER);
    const link = await abrirOLink(w, c);
    const estado = (qual) => link.page.locator(`main[data-link-da-copia][data-estado="${qual}"]`);
    await mostra(estado('carregando'), ['Abrindo o link…'], `${w}: o link abrindo`);
    await conferir(link.page, `${w}: o link abrindo`, estado('carregando'), 'main');
    c.falhas[VER] = 1;
    soltar();
    await mostra(estado('erro'), ['Não consegui abrir o link', 'Tentar de novo'], `${w}: o link que não carregou`);
    await conferir(link.page, `${w}: o link que não carregou`, estado('erro'), 'main');
    await botao(link.page, 'Tentar de novo').click();
    await mostra(estado('aberto'), ['A cópia dos seus dados', R.link.ate, 'Este link é só seu'], `${w}: o link pede o código`);
    await mostra(link.page.locator('header'), [R.link.loja], `${w}: o link diz de qual loja é`);
    await conferir(link.page, `${w}: o link pede o código`, estado('aberto'), 'main');
    await tirar('link', undefined, link.page);
    c.recusas[ABRIR] = [R['recusa · código do link'], R['recusa · o link travou']];
    await escrever(link.page, 'copia-codigo', 'abcd2345');
    await botao(link.page, 'Abrir e baixar').click();
    await mostra(estado('aberto'), [R['recusa · código do link'].message], `${w}: o código errado diz quantas tentativas restam`);
    await conferir(link.page, `${w}: o código errado`, link.page.locator('#copia-erro'), 'main');
    await botao(link.page, 'Abrir e baixar').click();
    await mostra(estado('fechado'), ['Este link não abre mais', R['recusa · o link travou'].message], `${w}: o link travou`);
    await conferir(link.page, `${w}: o link fechado`, estado('fechado'), 'main');
    await fim(link, `${w}, o link da cópia`);

    // o quadro do Atendimento
    const at = await abrir(w, { caminho: '/atendimento', espera: 'section[data-pedidos-de-dados]' });
    const quadro = at.page.locator('section[data-pedidos-de-dados]');
    await mostra(quadro, ['Pedidos de dados pelo WhatsApp', ...R['no atendimento'].itens.flatMap((x) => [x.titulo, x.texto, x.nota])], `${w}: o quadro do Atendimento`);
    await conferir(at.page, `${w}: o quadro do Atendimento`, quadro, 'section[data-pedidos-de-dados]');
    await tirar('atendimento', undefined, at.page);
    await fim(at, `${w}, o Atendimento`);

    // por onde pedir os dados: o cardápio (a loja e o Perfil) e a página de vagas, com os dois caminhos
    const cd = await noCardapio(w, CAMINHOS[2]);
    await mostra(cd.info, ['Seus dados', `Para pedir uma cópia, corrigir ou apagar: ${CAMINHOS[2].texto}`], `${w}: o cardápio diz por onde pedir`);
    await semVazar(cd.page, `${w}: as informações da loja`);
    if (LARGURAS_DA_FOTO.includes(w)) await dormir(500);
    await tirar('cardapio', undefined, cd.page);
    await fim(cd, `${w}, o cardápio`);
    const pf = await noPerfil(w, CAMINHOS[2]);
    await pf.linha.scrollIntoViewIfNeeded();
    await mostra(pf.linha, [`Peça à loja: ${CAMINHOS[2].texto}`], `${w}: o Perfil diz por onde pedir`);
    await semVazar(pf.page, `${w}: o Perfil`);
    await fim(pf, `${w}, o Perfil`);
    const vg = await nasVagas(w, CAMINHOS[2]);
    await vg.linha.scrollIntoViewIfNeeded();
    await mostra(vg.linha, [`fale com a loja: ${CAMINHOS[2].texto}`], `${w}: a página de vagas diz por onde pedir`);
    await semVazar(vg.page, `${w}: a página de vagas`);
    await tirar('vagas', undefined, vg.page);
    await fim(vg, `${w}, a página de vagas`);
  }
  for (const w of larguras) await naLargura(w).catch((e) => ok(false, `${w}: parou no meio (${umaLinha(e?.message, 300)})`));

  // ── daqui em diante, numa largura: o que vai em cada envio e o que a tela faz com cada resposta ──
  const W = 1280;
  const acao = (nome) => `${NO_PEDIDO}${nome}`;
  const nomes = R.lista.itens.map((i) => i.nome);
  const daLista = (main) => main.locator('section[aria-labelledby="dados-pedidos"]');
  const situacao = (main, nome) => main.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: new RegExp(`^${nome}`) });
  const desligado = async (b, rotulo) => ok(await ate(() => b.isDisabled(), 3000), rotulo);
  const emBranco = async (campo, rotulo) => ok(await ate(async () => (await campo.inputValue()) === '', 3000), rotulo);
  /** O toque que baixa um arquivo, e o nome com que ele chega ao aparelho. */
  async function baixa(page, tocar, nome, rotulo) {
    const desce = page.waitForEvent('download', { timeout: 8000 }).catch(() => null);
    await tocar();
    foi((await desce)?.suggestedFilename() ?? null, nome, rotulo);
  }
  /** O que a tela copia fica na página: a área de transferência de verdade é a do PC de quem roda o roteiro. */
  const guardarOCopiado = (page) =>
    page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => void (window.copiado = t) } });
    });
  const copiado = (page) => page.evaluate(() => window.copiado);
  /** Quantas vezes a tela leu este pedido. */
  const lidas = (S, id) => S.pedidos.filter((x) => x === `GET /dados-da-loja/pedidos/${id}`).length;
  /** Abre o "Alguém pediu", com o nome escrito. */
  async function novo(page, nome) {
    await botao(page, 'Alguém pediu').first().click();
    const g = painel(page, 'Alguém pediu');
    await g.waitFor({ state: 'visible', timeout: 8000 });
    if (nome) await escrever(g, 'dados-nome', nome);
    return g;
  }

  // a lista: a falha que não vira "vazio", os filtros, as páginas e quem não vê
  const lento = servidor({ falhas: { [LISTA]: 1 } });
  const soltarALista = segurar(lento, LISTA);
  await parte('a lista que não carregou', () => abrir(W, { S: lento }), async ({ S, main }) => {
    await mostra(main, ['Carregando os pedidos…'], 'a lista, abrindo');
    soltarALista();
    await mostra(main, ['Não consegui carregar os pedidos agora. Os prazos seguem contando, e o aviso do dia seguro sai do mesmo jeito.'], 'a lista que não carregou diz que não carregou');
    await semNada(main, ['Ninguém pediu nada até agora', 'Carregando os pedidos…'], 'a falha não vira lista vazia');
    await botao(main, 'Tentar de novo').click();
    await mostra(daLista(main), nomes, 'tentar de novo lê a lista');
    foi(consultas(S), [{}, {}], 'uma leitura por toque');
  });
  await parte('os filtros', () => abrir(W), async ({ S, page, main }) => {
    const lista = daLista(main);
    await mostra(lista, nomes, 'a lista inteira');
    await situacao(main, 'Feito').click();
    await semNada(lista, ['Caio Moura', 'Bruna Teles', 'Talita Souza', 'Fabiana Luz'], 'a situação tira os outros');
    await mostra(lista, ['João Prado', 'Renato Dias'], 'só o que já foi feito');
    foi(consultas(S).at(-1), { situacao: 'feito' }, 'a situação vai ao servidor');
    const soltar = segurar(S, LISTA);
    await situacao(main, 'Passou do dia seguro').click();
    await ate(() => consultas(S).at(-1).situacao === 'passou');
    await situacao(main, 'Pronto para você').click();
    await mostra(lista, ['Bruna Teles', 'Talita Souza'], 'a última escolha vale');
    soltar();
    await dormir(400);
    await semNada(lista, ['Caio Moura'], 'a resposta atrasada não troca a lista');
    await page.locator('#dados-filtro-loja').selectOption(NORTE.id);
    await semNada(lista, ['Bruna Teles'], 'a loja escolhida tira a outra');
    const antesDaBusca = consultas(S).length;
    await escrever(main, 'dados-busca', 'talita');
    await ate(() => consultas(S).at(-1).busca === 'talita');
    foi(consultas(S).at(-1), { situacao: 'pronto', busca: 'talita', unidadeId: NORTE.id }, 'a busca vai com a situação e a loja');
    ok(consultas(S).length - antesDaBusca < 'talita'.length, 'uma leitura pela busca, e não uma por letra');
    await escrever(main, 'dados-busca', 'ninguém');
    await mostra(lista, ['Nenhum pedido com esse filtro', 'Mude a busca, a loja ou a situação.'], 'nada com esse filtro');
    await semNada(main, ['Ninguém pediu nada até agora'], 'o filtro sem resultado não é loja sem pedido');
    await botao(main, 'Limpar os filtros').click();
    await mostra(lista, nomes, 'limpar os filtros traz todos');
    foi(consultas(S).at(-1), {}, 'limpar os filtros tira tudo da consulta');
    ok((await page.locator('#dados-busca').inputValue()) === '' && (await page.locator('#dados-filtro-loja').inputValue()) === '', 'os campos voltam ao começo');
  });
  const cento = Array.from({ length: 120 }, (_, i) => ({ ...R.lista.itens[1], id: `00000000-0000-4000-9000-${String(i).padStart(12, '0')}`, nome: `Pessoa ${i + 1} de exemplo` }));
  await parte('as páginas', () => abrir(W, { S: servidor({ lista: { ...R.lista, itens: cento } }) }), async ({ S, main }) => {
    await mostra(daLista(main), ['Página 1 de 3', 'Pessoa 1 de exemplo', 'Pessoa 50 de exemplo'], 'a primeira página');
    await semNada(daLista(main), ['Pessoa 51 de exemplo'], 'a página tem 50');
    await botao(main, 'Próxima').click();
    await mostra(daLista(main), ['Página 2 de 3', 'Pessoa 51 de exemplo'], 'a página seguinte');
    foi(consultas(S).at(-1), { pagina: '2' }, 'a página vai ao servidor');
    await situacao(main, 'Pronto para você').click();
    await mostra(daLista(main), ['Página 1 de 3'], 'mudar o filtro volta à primeira página');
    foi(consultas(S).at(-1), { situacao: 'pronto' }, 'e a consulta também');
  });
  await parte('nenhum pedido', () => abrir(W, { S: servidor({ lista: R['lista · vazia'] }) }), async ({ page, main }) => {
    await mostra(main, ['Ninguém pediu nada até agora', 'o pedido entra aqui com o prazo contado.'], 'nenhum pedido ainda');
    await semNada(main, ['O que pede você', 'Nenhum pedido com esse filtro'], 'sem pedido, não sobra quadro vazio');
    await novo(page);
  });
  await parte('a recusa do servidor', () => abrir(W, { S: servidor({ recusas: { [LISTA]: [R['recusa · só da loja']] } }) }), async ({ main }) => {
    await mostra(main, [R['recusa · só da loja'].message], 'quem o servidor recusa lê o motivo');
    ok((await botao(main, 'Tentar de novo').count()) === 0, 'e não vê "Tentar de novo"');
  });
  for (const [cat, frase] of [['suporte', 'Os pedidos de dados são da loja.'], ['supervisao', 'Só o presidente e o gerente veem os pedidos de dados.'], ['execucao', 'Só o presidente e o gerente veem os pedidos de dados.']])
    await parte(`quem não vê (${cat})`, () => abrir(W, { token: de(cat), loja: CENTRO.id, espera: 'main' }), async ({ S, main }) => {
      await mostra(main, [frase], `${cat}: a tela diz de quem é`);
      ok(!S.pedidos.some((x) => x.includes('/dados-da-loja')), `${cat}: nada pedido ao servidor`);
    });

  // alguém pediu: o corpo de cada pedido, o toque repetido e o pedido que já existe
  await parte('alguém pediu', () => abrir(W, { S: servidor({ falhas: { [CRIAR]: 1 } }) }), async ({ S, page }) => {
    let g = await novo(page, 'Lia Campos');
    await escrever(g, 'dados-telefone', '1190000');
    await botao(g, 'Guardar').click();
    await mostra(g, ['Escreva o telefone com o DDD.', 'Escolha a loja.', 'Confira os campos marcados.'], 'o que falta fica marcado');
    foi(envios(S, CRIAR), [], 'com um campo marcado, nada vai ao servidor');
    await escrever(g, 'dados-telefone', '11900000006');
    await g.locator('#dados-loja').selectOption(CENTRO.id);
    await botao(g, 'Guardar').click();
    await mostra(g, [SEM_RESPOSTA], 'sem resposta, a tela diz para tocar de novo');
    await botao(g, 'Guardar').dblclick();
    ok(await avisou(page, 'Guardado. O prazo já está contando.'), 'o pedido fica guardado');
    ok(await sumiu(g), 'e o formulário fecha');
    const deLia = { nome: 'Lia Campos', quem: 'cliente', quer: 'copia', porOnde: 'whatsapp', dia: R.hoje, lojaId: CENTRO.id, telefone: '11900000006' };
    foi(envios(S, CRIAR).map(semChave), [deLia, deLia], 'o pedido vai campo a campo, e o toque duplo vale um');
    const vezes = envios(S, CRIAR).map((c) => c.chave);
    ok(new RegExp(`^${UUID.source}$`).test(vezes[0]) && vezes[0] === vezes[1], 'o toque repetido leva a mesma chave');
    ok(await ate(() => consultas(S).length === 2), 'a lista é lida de novo');
    await semAvisos(page);

    g = await novo(page);
    await g.locator('#dados-quem').selectOption('equipe');
    await escolher(g, 'Apagar');
    await g.getByRole('list', { name: 'Pessoas da equipe', exact: true }).getByRole('button').first().click();
    await g.locator('#dados-por-onde').selectOption('loja');
    await g.locator('#dados-loja').selectOption(NORTE.id);
    await g.locator('#dados-dia').fill('2027-05-18');
    await semNada(g, ['Antes, conte que dá para apagar sozinho'], 'quem é da equipe não apaga pelo cardápio');
    await botao(g, 'Guardar').click();
    await sumiu(g);
    const [{ id: colaboradorId, nome }] = R.equipe.itens;
    const daEquipe = envios(S, CRIAR).at(-1);
    foi(semChave(daEquipe), { nome, quem: 'equipe', quer: 'apagar', porOnde: 'loja', dia: '2027-05-18', lojaId: NORTE.id, colaboradorId }, 'quem é da equipe vai pelo cadastro, sem telefone');
    ok(daEquipe.chave !== vezes[0], 'outro pedido leva outra chave');
    await semAvisos(page);

    g = await novo(page, 'Fabiana Luz');
    await escolher(g, 'Uma gravação da câmera');
    await g.locator('#dados-loja').selectOption(CENTRO.id);
    await g.locator('#dados-gravado').fill('2027-05-15');
    await g.locator('#dados-ate').fill('21:00');
    await botao(g, 'Guardar').click();
    await mostra(g, ['Diga também a hora em que começa.'], 'a gravação pede a hora em que começa');
    await g.locator('#dados-das').fill('20:00');
    await escrever(g, 'dados-onde', 'salão');
    await escrever(g, 'dados-guarda', '15');
    await botao(g, 'Guardar').click();
    await sumiu(g);
    foi(
      semChave(envios(S, CRIAR).at(-1)),
      { nome: 'Fabiana Luz', quem: 'cliente', quer: 'gravacao', porOnde: 'whatsapp', dia: R.hoje, lojaId: CENTRO.id, gravadoDia: '2027-05-15', gravadoDe: '20:00', gravadoAte: '21:00', gravadoOnde: 'salão', guardaDias: 15 },
      'a gravação vai com o dia, as horas, a câmera e quantos dias o gravador guarda',
    );
    await semAvisos(page);

    S.criar = 'criar · não achou';
    g = await novo(page, 'Rui Barros');
    await g.locator('#dados-loja').selectOption(CENTRO.id);
    await botao(g, 'Guardar').click();
    ok(await avisou(page, 'Guardado, e o prazo já está contando. Falta achar o cadastro.'), 'o cadastro que não foi achado');
    await botao(page, 'Abrir').click();
    await mostra(painel(page, 'Rui Barros'), doPedido(G('rui')), 'o aviso abre o pedido que ficou guardado');
    await page.keyboard.press('Escape');
    S.recusas[CRIAR] = [R['recusa · já aberto']];
    g = await novo(page, 'Lia Campos');
    await g.locator('#dados-loja').selectOption(CENTRO.id);
    await botao(g, 'Guardar').click();
    await mostra(g, ['Esta pessoa já tem um pedido igual aberto'], 'o pedido igual que já está aberto');
    await botao(g, 'Abrir o pedido nº 7').click();
    await mostra(painel(page, 'Lia Campos'), doPedido(G('lia')), 'o pedido igual abre no lugar do formulário');
    ok(await sumiu(g), 'e o formulário fecha');
  });

  // quem é: o código, o documento e o cadastro; e a cópia, impressa ou por link
  await parte('o código e a cópia impressa', () => peloEndereco(W, servidor(), G('caio')), async ({ S, page, peca }) => {
    let d = await dialogo(page, peca, 'Mandar o código', 'Mandar o código');
    await mostra(d, [G('caio').quemE.cadastro.telefone, 'Ele vale por 30 minutos e não aparece na conversa da loja.'], 'para qual telefone o código vai, e quanto ele vale');
    await botao(d, 'Mandar o código').click();
    d = painel(page, 'Digite o código');
    ok(await focoEm(page, 'dados-codigo'), 'o campo já vem pronto para digitar');
    foi(envios(S, acao('codigo')), [{ versao: 1 }], 'mandar o código leva só a versão');
    await desligado(botao(d, 'Conferir'), 'sem os 6 números, nada se confere');
    S.recusas[acao('conferir-codigo')] = [R['recusa · código errado']];
    await escrever(d, 'dados-codigo', '12a3 456');
    await botao(d, 'Conferir').click();
    await mostra(d, [R['recusa · código errado'].message], 'o código errado diz quantas tentativas restam');
    await emBranco(d.locator('#dados-codigo'), 'o código errado sai do campo');
    S.recusas[acao('codigo')] = [R['recusa · código há pouco']];
    await botao(d, 'Mandar outro código').click();
    await mostra(d, [R['recusa · código há pouco'].message], 'outro código em menos de um minuto espera o primeiro');
    await escrever(d, 'dados-codigo', '654321');
    await botao(d, 'Conferir').click();
    ok(await avisou(page, 'O código bateu. O pedido já pode seguir.'), 'o código certo');
    ok(await sumiu(d), 'e o diálogo fecha');
    foi(envios(S, acao('conferir-codigo')), [{ codigo: '123456' }, { codigo: '654321' }], 'cada conferência leva só o código');
    await mostra(peca, doPedido(G('caio, conferido')), 'o pedido conferido');
    await semAvisos(page);

    d = await dialogo(page, peca, 'Entregar a cópia', 'Entregar a cópia');
    const entregar = botao(d, 'Entregar');
    const pin = d.locator('#dados-copia-pin');
    await pin.fill(PIN);
    for (const errado of ['entregar', 'entregar 3', 'apagar 2']) {
      await escrever(d, 'dados-copia', errado);
      await desligado(entregar, `"${errado}" não entrega o pedido nº 2`);
    }
    await escrever(d, 'dados-copia', 'Entregar  2');
    S.recusas[acao('copia')] = [R['recusa · PIN errado']];
    await entregar.click();
    await mostra(d, [R['recusa · PIN errado'].message], 'o PIN errado fica no diálogo');
    await emBranco(pin, 'o PIN sai do campo depois de cada envio');
    await pin.fill(PIN);
    await baixa(page, () => entregar.click(), 'copia-dos-dados-pedido-2.pdf', 'a cópia impressa baixa na hora');
    ok(await avisou(page, 'Guardado. Imprima e entregue na mão da pessoa.'), 'e a tela diz o que fazer com ela');
    foi(envios(S, acao('copia')).at(-1), { versao: 2, como: 'impressa', escrito: 'Entregar  2', pin: PIN }, 'a cópia impressa vai campo a campo');
    await mostra(peca, doPedido(G('caio, cópia impressa')), 'a cópia fica no pedido');
    await baixa(page, () => botao(peca, 'Baixar a cópia').click(), 'copia-dos-dados-pedido-2.pdf', 'dá para baixar de novo');
  });
  await parte('o documento e a cópia por link', () => peloEndereco(W, servidor(), G('lia')), async ({ S, page, peca }) => {
    await guardarOCopiado(page);
    let d = await dialogo(page, peca, 'Mandar o código', 'Mandar o código');
    await botao(d, 'Mandar o código').click();
    await mostra(d, ['O código não saiu pelo WhatsApp da loja. Peça para a pessoa mandar um oi para a loja e tente de novo, ou veja o documento dela.'], 'o código que não saiu');
    ok((await d.locator('#dados-codigo').count()) === 0, 'e a tela não pede um código que não foi');
    await botao(d, 'Voltar').click();
    d = await dialogo(page, peca, 'Eu vi o documento', 'O documento de Lia Campos');
    await desligado(botao(d, 'Guardar'), 'nada vem marcado: sem a resposta, não guarda');
    await escolher(d, 'Não é, ou não quis mostrar');
    await d.locator('#dados-documento-dia').fill('2027-05-20');
    await mostra(d, ['Do dia do pedido até hoje.'], 'o dia depois de hoje fica marcado');
    await desligado(botao(d, 'Guardar'), 'e não guarda');
    await d.locator('#dados-documento-dia').fill(R.hoje);
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Guardado. Nada sai enquanto não se souber quem é.'), 'quem não mostrou o documento não recebe nada');
    await mostra(peca, doPedido(G('lia, sem conferir')), 'o pedido segue sem conferir');
    ok((await botao(peca, 'Entregar a cópia').count()) === 0, 'e a cópia não aparece para entregar');
    d = await dialogo(page, peca, 'Eu vi o documento', 'O documento de Lia Campos');
    await escolher(d, 'É a pessoa mesmo');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Guardado. O pedido já pode seguir.'), 'o documento bateu');
    foi(envios(S, acao('documento')), [{ versao: 1, ehEla: false, dia: R.hoje }, { versao: 2, ehEla: true, dia: R.hoje }], 'o documento vai com o sim ou não e o dia, e nada dele');
    await semAvisos(page);

    d = await dialogo(page, peca, 'Entregar a cópia', 'Entregar a cópia');
    await escolher(d, 'Por link, com código');
    await escrever(d, 'dados-copia', 'entregar 7');
    await d.locator('#dados-copia-pin').fill(PIN);
    await botao(d, 'Entregar').click();
    d = painel(page, 'O link e o código');
    ok((await d.locator('#dados-link').inputValue()) === LINK.texto && !LINK.texto.includes(LINK.codigo), 'a mensagem do link não leva o código');
    await botao(d, 'Copiar a mensagem').click();
    ok(await avisou(page, 'Mensagem copiada.'), 'a mensagem foi copiada');
    foi(await copiado(page), LINK.texto, 'e é a do link');
    await botao(d, 'Copiar o código').click();
    ok(await avisou(page, 'Código copiado.'), 'o código foi copiado');
    foi(await copiado(page), LINK.codigo, 'e é só o código');
    foi(envios(S, acao('copia')), [{ versao: 3, como: 'link', escrito: 'entregar 7', pin: PIN }], 'a cópia por link vai campo a campo');
    await botao(d, 'Fechar').last().click();
    await semNada(page.locator('body'), [LINK.codigo], 'fechado o diálogo, o código não aparece de novo');
  });
  await parte('achar o cadastro', () => peloEndereco(W, servidor(), G('rui')), async ({ S, page, peca }) => {
    S.recusas[acao('cadastro')] = [R['recusa · cadastro não achado'], R['recusa · já aberto']];
    const d = await dialogo(page, peca, 'Achar o cadastro', 'Achar o cadastro');
    await escrever(d, 'dados-cadastro-telefone', '119000');
    await desligado(botao(d, 'Achar'), 'o telefone pela metade não procura');
    await escrever(d, 'dados-cadastro-telefone', '11900000007');
    await botao(d, 'Achar').click();
    await mostra(d, [R['recusa · cadastro não achado'].message], 'o cadastro que não existe');
    await botao(d, 'Achar').click();
    await mostra(d, ['Esta pessoa já tem um pedido igual aberto', 'Abrir o pedido nº 7'], 'o cadastro que já tem um pedido igual');
    await botao(d, 'Achar').click();
    ok(await avisou(page, 'Achei o cadastro. Confira se o nome é o de quem pediu.'), 'o cadastro achado');
    foi(envios(S, acao('cadastro')), Array(3).fill({ versao: 1, telefone: '11900000007' }), 'achar leva só o telefone, em números');
    await mostra(peca, doPedido(G('rui, achado')), 'o pedido mostra o cadastro achado');
  });
  await parte('trocar o cadastro', () => peloEndereco(W, servidor({ passos: { cadastro: ['cadastro', 'caio'] }, falhas: { [EQUIPE]: 1 } }), G('caio')), async ({ S, page, peca }) => {
    const d = await dialogo(page, peca, 'Trocar o cadastro', 'Trocar o cadastro');
    await mostra(d, ['Não consegui ler a equipe agora.'], 'a equipe que não carregou não vira "ninguém"');
    await botao(d, 'Tentar de novo').click();
    await mostra(d, [R.equipe.itens[0].detalhe], 'quem trabalhou na loja aparece com a função e a loja');
    await escrever(d, 'dados-cadastro-equipe', 'zz');
    await mostra(d, ['Ninguém com esse nome.'], 'o nome que ninguém tem');
    await escrever(d, 'dados-cadastro-equipe', 'caio');
    await d.getByRole('list', { name: 'Pessoas da equipe', exact: true }).getByRole('button').first().click();
    await botao(d, 'Trocar').click();
    ok(await sumiu(d), 'o cadastro trocado');
    foi(envios(S, acao('cadastro')), [{ versao: 1, colaboradorId: R.equipe.itens[0].id }], 'trocar pela equipe leva a pessoa, e não o telefone');
  });
  await parte('encerrar', () => peloEndereco(W, servidor({ gavetas: { [ID.rui]: 'rui, conferido' } }), G('rui, conferido')), async ({ S, page, peca }) => {
    const d = await dialogo(page, peca, 'Encerrar o pedido', 'Encerrar o pedido');
    await desligado(botao(d, 'Encerrar'), 'encerrar pede o que houve');
    await escolher(d, 'A pessoa desistiu do pedido');
    await botao(d, 'Encerrar').click();
    ok(await avisou(page, 'Pedido encerrado.'), 'o pedido encerrado');
    foi(envios(S, acao('fechar')), [{ versao: 3, como: 'desistiu' }], 'encerrar leva o que houve');
    await mostra(peca, doPedido(G('rui, encerrado')), 'e o pedido diz como acabou');
  });
  for (const [nome, extra, aviso] of [['Inês Prates', { nome: 'Inês Prates' }, 'Guardado, com o nome certo no cadastro.'], ['', {}, 'Guardado. O pedido está feito.']])
    await parte(`já corrigi ${nome ? 'com' : 'sem'} o nome`, () => peloEndereco(W, servidor(), G('ines, conferida')), async ({ S, page, peca }) => {
      const d = await dialogo(page, peca, 'Já corrigi', 'Já corrigi');
      if (nome) await escrever(d, 'dados-corrigi-nome', nome);
      await botao(d, 'Guardar').click();
      ok(await avisou(page, aviso), `já corrigi: "${aviso}"`);
      foi(envios(S, acao('fechar')), [{ versao: 2, como: 'corrigido', ...extra }], 'o nome só vai quando a pessoa escreve um');
    });

  // a gravação: lembrar, separar e entregar à polícia ou à Justiça
  await parte('a gravação', () => peloEndereco(W, servidor(), G('fabi')), async ({ S, page, main, peca }) => {
    await mostra(daLista(main), nomes, 'a lista atrás do pedido');
    S.falhas[LISTA] = 1;
    await botao(peca, 'Lembrar a gerência').click();
    ok(await avisou(page, 'Ninguém da gerência ligou o WhatsApp ao Mister. Fale com a loja: a parte que falta aparece na tela dela.'), 'sem ninguém para receber, a tela diz');
    foi(envios(S, acao('lembrar')), [{ versao: 1 }], 'lembrar leva só a versão');
    await mostra(main, ['Não consegui ler os pedidos de novo. A lista é a da leitura de antes, e os prazos seguem contando.', ...nomes], 'a releitura que falhou guarda a lista de antes, e avisa');
    await semAvisos(page);
    let d = await dialogo(page, peca, 'Já separei', 'A gravação foi separada?');
    await mostra(d, [G('fabi').gravacao.trecho, 'Não mande por conversa, nem para mim.'], 'o trecho que é para separar');
    await escolher(d, 'No computador da loja');
    await d.locator('#dados-separei-dia').fill('2027-05-14');
    await mostra(d, ['Do dia da gravação até hoje.'], 'antes do dia da gravação não vale');
    await desligado(botao(d, 'Guardar'), 'e não guarda');
    await d.locator('#dados-separei-dia').fill('2027-05-18');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Guardado. O gravador já pode apagar a dele.'), 'a gravação separada');
    foi(envios(S, acao('separei')), [{ versao: 2, onde: 'computador', dia: '2027-05-18' }], 'a separação diz onde ficou e em que dia');
    await semNada(main, ['Não consegui ler os pedidos de novo.'], 'a leitura seguinte tira o aviso');
    await semAvisos(page);

    d = await dialogo(page, peca, 'Entregar a gravação', 'Entregar a gravação');
    const guardar = botao(d, 'Guardar');
    const papel = d.locator('#dados-entregar-foto');
    await d.locator('#dados-entregar-pin').fill(PIN);
    await escrever(d, 'dados-entregar-papel', 'Ofício 1234/2027');
    await escrever(d, 'dados-entregar-recebeu', 'Investigador Nunes');
    await desligado(guardar, 'falta dizer quem pediu');
    await escolher(d, 'A polícia');
    ok(await ate(() => guardar.isEnabled()), 'a foto do papel não é obrigatória');
    await papel.setInputFiles({ name: 'planilha.csv', mimeType: 'text/csv', buffer: Buffer.from('a;b') });
    await mostra(d, ['Mande uma foto ou um PDF.'], 'a planilha não serve');
    await desligado(guardar, 'e não guarda com o arquivo errado');
    await papel.setInputFiles({ name: 'oficio.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([Buffer.from('%PDF-1.4'), Buffer.alloc(5 * 1024 * 1024)]) });
    await mostra(d, ['O PDF passa de 5 MB. Mande uma foto do papel.'], 'o PDF grande demais');
    await papel.setInputFiles(imagem());
    ok(await ate(() => guardar.isEnabled()), 'a foto serve');
    await guardar.click();
    ok(await avisou(page, 'Guardado, com quem recebeu e quando.'), 'a gravação entregue');
    const [{ arquivo, ...campos }] = envios(S, acao('entregar-gravacao'));
    foi(campos, { versao: '3', a: 'policia', papel: 'Ofício 1234/2027', recebeu: 'Investigador Nunes', dia: R.hoje, pin: PIN }, 'a entrega vai campo a campo');
    ok(/\.jpg$/.test(arquivo ?? ''), `a foto vira um JPG menor (${arquivo})`);
    await mostra(peca, doPedido(G('fabi, entregue')), 'a quem foi, e quando');
    await baixa(page, () => botao(peca, 'Baixar o pedido assinado').click(), 'pedido-assinado-4.pdf', 'o papel assinado baixa');
    await baixa(page, () => botao(peca, 'Baixar a prova').click(), 'prova-pedido-4.pdf', 'a prova baixa');
  });

  // apagar: o cashback antes, a frase e o PIN, o que outra pessoa mudou, e a resposta
  await parte('o cashback e o apagar', () => peloEndereco(W, servidor({ falhas: { [acao('cashback')]: 1 } }), G('bruna')), async ({ S, page, peca }) => {
    let d = await dialogo(page, peca, 'Avisar do cashback', 'Avisar do cashback');
    const { cashback: texto } = G('bruna').textos;
    ok((await d.locator('#dados-cashback-texto').inputValue()) === texto, 'a mensagem do cashback vem escrita');
    const mandar = botao(d, 'Mandar');
    await escrever(d, 'dados-cashback', 'enviar 4');
    await desligado(mandar, 'o número de outro pedido não manda');
    await escrever(d, 'dados-cashback', 'enviar 3');
    await mandar.click();
    await mostra(d, [SEM_RESPOSTA], 'sem resposta, a tela diz para tocar de novo');
    await mandar.click();
    ok(await avisou(page, 'Mandado a Bruna, pelo WhatsApp da loja.'), 'o cashback avisado');
    foi(envios(S, acao('cashback')), Array(2).fill({ versao: 2, texto, escrito: 'enviar 3' }), 'o segundo toque leva o mesmo corpo');
    await mostra(peca, doPedido(G('bruna, avisada')), 'o aviso fica no que aconteceu');
    await semAvisos(page);

    d = await dialogo(page, peca, 'Apagar', 'Apagar os dados');
    const apagar = botao(d, 'Apagar');
    const pin = d.locator('#dados-apagar-pin');
    await escrever(d, 'dados-apagar', 'apagar 3');
    await desligado(apagar, 'sem o PIN, não apaga');
    await pin.fill(PIN);
    await escrever(d, 'dados-apagar', 'apagar 5');
    await desligado(apagar, 'o número de outro pedido não apaga');
    await escrever(d, 'dados-apagar', 'apagar 3');
    await apagar.click();
    ok(await avisou(page, 'Apagado. A resposta foi, e a prova ficou guardada.'), 'apagado');
    const { versao, contagem: visto } = G('bruna, avisada');
    foi(envios(S, acao('apagar')), [{ versao, visto, escrito: 'apagar 3', pin: PIN }], 'apagar leva o que a pessoa viu, a frase e o PIN');
    const depois = painel(page, 'Cliente nº 3');
    await mostra(depois, doPedido(G('bruna, apagada')), 'o pedido fica com o número');
    await semNada(depois, ['Bruna', 'Teles', '9****'], 'e sem o nome nem o telefone');
    await baixa(page, () => botao(depois, 'Baixar a prova').click(), 'prova-pedido-3.pdf', 'a prova baixa');
    await page.keyboard.press('Escape');
    ok(await ate(() => !new URL(page.url()).search), 'fechado, o pedido sai do endereço');
  });
  await parte('o que mudou enquanto a pessoa olhava', () => peloEndereco(W, servidor(), G('bruna')), async ({ S, page, peca }) => {
    const tentar = async (recusa) => {
      S.recusas[acao('apagar')] = [R[recusa]];
      const d = await dialogo(page, peca, 'Apagar', 'Apagar os dados');
      await escrever(d, 'dados-apagar', 'apagar 3');
      await d.locator('#dados-apagar-pin').fill(PIN);
      await botao(d, 'Apagar').click();
      return d;
    };
    for (const recusa of ['recusa · PIN bloqueado neste pedido', 'recusa · PIN travado no dia']) {
      const d = await tentar(recusa);
      await mostra(d, [R[recusa].message], `${recusa}: a tela diz até quando`);
      await d.locator('#dados-apagar-pin').fill(PIN);
      await desligado(botao(d, 'Apagar'), `${recusa}: não dá para insistir`);
      await botao(d, 'Voltar').click();
    }
    for (const recusa of ['recusa · a contagem mudou', 'recusa · mudou', 'recusa · pedido em andamento']) {
      const antesDela = lidas(S, ID.bruna);
      if (recusa.endsWith('andamento')) S.gavetas[ID.bruna] = 'bruna, com pedido andando';
      const d = await tentar(recusa);
      ok(await avisou(page, R[recusa].message), `${recusa}: a tela diz o que houve`);
      ok((await sumiu(d)) && (await ate(() => lidas(S, ID.bruna) > antesDela)), `${recusa}: fecha o diálogo e lê o pedido de novo`);
      await semAvisos(page);
    }
    await mostra(peca, [G('bruna, com pedido andando').tem.aviso], 'o pedido em andamento segura tudo');
    await desligado(botao(peca, 'Apagar'), 'e o "Apagar" fica desligado');
  });
  await parte('a resposta de quem apagou', () => peloEndereco(W, servidor(), G('talita')), async ({ page, peca }) => {
    await guardarOCopiado(page);
    const { texto, waMe } = R['apagar · a resposta não foi'].resposta;
    let d = await dialogo(page, peca, 'Apagar', 'Apagar os dados');
    await escrever(d, 'dados-apagar', 'apagar 5');
    await d.locator('#dados-apagar-pin').fill(PIN);
    await botao(d, 'Apagar').click();
    d = painel(page, 'A resposta à pessoa');
    await botao(d, 'Copiar o texto').click();
    ok(await avisou(page, 'Texto copiado.'), 'o texto foi copiado');
    foi(await copiado(page), texto, 'e é a resposta inteira');
    await page.evaluate(() => {
      window.open = (u) => ((window.abriu = String(u)), null);
    });
    await botao(d, 'Abrir o WhatsApp').click();
    foi(await page.evaluate(() => window.abriu), waMe, 'a conversa abre com a resposta escrita, e quem manda é a pessoa');
  });

  // o pedido pelo endereço: o que não existe, a falha e a leitura de antes
  await parte('o pedido que não existe', () => abrir(W, { S: servidor({ recusas: { [PEDIDO]: [R['recusa · pedido não encontrado']] } }), caminho: `/dados-da-loja?pedido=${ID.rui}` }), async ({ page }) => {
    const g = painel(page, 'O pedido');
    await mostra(g, [R['recusa · pedido não encontrado'].message], 'o pedido que não existe');
    ok((await botao(g, 'Tentar de novo').count()) === 0, 'e tentar de novo não muda');
  });
  await parte('o pedido que não abriu', () => abrir(W, { S: servidor({ falhas: { [PEDIDO]: 1 } }), caminho: `/dados-da-loja?pedido=${ID.ines}` }), async ({ S, page }) => {
    let g = painel(page, 'O pedido');
    await mostra(g, ['Não consegui abrir este pedido agora.'], 'o pedido que não abriu');
    await botao(g, 'Tentar de novo').click();
    g = painel(page, 'Inês Prates');
    await mostra(g, doPedido(G('ines, conferida')), 'tentar de novo abre o pedido');
    S.falhas[PEDIDO] = 1;
    const d = await dialogo(page, g, 'Já corrigi', 'Já corrigi');
    await botao(d, 'Guardar').click();
    await mostra(g, ['O que você vê é da leitura de antes.'], 'a releitura que falhou guarda o pedido de antes, e avisa');
    await botao(g, 'Tentar de novo').click();
    await mostra(g, doPedido(G('ines, corrigida')), 'e tentar de novo mostra como ele está');
  });
  await parte('o endereço torto', () => abrir(W, { caminho: '/dados-da-loja?pedido=qualquer' }), async ({ page, main }) => {
    await mostra(daLista(main), nomes, 'o endereço torto mostra a lista');
    ok((await page.getByRole('dialog').count()) === 0, 'e não abre pedido nenhum');
  });

  // os ajustes: o e-mail que falta, o que outra pessoa salvou no meio e sair sem salvar
  await parte('os ajustes', () => abrir(W, { S: servidor({ falhas: { [AJUSTES]: 1 }, recusas: { [SALVAR]: [R['recusa · ajustes mudaram']] } }) }), async ({ S, page, main }) => {
    const campo = (id) => page.locator(`#dados-ajustes-${id}`);
    const salvar = async () => {
      await botao(page, 'Salvar alterações').click();
      const d = painel(page, 'Salvar as alterações?');
      await d.waitFor({ state: 'visible', timeout: 8000 });
      return d;
    };
    await naParte(page, 'Ajustes').click();
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['WhatsApp da loja', '15 dias', 'Só presidente e C&O'], 'os ajustes');
    ok((await campo('email').count()) === 0, 'só pelo WhatsApp, o e-mail não aparece');
    await campo('porOnde').selectOption('email');
    await mostra(main, ['Escreva o e-mail da loja por onde as pessoas pedem.'], 'pelo e-mail, a tela pede qual');
    await desligado(botao(page, 'Salvar alterações'), 'sem o e-mail, não salva');
    await campo('email').fill(EMAIL);
    await campo('folgaDias').selectOption('3');
    S.ajustes = { ...R['ajustes · salvos'], porOnde: 'whatsapp', email: null, oferecerCardapio: false, folgaDias: 7 };
    let d = await salvar();
    await mostra(d, ['Por onde as pessoas pedem: E-mail da loja', `O e-mail da loja: ${EMAIL}`, 'Dias de folga antes do último: 3 dias', 'Vale também para os pedidos que já chegaram, menos os de gravação.'], 'o que muda, antes de salvar');
    await botao(d, 'Salvar').click();
    await mostra(main, [R['recusa · ajustes mudaram'].message], 'outra pessoa salvou no meio');
    ok(await ate(async () => (await campo('oferecerCardapio').getAttribute('aria-checked')) === 'false'), 'o que ela mudou entra na tela');
    foi([await campo('porOnde').inputValue(), await campo('email').inputValue(), await campo('folgaDias').inputValue()], ['email', EMAIL, '3'], 'e o que esta pessoa mexeu continua');
    d = await salvar();
    await botao(d, 'Salvar').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'os ajustes salvos');
    const mudou = { porOnde: 'email', email: EMAIL, folgaDias: 3 };
    foi(envios(S, SALVAR), [{ versao: 1, ...mudou }, { versao: 2, ...mudou }], 'vai só o que mudou, com a versão que a pessoa viu');
    await mostra(main, ['Última mudança: Paulo Reis, em 19/05.'], 'quem mudou por último');
    await campo('folgaDias').selectOption('7');
    await naParte(page, 'Pedidos').click();
    await botao(alerta(page, 'Sair sem salvar?'), 'Sair sem salvar').click();
    await mostra(daLista(main), nomes, 'sair sem salvar volta à lista');
    await naParte(page, 'Ajustes').click();
    ok(await ate(async () => (await campo('folgaDias').inputValue().catch(() => '')) === '3'), 'e o que não foi salvo se perde');
    foi(envios(S, SALVAR).length, 2, 'sair sem salvar não manda nada');
  });

  // a gerência: a parte dela, do começo ao fim, e nada além
  const seguinte = (S) => S.envios.map(({ rota, corpo }) => [rota.split('/').pop(), corpo]);
  await parte('a gerência, pelo código', () => abrir(W, { S: servidor({ nivel: 'gerente' }) }), async ({ S, page, main }) => {
    await mostra(main, [suaParte(R['lista · gerente'])], 'a parte da gerência');
    await semNada(main, ['Bruna Teles', 'Talita Souza', 'Renato Dias', '9****'], 'sem o nome de quem não é com ela, e sem telefone');
    ok((await main.getByRole('button', { name: /^(Abrir|Ver o pedido)/ }).count()) === 0, 'e sem abrir pedido nenhum');
    let d = await dialogo(page, main, 'Mandar o código', 'Mandar o código');
    await botao(d, 'Mandar o código').click();
    d = painel(page, 'Digite o código');
    await d.waitFor({ state: 'visible', timeout: 8000 });
    await page.keyboard.press('Escape');
    d = await dialogo(page, main, 'Digitar o código', 'Digite o código');
    await mostra(d, ['Ele vale até as 09:50.'], 'o código já mandado abre direto no campo, com a hora');
    await escrever(d, 'dados-codigo', '123456');
    await botao(d, 'Conferir').click();
    ok(await avisou(page, 'Guardado. O presidente vê na tela.'), 'a gerência não recebe o que o presidente vai fazer');
    await mostra(main, [suaParte(R['lista · gerente, documento visto']), 'Alguém da equipe, na loja'], 'depois de conferido, sobra a gravação');
    await semNada(main, ['Caio Moura'], 'e o nome sai da tela dela');
    await semAvisos(page);
    d = await dialogo(page, main, 'Já separei', 'A gravação foi separada?');
    await botao(d, 'Guardar').click();
    await mostra(main, [suaParte(R['lista · gerente, tudo feito']), 'Um cliente, na loja'], 'os pedidos feitos: sobra dizer se a loja tem câmera');
    await semNada(main, ['Fabiana Luz'], 'o nome sai quando já não é com ela');
    foi(seguinte(S), [['codigo', { versao: 1 }], ['conferir-codigo', { codigo: '123456' }], ['separei', { versao: 1, onde: 'pendrive', dia: R.hoje }]], 'cada passo da gerência, campo a campo');
    ok(!S.pedidos.some((x) => x.startsWith('GET /dados-da-loja/pedidos/')), 'e a tela dela nunca pede um pedido por dentro');
  });
  await parte('a gerência, pelo documento', () => abrir(W, { S: servidor({ nivel: 'gerente', criar: 'criar · não achou' }) }), async ({ S, page, main }) => {
    const d = await dialogo(page, main, 'Já vi', 'O documento de Caio Moura');
    await escolher(d, 'É a pessoa mesmo');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Guardado. O presidente vê na tela.'), 'o documento visto na loja');
    foi(seguinte(S), [['documento', { versao: 1, ehEla: true, dia: R.hoje }]], 'o documento vai com o sim e o dia');
    await semAvisos(page);
    const { details: _, ...semOQual } = R['recusa · já aberto'];
    S.recusas[CRIAR] = [semOQual];
    const g = await novo(page, 'Caio Moura');
    await g.locator('#dados-quem').selectOption('equipe');
    ok((await g.locator('#dados-equipe').count()) === 0 && (await g.locator('#dados-loja').count()) === 0, 'a gerência não procura na equipe nem escolhe outra loja');
    await escrever(g, 'dados-telefone', '11900000002');
    await botao(g, 'Guardar').click();
    await mostra(g, [semOQual.message], 'o pedido igual, sem dizer qual é');
    ok((await g.getByRole('button', { name: /^Abrir o pedido/ }).count()) === 0, 'e sem abrir');
    await botao(g, 'Guardar').click();
    ok(await avisou(page, 'Guardado. O prazo já está contando.'), 'o pedido que a gerência anotou');
    foi(semChave(envios(S, CRIAR).at(-1)), { nome: 'Caio Moura', quem: 'equipe', quer: 'copia', porOnde: 'whatsapp', dia: R.hoje, lojaId: CENTRO.id, telefone: '11900000002' }, 'e ele vai para a loja dela');
  });
  await parte('a gerência sem loja', () => abrir(W, { S: servidor({ nivel: 'gerente', lista: R['lista · gerente, sem loja'] }), loja: 'todas' }), async ({ main }) => {
    await mostra(main, ['Escolha a sua loja no alto da tela para ver a parte dela.'], 'sem a loja escolhida, a tela pede a loja');
  });
  await parte('a gerência sem pedido', () => abrir(W, { S: servidor({ nivel: 'gerente', lista: R['lista · gerente, vazia'] }) }), async ({ S, page, main }) => {
    await mostra(main, [suaParte(R['lista · gerente, vazia']), 'Ninguém pediu nada nesta loja até agora.'], 'a loja sem pedido, com as câmeras por responder');
    S.lista = { ...R['lista · gerente, vazia'], cameras: [] };
    await page.reload();
    await mostra(main, ['Ninguém pediu nada até agora'], 'a loja sem pedido e com as câmeras em dia');
    S.lista = { ...R['lista · gerente, tudo feito'], cameras: [] };
    await page.reload();
    await mostra(main, ['Nada espera você agora.', 'Um cliente, na loja'], 'tudo feito');
  });

  // a página do link: o código, a falha e o link que não abre
  await parte('o link da cópia', () => abrirOLink(375, servidor({ falhas: { [ABRIR]: 1 } })), async ({ S, page, main }) => {
    const erro = page.locator('#copia-erro');
    await escrever(page, 'copia-codigo', 'abc');
    await botao(page, 'Abrir e baixar').click();
    await mostra(erro, ['O código tem 8 letras e números.'], 'o código pela metade');
    foi(envios(S, ABRIR), [], 'e ele não vai ao servidor');
    await escrever(page, 'copia-codigo', 'abcd 2345');
    foi(await page.locator('#copia-codigo').inputValue(), LINK.codigo, 'o código se arruma enquanto a pessoa digita');
    await botao(page, 'Abrir e baixar').click();
    await mostra(erro, ['Não consegui abrir agora. Tente de novo.'], 'a falha não fecha o link');
    await baixa(page, () => botao(page, 'Abrir e baixar').click(), 'meus-dados.pdf', 'o arquivo baixa com o nome certo');
    await mostra(main, ['Pronto. O arquivo meus-dados.pdf está nos downloads do seu aparelho.', 'Baixar de novo'], 'e a página diz onde ele está');
    foi(envios(S, ABRIR), Array(2).fill({ codigo: LINK.codigo }), 'abrir leva só o código');
    ok(/noindex/.test((await page.locator('meta[name="robots"]').first().getAttribute('content')) ?? ''), 'a página fica fora das buscas');
  });
  await parte('o link que não abre mais', () => abrirOLink(375, servidor({ recusas: { [VER]: [R['recusa · o link não abre']] } })), async ({ page, main }) => {
    await mostra(main, ['Este link não abre mais', R['recusa · o link não abre'].message], 'o link vencido');
    ok((await page.locator('#copia-codigo').count()) === 0, 'e nada para digitar');
  });

  // o quadro do Atendimento: para onde cada um leva, e quando ele não aparece
  const QUADRO = 'section[data-pedidos-de-dados]';
  const noAtendimento = (S, token) => abrir(W, { S, token, caminho: '/atendimento', espera: 'main' });
  const hrefs = (page) => page.locator(`${QUADRO} a`).evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  await parte('o Atendimento do presidente', () => noAtendimento(servidor()), async ({ page }) => {
    await mostra(page.locator(QUADRO), ['Bruna Teles', 'Talita Souza'], 'os pedidos que chegaram pelo WhatsApp');
    foi(await hrefs(page), R['no atendimento'].itens.map((i) => `/dados-da-loja?pedido=${i.id}`), 'cada um abre o pedido dele');
  });
  await parte('o Atendimento da gerência', () => noAtendimento(servidor({ nivel: 'gerente' })), async ({ page }) => {
    await mostra(page.locator(QUADRO), ['Um cliente, pelo WhatsApp', 'Pediu em 12/05'], 'a gerência vê que existe um pedido');
    await semNada(page.locator('main'), ['Bruna Teles', 'Apagar os dados'], 'sem o nome e sem o que a pessoa pediu');
    foi(await hrefs(page), ['/dados-da-loja'], 'e o link leva à parte dela');
  });
  await parte('o Atendimento que não leu os pedidos', () => noAtendimento(servidor({ falhas: { [NO_ATENDIMENTO]: 1 } })), async ({ main }) => {
    await mostra(main, ['Não consegui ler os pedidos de dados que chegaram pelo WhatsApp. Eles estão em Configurações › Dados e câmeras.'], 'a falha diz onde os pedidos estão');
  });
  for (const [nome, mudou] of [
    ['sem pedido', { noAtendimento: { itens: [] } }],
    ['a API de antes', { recusas: { [NO_ATENDIMENTO]: [{ status: 404, code: 'NAO_EXISTE', message: 'Cannot GET' }] } }],
    ['sem alcance da loja', { recusas: { [NO_ATENDIMENTO]: [R['recusa · só da loja']] } }],
  ])
    await parte(`o Atendimento, ${nome}`, () => noAtendimento(servidor(mudou)), async ({ S, page, main }) => {
      ok(await ate(() => S.pedidos.includes(NO_ATENDIMENTO)), `${nome}: a tela perguntou`);
      await dormir(400);
      ok((await page.locator(QUADRO).count()) === 0, `${nome}: o quadro não aparece`);
      await semNada(main, ['pedidos de dados'], `${nome}: nem um aviso à toa`);
    });
  await parte('o Atendimento da supervisão', () => noAtendimento(servidor(), de('supervisao')), async ({ S, page }) => {
    await ate(() => S.pedidos.length > 0);
    await dormir(400);
    ok(!S.pedidos.some((x) => x.includes('/dados-da-loja')) && (await page.locator(QUADRO).count()) === 0, 'a supervisão não vê e não pergunta');
  });

  // a ficha da vaga enviada também diz por onde pedir os dados
  await parte('a ficha recebida', () => nasVagas(375, CAMINHOS[2]), async ({ page }) => {
    const seguir = () => page.locator('.vg-cta').first().click();
    const marcar = (grupo, opcao) => page.getByRole('group', { name: grupo }).getByRole('button', { name: opcao }).first().click();
    const noPasso = (n) => page.getByRole('progressbar', { name: `Etapa ${n} de 7`, exact: true }).waitFor({ state: 'visible', timeout: 8000 });
    const passos = [
      async () => {
        await page.locator('#vg-nome').fill('Ana Exemplo');
        await marcar('Você tem 18 anos ou mais?', 'Sim');
        await page.locator('#vg-zap').fill('11900000000');
      },
      async () => {
        await marcar('Funções', /./);
        await marcar('Setores com facilidade', 'Ainda não tenho prática');
      },
      async () => {
        await marcar('Tipo de vaga', /Horista/);
        await marcar('Dias disponíveis', /./);
      },
      () => marcar('Experiência na área', /Primeiro emprego/),
      async () => {
        await marcar('Ainda estuda', /Não/);
        await marcar('Até onde estudou', /./);
        await page.locator('#vg-escola').fill('Escola de exemplo');
        await marcar('Cursos', /Nunca fiz curso/);
      },
      async () => {
        await page.locator('#vg-bairro').fill('Centro');
        await marcar('Como viria para o trabalho', /A pé/);
      },
      async () => {
        await marcar('Está trabalhando agora', /Não/);
        await marcar('Quando pode começar', /Imediatamente/);
        await page.locator('#vg-consent').check();
      },
    ];
    await seguir();
    for (const [i, preencher] of passos.entries()) {
      await noPasso(i + 1);
      await preencher();
      await seguir();
    }
    const fimDaFicha = page.locator('section.vg-ok');
    await mostra(fimDaFicha, ['Ficha recebida.'], 'a ficha enviada');
    await porOnde(fimDaFicha.locator('p.vg-mini', { hasText: 'Para ver, corrigir ou apagar a sua ficha' }), CAMINHOS[2], 'ficha recebida');
  });

  // ── o cardápio e a página de vagas ──
  /** Sem barra para o lado e nada vazando. As faixas de categorias do cardápio rolam de propósito. */
  async function semVazar(page, rotulo) {
    let achados = [];
    await ate(async () => {
      achados = (await medir(page)).filter((x) => !/^rola .*\bhs\b/.test(x));
      return !achados.length;
    }, 3000);
    ok(!achados.length, `${rotulo}: sem barra para o lado${achados.length ? ` (${umaLinha(achados.join('; '), 300)})` : ''}`);
  }
  async function abrirOCardapio(w, caminho, { comConta = false } = {}) {
    const ctx = await contexto(w);
    if (comConta) await ctx.addInitScript(([loja, conta]) => localStorage.setItem(`regem_loja_clientetoken_${loja}`, conta), [LOJA_DO_CARDAPIO, CONTA]);
    const S = servidor();
    const responde = async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p === `/publico/cardapio/${LOJA_DO_CARDAPIO}`) return responder(route, cardapioCom(caminho));
      if (p === `/publico/cardapio/${LOJA_DO_CARDAPIO}/cliente`) return responder(route, { cliente: { id: 'c1', nome: 'Ana Exemplo', telefone: '11900000000' }, enderecos: [], promocoes: null, historico: [] });
      return responder(route, {});
    };
    return naPagina(ctx, S, responde, `/c/${LOJA_DO_CARDAPIO}?tema=fluxo`, 'text=Burgers');
  }
  async function noCardapio(w, caminho) {
    const t = await abrirOCardapio(w, caminho);
    await botao(t.page, 'Informações da loja').first().click();
    const info = painel(t.page, 'Informações da loja');
    await info.getByText(CARDAPIO, { exact: true }).waitFor({ state: 'visible', timeout: 8000 });
    return { ...t, info };
  }
  async function noPerfil(w, caminho) {
    const t = await abrirOCardapio(w, caminho, { comConta: true });
    await t.page.getByRole('button', { name: 'Sua conta' }).first().click();
    await botao(t.page, 'Perfil').click();
    await botao(t.page, 'Excluir conta').waitFor({ state: 'visible', timeout: 8000 });
    return { ...t, linha: t.page.locator('.c-note', { hasText: 'Quer uma cópia dos seus dados, ou corrigir alguma coisa?' }) };
  }
  async function nasVagas(w, caminho) {
    const S = servidor();
    const responde = async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p === '/publico/vagas/loja-demo') return responder(route, vagasCom(caminho));
      if (p === '/publico/vagas/loja-demo/ficha') return responder(route, { protocolo: 'ABC234' }, 201);
      return responder(route, {});
    };
    const t = await naPagina(await contexto(w), S, responde, '/v/loja-demo', '#vg-capa-tit');
    return { ...t, linha: t.page.locator('p.vg-mini', { hasText: 'Para ver, corrigir ou apagar a sua ficha' }) };
  }
  /** A linha com os links certos, ou nenhuma linha quando a loja não tem por onde. */
  async function porOnde(linha, caminho, rotulo) {
    if (!caminho.texto) return ok((await linha.count()) === 0, `${rotulo}: sem nenhum caminho, a linha não aparece`);
    await mostra(linha, [caminho.texto], `${rotulo}: ${caminho.nome}`);
    const hrefs = await linha.locator('a').evaluateAll((as) => as.map((x) => x.getAttribute('href')));
    return foi(hrefs, [caminho.whatsapp && HREFS.whatsapp, caminho.email && HREFS.email].filter(Boolean), `${rotulo}: ${caminho.nome}, com o endereço certo`);
  }
  for (const caminho of CAMINHOS) {
    const cd = await noCardapio(375, caminho);
    await porOnde(cd.info.locator('.c-card', { hasText: 'Seus dados' }), caminho, 'informações da loja');
    await fim(cd, `cardápio, ${caminho.nome}`);
    const pf = await noPerfil(375, caminho);
    await porOnde(pf.linha, caminho, 'Perfil do cardápio');
    await fim(pf, `Perfil, ${caminho.nome}`);
    const vg = await nasVagas(375, caminho);
    await porOnde(vg.linha, caminho, 'página de vagas');
    await fim(vg, `página de vagas, ${caminho.nome}`);
  }
}
