// Roteiro de tela — Vencimentos com o LEITOR DE DOCUMENTOS ligado (fase LD2, mig 617 — `mockups/regem-leitor-de-documentos.html`, LD-1 a
// LD-13): "Guardar um papel" lido por inteiro, a gaveta do papel, a caixa do presidente, o consumo mês a mês e os ajustes; e, em Pessoas,
// "Anotar um afastamento" (LD-9). Com o leitor desligado, a tela é a de sempre, e quem a guarda é o `vencimentos.mjs`.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `leitor-de-documentos-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela
// `leitor-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). Nomes e números são inventados. O nome do
// arquivo escolhido diz que leitura volta. Só o filtro da lista é refeito aqui, e a primeira parte prova que ele bate com o gravado.
//
//  • Em cada largura, com CADA peça ABERTA: a lista com o que a gerência mandou e o consumo, a caixa, as fotos das páginas, lendo, o papel
//    cortado, o preço, a conferência com o papel ao lado, o texto para o advogado, a gaveta do contrato com o aditivo, a convenção com o que
//    ela diz da Escala, o auto e como ele se resolve, o papel estranho, o de saúde, o já guardado, a conta repetida, "Ler agora", os ajustes,
//    a tela do gerente e o afastamento — sem barra para o lado, nada fora da janela, nenhum texto vazando nem esmagado; o Esc fecha só o
//    painel de cima.
//  • Numa largura: o corpo de cada envio, campo a campo (V100, V158); só a resposta da última pergunta (V64); a falha que não vira "vazio"
//    (V37); o que outra pessoa já mudou (V141); o toque duplo (V149); nada pago sem o toque; o papel de saúde que não vai a lugar nenhum.
import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { alerta, ate, avisou, botao, chega, conferencias, dormir, focoEm, igual, painel, relogioEm, semAvisos, sumiu } from './medidas.mjs';

const R = JSON.parse(readFileSync(new URL('./leitor-de-documentos-respostas.json', import.meta.url), 'utf8'));
/** O relógio do navegador fica no dia das respostas: o "hoje" da tela sai dele. */
const AGORA = Date.parse(`${R.hoje}T14:30:00-03:00`);
const LARGURAS_DA_FOTO = [320, 375, 1440];
const alturaDe = (w) => (w < 700 ? 820 : 900);

const [CENTRO, NORTE] = R['opções'].lojas;
const naEquipe = (nome) => R['afastamento · pessoas'].pessoas.find((p) => p.nome.startsWith(nome));
const [BRUNO, CARLA] = [naEquipe('Bruno'), naEquipe('Carla')];
const papel = (nome) => R[`papel · ${nome}`];
const tipoNome = (tipo) => R['opções'].tipos.find((t) => t.tipo === tipo).nome;
const naLista = (tipo) => R.lista.itens.find((i) => i.tipo === tipo);

const PERM = { ponto_gerencial: { ver: true, editar: true }, ponto: { ver: true, editar: true }, financeiro: { ver: true }, ver_financeiro: true };
const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Dona Exemplo', perm: PERM });
const DO_GERENTE = { cat: 'gerente', perfil: 'gerente', nome: 'Rui Gerente', uni: CENTRO.id };
const GERENTE = tokenFalso({ ...DO_GERENTE, perm: PERM });
/** O gerente que vê o ponto e não muda: a lista dos afastamentos, sem o botão. */
const SO_VE_O_PONTO = tokenFalso({ ...DO_GERENTE, perm: { ...PERM, ponto: { ver: true } } });

// ── os arquivos que a pessoa escolhe ─────────────────────────────────────────────────────────────────────────────────
const pdf = (nome) => ({ name: nome, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4 ${nome}`) });
/** A "foto" de uma folha escrita (PNG cinza), para o papel aparecer de verdade ao lado dos campos. */
function imagem(n) {
  const [larg, alt] = [600, 800];
  const linhas = Buffer.alloc((larg + 1) * alt, 245);
  for (let y = 0; y < alt; y++) {
    const inicio = y * (larg + 1);
    linhas[inicio] = 0;
    if (y > 70 && y < 700 && y % 34 < 9) linhas.fill(80, inicio + 60, inicio + (y % 102 < 34 ? 330 + 40 * n : 540));
  }
  const bloco = (tipo, dados) => {
    const corpo = Buffer.concat([Buffer.from(tipo, 'latin1'), dados]);
    const [tamanho, soma] = [Buffer.alloc(4), Buffer.alloc(4)];
    tamanho.writeUInt32BE(dados.length);
    soma.writeUInt32BE(crc32(corpo));
    return Buffer.concat([tamanho, corpo, soma]);
  };
  const cabeca = Buffer.alloc(13);
  cabeca.writeUInt32BE(larg, 0);
  cabeca.writeUInt32BE(alt, 4);
  cabeca[8] = 8;
  const buffer = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), bloco('IHDR', cabeca), bloco('IDAT', deflateSync(linhas)), bloco('IEND', Buffer.alloc(0))]);
  return { name: `pagina-${n}.png`, mimeType: 'image/png', buffer };
}

// ── o servidor simulado ──────────────────────────────────────────────────────────────────────────────────────────────
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const LISTA = 'GET /vencimentos';
const OPCOES = 'GET /vencimentos/opcoes';
const LER = 'POST /vencimentos/ler';
const JUNTAR = 'POST /vencimentos/leitor/juntar';
const CONTA = 'POST /vencimentos/leitor/conta';
const GUARDAR = 'POST /vencimentos/leitor/guardar';
const MANDAR = 'POST /vencimentos/leitor/mandar';
const CAIXA = 'GET /vencimentos/leitor/mandados';
const LER_O_MANDADO = 'POST /vencimentos/leitor/mandados/:id/ler';
const DESCARTAR = 'DELETE /vencimentos/leitor/mandados/:id';
const NO_PAPEL = 'POST /vencimentos/leitor/papeis/:id/';
const FICHA = 'PUT /vencimentos/leitor/papeis/:id/ficha';
const CONSUMO = 'GET /vencimentos/leitor/consumo';
const AJUSTES = 'PUT /vencimentos/leitor/ajustes';
const PREVIA = 'GET /ponto/afastamentos/previa';
const AFASTAR = 'POST /ponto/afastamentos';

/** Que leitura volta, pelo nome do arquivo. O contrato grande, o aditivo e o auto do gerente têm mais de uma. */
const LEITURA_DE = {
  'auto.pdf': 'ler · auto', 'papel.jpg': 'ler · auto', 'cortado.pdf': 'ler · auto cortado', 'papel.pdf': 'ler · auto cortado', 'luz.pdf': 'ler · luz',
  'luz-repetida.pdf': 'ler · luz repetida', 'estranho.pdf': 'ler · suspeito', 'atestado.pdf': 'ler · saúde', 'cardapio.pdf': 'ler · não é papel',
  'grande.pdf': 'ler · mais de 100 páginas', 'alvara.pdf': 'ler · alvará', 'sem-ia.pdf': 'ler · sem leitura', 'seguro.pdf': 'ler · seguro',
};
function leituraDe(S, { arquivo, paginas, confirmo, tipo, aditivoDe }) {
  if (arquivo === 'contrato.pdf') {
    if (paginas === '1-40') return R['recusa · páginas'];
    if (!paginas && confirmo !== '18') return R['ler · contrato, o preço'];
    return R[tipo === 'seguro' ? 'ler · seguro' : 'ler · contrato'];
  }
  if (arquivo === 'convencao.pdf') return R[confirmo === '62' ? 'ler · convenção' : 'ler · convenção, o preço'];
  if (arquivo === 'aditivo.pdf') return R[aditivoDe ? 'ler · aditivo' : 'ler · já guardado'];
  if (arquivo === 'auto.pdf' && S.nivel === 'gerente') return R['ler · mandado'];
  return R[LEITURA_DE[arquivo]];
}

/** A conta que o servidor devolveu para a ficha que a tela mandou: a gravada, escolhida pelo que mudou nela. */
function contaDe({ ficha, folgaDias, tipo, papelId, aditivoDe }) {
  const campo = (chave) => ficha.campos.find((c) => c.chave === chave);
  if (papelId === papel('sem ler').id) return R['ler agora'].leitura;
  if (aditivoDe) return R['ler · aditivo'].leitura;
  const lida = { aluguel: 'ler · contrato', seguro: 'ler · seguro', conta_luz: 'ler · luz', convencao: 'ler · convenção' }[tipo];
  if (lida) return R[lida].leitura;
  const quantos = campo('prazo')?.partes.quantos;
  if (quantos === 'dez') return R['recusa · conta'];
  if (!campo('orgao')) return R[campo('ciencia') && quantos ? 'conta · auto, à mão e preenchido' : 'conta · auto, à mão'];
  if (ficha.perguntas.length) return campo('ciencia') ? R['conta · auto cortado, com a ciência'] : R['ler · auto cortado'].leitura;
  if (quantos === '10') return R['conta · auto, 10 dias'];
  return folgaDias === 8 ? R['conta · auto, folga de 8 dias'] : R['ler · auto'].leitura;
}

function guardado(S, c) {
  if (c.suspeito) return R['guardar · suspeito'];
  if (c.renovaDe) return R['guardar · renovação'];
  if (c.aditivoDe) return R['guardar · aditivo'];
  if (c.mandadoId) {
    S.caixa = S.caixa.filter((m) => m.id !== c.mandadoId);
    return R['guardar · da caixa'];
  }
  return R[{ auto_infracao: 'guardar · auto', aluguel: 'guardar · contrato', conta_luz: 'guardar · luz', convencao: 'guardar · convenção' }[c.tipo]];
}

/** A prévia gravada daquele pedido. Outro pedido leva a da Carla com os números dele: só serve para provar qual resposta vale. */
function previaDe(q) {
  const pedido = { colaboradorId: q.get('colaboradorId'), primeiroDia: q.get('primeiroDia'), dias: Number(q.get('dias')) };
  const gravadas = ['afastamento · prévia', 'afastamento · passa de 15', 'afastamento · cruza'].map((n) => R[n]);
  const esta = gravadas.find((p) => Object.entries(pedido).every(([k, v]) => p[k] === v));
  return esta ?? { ...gravadas[0], ...pedido, titulo: `${pedido.dias} dias de afastamento` };
}

/** O filtro da lista, como o do servidor: a busca, o tipo e a loja valem para tudo; a contagem ignora só a situação. */
function listar(lista, q) {
  const busca = (q.get('busca') ?? '').toLowerCase();
  const naBase = lista.itens.filter(
    (i) =>
      (!q.get('categoria') || i.categoria === q.get('categoria')) &&
      (!q.get('unidadeId') || i.unidadeId === q.get('unidadeId')) &&
      (!busca || [i.nome, i.numero, i.orgao].some((t) => (t ?? '').toLowerCase().includes(busca))),
  );
  const contagens = Object.fromEntries(Object.keys(lista.contagens).map((s) => [s, s === 'todos' ? naBase.length : naBase.filter((i) => i.situacao === s).length]));
  const itens = naBase.filter((i) => !q.get('situacao') || i.situacao === q.get('situacao'));
  return { ...lista, itens, total: itens.length, contagens };
}

const servidor = (mudou = {}) => {
  const gerente = mudou.nivel === 'gerente';
  return {
    nivel: 'presidente',
    /** Cada chamada, com a consulta: "GET /vencimentos?limite=200". */
    pedidos: [],
    /** Cada envio: a rota (com `:id`), o caminho e o corpo, campo a campo. */
    envios: [],
    /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
    desconhecidos: [],
    opcoes: gerente ? R['opções · gerente'] : R['opções'],
    lista: gerente ? R['lista · gerente'] : R.lista,
    papeis: new Map(['contrato', 'aditivo', 'auto', 'luz', 'sem ler', 'suspeito', 'seguro de antes', 'convenção'].map((n) => [papel(n).id, papel(n)])),
    caixa: gerente ? [] : [...R.mandados.itens],
    ajustes: R.ajustes,
    afastamentos: R.afastamentos,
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
function segurar(S, rota) {
  let soltar;
  S.portoes[rota] = new Promise((r) => {
    soltar = r;
  });
  return soltar;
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
    if (!m) continue;
    const valor = Buffer.from(m[2] ?? m[3], 'latin1').toString('utf8');
    if (m[1] === 'fotos') (campos.fotos ??= []).push(valor);
    else campos[m[1]] = m[1] === 'ficha' ? JSON.parse(valor) : valor;
  }
  return campos;
}

/** A recusa gravada leva a situação dela; o resto é 200. */
function devolver(route, r) {
  if (!r.code) return responder(route, r);
  const { status, ...corpo } = r;
  return responder(route, { statusCode: status, ...corpo }, status);
}
const arquivoPdf = (route) => route.fulfill({ status: 200, contentType: 'application/pdf', body: Buffer.from('%PDF-1.4 exemplo') });

async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  const metodo = req.method();
  const rota = `${metodo} ${p.replace(UUID, ':id')}`;
  S.pedidos.push(`${metodo} ${p}${u.search}`);
  if (!/^\/(vencimentos|ponto\/afastamentos)(\/|$)/.test(p)) return doResto(route, metodo, p);

  const corpo = metodo === 'GET' ? null : corpoDo(req);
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

  const id = p.match(UUID)?.[0];
  switch (rota) {
    case OPCOES:
      return responder(route, S.nivel === 'gerente' ? S.opcoes : { ...S.opcoes, leitor: { ...S.opcoes.leitor, mandados: S.caixa.length } });
    case LISTA:
      return responder(route, listar(S.lista, u.searchParams));
    case 'GET /vencimentos/:id':
      if (S.papeis.has(id)) return responder(route, S.papeis.get(id));
      break;
    case 'DELETE /vencimentos/:id':
      return responder(route, { id, apagado: true });
    case 'GET /vencimentos/:id/arquivo':
    case 'GET /vencimentos/leitor/mandados/:id/arquivo':
    case JUNTAR:
      return arquivoPdf(route);
    case LER:
      return devolver(route, leituraDe(S, corpo));
    case 'POST /vencimentos':
      return responder(route, R['guardar · alvará'], 201);
    case CONTA:
      return devolver(route, contaDe(corpo));
    case GUARDAR:
      return responder(route, guardado(S, corpo));
    case MANDAR:
      return responder(route, R.mandar);
    case CAIXA:
      return responder(route, { total: S.caixa.length, itens: S.caixa });
    case LER_O_MANDADO:
      return responder(route, R['mandado · lido']);
    case DESCARTAR:
      S.caixa = S.caixa.filter((m) => m.id !== id);
      return responder(route, { ...R.descartar, id });
    case `${NO_PAPEL}ler`:
      return responder(route, R['ler agora']);
    case `${NO_PAPEL}conferi`:
      S.papeis.set(id, papel(corpo.conferi ? 'contrato, uma linha conferida' : 'contrato'));
      return responder(route, R.conferi);
    case `${NO_PAPEL}encerrar`: {
      const r = R[corpo.como === 'multa' ? 'encerrar · multa' : 'encerrar · defesa'];
      S.papeis.set(id, { ...papel('auto, defesa entregue'), encerrado: r.encerrado });
      return responder(route, r);
    }
    case `${NO_PAPEL}reabrir`:
      S.papeis.set(id, papel('auto'));
      return responder(route, R.reabrir);
    case FICHA:
      return responder(route, R['ficha gravada']);
    case CONSUMO:
      return responder(route, R.consumo);
    case 'GET /vencimentos/leitor/ajustes':
      return responder(route, S.ajustes);
    case AJUSTES:
      S.ajustes = { ...S.ajustes, ajustes: { ...S.ajustes.ajustes, ...corpo } };
      return responder(route, S.ajustes);
    case 'GET /ponto/afastamentos':
      return responder(route, S.afastamentos);
    case 'GET /ponto/afastamentos/pessoas':
      return responder(route, R['afastamento · pessoas']);
    case PREVIA:
      return responder(route, previaDe(u.searchParams));
    case AFASTAR:
      return responder(route, R['afastamento · anotado']);
  }
  S.desconhecidos.push(rota);
  return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
}
/** O resto do app, vazio. */
function doResto(route, metodo, p) {
  if (p === '/modulos/meus') return responder(route, {});
  if (p === '/ponto-oficial/situacao')
    return responder(route, {
      estado: 'nao_ligado', frase: 'A Secullum não está ligada. O presidente liga em "Ligar a Secullum".', banco: null, usuario: null, ligadoEm: null, ligadoPor: null, lojas: [],
      ultimaLeitura: { em: null, emDia: false }, naoGravadas: 0,
    });
  return responder(route, metodo === 'GET' ? [] : {});
}

const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
/** As consultas de uma leitura, em ordem: { limite: '200' }, { situacao: 'vencido', limite: '200' }… */
const consultas = (S, rota) => S.pedidos.filter((x) => x === rota || x.startsWith(`${rota}?`)).map((x) => Object.fromEntries(new URLSearchParams(x.slice(rota.length))));
/** A ficha lida, com um campo mudado pela pessoa: o que a tela tem de mandar. */
const comPartes = (ficha, chave, partes) => ({ ...ficha, campos: ficha.campos.map((c) => (c.chave === chave ? { ...c, partes } : c)) });

const campo = (g, chave) => g.locator(`#campo-${chave}`);
const datasQueSaem = (g) => g.getByRole('region', { name: 'As datas que saem daqui', exact: true });

export default async function roteiroLeitorDeDocumentos({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  /** Os trechos na tela, até o prazo. */
  const mostra = async (loc, trechos, rotulo, prazo) => {
    const r = await chega(loc, trechos, prazo);
    ok(r.ok, `${rotulo}${r.ok ? '' : ` (falta: ${umaLinha(r.faltam.join(' | '), 300)})`}`);
  };
  /** O corpo de um envio, campo a campo. */
  const foi = (veio, esperado, rotulo) => ok(igual(veio, esperado), `${rotulo}${igual(veio, esperado) ? '' : ` (foi: ${umaLinha(JSON.stringify(veio), 420)})`}`);

  // ── o servidor simulado é fiel ao gravado ──
  for (const [de, lista] of [['do presidente', R.lista], ['do gerente', R['lista · gerente']]]) foi(listar(lista, new URLSearchParams()), lista, `a lista ${de}, sem filtro, conta como a gravada`);

  async function abrir(w, { S = servidor(), token = S.nivel === 'gerente' ? GERENTE : PRESIDENTE, caminho = '/vencimentos', espera = '#venc-titulo' } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx, S.nivel === 'gerente' ? CENTRO.id : 'todas');
    await relogioEm(ctx, AGORA);
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    // Um erro aqui dentro deixaria a tela esperando para sempre: ele aparece no fim da parte.
    await page.route('**/api/v1/**', (route) =>
      atender(route, S).catch((e) => {
        if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 120));
      }),
    );
    await page.goto(base + caminho);
    await page.locator(espera).first().waitFor({ state: 'visible', timeout: 20000 });
    return { ctx, page, erros, S, main: page.locator('main') };
  }
  const emPessoas = (w, mais = {}) => abrir(w, { caminho: '/pessoas', espera: 'main h2:has-text("Afastamentos")', ...mais });
  /** O fim de cada parte: nenhum erro na página e nada pedido fora do que o servidor tem. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 300)})` : ''}`);
    await page.close();
    await ctx.close();
  }

  /** Escolhe os arquivos pelo botão da tela, como a pessoa faz. */
  async function escolher(page, alvo, arquivos) {
    const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 8000 }), alvo.click()]);
    await fc.setFiles(arquivos);
  }
  const titulo = (g, nome) => g.getByRole('heading', { name: nome, exact: true });
  /** "Guardar um papel", com a loja escolhida. O gerente só tem a dele. */
  async function guardarUm(page) {
    await botao(page, 'Guardar um papel').click();
    const g = painel(page, 'Guardar um papel');
    await titulo(g, 'A foto ou o PDF').waitFor({ state: 'visible', timeout: 8000 });
    const lojas = g.getByLabel('Loja', { exact: true });
    if (await lojas.count()) await lojas.selectOption(CENTRO.id);
    return g;
  }
  /** …e com o PDF: a leitura começa sozinha. */
  async function lerUm(page, arquivo) {
    const g = await guardarUm(page);
    await escolher(page, botao(g, 'Escolher arquivo'), [pdf(arquivo)]);
    return g;
  }
  /** Abre um papel da lista. `n`: há dois autos com o mesmo nome (o segundo é o suspeito). */
  async function abrirPapel(page, p, n = 0) {
    await botao(page, `Abrir: ${p.nome} · ${p.loja}`).nth(n).click();
    const g = painel(page, p.nome);
    await titulo(g, 'O que aconteceu').waitFor({ state: 'visible', timeout: 8000 });
    return g;
  }
  /** Sai da conferência dizendo que sim. */
  async function sairSemGuardar(page, g, pelo = 'Descartar') {
    await botao(g, pelo).click();
    await botao(alerta(page, 'Sair sem guardar?'), 'Sair sem guardar').click();
    return sumiu(g);
  }

  // ── em cada largura, cada peça aberta ──
  for (const w of larguras) {
    const t = await abrir(w);
    const { page, S, main } = t;
    const tirar = async (nome, altura, naPagina = page) => {
      if (!LARGURAS_DA_FOTO.includes(w)) return;
      if (altura) await naPagina.setViewportSize({ width: w, height: altura });
      await naPagina.screenshot({ path: foto(`${nome}-${w}.png`) });
      if (altura) await naPagina.setViewportSize({ width: w, height: alturaDe(w) });
    };

    // a lista, com o que a gerência mandou e o consumo
    await mostra(
      main,
      [
        '10 papéis', 'A gerência mandou 2 papéis para você', 'Enquanto não estiver guardado, o Regem não conta o prazo.', 'Ainda sem ler', 'Último dia da defesa', '05/01/2027', 'Suspeito',
        '2 cláusulas para o advogado', '1 aditivo', 'O consumo da loja, mês a mês', 'Luz · Loja Centro, por dia de leitura', 'Acima do normal', R.consumo.series[0].frase,
      ],
      `${w}: a lista com a próxima data, a caixa e o consumo`,
    );
    let [cartoes, tabela] = [0, 0];
    const umaForma = await ate(async () => {
      cartoes = await main.locator('ul[aria-label="Papéis e prazos"]').count();
      tabela = await main.locator('table caption', { hasText: 'Papéis e prazos' }).count();
      return w < 1280 ? cartoes === 1 && !tabela : cartoes + tabela === 1;
    }, 3000);
    ok(umaForma, `${w}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
    await conferir(page, `${w}: a lista`, page.locator('#venc-titulo'), 'main');
    await tirar('lista', w < 700 ? 5200 : 2600);

    // a caixa do presidente
    await botao(page, 'Ver os papéis').click();
    let g = painel(page, 'Papéis que a gerência mandou');
    await mostra(g, ['O Regem só conta o prazo depois que você conferir e guardar.', 'Auto de infração · Loja Centro', 'Mandado por Rui Gerente', 'pela tela', 'apolice.pdf'], `${w}: a caixa`);
    await conferir(page, `${w}: a caixa`, botao(g, 'Conferir e guardar: Seguro'));
    await tirar('caixa');
    await botao(g, 'Descartar: Seguro').click();
    let d = alerta(page, 'Descartar este papel?');
    await conferir(page, `${w}: descartar da caixa`, d);
    await esc(page, d, g, `${w}: descartar da caixa`);
    await esc(page, g, null, `${w}: a caixa`);

    // as fotos das páginas, lendo e o papel cortado
    await botao(page, 'Guardar um papel').click();
    g = painel(page, 'Guardar um papel');
    await mostra(g, ['De que loja é?', 'Escolha a loja primeiro.', 'Não tenho o papel aqui: quero só anotar a data'], `${w}: guardar um papel começa pela loja`);
    await conferir(page, `${w}: guardar um papel`, g);
    await g.getByLabel('Loja', { exact: true }).selectOption(CENTRO.id);
    await escolher(page, botao(g, 'Escolher arquivo'), [imagem(1), imagem(2)]);
    await conferir(page, `${w}: as fotos das páginas`, g.getByAltText('Foto da página 2', { exact: true }));
    await tirar('fotos');
    const soltar = segurar(S, LER);
    await botao(g, 'Ler o papel').click();
    await mostra(g, ['Lendo o papel…', 'leio duas vezes a data que decide o prazo', 'Nada é guardado antes de você conferir.'], `${w}: lendo, com o que está acontecendo`);
    await conferir(page, `${w}: lendo`, g.getByText('Lendo o papel…', { exact: true }));
    soltar();
    await mostra(g, ['Auto de infração · Loja Centro', 'Não consegui ler tudo na página 2', 'As leituras não batem', 'Não deu para ler', 'Falta a data que decide o prazo'], `${w}: o papel cortado diz o que faltou`);
    await botao(g, 'Não é este papel?').click();
    await g.locator('summary', { hasText: 'Nome, quem cuida e observação' }).click();
    await conferir(page, `${w}: o papel cortado, com tudo aberto`, g.getByLabel('Observação', { exact: true }));
    await tirar('cortado', w < 700 ? 6000 : 2600);
    await botao(g, 'É 21/12/2026').click();
    await mostra(datasQueSaem(g), ['Último dia da defesa', '05/01/2027'], `${w}: escolhida a leitura, a conta sai`);
    await botao(g, 'Descartar').click();
    d = alerta(page, 'Sair sem guardar?');
    await conferir(page, `${w}: sair sem guardar`, d);
    await esc(page, d, g, `${w}: sair sem guardar`);
    ok(await sairSemGuardar(page, g), `${w}: descartar fecha a gaveta`);

    // o contrato grande: o preço, a página que não existe e a conferência com o papel ao lado
    g = await lerUm(page, 'contrato.pdf');
    await mostra(g, ['Este PDF tem 18 páginas', R['ler · contrato, o preço'].frase], `${w}: o preço antes de ler`);
    await botao(g, 'Escolher as páginas').click();
    await g.getByLabel('Que páginas eu leio?', { exact: true }).fill('1-40');
    await botao(g, 'Ler só estas').click();
    await mostra(g, [R['recusa · páginas'].message], `${w}: a página que não existe é dita no campo`);
    await conferir(page, `${w}: o preço, com as páginas erradas`, g.getByLabel('Que páginas eu leio?', { exact: true }));
    await tirar('preco');
    await botao(g, 'Ler as 18 páginas').click();
    await mostra(
      g,
      ['Contrato do aluguel · Loja Centro', 'Lido: PDF, 18 páginas', 'só você e o C&O abrem', 'A janela da renovação abre', '30/06/2027', '30/11/2027', 'Duas garantias no mesmo contrato', 'Para o advogado', 'Ao guardar', 'O primeiro aviso sai 18 meses antes do fim'],
      `${w}: o contrato lido, com as datas e o que conferir`,
    );
    await botao(g, 'Ver no papel: Garantias').click();
    await mostra(g.locator('mark'), ['Garantem este contrato a fiança e a caução de 3 aluguéis.'], `${w}: "Ver no papel" marca o trecho`);
    await botao(g, 'Mudar: Renovação').click();
    await conferir(page, `${w}: o contrato, com um campo aberto`, campo(g, 'renova').getByLabel('O que diz', { exact: true }));
    await tirar('contrato', w < 700 ? 6000 : 2400);
    await botao(g, 'Texto para o advogado').click();
    d = painel(page, 'Texto para o advogado');
    await conferir(page, `${w}: o texto para o advogado`, d.getByLabel('A mensagem', { exact: true }));
    await tirar('texto');
    await esc(page, d, g, `${w}: o texto para o advogado`);
    await botao(g, 'Guardar').click();
    await mostra(g, ['Guardado em Vencimentos: Contrato do aluguel', 'Se ninguém resolver, o aviso sai em 30/11/2027.', 'Último dia seguro'], `${w}: guardado, com a data do aviso`);
    await conferir(page, `${w}: guardado`, botao(g, 'Ver o papel'));

    // a gaveta do contrato, apagar e o aditivo
    await botao(g, 'Ver o papel').click();
    g = painel(page, papel('contrato').nome);
    await mostra(g, ['2 cláusulas para o advogado ver', 'As datas', 'O que o papel diz', 'Mudou para', 'R$ 9.200,00', 'Aditivos', 'Só presidente e C&O', 'Guardou o papel com o arquivo.'], `${w}: a gaveta do contrato, com o que o aditivo mudou`);
    await conferir(page, `${w}: a gaveta do contrato`, g);
    await tirar('gaveta-do-contrato', w < 700 ? 5200 : 3600);
    await botao(g, 'Apagar').click();
    d = alerta(page, 'Apagar este papel?');
    await mostra(d, ['Os aditivos dele continuam guardados'], `${w}: apagar diz o que fica`);
    await conferir(page, `${w}: apagar`, d);
    await esc(page, d, g, `${w}: apagar`);
    await botao(g, 'Guardar um aditivo').click();
    g = painel(page, `Guardar um aditivo: ${papel('contrato').nome}`);
    await escolher(page, botao(g, 'Escolher arquivo'), [pdf('aditivo.pdf')]);
    await mostra(g, ['30/06/2029', 'R$ 9.200,00'], `${w}: o aditivo lido`);
    await conferir(page, `${w}: o aditivo`, datasQueSaem(g));
    ok(await sairSemGuardar(page, g), `${w}: sair do aditivo`);

    // a convenção: cada item com a cláusula e a página, e o que ela diz da Escala à parte, só para ler
    g = await lerUm(page, 'convencao.pdf');
    await botao(g, 'Ler as 62 páginas').click();
    await mostra(
      g,
      [
        'Convenção coletiva · Loja Centro', 'Lido: PDF, 62 páginas', 'Piso do garçom', 'Cláusula 3ª, página 2', 'Folga no domingo', 'Cláusula 17ª, página 19', 'Procurar os valores novos', '30/01/2027',
        'O Regem não muda salário nem a Escala: só mostra a cláusula.',
      ],
      `${w}: a convenção lida, com a cláusula de cada item`,
    );
    await conferir(page, `${w}: a convenção lida`, datasQueSaem(g));
    await tirar('convencao', w < 700 ? 6000 : 2600);
    await botao(g, 'Guardar').click();
    await botao(g, 'Ver o papel').click();
    g = painel(page, papel('convenção').nome);
    await mostra(
      g,
      ['O que o papel diz', 'O que muda na Escala', 'Só para ler: a Escala não muda sozinha.', 'A folga cai num domingo pelo menos uma vez a cada três semanas', 'O intervalo pode ser de 30 minutos, com acordo escrito'],
      `${w}: a gaveta da convenção, com a Escala à parte`,
    );
    await conferir(page, `${w}: a gaveta da convenção`, botao(g, 'Folga no domingo: abrir na cláusula 17ª, página 19'));
    await tirar('gaveta-da-convencao', w < 700 ? 5200 : 3000);
    await esc(page, g, null, `${w}: a gaveta da convenção`);

    // o auto e os dois jeitos de resolver
    g = await abrirPapel(page, papel('auto'));
    await mostra(g, ['Está chegando', 'Último dia da defesa: 05/01/2027', '15 dias corridos depois de 21/12/2026', 'O papel não diz se os dias são úteis'], `${w}: a gaveta do auto`);
    await conferir(page, `${w}: a gaveta do auto`, g);
    await tirar('auto', w < 700 ? 3600 : 2400);
    await botao(g, 'Já entreguei a defesa').click();
    d = painel(page, 'Já entreguei a defesa');
    await conferir(page, `${w}: já entreguei a defesa`, d.getByLabel('Número do protocolo', { exact: true }));
    await tirar('defesa');
    await esc(page, d, g, `${w}: já entreguei a defesa`);
    await botao(g, 'Já paguei a multa').click();
    d = painel(page, 'Já paguei a multa');
    await d.getByLabel('Em que dia foi paga', { exact: true }).fill('2026-12-22');
    await conferir(page, `${w}: já paguei a multa`, d);
    await botao(d, 'Anotar').click();
    await mostra(g, ['Multa paga em 22/12', 'Os avisos deste papel pararam. Anotado por Dona Exemplo em 23/12/2026.'], `${w}: o auto resolvido`);
    await semAvisos(page);
    await conferir(page, `${w}: o auto resolvido`, botao(g, 'Desfazer'));
    await esc(page, g, null, `${w}: a gaveta do auto`);

    // onde a leitura para: o papel estranho, o de saúde e o que já está aqui
    for (const [arquivo, trechos, nome] of [
      ['estranho.pdf', ['Não pague por este papel ainda', ...R['ler · suspeito'].linhas], 'Guardar como suspeito'],
      ['atestado.pdf', ['Este papel parece ser um exame ou atestado', 'a leitura parou aí e a foto não foi guardada'], 'Anotar o vencimento de um exame'],
      ['aditivo.pdf', [R['ler · já guardado'].frase], 'É um aditivo dele'],
    ]) {
      g = await lerUm(page, arquivo);
      await mostra(g, trechos, `${w}: ${arquivo}`);
      await conferir(page, `${w}: ${arquivo}`, botao(g, nome));
      await tirar(arquivo.replace('.pdf', ''));
      await esc(page, g, null, `${w}: ${arquivo}`);
    }

    // a conta do mês que já tem outra
    g = await lerUm(page, 'luz-repetida.pdf');
    await botao(g, 'Guardar').click();
    d = alerta(page, 'Esta conta já está no histórico');
    await mostra(d, [R['recusa · conta do mês'].message], `${w}: a segunda conta do mês pergunta`);
    await conferir(page, `${w}: a segunda conta do mês`, d);
    await botao(d, 'Manter a que está').click();
    await mostra(g, ['O valor do papel', 'R$ 5.284,30', 'vence em 05/01/2027', 'O pagamento fica em Financeiro › Contas a pagar.', 'Aqui nada foi pago nem lançado.'], `${w}: a conta guardada, sem lançar nada`);
    await conferir(page, `${w}: a conta guardada`, g.getByRole('link', { name: 'Abrir Contas a pagar', exact: true }));
    await tirar('conta-guardada');
    await esc(page, g, null, `${w}: a conta guardada`);

    // o papel de antes: o preço dele e "Ler agora"
    g = await abrirPapel(page, papel('sem ler'));
    await mostra(g, ['Este papel ainda não tem ficha', 'cerca de 40 centavos'], `${w}: o papel sem ficha diz quanto custa ler`);
    await conferir(page, `${w}: o papel sem ficha`, botao(g, 'Ler agora'));
    await botao(g, 'Ler agora').click();
    g = painel(page, `Ler o papel: ${papel('sem ler').nome}`);
    await mostra(g, ['Controle Exemplo Ltda.', '10/12/2026', 'Próxima limpeza', '10/03/2027'], `${w}: o papel de antes lido`);
    await conferir(page, `${w}: o papel de antes`, datasQueSaem(g));
    ok(await sairSemGuardar(page, g, 'Cancelar'), `${w}: sair do papel de antes`);
    await semAvisos(page);

    // os ajustes, com a barra do que falta salvar
    await botao(page, 'Ajustes').click();
    await mostra(main, ['12 ajustes em 4 grupos', 'A leitura', 'Os avisos', 'Quem manda e quem abre', 'O que nunca entra', 'Até 100 páginas e 10 MB'], `${w}: os ajustes`);
    await page.locator('#leitor-ajustes-avisoSeguroDias').selectOption('30');
    await conferir(page, `${w}: os ajustes, com a barra`, botao(page, 'Salvar alterações'), 'main');
    await tirar('ajustes', w < 700 ? 3400 : 2000);
    await botao(page, 'Salvar alterações').click();
    d = painel(page, 'Salvar as alterações?');
    await mostra(d, ['Renovação do seguro: 30 e 15 dias antes'], `${w}: salvar mostra o que muda`);
    await conferir(page, `${w}: salvar os ajustes`, d);
    await esc(page, d, null, `${w}: salvar os ajustes`);
    await botao(page, 'Voltar aos papéis').click();
    d = alerta(page, 'Sair sem salvar?');
    await conferir(page, `${w}: sair sem salvar`, d);
    await botao(d, 'Sair sem salvar').click();
    ok(await focoEm(page, 'venc-titulo'), `${w}: de volta aos papéis, o teclado começa do título`);
    await fim(t, `${w}: o presidente`);

    // o gerente: a lista dele e o papel que vai direto ao presidente
    const tg = await abrir(w, { S: servidor({ nivel: 'gerente' }) });
    await mostra(tg.main, ['5 papéis', 'Contrato, seguro, auto de infração e convenção ficam com o presidente e o C&O.'], `${w}: a lista do gerente`);
    await conferir(tg.page, `${w}: a lista do gerente`, tg.page.locator('#venc-titulo'), 'main');
    g = await lerUm(tg.page, 'auto.pdf');
    await mostra(g, [R['ler · mandado'].frase], `${w}: o gerente vê só "mandado"`);
    await conferir(tg.page, `${w}: mandado ao presidente`, botao(g, 'Guardar outro'));
    await tirar('mandado', 0, tg.page);
    await esc(tg.page, g, null, `${w}: mandado ao presidente`);
    await fim(tg, `${w}: o gerente`);

    // Pessoas: quem está fora e anotar um afastamento
    const tp = await emPessoas(w);
    const cartao = tp.page.getByRole('region', { name: 'Afastamentos', exact: true });
    await mostra(cartao, ['Carla Exemplo', 'Fora agora', 'Volta 25/12/2026', 'Bruno Exemplo', 'Ainda vai', 'O papel e o motivo não entram.'], `${w}: quem está fora e quem ainda vai`);
    await cartao.locator('summary', { hasText: 'Já voltaram nos últimos 60 dias (1)' }).click();
    await conferir(tp.page, `${w}: os afastamentos`, cartao.getByText('Já voltou', { exact: true }), 'main [role="region"]');
    await tirar('afastamentos', w < 700 ? 1800 : 0, tp.page);
    await botao(cartao, 'Anotar um afastamento').click();
    g = painel(tp.page, 'Anotar um afastamento');
    const passa = R['afastamento · passa de 15'];
    await g.getByLabel('Quem', { exact: true }).selectOption(BRUNO.id);
    await g.getByLabel('Primeiro dia', { exact: true }).fill(passa.primeiroDia);
    await g.getByLabel('Quantos dias', { exact: true }).fill(String(passa.dias));
    await mostra(g, [passa.titulo, passa.texto, passa.ponto.texto, 'Não escreva o motivo nem a doença. Não mande a foto do papel.'], `${w}: a prévia que passa de 15 dias`);
    await conferir(tp.page, `${w}: anotar um afastamento`, g);
    await tirar('afastamento', 0, tp.page);
    await botao(g, 'Anotar').click();
    d = alerta(tp.page, `Anotar ${passa.dias} dias de ${passa.nome}?`);
    await mostra(d, ['depois de anotar, não dá para desfazer pela tela'], `${w}: a confirmação diz que não se desfaz`);
    await conferir(tp.page, `${w}: confirmar o afastamento`, d);
    await esc(tp.page, d, g, `${w}: confirmar o afastamento`);
    const cruza = R['afastamento · cruza'];
    await g.getByLabel('Primeiro dia', { exact: true }).fill(cruza.primeiroDia);
    await g.getByLabel('Quantos dias', { exact: true }).fill(String(cruza.dias));
    await mostra(g, ['Já tem um afastamento nesses dias', cruza.motivo], `${w}: o que cruza com outro diz a partir de quando`);
    await conferir(tp.page, `${w}: o que cruza com outro`, g);
    await esc(tp.page, g, null, `${w}: anotar um afastamento`);
    await fim(tp, `${w}: Pessoas`);
  }

  // ── daqui em diante, numa largura: o que vai em cada envio e o que a tela faz com cada resposta ──
  const LARGA = 1280;
  const AUTO = R['ler · auto'];

  // os filtros vão ao servidor, e a contagem de cada situação volta dele
  {
    const t = await abrir(LARGA);
    const { page, S, main } = t;
    const situacao = (rotulo) => main.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: new RegExp(`^${rotulo}`) });
    const pediu = async (q, rotulo) => {
      const certo = await ate(() => igual(consultas(S, LISTA).at(-1), { ...q, limite: '200' }), 3000);
      ok(certo, `${rotulo}${certo ? '' : ` (foi: ${JSON.stringify(consultas(S, LISTA).at(-1))})`}`);
    };
    await situacao('Para conferir').click();
    await pediu({ situacao: 'para_conferir' }, 'a situação vai ao servidor');
    await mostra(main, ['2 papéis'], 'e a contagem do alto acompanha');
    await page.locator('#venc-loja').selectOption(NORTE.id);
    await pediu({ situacao: 'para_conferir', unidadeId: NORTE.id }, 'a loja vai junto com a situação');
    await mostra(main, ['Nenhum papel nesta situação', 'Mude a situação, a busca ou o tipo.'], 'nenhum papel no filtro é dito, e não parece vazio de tudo');
    ok(await sumiu(titulo(page, 'O consumo da loja, mês a mês')), 'a loja sem conta de consumo não mostra a parte do consumo');
    await botao(main, 'Limpar os filtros').click();
    await pediu({}, '"Limpar os filtros" tira todos');
    await page.locator('#venc-tipo').selectOption(papel('contrato').categoria);
    await pediu({ categoria: papel('contrato').categoria }, 'o tipo vai ao servidor');
    await page.locator('#venc-tipo').selectOption('');
    await pediu({}, 'e volta a todos os tipos');
    const antes = consultas(S, LISTA).length;
    await page.locator('#venc-busca').pressSequentially('monte azul', { delay: 25 });
    await pediu({ busca: 'monte azul' }, 'a busca vai ao servidor');
    await dormir(500);
    ok(consultas(S, LISTA).length === antes + 1, `…uma vez, quando a pessoa para de digitar (${consultas(S, LISTA).length - antes})`);
    await mostra(main, ['1 papel', 'Contrato do aluguel'], 'e acha pelo nome do dono do imóvel');
    await fim(t, 'os filtros');
  }

  // o auto: a conta a cada mudança, a última que vale, a recusa no campo e o que o "Guardar" leva
  {
    const t = await abrir(LARGA);
    const { page, S } = t;
    const doAuto = { unidadeId: CENTRO.id, tipo: 'auto_infracao', sha256: AUTO.arquivo.sha256 };
    const g = await lerUm(page, 'auto.pdf');
    const [datas, prazo] = [datasQueSaem(g), campo(g, 'prazo')];
    const quantos = prazo.getByLabel('Quantos dias', { exact: true });
    await mostra(g, ['Lido: PDF, 2 páginas', 'Lido 2 vezes, igual', 'Com o desconto, a multa fica em R$ 3.360,00'], 'o auto lido');
    await mostra(datas, ['05/01/2027', '31/12/2026', '15 dias corridos depois de 21/12/2026'], 'com a conta da data à mostra');
    foi(envios(S, LER), [{ unidadeId: CENTRO.id, arquivo: 'auto.pdf' }], 'a leitura leva a loja e o arquivo, uma vez');
    await botao(g, 'Ver no papel: Prazo da defesa').click();
    await mostra(g.locator('mark'), [AUTO.leitura.ficha.campos.find((c) => c.chave === 'prazo').trecho], '"Ver no papel" marca o trecho do prazo');
    ok((await botao(g, 'Ver no papel: Prazo da defesa').getAttribute('aria-pressed')) === 'true', 'e o botão diz que está marcado');
    await botao(g, 'Mudar: Prazo da defesa').click();
    await dormir(700);
    ok(!envios(S, CONTA).length, 'abrir um campo não pede conta nenhuma');

    const dez = { quantos: '10', unidade: 'dias', ate: null };
    await quantos.fill('10');
    await mostra(datas, ['31/12/2026', '26/12/2026'], 'com 10 dias, o servidor refaz a conta');
    foi(envios(S, CONTA), [{ ...doAuto, ficha: comPartes(AUTO.leitura.ficha, 'prazo', dez) }], 'a conta leva a ficha como veio, só com o que mudou');

    const soltar = segurar(S, CONTA);
    await quantos.fill('12');
    ok(await ate(() => envios(S, CONTA).length === 2), 'a conta dos 12 dias saiu, e ainda não voltou');
    await quantos.fill('10');
    ok(await ate(() => envios(S, CONTA).length === 3), 'a dos 10 dias não espera por ela');
    await mostra(g, ['Nada é guardado antes de você conferir.'], 'e volta primeiro');
    soltar();
    await dormir(500);
    const texto = await chega(datas, ['31/12/2026', '26/12/2026'], 500);
    ok(texto.ok && !texto.t.includes('05/01/2027'), `a resposta atrasada não entra por cima da última (${umaLinha(texto.t, 120)})`);

    await quantos.fill('dez');
    await mostra(prazo, [R['recusa · conta'].message], 'o que o servidor não entende é dito no campo');
    await mostra(g, ['Confira o campo marcado.'], 'e no rodapé');
    ok(await botao(g, 'Guardar').isDisabled(), 'e não dá para guardar assim');
    await botao(prazo, 'Voltar ao que eu li').click();
    await mostra(datas, ['05/01/2027', '31/12/2026'], '"Voltar ao que eu li" refaz a conta do papel');

    S.falhas[CONTA] = 1;
    await g.getByLabel('Quantos dias antes é seguro', { exact: true }).fill('8');
    await mostra(g, ['Não deu para refazer a conta agora', 'Falta refazer a conta.'], 'a conta que falhou é dita');
    ok(await botao(g, 'Guardar').isDisabled(), 'e a data velha não é guardada com a folga nova');
    await botao(g, 'Tentar de novo').click();
    await mostra(datas, ['28/12/2026', '8 dias antes'], '"Tentar de novo" traz o dia seguro novo');
    foi(envios(S, CONTA).at(-1), { ...doAuto, ficha: AUTO.leitura.ficha, folgaDias: 8 }, 'a folga vai como número');

    const quem = R['opções'].pessoas.find((p) => p.nome.startsWith('Ana'));
    await g.locator('summary', { hasText: 'Nome, quem cuida e observação' }).click();
    await g.getByLabel('Nome do papel', { exact: true }).fill('Auto da cozinha');
    await g.getByLabel('Quem cuida', { exact: true }).selectOption(quem.id);
    await g.getByLabel('Observação', { exact: true }).fill('Falar com o advogado');
    ok(!(await g.getByLabel('Quem abre o arquivo', { exact: true }).count()), 'o papel reservado não pergunta quem abre');
    const [listas, opcoes] = [consultas(S, LISTA).length, consultas(S, OPCOES).length];
    await botao(g, 'Guardar').click();
    await mostra(g, ['Guardado em Vencimentos: Auto de infração', 'Se ninguém resolver, o aviso sai em 31/12/2026.'], 'guardado, com o dia do aviso');
    foi(
      envios(S, GUARDAR),
      [{ unidadeId: CENTRO.id, tipo: 'auto_infracao', nome: 'Auto da cozinha', quemCuidaId: quem.id, observacao: 'Falar com o advogado', folgaDias: '8', ficha: AUTO.leitura.ficha, arquivo: 'auto.pdf' }],
      'o "Guardar" leva a ficha conferida, o que a pessoa disse e o arquivo, sem data à parte',
    );
    ok(await ate(() => consultas(S, LISTA).length > listas && consultas(S, OPCOES).length > opcoes), 'a lista e a caixa por baixo leem de novo');
    await botao(g, 'Guardar outro').click();
    await titulo(g, 'A foto ou o PDF').waitFor({ state: 'visible' });
    ok((await g.getByLabel('Loja', { exact: true }).inputValue()) === CENTRO.id && !(await botao(g, 'Ler o papel').count()), '"Guardar outro" volta às fotos, com a loja e sem o papel de antes');
    await fim(t, 'o auto');
  }

  // as fotos: uma vai como está; duas, o servidor junta uma vez só; a página ruim sai de novo sem perder o que já foi respondido
  {
    const t = await abrir(LARGA);
    const { page, S } = t;
    let g = await guardarUm(page);
    await escolher(page, botao(g, 'Tirar foto'), [imagem(1)]);
    await g.getByAltText('Foto da página 1', { exact: true }).waitFor({ state: 'visible' });
    await escolher(page, botao(g, 'Escolher arquivo'), [pdf('auto.pdf')]);
    ok(await avisou(page, 'Mande o PDF sozinho, sem as fotos.'), 'PDF no meio das fotos é recusado');
    await escolher(page, botao(g, 'Escolher arquivo'), [{ name: 'notas.txt', mimeType: 'text/plain', buffer: Buffer.from('notas') }]);
    ok(await avisou(page, 'Escolha uma foto (JPG, PNG, WebP) ou um PDF.'), 'e o que não é foto nem PDF também');
    ok(!S.envios.length, 'nada disso foi ao servidor');
    await semAvisos(page);
    await botao(g, 'Ler o papel').click();
    await mostra(g, ['Auto de infração · Loja Centro'], 'uma foto lida');
    foi(S.envios.map((e) => [e.rota, e.corpo.arquivo]), [[LER, 'papel.jpg']], 'uma foto só vai direto, sem juntar');
    await sairSemGuardar(page, g);
    await semAvisos(page);

    g = await guardarUm(page);
    await escolher(page, botao(g, 'Escolher arquivo'), [imagem(1), imagem(2)]);
    await botao(g, 'Ler o papel').click();
    const perguntas = R['ler · auto cortado'].leitura.ficha.perguntas.map((p) => p.rotulo);
    await mostra(g, [`Faltou: ${perguntas.join(', ')}.`, 'ou tire a foto de novo'], 'duas fotos lidas, com o que faltou');
    foi(envios(S, JUNTAR), [{ fotos: ['papel.jpg', 'papel.jpg'] }], 'as duas vão juntas ao servidor, uma vez');
    foi(envios(S, LER).at(-1), { unidadeId: CENTRO.id, arquivo: 'papel.pdf' }, 'e o que se lê é o PDF delas');
    await botao(g, 'É 21/12/2026').click();
    await mostra(datasQueSaem(g), ['05/01/2027'], 'uma das duas leituras serve');
    await escolher(page, botao(g, 'Tirar de novo a página 2').first(), [imagem(3)]);
    ok(await ate(() => envios(S, LER).length === 3), 'tirar de novo a página lê o papel outra vez');
    foi(envios(S, LER).at(-1), { unidadeId: CENTRO.id, tipo: 'auto_infracao', arquivo: 'papel.pdf' }, 'como o mesmo papel, sem adivinhar o tipo de novo');
    await mostra(datasQueSaem(g), ['05/01/2027'], 'e o que já estava respondido continua');
    await botao(g, 'Guardar assim mesmo').click();
    await mostra(g, [`Ficou como pergunta em aberto: ${perguntas.slice(1).join(', ')}.`], 'o que ficou sem resposta é dito ao guardar');
    const [foiGuardado] = envios(S, GUARDAR);
    ok(foiGuardado.arquivo === 'papel.pdf' && envios(S, JUNTAR).length === 2, 'guardar leva o mesmo arquivo que foi lido, sem juntar de novo');
    ok(foiGuardado.ficha.perguntas.length === 2 && foiGuardado.ficha.campos.some((c) => c.chave === 'ciencia'), 'e a pergunta respondida vira campo');
    await fim(t, 'as fotos');
  }

  // o papel grande: nada é pago sem o toque, e o que a pessoa disse vai junto
  {
    const t = await abrir(LARGA);
    const { page, S } = t;
    const grande = { unidadeId: CENTRO.id, arquivo: 'contrato.pdf' };
    let g = await lerUm(page, 'contrato.pdf');
    await botao(g, 'Escolher as páginas').click();
    await g.getByLabel('Que páginas eu leio?', { exact: true }).fill('1-9');
    await botao(g, 'Ler só estas').click();
    await mostra(g, ['Contrato do aluguel · Loja Centro'], 'até 10 páginas, lê direto');
    foi(envios(S, LER), [grande, { ...grande, paginas: '1-9' }], 'as páginas escolhidas vão sem confirmar preço nenhum');
    await botao(g, 'Não é este papel?').click();
    await g.getByLabel('Que papel é este?', { exact: true }).selectOption('seguro');
    await botao(g, 'Ler de novo como este papel').click();
    await botao(g, 'Ler as 18 páginas').click();
    await mostra(g, [`${tipoNome('seguro')} · Loja Centro`, 'Seguradora Exemplo S.A.'], 'o papel que a pessoa disse que é');
    foi(envios(S, LER).slice(2), [{ ...grande, tipo: 'seguro' }, { ...grande, tipo: 'seguro', confirmo: '18' }], 'o tipo dito passa pelo preço e chega à leitura');
    await sairSemGuardar(page, g);
    await semAvisos(page);

    g = await lerUm(page, 'contrato.pdf');
    await botao(g, 'Guardar sem ler').click();
    await mostra(g, ['Guardado sem ler, o papel fica como "Ainda sem ler".', 'Escolha que papel é.'], '"Guardar sem ler" vai aos campos de sempre');
    await botao(g, 'Voltar').click();
    await mostra(g, ['A foto ou o PDF', 'contrato.pdf'], 'e "Voltar" ainda tem o papel');
    ok(envios(S, LER).length === 5, 'nada foi lido no caminho');
    await esc(page, g, null, 'o papel grande');

    g = await lerUm(page, 'grande.pdf');
    await mostra(g, [R['ler · mais de 100 páginas'].frase, 'Que páginas eu leio?'], 'acima de 100 páginas, a pessoa escolhe quais');
    ok(!(await g.getByRole('button', { name: /^Ler as/ }).count()), 'sem o botão de ler tudo');
    await fim(t, 'o papel grande');
  }

  // o mesmo arquivo: o aditivo entra dentro do contrato
  {
    const t = await abrir(LARGA);
    const { page, S } = t;
    const contrato = papel('contrato');
    let g = await lerUm(page, 'aditivo.pdf');
    await botao(g, 'É um aditivo dele').click();
    g = painel(page, `Guardar um aditivo: ${contrato.nome}`);
    await mostra(g, ['30/06/2029'], 'o aditivo lido, com a data nova');
    foi(envios(S, LER).at(-1), { unidadeId: CENTRO.id, aditivoDe: contrato.id, arquivo: 'aditivo.pdf' }, 'o aditivo diz de que papel é');
    await botao(g, 'Guardar').click();
    await mostra(g, [`Aditivo guardado dentro de "${contrato.nome}"`], 'guardado dentro do contrato');
    foi(envios(S, GUARDAR), [{ unidadeId: CENTRO.id, aditivoDe: contrato.id, ficha: R['ler · aditivo'].leitura.ficha, arquivo: 'aditivo.pdf' }], 'com a ficha dele e de quem é');
    await botao(g, 'Ver o papel').click();
    g = painel(page, papel('aditivo').nome);
    await mostra(g, ['Aditivo de', contrato.nome], 'a gaveta do aditivo diz de que contrato é');
    ok(!(await botao(g, 'Já renovei').count()), 'e o que se renova é o contrato, não ele');
    await botao(g, contrato.nome).click();
    await mostra(painel(page, contrato.nome), ['Aditivos', papel('aditivo').nome], 'e leva de volta ao contrato');
    await fim(t, 'o aditivo');
  }

  // a conta do mês que já tem outra: pela leitura e, quando só o servidor sabe, pela recusa dele
  {
    const t = await abrir(LARGA);
    const { page, S } = t;
    const pergunta = () => alerta(page, 'Esta conta já está no histórico');
    let g = await lerUm(page, 'luz-repetida.pdf');
    await botao(g, 'Guardar').click();
    await pergunta().waitFor({ state: 'visible' });
    ok(!envios(S, GUARDAR).length, 'a pergunta vem antes de mandar');
    await botao(pergunta(), 'Trocar').click();
    await mostra(g, ['Guardado em Vencimentos: Conta de luz'], 'trocada');
    S.recusas[GUARDAR] = [R['recusa · conta do mês']];
    await botao(g, 'Guardar outro').click();
    await escolher(page, botao(g, 'Escolher arquivo'), [pdf('luz.pdf')]);
    await botao(g, 'Guardar').click();
    await mostra(pergunta(), [R['recusa · conta do mês'].message], 'a conta que entrou no meio também pergunta');
    await botao(pergunta(), 'Manter a que está').click();
    await mostra(g, ['Guardado em Vencimentos: Conta de luz'], 'guardada, com a de antes no histórico');
    foi(envios(S, GUARDAR).map((c) => [c.arquivo, c.trocarConta]), [['luz-repetida.pdf', 'true'], ['luz.pdf', undefined], ['luz.pdf', 'false']], 'a resposta vai em cada envio, e sem pergunta nada é dito');
    await fim(t, 'a conta do mês');
  }

  // onde a leitura para: o suspeito sem data nem conta, o papel de saúde que não vai a lugar nenhum e o que não é papel
  {
    const t = await abrir(LARGA);
    const { page, S } = t;
    let g = await lerUm(page, 'estranho.pdf');
    await botao(g, 'Guardar como suspeito').click();
    await mostra(g, ['Guardado como suspeito, sem data e sem conta', 'Confirme no órgão antes de pagar.'], 'o papel estranho guardado');
    foi(
      envios(S, GUARDAR),
      [{ unidadeId: CENTRO.id, tipo: 'auto_infracao', numero: R['ler · suspeito'].numero, orgao: R['ler · suspeito'].orgao, suspeito: 'true', arquivo: 'estranho.pdf' }],
      'vai marcado, sem ficha e sem data',
    );
    await esc(page, g, null, 'o papel estranho');

    g = await lerUm(page, 'atestado.pdf');
    const link = g.getByRole('link', { name: 'Anotar um afastamento', exact: true });
    await link.waitFor({ state: 'visible' });
    ok((await link.getAttribute('href')) === '/pessoas?afastamento=1', 'do papel de saúde dá para anotar os dias em Pessoas');
    const enviados = S.envios.length;
    await botao(g, 'Anotar o vencimento de um exame').click();
    await mostra(g, ['Papel de saúde não fica no Regem', 'De quem é', 'Vence em'], 'ou só a data do exame');
    ok(!(await g.locator('input[type="file"]').count()), 'sem lugar para o arquivo');
    ok(S.envios.length === enviados && !envios(S, MANDAR).length, 'o papel de saúde não vai a lugar nenhum depois da leitura');
    await esc(page, g, null, 'o papel de saúde');

    g = await lerUm(page, 'cardapio.pdf');
    await mostra(g, ['Isto não parece um papel da loja', 'parece um cardápio. Mande o papel inteiro e de frente, ou preencha os campos.'], 'o que não é papel da loja');
    await botao(g, 'Mandar outro arquivo').click();
    await mostra(g, ['A foto ou o PDF', 'cardapio.pdf'], 'volta às fotos');
    await esc(page, g, null, 'o que não é papel');

    S.falhas[LER] = 1;
    const lidos = envios(S, LER).length;
    g = await lerUm(page, 'auto.pdf');
    ok(await avisou(page, 'Não deu para ler o papel agora. Tente de novo.'), 'a leitura que falhou é dita, sem a frase do servidor');
    await semAvisos(page);
    await botao(g, 'Ler o papel').click();
    await mostra(g, ['Auto de infração · Loja Centro'], 'e o arquivo continua ali, para tentar de novo');
    ok(envios(S, LER).length === lidos + 2, 'uma leitura por toque');
    await fim(t, 'onde a leitura para');
  }

  // sem a leitura, a pessoa preenche; o papel sem campos próprios vai aos campos de sempre
  {
    const t = await abrir(LARGA);
    const { page, S } = t;
    let g = await lerUm(page, 'sem-ia.pdf');
    await mostra(g, [R['ler · sem leitura'].motivo, 'Que papel é este?'], 'sem a leitura, a tela pergunta que papel é');
    await g.getByLabel('Que papel é este?', { exact: true }).selectOption('auto_infracao');
    await botao(g, 'Continuar').click();
    await mostra(g, ['O que está escrito no papel', 'Preencha os campos: a conta é minha.'], 'e abre os campos que decidem o prazo');
    // O texto aparece na hora; o pedido da conta sai logo depois, num efeito da tela.
    await ate(() => envios(S, CONTA).length > 0);
    foi(envios(S, CONTA), [{ unidadeId: CENTRO.id, tipo: 'auto_infracao', ficha: { versao: 1, campos: [], perguntas: [], mandaFazer: false, paginasLidas: null } }], 'a primeira conta sai com a ficha em branco');
    await campo(g, 'ciencia').locator('input[type="date"]').fill('2026-12-21');
    await campo(g, 'prazo').getByLabel('Quantos dias', { exact: true }).fill('15');
    await campo(g, 'prazo').getByLabel('Contados em', { exact: true }).selectOption('dias');
    await mostra(datasQueSaem(g), ['05/01/2027'], 'preenchidos, a conta sai');
    ok(await ate(async () => botao(g, 'Guardar').isEnabled()), 'e dá para guardar');
    await botao(g, 'Guardar').click();
    await mostra(g, ['Guardado em Vencimentos: Auto de infração'], 'guardado à mão');
    const [aMao] = envios(S, GUARDAR);
    foi(
      Object.fromEntries(aMao.ficha.campos.map((c) => [c.chave, c])),
      { ciencia: { chave: 'ciencia', partes: { dia: '2026-12-21' } }, prazo: { chave: 'prazo', partes: { quantos: '15', unidade: 'dias', ate: null } } },
      'o campo preenchido à mão leva só a chave e as partes',
    );
    ok(aMao.arquivo === 'sem-ia.pdf', 'e a foto vai junto');
    await esc(page, g, null, 'à mão');

    g = await lerUm(page, 'alvara.pdf');
    await mostra(g, ['Li "Válido até 30/06/2027" no rodapé. Confira com ele na mão.', 'alvara.pdf', 'vai junto ao guardar'], 'o alvará segue nos campos de sempre, com o que foi lido');
    await botao(g, 'Guardar').click();
    await mostra(g, ['Alvará de funcionamento: guardado', 'Se ninguém resolver, o aviso sai em 01/05/2027.'], 'o alvará guardado');
    const { alvara } = CENTRO.regras ?? {};
    const folga = String((alvara ?? R['opções'].tipos.find((x) => x.tipo === 'alvara')).folga);
    foi(
      envios(S, 'POST /vencimentos'),
      [{ unidadeId: CENTRO.id, tipo: 'alvara', numero: '55/2026', orgao: 'Prefeitura de Exemplo', venceEm: '2027-06-30', quemAbre: 'loja', folgaDias: folga, arquivo: 'alvara.pdf' }],
      'pela porta de sempre, com a data lida',
    );
    await fim(t, 'sem a leitura');
  }

  // a caixa do presidente: o papel já está no servidor, e outra pessoa pode ter resolvido
  {
    const t = await abrir(LARGA, { caminho: '/vencimentos?caixa=1' });
    const { page, S, main } = t;
    let g = painel(page, 'Papéis que a gerência mandou');
    await mostra(g, ['Mandado por Rui Gerente'], 'o endereço que o Mister manda abre a caixa');
    await botao(g, 'Conferir e guardar: Auto de infração').click();
    g = painel(page, 'A gerência mandou: Auto de infração');
    await mostra(g, ['Lido: PDF, 2 páginas', '05/01/2027'], 'o papel da caixa lido');
    foi(envios(S, LER_O_MANDADO), [{ tipo: 'auto_infracao' }], 'a leitura só leva o tipo que o gerente viu');
    await botao(g, 'Guardar').click();
    await mostra(g, ['Guardado em Vencimentos: Auto de infração'], 'guardado da caixa');
    foi(envios(S, GUARDAR), [{ mandadoId: R.mandados.itens[0].id, tipo: 'auto_infracao', ficha: R['mandado · lido'].leitura.ficha }], 'sem mandar a loja nem o arquivo de novo');
    await botao(g, 'Fechar').last().click();
    await mostra(main, ['A gerência mandou um papel para você'], 'a faixa conta um a menos');
    await botao(page, 'Ver o papel').click();
    g = painel(page, 'Papéis que a gerência mandou');
    await botao(g, 'Descartar: Seguro').click();
    S.recusas[DESCARTAR] = [R['recusa · já saiu da caixa']];
    S.caixa = [];
    await botao(alerta(page, 'Descartar este papel?'), 'Descartar').click();
    ok(await avisou(page, R['recusa · já saiu da caixa'].message), 'o que outra pessoa já resolveu é dito');
    await mostra(g, ['Nada esperando você'], 'e a caixa lê de novo');
    await fim(t, 'a caixa');
  }

  // a gaveta do papel: "Já conferi", a página do arquivo e o auto que se resolve e se desfaz
  {
    const t = await abrir(LARGA);
    const { page, S } = t;
    const [linha] = papel('contrato').leitura.conferir;
    let g = await abrirPapel(page, papel('contrato'));
    await botao(g, `Já conferi: ${linha.titulo}`).click();
    ok(await avisou(page, 'Anotado: já conferido.'), 'a linha conferida é dita');
    await g.locator('summary', { hasText: 'Já conferidos (1)' }).click();
    await botao(g, `Conferir de novo: ${linha.titulo}`).click();
    ok(await avisou(page, 'Voltou para "Para conferir".'), 'e volta');
    await botao(g, `Já conferi: ${linha.titulo}`).waitFor({ state: 'visible' });
    foi(envios(S, `${NO_PAPEL}conferi`), [true, false].map((conferi) => ({ chave: linha.chave, marca: linha.marca, conferi })), 'cada uma leva a marca da linha que estava na tela');
    await semAvisos(page);
    const [aba] = await Promise.all([page.waitForEvent('popup', { timeout: 8000 }), botao(g, 'Garantias: abrir na página 5').click()]);
    ok(await ate(() => /^blob:.*#page=5$/.test(aba.url())), `a página citada abre o arquivo ali (${umaLinha(aba.url(), 80)})`);
    await aba.close();
    await esc(page, g, null, 'a gaveta do contrato');

    g = await abrirPapel(page, papel('auto'));
    await botao(g, 'Já entreguei a defesa').click();
    let d = painel(page, 'Já entreguei a defesa');
    ok(await botao(d, 'Anotar').isDisabled(), 'a defesa pede o protocolo');
    await d.getByLabel('Em que dia foi entregue', { exact: true }).fill('2026-12-24');
    await mostra(d, ['O dia é hoje ou antes.'], 'dia que ainda não chegou não serve');
    await d.getByLabel('Em que dia foi entregue', { exact: true }).fill('2026-12-22');
    await d.getByLabel('Número do protocolo', { exact: true }).fill('123/2026');
    await botao(d, 'Anotar').click();
    await mostra(g, ['Defesa entregue em 22/12, protocolo 123/2026', 'Os avisos deste papel pararam.'], 'a defesa entregue');
    ok(!(await botao(g, 'Já paguei a multa').count()) && !(await botao(g, 'Estou resolvendo').count()), 'o auto resolvido não pede mais nada');
    await botao(g, 'Desfazer').click();
    ok(await avisou(page, 'Desfeito. O auto volta a pedir atenção.'), 'dá para desfazer');
    foi(envios(S, `${NO_PAPEL}reabrir`), [{ encerradoEm: R['encerrar · defesa'].encerrado.em }], 'o "Desfazer" diz qual anotação desfaz');
    await semAvisos(page);
    await botao(g, 'Já entreguei a defesa').click();
    await d.getByLabel('Não tenho o número', { exact: true }).check();
    ok(await d.getByLabel('Número do protocolo', { exact: true }).isDisabled(), '"Não tenho o número" também serve');
    // Enquanto o diálogo estava aberto, outra pessoa anotou.
    S.recusas[`${NO_PAPEL}encerrar`] = [R['recusa · auto já resolvido']];
    S.papeis.set(papel('auto').id, papel('auto, defesa entregue'));
    await botao(d, 'Anotar').click();
    ok(await avisou(page, R['recusa · auto já resolvido'].message), 'o que outra pessoa já anotou é dito');
    await mostra(g, ['Defesa entregue em 22/12, protocolo 123/2026'], 'e a gaveta mostra como ficou');
    foi(
      envios(S, `${NO_PAPEL}encerrar`),
      [{ como: 'defesa', dia: '2026-12-22', protocolo: '123/2026' }, { como: 'defesa', dia: R.hoje, semProtocolo: true }],
      'a defesa leva o dia e o protocolo, ou que não tem',
    );
    await semAvisos(page);
    S.papeis.set(papel('auto').id, papel('auto'));
    await esc(page, g, null, 'o auto resolvido');
    g = await abrirPapel(page, papel('auto'));
    await botao(g, 'Já paguei a multa').click();
    d = painel(page, 'Já paguei a multa');
    await mostra(d, ['O papel diz que pagar com o desconto é desistir da defesa.'], 'a multa diz o que o desconto custa');
    await botao(d, 'Anotar').click();
    ok(await ate(() => envios(S, `${NO_PAPEL}encerrar`).length === 3), 'a multa vai');
    foi(envios(S, `${NO_PAPEL}encerrar`).at(-1), { como: 'multa', dia: R.hoje }, 'sem pedir o protocolo');
    await fim(t, 'a gaveta do papel');
  }

  // o papel guardado: corrigir os campos, "Ler agora", renovar e apagar
  {
    const t = await abrir(LARGA);
    const { page, S, main } = t;
    const auto = papel('auto');
    let g = await abrirPapel(page, auto);
    await botao(g, 'Corrigir os campos').click();
    g = painel(page, `Corrigir os campos: ${auto.nome}`);
    await mostra(g, ['Nada mudou ainda.', '05/01/2027'], 'corrigir começa do que está guardado');
    ok(await botao(g, 'Guardar').isDisabled(), 'sem mudança, não há o que guardar');
    await botao(g, 'Mudar: Prazo da defesa').click();
    await campo(g, 'prazo').getByLabel('Quantos dias', { exact: true }).fill('10');
    await mostra(datasQueSaem(g), ['31/12/2026', '26/12/2026'], 'a conta do papel guardado');
    const corrigida = comPartes(auto.leitura.ficha, 'prazo', { quantos: '10', unidade: 'dias', ate: null });
    foi(envios(S, CONTA).at(-1), { papelId: auto.id, ficha: corrigida }, 'a conta diz só de que papel é');
    S.recusas[FICHA] = [R['recusa · o papel mudou']];
    await botao(g, 'Guardar').click();
    ok(await avisou(page, R['recusa · o papel mudou'].message), 'o papel que mudou no meio é dito');
    foi(envios(S, FICHA), [{ sha256: auto.leitura.sha256, versaoLida: auto.leitura.versaoLida, ficha: corrigida }], 'o envio leva a versão que estava na tela');
    g = painel(page, auto.nome);
    await mostra(g, ['O que aconteceu'], 'e a gaveta do papel mostra como está agora');
    await semAvisos(page);
    await esc(page, g, null, 'corrigir os campos');

    const agua = papel('sem ler');
    g = await abrirPapel(page, agua);
    await botao(g, 'Ler agora').click();
    g = painel(page, `Ler o papel: ${agua.nome}`);
    await mostra(g, ['Controle Exemplo Ltda.'], 'o papel de antes lido');
    foi(envios(S, `${NO_PAPEL}ler`), [{ confirmo: 1 }], 'o "Ler agora" confirma as páginas que o preço disse, uma vez só');
    await botao(g, 'Guardar').click();
    ok(await avisou(page, 'Papel conferido e guardado.'), 'a leitura conferida é guardada');
    foi(envios(S, FICHA).at(-1), { sha256: R['ler agora'].arquivo.sha256, versaoLida: R['ler agora'].versaoLida, ficha: R['ler agora'].leitura.ficha }, 'com a versão que foi lida');
    g = painel(page, agua.nome);
    await titulo(g, 'O que aconteceu').waitFor({ state: 'visible' });
    await botao(g, 'Apagar').click();
    await botao(alerta(page, 'Apagar este papel?'), 'Apagar o papel').click();
    ok((await avisou(page, 'Papel apagado. O arquivo saiu do Regem.')) && (await sumiu(g)), 'apagar fecha a gaveta e diz que o arquivo saiu');
    await semAvisos(page);

    const seguro = papel('seguro de antes');
    await page.goto(`${base}/vencimentos?papel=${seguro.id}`);
    g = painel(page, seguro.nome);
    await botao(g, 'Já renovei').click();
    g = painel(page, `Já renovei: ${seguro.nome}`);
    await escolher(page, botao(g, 'Escolher arquivo'), [pdf('seguro.pdf')]);
    await mostra(g, ['Seguradora Exemplo S.A.', '15/02/2027', 'O nome, quem cuida e quem abre continuam os do papel de antes.'], 'a apólice nova lida');
    foi(envios(S, LER), [{ unidadeId: CENTRO.id, tipo: 'seguro', arquivo: 'seguro.pdf' }], 'a renovação é lida como o papel que ela renova');
    await botao(g, 'Guardar').click();
    await mostra(g, ['Renovado: vale o papel novo', 'O de antes ficou no histórico.'], 'renovado');
    foi(envios(S, GUARDAR), [{ unidadeId: CENTRO.id, tipo: 'seguro', renovaDe: seguro.id, ficha: R['ler · seguro'].leitura.ficha, arquivo: 'seguro.pdf' }], 'e diz que papel sai do lugar');
    await botao(g, 'Fechar').last().click();
    await mostra(main, ['Papéis e prazos'], 'de volta à lista');
    await fim(t, 'o papel guardado');
  }

  // os ajustes: só o que mudou vai, e a recusa não perde o que a pessoa escolheu
  {
    const t = await abrir(LARGA);
    const { page, S, main } = t;
    await botao(page, 'Ajustes').click();
    const [seguroEm, consumoAcima] = ['avisoSeguroDias', 'consumoAcima'].map((k) => page.locator(`#leitor-ajustes-${k}`));
    await seguroEm.selectOption('30');
    await consumoAcima.selectOption({ label: 'Não avisar' });
    await mostra(main, ['2 alterações ainda não salvas'], 'a barra conta o que mudou');
    const salvar = async () => {
      await botao(page, 'Salvar alterações').click();
      await botao(painel(page, 'Salvar as alterações?'), 'Salvar').click();
    };
    S.recusas[AJUSTES] = [R['recusa · ajuste']];
    await salvar();
    await mostra(main, ['Não foi possível salvar:', R['recusa · ajuste'].message], 'a recusa aparece na barra');
    ok((await seguroEm.inputValue()) === '30', 'e a escolha continua na tela');
    await salvar();
    ok(await avisou(page, 'Ajustes salvos.'), 'salvos');
    ok(await focoEm(page, 'leitor-ajustes-titulo'), 'o teclado volta ao título');
    foi(envios(S, AJUSTES), [{ avisoSeguroDias: 30, consumoAcima: null }, { avisoSeguroDias: 30, consumoAcima: null }], 'só o que mudou vai, no tipo que o servidor espera');
    await botao(page, 'Voltar aos papéis').click();
    ok(await focoEm(page, 'venc-titulo'), 'sem nada pendente, sai direto');
    await fim(t, 'os ajustes');
  }

  // o gerente que não conseguiu ler manda assim mesmo
  {
    const t = await abrir(LARGA, { S: servidor({ nivel: 'gerente' }), caminho: '/vencimentos?caixa=1' });
    const { page, S, main } = t;
    await mostra(main, ['5 papéis'], 'o gerente vê os papéis dele, também pelo endereço da caixa');
    ok(!(await botao(page, 'Ajustes').count()) && !(await main.getByText(/A gerência mandou/).count()), 'sem os ajustes nem a caixa do presidente');
    ok(!consultas(S, CAIXA).length, 'e a tela nem pede a caixa');
    const g = await lerUm(page, 'sem-ia.pdf');
    await g.getByLabel('Que papel é este?', { exact: true }).selectOption('mandar:auto_infracao');
    await mostra(g, ['Este papel fica com o presidente e o C&O. Você manda, e ele confere.'], 'o papel reservado não abre campos para o gerente');
    await botao(g, 'Mandar ao presidente').click();
    await mostra(g, [R.mandar.frase], 'mandado');
    foi(envios(S, MANDAR), [{ unidadeId: CENTRO.id, tipo: 'auto_infracao', arquivo: 'sem-ia.pdf' }], 'com o tipo que ele disse');
    await botao(g, 'Guardar outro').click();
    await mostra(g, ['A foto ou o PDF', 'Não tenho o papel aqui: quero só anotar a data'], 'e o próximo começa do zero');
    await fim(t, 'o gerente manda');
  }

  // a falha é dita e tenta de novo; o vazio de verdade é outro
  {
    const S = servidor({ falhas: { [LISTA]: 1, [OPCOES]: 1, [CONSUMO]: 1, [CAIXA]: 1 } });
    const t = await abrir(LARGA, { S });
    const { page, main } = t;
    const deNovo = (texto) => main.getByRole('alert').filter({ hasText: texto }).getByRole('button', { name: 'Tentar de novo', exact: true });
    await mostra(main, ['Não consegui abrir os vencimentos agora. Os avisos do último dia seguro continuam saindo.', 'Não consegui ler as lojas e os tipos de papel.'], 'as duas falhas, cada uma com a sua frase');
    ok(await botao(page, 'Guardar um papel').isDisabled(), 'sem as opções, não dá para guardar');
    await deNovo('Não consegui abrir os vencimentos').click();
    await mostra(main, ['10 papéis'], 'a lista volta');
    await deNovo('Não consegui ler as lojas').click();
    ok(await ate(async () => botao(page, 'Guardar um papel').isEnabled()), 'as opções voltam');
    await mostra(main, ['Não foi possível carregar o consumo da loja.'], 'o consumo que falhou não some calado');
    await main.getByRole('region', { name: 'O consumo da loja, mês a mês' }).getByRole('button', { name: 'Tentar de novo', exact: true }).click();
    await mostra(main, ['Luz · Loja Centro, por dia de leitura'], 'o consumo volta');
    await botao(page, 'Ver os papéis').click();
    const g = painel(page, 'Papéis que a gerência mandou');
    await botao(g, 'Tentar de novo').click();
    await mostra(g, ['Mandado por Rui Gerente'], 'e a caixa também');
    await fim(t, 'as falhas');

    const vazia = { ...R.lista, itens: [], total: 0, contagens: Object.fromEntries(Object.keys(R.lista.contagens).map((k) => [k, 0])) };
    const tv = await abrir(LARGA, { S: servidor({ lista: vazia }) });
    await mostra(tv.main, ['Nenhum papel guardado ainda', 'Comece pelo contrato do aluguel e pelo seguro: são os que mais custam quando a data passa.'], 'sem nenhum papel, a tela diz por onde começar');
    await fim(tv, 'nenhum papel');
  }

  // a tela que muda de tamanho com a conferência aberta não perde o que a pessoa preencheu (ERR-347)
  {
    const t = await abrir(LARGA);
    const { page } = t;
    const g = await lerUm(page, 'auto.pdf');
    await botao(g, 'Mudar: Prazo da defesa').click();
    const quantos = campo(g, 'prazo').getByLabel('Quantos dias', { exact: true });
    await quantos.fill('10');
    await mostra(datasQueSaem(g), ['26/12/2026'], 'a conta com 10 dias');
    await page.setViewportSize({ width: 375, height: alturaDe(375) });
    await conferir(page, 'de 1280 para 375, a conferência continua', quantos);
    ok((await quantos.inputValue()) === '10', 'com o que a pessoa preencheu');
    await botao(g, 'Ver no papel: Prazo da defesa').click();
    await botao(g, 'Voltar ao campo').click();
    ok(await ate(() => page.evaluate(() => !!document.activeElement?.closest('#campo-prazo'))), 'no estreito, "Voltar ao campo" volta a ele');
    await fim(t, 'a tela que muda de tamanho');
  }

  // o afastamento: a prévia da última pergunta, o toque duplo e o que outra pessoa anotou no meio
  {
    const t = await emPessoas(LARGA);
    const { page, S } = t;
    const tres = R['afastamento · prévia'];
    const cartao = page.getByRole('region', { name: 'Afastamentos', exact: true });
    const g = painel(page, 'Anotar um afastamento');
    const dias = g.getByLabel('Quantos dias', { exact: true });
    await botao(cartao, 'Anotar um afastamento').click();
    ok((await g.getByLabel('Primeiro dia', { exact: true }).inputValue()) === R.hoje, 'o primeiro dia nasce em hoje');
    ok(await botao(g, 'Anotar').isDisabled(), 'sem a pessoa e os dias, não há o que anotar');
    const preencher = async () => {
      await g.getByLabel('Quem', { exact: true }).selectOption(CARLA.id);
      await g.getByLabel('Primeiro dia', { exact: true }).fill(tres.primeiroDia);
    };
    await preencher();
    const soltar = segurar(S, PREVIA);
    await dias.fill('9');
    ok(await ate(() => consultas(S, PREVIA).length === 1), 'a conta dos 9 dias saiu, e ainda não voltou');
    await dias.fill('3');
    await mostra(g, [tres.titulo, tres.texto, tres.ponto.texto], 'a dos 3 dias volta primeiro');
    soltar();
    await dormir(500);
    const texto = await chega(g, [tres.titulo], 500);
    ok(texto.ok && !texto.t.includes('9 dias de afastamento'), 'a resposta atrasada não entra por cima da última');
    foi(consultas(S, PREVIA).at(-1), { colaboradorId: CARLA.id, primeiroDia: tres.primeiroDia, dias: '3' }, 'a prévia leva quem, o dia e quantos');

    const confirmacao = alerta(page, `Anotar 3 dias de ${CARLA.nome}?`);
    S.recusas[AFASTAR] = [R['recusa · afastamento que cruza']];
    await botao(g, 'Anotar').click();
    await botao(confirmacao, 'Anotar').click();
    ok(await avisou(page, R['recusa · afastamento que cruza'].message), 'o que outra pessoa anotou no meio é dito');
    ok((await sumiu(confirmacao)) && (await ate(() => consultas(S, PREVIA).length === 3)), 'a confirmação fecha e a conta é refeita');
    await semAvisos(page);
    await mostra(g, [tres.titulo], 'com a prévia de agora');
    const solta = segurar(S, AFASTAR);
    await botao(g, 'Anotar').click();
    await botao(confirmacao, 'Anotar').dblclick();
    ok(await botao(confirmacao, 'Anotando…').isDisabled(), 'enquanto grava, o botão espera');
    solta();
    ok((await avisou(page, R['afastamento · anotado'].aviso)) && (await sumiu(g)), 'anotado, com o que o ponto mudou');
    foi(envios(S, AFASTAR).slice(1), [{ colaboradorId: CARLA.id, primeiroDia: tres.primeiroDia, dias: 3 }], 'o toque duplo anota uma vez só');
    await fim(t, 'o afastamento');

    const direto = await emPessoas(LARGA, { caminho: '/pessoas?afastamento=1' });
    ok(await ate(() => painel(direto.page, 'Anotar um afastamento').isVisible()), 'o link do papel de saúde já abre o formulário');
    await fim(direto, 'o link do afastamento');
    const soVe = await emPessoas(LARGA, { S: servidor({ nivel: 'gerente' }), token: SO_VE_O_PONTO, caminho: '/pessoas?afastamento=1' });
    await mostra(soVe.page.getByRole('region', { name: 'Afastamentos', exact: true }), ['Carla Exemplo'], 'quem só vê o ponto vê quem está fora');
    ok(!(await botao(soVe.page, 'Anotar um afastamento').count()) && !(await painel(soVe.page, 'Anotar um afastamento').count()), 'e não anota, nem pelo link');
    await fim(soVe, 'quem só vê o ponto');
  }
}
