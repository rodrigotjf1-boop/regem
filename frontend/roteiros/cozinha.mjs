// Roteiro de tela — as MEDIDAS DA COZINHA (fase S1 da "Segurança dos alimentos", mig 622 — `mockups/regem-seguranca-dos-alimentos.html`,
// SA-1 a SA-7): Checklist & registros › Cozinha, Configurações › Cozinha e alimentos e o bloco das medidas em Tarefas. O quadro do KDS tem o
// roteiro dele (`kds-medidas.mjs`).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `cozinha-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela
// `cozinha-roteiro-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). Nomes e números são inventados.
// Só a gravação dos ajustes é refeita aqui, por cima do que foi gravado, e a primeira parte prova que ela tem os mesmos campos.
//
//  • Em cada largura, com CADA peça ABERTA: a aba com as duas lojas, a pergunta do sinal de menos, a gaveta do equipamento com a comida e o
//    conserto, corrigir, a foto, a planilha (o mês vazio também), a comida que esfria, o óleo, as amostras, tirar da lista, descartar, a
//    rotina desligada, a leitura que falhou, as medidas guardadas neste aparelho, os ajustes com a gaveta do equipamento e as escolhas, e
//    Tarefas — sem barra para o lado, nada fora da janela, nenhum texto vazando nem esmagado; o Esc fecha só o painel de cima.
//  • Numa largura: o corpo de cada envio, campo a campo (V100, V158); a medida sem conexão, que fica no aparelho e sobe uma vez só com a hora
//    dela (V149); só a resposta da última pergunta (V64); a falha que não vira "vazio" (V37); o que a pessoa mexe enquanto os ajustes salvam;
//    o que outra pessoa já mudou (V141); e nada aparecendo com a rotina desligada (SA-2).
import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { ate, avisou, botao, chaves, chega, conferencias, dormir, igual, painel, relogioEm, semAvisos, sumiu } from './medidas.mjs';

const R = JSON.parse(readFileSync(new URL('./cozinha-respostas.json', import.meta.url), 'utf8'));
/** O relógio do navegador fica na hora das respostas: 10:40 de terça, 19/01. */
const AGORA = R['aba · Loja Centro'].agora;
const LARGURAS_DA_FOTO = [320, 375, 1440];
const alturaDe = (w) => (w < 700 ? 820 : 900);

const [CENTRO, NORTE] = [R['aba · Loja Centro'].loja, R['aba · Loja Norte'].loja];
const noCentro = (nome) => R['aba · Loja Centro'].equipamentos.find((e) => e.nome === nome);
const [MOLHOS, BATATA, BURGER, CARNES, ESTUFA] = ['Geladeira dos molhos', 'Freezer da batata', 'Freezer dos hambúrgueres', 'Geladeira das carnes', 'Estufa do balcão'].map(noCentro);
const [CALDO, MOLHO] = R['aba · Loja Centro'].naCozinha.esfriando;
const AMOSTRAS_DO_NORTE = R['aba · Loja Norte'].naCozinha.amostras;
const [DE_SEGUNDA, DE_QUINTA] = [AMOSTRAS_DO_NORTE[0], AMOSTRAS_DO_NORTE.find((a) => a.podeDescartar)];
const RAFAEL = R['aba · da equipe'].eu;
const AVISO_GUARDADA = 'Guardado neste aparelho, com a hora de agora. Sobe sozinho quando a conexão voltar.';

const VE_E_MUDA = { ver: true, editar: true };
const PERM = { checklist: VE_E_MUDA, meu_dia: VE_E_MUDA, manutencao: VE_E_MUDA };
/** Quem entra: o presidente vê as lojas todas; a gerente e a equipe, só a delas. */
const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Helena Prado', perm: PERM },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: CENTRO.id, perm: PERM },
  equipe: { cat: 'execucao', perfil: 'execucao', nome: RAFAEL.nome, uni: CENTRO.id, perm: PERM },
  /** Quem é da outra loja e entra no mesmo aparelho. */
  doNorte: { sub: 'u2', cat: 'execucao', perfil: 'execucao', nome: 'Bruna Dias', uni: NORTE.id, perm: PERM },
  /** Vê Tarefas, e não mede. */
  semMedir: { cat: 'execucao', perfil: 'execucao', nome: 'Téo Ramos', uni: CENTRO.id, perm: { meu_dia: VE_E_MUDA } },
};

/** A "foto" do visor (PNG cinza com uma faixa clara): a tela a reduz de verdade antes de mandar. */
export function fotoDoVisor(nome = 'visor.png') {
  const [larg, alt] = [640, 480];
  const linhas = Buffer.alloc((larg + 1) * alt, 60);
  for (let y = 0; y < alt; y++) {
    const inicio = y * (larg + 1);
    linhas[inicio] = 0;
    if (y > 160 && y < 320) linhas.fill(230, inicio + 140, inicio + 500);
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
  return { name: nome, mimeType: 'image/png', buffer };
}

// ───────────────────────────────────────────── o servidor simulado ─────────────────
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const EH_UUID = new RegExp(`^${UUID.source}$`);
const ABA = 'GET /cozinha/medidas';
const TURNO = 'GET /cozinha/medidas/turno';
const LOJAS = 'GET /cozinha/medidas/lojas';
const EQUIPAMENTO = 'GET /cozinha/medidas/equipamentos/:id';
const PLANILHA = 'GET /cozinha/medidas/planilha';
const PDF = 'GET /cozinha/medidas/planilha.pdf';
const ANOTAR = 'POST /cozinha/medidas';
const DECIDIR = 'POST /cozinha/medidas/decisao';
const CORRIGIR = 'POST /cozinha/medidas/:id/corrigir';
const FOTO = 'POST /cozinha/visor';
const ESFRIAR = 'POST /cozinha/esfriamentos';
const TIRAR = 'POST /cozinha/esfriamentos/:id/cancelar';
const OLEO = 'POST /cozinha/oleo';
const AMOSTRAS = 'POST /cozinha/amostras';
const DESCARTAR = 'POST /cozinha/amostras/:id/descartar';
const ETIQUETAS = 'POST /cozinha/amostras/:id/etiquetas';
const AJUSTES = 'GET /cozinha/ajustes';
const SALVAR = 'PUT /cozinha/ajustes';
const PROCURAR = 'GET /cozinha/ajustes/procurar';
const INCLUIR = 'POST /cozinha/equipamentos';
const MUDAR = 'PUT /cozinha/equipamentos/:id';
const CONSERTO = 'POST /manutencao';

const servidor = (mudou = {}) => ({
  quem: 'presidente',
  /** A loja escolhida no alto da tela, que só o presidente escolhe. Nula = nenhuma: ele vê as duas. */
  noAlto: null,
  /** A aba quando não é a de sempre desta pessoa. */
  aba: null,
  turno: R['turno · da equipe'],
  equipamentos: new Map(
    [[MOLHOS, 'molhos'], [BATATA, 'batata'], [CARNES, 'carnes'], [BURGER, 'burger'], [ESTUFA, 'estufa']].map(([e, nome]) => [e.id, R[`equipamento · ${nome}`]]),
  ),
  ajustes: { [CENTRO.id]: R['ajustes · Loja Centro'], [NORTE.id]: R['ajustes · Loja Norte'] },
  /** Cada chamada que chegou, com a consulta: "GET /cozinha/medidas?lojaId=…". */
  pedidos: [],
  /** Cada envio que chegou: a rota (com `:id`), o caminho, o corpo campo a campo e a loja do cabeçalho. */
  envios: [],
  /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
  desconhecidos: [],
  /** rota → a promessa que a PRÓXIMA chamada espera (`segurar`). */
  portoes: {},
  /** rota → quantas vezes ainda responde 500. */
  falhas: {},
  /** rota → quantas vezes o pedido ainda chega e a resposta se perde. */
  cortes: {},
  /** rota → as respostas (ou recusas) gravadas que as próximas chamadas devolvem, no lugar das de sempre. */
  proximas: {},
  /** O aparelho sem conexão com o servidor: nada da cozinha chega. */
  semRede: false,
  /** O que a tela tentou sem conexão, e não chegou: "POST /cozinha/medidas". */
  tentou: [],
  /** Quanto o relógio do servidor está na frente do deste aparelho. */
  naFrente: 0,
  inicio: Date.now(),
  ...mudou,
});
const relogioDoServidor = (S) => AGORA + (Date.now() - S.inicio) + S.naFrente;
/** A próxima chamada da rota fica sem resposta até o `soltar()`. */
export function segurar(S, rota) {
  let soltar;
  S.portoes[rota] = new Promise((r) => {
    soltar = r;
  });
  return soltar;
}

/** O corpo do envio: o arquivo pelo nome dele, ou o JSON. */
export function corpoDo(req) {
  const cru = req.postDataBuffer();
  if (!cru?.length) return {};
  const fronteira = /boundary=(.+)$/.exec(req.headers()['content-type'] ?? '')?.[1];
  if (!fronteira) return JSON.parse(cru.toString('utf8'));
  const campos = {};
  for (const m of cru.toString('latin1').matchAll(/name="([^"]+)"(?:; filename="([^"]*)")?/g)) campos[m[1]] = m[2] ?? '(sem arquivo)';
  return campos;
}

/** A aba como o servidor a devolve a quem pede. A loja do alto da tela vale para tudo: com ela, o presidente só vê a dela. */
function abaDe(S, lojaId) {
  if (S.aba) return S.aba;
  if (S.quem === 'gerente') return R['aba · da gerente'];
  if (S.quem === 'equipe') return R['aba · da equipe'];
  if (S.quem === 'doNorte') return { ...R['aba · Loja Norte'], lojas: soEsta(NORTE), podeMudar: false };
  if (S.noAlto) return R['aba · a loja do seletor'];
  return R[lojaId === NORTE.id ? 'aba · Loja Norte' : 'aba · Loja Centro'];
}
const soEsta = ({ id, nome }) => [{ id, nome }];
const veDuas = (S) => S.quem === 'presidente' && !S.noAlto;

const planilhaDe = (q) => R[q.get('lojaId') === NORTE.id ? 'planilha · Loja Norte' : q.get('mes') === '2026-12' ? 'planilha · dezembro' : 'planilha · janeiro'];
function achados(q) {
  if (q.get('que') === 'insumo') return R[q.get('busca') ? 'procurar · nada' : 'procurar · insumos'];
  return R[{ '': 'procurar · produtos', batata: 'procurar · produtos com batata' }[q.get('busca') ?? ''] ?? 'procurar · nada'];
}

/** Os ajustes gravados com o que a tela mandou: só os campos que vieram mudam, a versão anda, e os nomes saem do cadastro. */
function gravar(S, { versao, lojaId, ...mudou }) {
  const antes = S.ajustes[lojaId];
  const ajustes = { ...antes.ajustes, ...mudou, versao: String(BigInt(versao) + 1n) };
  const produtos = R['procurar · produtos'].itens.filter((x) => ajustes.oleoProdutos.includes(x.id)).map(({ id, nome }) => ({ id, nome }));
  const oleo = R['procurar · insumos'].itens.find((x) => x.id === ajustes.oleoInsumoId);
  return (S.ajustes[lojaId] = {
    ...antes,
    ajustes,
    oleo: { produtos: porNome(produtos), insumo: oleo ? { id: oleo.id, nome: oleo.nome, unidade: oleo.unidade } : null },
  });
}
/** O equipamento como o cadastro o devolve, a partir do que a tela mandou. */
function doCadastro(antes, { id, nome, tipo, horas = null, limite = null, servicoDe = null, servicoAte = null }) {
  const t = antes.opcoes.tipos.find((x) => x.id === tipo);
  return {
    id, nome, tipo, nomeDoTipo: t.nome, emUso: true, versao: `1-${id}`, horas: horas ?? (servicoDe ? [servicoDe, servicoAte] : antes.ajustes.horasFrio), temDeFicar: t.temDeFicar,
    horasProprias: horas, limite, servicoDe, servicoAte,
  };
}
const porNome = (itens) => [...itens].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
const comEquipamentos = (S, lojaId, equipamentos) => (S.ajustes[lojaId] = { ...S.ajustes[lojaId], equipamentos: porNome(equipamentos) });

async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  const metodo = req.method();
  const rota = `${metodo} ${p.replace(UUID, ':id')}`;
  if (!/^\/cozinha(\/|$)/.test(p) && rota !== CONSERTO) return doResto(route, S, metodo, p);
  if (S.semRede) {
    S.tentou.push(rota);
    return route.abort('internetdisconnected');
  }

  S.pedidos.push(`${metodo} ${p}${u.search}`);
  const corpo = metodo === 'GET' ? null : corpoDo(req);
  if (corpo) S.envios.push({ rota, p, corpo, loja: req.headers()['x-unidade-id'] ?? null });
  if (S.portoes[rota]) {
    const portao = S.portoes[rota];
    delete S.portoes[rota];
    await portao;
  }
  if (S.cortes[rota] > 0) {
    S.cortes[rota]--;
    return route.abort('connectionreset');
  }
  if (S.falhas[rota] > 0) {
    S.falhas[rota]--;
    return responder(route, { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }, 500);
  }
  /** Cada leitura leva a hora de agora do servidor: é por ela que a tela acerta o relógio do aparelho. A recusa leva a situação dela. */
  const devolver = (r) => {
    if (r.code) {
      const { status, ...recusa } = r;
      return responder(route, { statusCode: status, ...recusa }, status);
    }
    return responder(route, typeof r.agora === 'number' ? { ...r, agora: relogioDoServidor(S) } : r, metodo === 'POST' ? 201 : 200);
  };
  if (S.proximas[rota]?.length) return devolver(S.proximas[rota].shift());

  const id = p.match(UUID)?.[0];
  /** A mesma resposta gravada, com o id que a tela mandou. */
  const gravada = (nome) => devolver({ ...R[nome], id: corpo.id });
  switch (rota) {
    case ABA:
      return devolver(abaDe(S, u.searchParams.get('lojaId')));
    case TURNO:
      return devolver(S.turno);
    case LOJAS:
      return devolver({ agora: AGORA, lojas: veDuas(S) ? [CENTRO.id, NORTE.id] : [PESSOAS[S.quem].uni ?? S.noAlto] });
    case EQUIPAMENTO:
      if (S.equipamentos.has(id)) return devolver(S.equipamentos.get(id));
      break;
    case PLANILHA:
      return devolver(planilhaDe(u.searchParams));
    case PDF:
      return route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        // No servidor da loja a tela e a API são o mesmo endereço, e o nome do arquivo chega. Na nuvem, o navegador não o mostra à tela.
        headers: { 'content-disposition': 'attachment; filename="Medidas da cozinha - janeiro de 2027 - Loja Centro.pdf"', ...(S.naLoja ? { 'access-control-expose-headers': 'Content-Disposition' } : {}) },
        body: Buffer.from('%PDF-1.4 exemplo'),
      });
    case ANOTAR:
      return gravada(corpo.esfriamentoId ? 'anotada · o que esfria' : corpo.equipamentoId === MOLHOS.id ? 'anotada · fora da faixa' : 'anotada · na faixa');
    case DECIDIR:
      if (corpo.medidaId) S.equipamentos.set(MOLHOS.id, R['equipamento · molhos, com a comida separada']);
      return gravada(corpo.esfriamentoId ? 'decidida · a comida que esfriava' : 'decidida · separei');
    case CORRIGIR:
      S.equipamentos.set(CARNES.id, R['equipamento · carnes, corrigida']);
      return gravada('corrigida');
    case FOTO:
      return devolver(R['foto · lida']);
    case ESFRIAR:
      return gravada('esfriou · molho da casa');
    case TIRAR:
      return devolver({ ...R['tirada · da lista'], id });
    case OLEO:
      return gravada(corpo.tipo === 'filtrou' ? 'oleo · filtrou' : 'oleo · trocou');
    case AMOSTRAS:
      return gravada('amostra · anotada');
    case DESCARTAR:
      return devolver({ ...R['descartada · as amostras'], id });
    case ETIQUETAS:
      return devolver({ ...R['etiquetas · mandadas'], id });
    case CONSERTO:
      S.equipamentos.set(MOLHOS.id, R['equipamento · molhos, com o conserto pedido']);
      return devolver({});
    case AJUSTES: {
      const a = S.ajustes[u.searchParams.get('lojaId') ?? CENTRO.id];
      return devolver(veDuas(S) ? a : { ...a, lojas: soEsta(a.loja) });
    }
    case PROCURAR:
      return devolver(achados(u.searchParams));
    case SALVAR:
      return devolver(gravar(S, corpo));
    case INCLUIR:
      return devolver(comEquipamentos(S, corpo.lojaId, [...S.ajustes[corpo.lojaId].equipamentos, doCadastro(S.ajustes[corpo.lojaId], corpo)]));
    case MUDAR: {
      const { versao: _, ...mudou } = corpo;
      return devolver(comEquipamentos(S, CENTRO.id, S.ajustes[CENTRO.id].equipamentos.map((e) => (e.id === id ? { ...e, ...mudou, versao: `${e.versao}+` } : e))));
    }
  }
  S.desconhecidos.push(rota);
  return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
}
/** O resto do app, vazio. */
function doResto(route, S, metodo, p) {
  if (p === '/modulos/meus') return responder(route, {});
  // A equipe da cozinha, os recolhidos e o "passei mal" têm os roteiros deles. Aqui a peça está desligada, e a porta responde como o servidor.
  if (p.startsWith('/seguranca-alimentos/')) return responder(route, { statusCode: 409, message: 'A segurança dos alimentos ainda não está disponível.', code: 'ALIMENTOS_INDISPONIVEL' }, 409);
  if (p === '/unidades') return responder(route, S.noAlto ? [{ ...soEsta(CENTRO)[0], tipo: 'matriz' }, { ...soEsta(NORTE)[0], tipo: 'filial' }] : []);
  if (p === '/tarefas-instancias/politica-foto') return responder(route, { conclusao: false, parcial: false });
  // O cartão da manutenção, em Tarefas, com o lembrete da loja desligado.
  if (p === '/manutencao/agenda/turno') return responder(route, { itens: [] });
  return responder(route, metodo === 'GET' ? [] : {});
}

const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
/** As consultas de uma leitura, em ordem: {}, { lojaId: '…' }, { lojaId: '…', mes: '2026-12' }… */
const consultas = (S, rota) => S.pedidos.filter((x) => x === rota || x.startsWith(`${rota}?`)).map((x) => Object.fromEntries(new URLSearchParams(x.slice(rota.length))));

/** As provas que os dois roteiros das medidas usam (este e o `kds-medidas.mjs`). */
export const provas = (ok) => ({
  /** Os trechos na tela, até o prazo. */
  async mostra(loc, trechos, rotulo, prazo) {
    const r = await chega(loc, trechos, prazo);
    ok(r.ok, `${rotulo}${r.ok ? '' : ` (falta: ${umaLinha(r.faltam.join(' | '), 300)})`}`);
  },
  semOTrecho: async (loc, trecho, rotulo) => ok(!(await chega(loc, [trecho], 0)).ok, rotulo),
  /** O que veio é isto. Uma função é lida de novo até bater, ou o prazo: a tela muda na hora, e o pedido sai um instante depois. */
  async foi(ler, esperado, rotulo) {
    let veio = ler;
    if (typeof ler === 'function') await ate(() => igual((veio = ler()), esperado), 4000);
    const certo = igual(veio, esperado);
    ok(certo, `${rotulo}${certo ? '' : ` (foi: ${umaLinha(JSON.stringify(veio), 420)})`}`);
  },
  /** O envio mais novo, o de número `n`, esperado até o prazo: o id nasce no aparelho, e o resto do corpo é exatamente este. Devolve o id. */
  async mandou(ler, esperado, rotulo, n = 1) {
    await ate(() => ler().length >= n, 4000);
    const corpos = ler();
    const { id, ...corpo } = corpos.at(-1) ?? {};
    const certo = corpos.length === n && EH_UUID.test(id ?? '') && igual(corpo, esperado);
    ok(certo, `${rotulo}${certo ? '' : ` (${corpos.length} de ${n}; foi: ${umaLinha(JSON.stringify(corpos.at(-1)), 420)})`}`);
    return id;
  },
});
/** O foco está nesta peça. */
export const comOFoco = (loc) => ate(() => loc.evaluate((el) => el === document.activeElement), 3000);

export default async function roteiroCozinha({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  const { mostra, semOTrecho, foi, mandou } = provas(ok);

  async function abrir(w, { S = servidor(), caminho = '/docs?aba=cozinha', espera = '#cozinha-equipamentos' } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900, acceptDownloads: true });
    if (S.noAlto) await comALojaEscolhida(ctx, S.noAlto);
    await relogioEm(ctx, AGORA);
    S.inicio = Date.now();
    await ctx.addInitScript((jwt) => {
      if (!localStorage.getItem('regen_token')) localStorage.setItem('regen_token', jwt);
    }, tokenFalso(PESSOAS[S.quem]));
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
      .catch((e) => naoAbriu(e, { page, erros, S }, `${caminho}, em ${w} px, esperando ${espera}`));
    return { ctx, page, erros, S, main: page.locator('main') };
  }
  const nosAjustes = (w, S = servidor(), lojaId = '') => abrir(w, { S, caminho: `/config/cozinha${lojaId ? `?loja=${lojaId}` : ''}`, espera: '#cozinha-ajustes-titulo' });
  const emTarefas = (w, S, espera = 'main h2:has-text("Medidas da cozinha")') => abrir(w, { S, caminho: '/meu-dia', espera });
  /** A tela que não abriu diz o que mostrava: só "passou o tempo" não conta o motivo. */
  async function naoAbriu(e, { page, erros, S }, onde) {
    const naTela = umaLinha(await page.locator('body').innerText().catch(() => ''), 300);
    const motivos = umaLinha([...erros, ...S.desconhecidos].join(' | '), 300);
    throw new Error(`a tela não abriu (${onde}). Na tela: ${naTela || 'nada'}. Erros: ${motivos || 'nenhum'}.`, { cause: e });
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
  // O título é procurado a partir da seção: por isso ele sai da página, e não da gaveta (que nunca está dentro da seção).
  const secao = (g, nome) => g.locator('section', { has: g.page().getByRole('heading', { name: nome, exact: true }) });
  const campoDoVisor = (d) => d.getByLabel('Quanto marca o visor?', { exact: true });
  /** A escolha da loja dentro da aba e dos ajustes. O menu do app também tem um "Loja". */
  const escolhaDaLoja = (loc) => loc.getByRole('combobox', { name: 'Loja', exact: true });
  /** Escolhe a foto pelo botão da tela, como a pessoa faz. */
  async function escolherFoto(page, d, rotulo = 'Foto do visor') {
    const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 8000 }), d.getByText(rotulo, { exact: true }).click()]);
    await fc.setFiles([fotoDoVisor()]);
  }

  /** A conexão voltou: o navegador avisa a página. */
  const voltouARede = (page, S) => {
    S.semRede = false;
    return page.evaluate(() => window.dispatchEvent(new Event('online')));
  };

  // ───────────────────────────────────────────── o servidor simulado é fiel ao gravado ─────────────
  {
    const S = servidor();
    const antes = R['ajustes · Loja Centro'];
    const gravado = gravar(S, { versao: antes.ajustes.versao, lojaId: CENTRO.id, deNovoMinutos: 15 });
    await foi({ ...gravado.ajustes, versao: '' }, { ...R['ajustes · salvos'].ajustes, versao: '' }, 'gravar os ajustes aqui dá os mesmos valores que o servidor gravou');
    await foi(gravado.oleo, R['ajustes · salvos'].oleo, 'gravar os ajustes aqui dá os mesmos nomes do óleo');
    const novo = doCadastro(antes, { id: ESTUFA.id, nome: ESTUFA.nome, tipo: 'quente', servicoDe: '11:00', servicoAte: '17:00' });
    ok(chaves(novo) === chaves(antes.equipamentos[0]), 'o equipamento incluído aqui tem os mesmos campos do gravado');
  }

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    const tirar = async (page, nome, altura) => {
      if (!LARGURAS_DA_FOTO.includes(w)) return;
      if (altura) await page.setViewportSize({ width: w, height: altura });
      await page.screenshot({ path: foto(`${nome}-${w}.png`) });
      if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
    };

    // a aba, com as duas lojas
    let t = await abrir(w);
    let { page, main } = t;
    await mostra(
      main,
      [
        '1 equipamento fora da faixa e 1 comida fora do tempo de esfriar', 'Geladeira dos molhos: 6,8 °C. Medir de novo às 11:05.', 'Freezer da batata: ninguém mediu às 10:00.', '5 equipamentos', 'Tem de ficar',
        'Abaixo de 5 °C', 'Ninguém mediu ainda', 'Na cozinha agora', 'Passou do tempo', 'Molho da casa, esfriando', 'Faltam 40 min', 'Tem de chegar a 10 °C até as 11:20.', 'Óleo da fritadeira', 'Passou do costume',
        'A planilha de janeiro', '208 vezes', '202 vezes', '180 dias', 'A regra nacional pede 30 dias.',
      ],
      `${w}: a aba com o que está fora, o que falta medir, a cozinha agora e a planilha`,
    );
    let [cartoes, tabela] = [0, 0];
    const umaForma = await ate(async () => {
      cartoes = await main.locator('ul[aria-label="A temperatura de cada equipamento hoje"]').count();
      tabela = await main.locator('table caption', { hasText: 'A temperatura de cada equipamento hoje' }).count();
      return cartoes + tabela === 1;
    }, 3000);
    ok(umaForma && (w >= 640 || cartoes === 1), `${w}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
    await conferir(page, `${w}: a aba`, page.locator('#cozinha-equipamentos'), 'main');
    await tirar(page, 'aba', w < 700 ? 3600 : 2000);

    // a medida, com a pergunta do sinal de menos
    let d = await abrirPainel(page, botao(main, 'Anotar: Freezer da batata'), 'Anotar: freezer da batata', `${w}: anotar a medida`, ['−18 °C ou menos', 'Quem mede', 'Helena Prado', 'Hora', '10:4', 'Foto do visor']);
    await campoDoVisor(d).fill('18,4');
    await mostra(d, ['Faltou o sinal de menos?', 'É −18,4 °C', 'É 18,4 °C mesmo'], `${w}: o freezer sem o sinal de menos vira pergunta`);
    await conferir(page, `${w}: a pergunta do sinal`, botao(d, 'É 18,4 °C mesmo'));
    await tirar(page, 'pergunta');
    await campoDoVisor(d).fill('-12');
    await mostra(d, ['Fora da faixa', 'Anoto assim mesmo e peço outra medida às 11:1'], `${w}: fora da faixa, diz que pede outra`);
    await escolherFoto(page, d);
    await mostra(d, ['Li 3,1 °C, e você escreveu −12 °C. Vale o que você confirmar.', 'Usar 3,1 °C', 'Tirar outra foto', 'Tirar a foto daqui'], `${w}: a foto que leu outro número diz os dois`);
    await conferir(page, `${w}: a medida com a foto`, d.getByAltText('A foto do visor', { exact: true }));
    await tirar(page, 'medida-com-a-foto');
    await esc(page, d, null, `${w}: a medida`);

    // a gaveta do equipamento: o que conferir, a comida, a terceira vez, hoje, antes e a regra
    let g = await abrirPainel(page, botao(main, 'Abrir: Geladeira dos molhos'), 'Geladeira dos molhos', `${w}: a gaveta do equipamento`, [
      '6,8 °C. Tem de ficar: abaixo de 5 °C', 'É a terceira vez neste mês.', 'O que conferir', 'A porta fecha até o fim?', 'E a comida que estava dentro?', 'Quem decide é quem responde pela cozinha. Eu anoto.', 'Segue em uso',
      'A terceira vez', 'Abrir pedido de manutenção', 'Ainda não chegou a hora', 'Antes, neste mês', 'Quinta, 07/01, às 17:02', 'RDC 216/2004, da Anvisa, item 4.8.16',
    ]);
    await tirar(page, 'gaveta', w < 700 ? 2600 : 1700);
    d = await abrirPainel(page, botao(g, 'Corrigir a medida das 10:35'), 'Corrigir: geladeira dos molhos', `${w}: corrigir`, ['Estava escrito', '6,8 °C, às 10:35', 'A medida de antes continua à vista, com este motivo.']);
    await tirar(page, 'corrigir');
    await esc(page, d, g, `${w}: corrigir`);
    d = await abrirPainel(page, botao(g, 'Anotar a medida'), 'Anotar: geladeira dos molhos', `${w}: medir de novo, pela gaveta`, ['Abaixo de 5 °C']);
    await esc(page, d, g, `${w}: medir de novo, pela gaveta`);
    await esc(page, g, null, `${w}: a gaveta do equipamento`);

    // a foto que ficou na medida
    g = await abrirPainel(page, botao(main, 'Abrir: Geladeira das carnes'), 'Geladeira das carnes', `${w}: o equipamento na faixa`, ['3,1 °C, na faixa', 'A próxima é às 17:00.']);
    d = await abrirPainel(page, botao(g, 'Ver a foto da medida das 10:02'), 'A foto do visor, às 10:02', `${w}: a foto da medida`);
    ok(await ate(() => d.getByAltText('O visor às 10:02: 3,1 °C', { exact: true }).evaluate((i) => i.naturalWidth > 0), 5000), `${w}: a foto da medida abre`);
    await esc(page, d, g, `${w}: a foto da medida`);
    await esc(page, g, null, `${w}: o equipamento na faixa`);

    // a planilha do mês e a do mês em que ninguém mediu
    g = await abrirPainel(page, botao(main, 'Ver os brancos e o que saiu'), 'A planilha de janeiro', `${w}: a planilha`, [
      '202 de 208 medidas feitas', 'O que ficou em branco continua em branco, também no PDF.', 'terça, 19/01, às 10:00', 'Continua fora.', 'O que esfriou', 'Ainda está esfriando.', 'Troquei, com 260 porções. Rafael S.',
    ]);
    await tirar(page, 'planilha', w < 700 ? 2600 : 1700);
    await g.getByLabel('Mês', { exact: true }).selectOption('2026-12');
    g = painel(page, 'A planilha de dezembro de 2026');
    await mostra(g, ['0 de 48 medidas feitas', 'quinta, 31/12/2026, às 17:00', 'Mostrar mais 28', 'Nenhuma.'], `${w}: o mês em que ninguém mediu`);
    await botao(g, 'Mostrar mais 28').click();
    ok(await ate(async () => (await secao(g, 'Em branco').locator('li').count()) === 48), `${w}: "Mostrar mais" traz os 48 brancos`);
    await conferir(page, `${w}: a planilha de dezembro`, g);
    await esc(page, g, null, `${w}: a planilha`);

    // o que está na cozinha agora
    d = await abrirPainel(page, botao(main, 'Comida esfriando'), 'Comida esfriando', `${w}: a comida que saiu do fogo`, ['O que está esfriando?', 'Saiu do fogo às (opcional)', 'Sem a hora, conto a partir de agora.']);
    await esc(page, d, null, `${w}: a comida que saiu do fogo`);
    d = await abrirPainel(page, botao(main, 'O que foi feito: caldo de feijão'), 'O que foi feito: caldo de feijão', `${w}: a comida que passou do tempo`, [
      'Passou do tempo', 'Tinha de chegar a 10 °C até as 10:30. Saiu do fogo às 08:30.', 'A regra nacional não diz o que fazer.', 'O que mais foi feito (opcional)',
    ]);
    await tirar(page, 'comida');
    await esc(page, d, null, `${w}: a comida que passou do tempo`);
    d = await abrirPainel(page, botao(main, 'Tirar da lista: molho da casa'), 'Tirar da lista: molho da casa', `${w}: tirar da lista`, ['É para o que foi anotado por engano.']);
    await esc(page, d, null, `${w}: tirar da lista`);
    d = await abrirPainel(page, botao(main, 'Anotar: óleo da fritadeira'), 'O óleo da fritadeira', `${w}: o óleo`, ['412 porções desde terça, 12/01.', 'Continua contando as porções', 'Por foto, não digo se está bom.']);
    await d.getByRole('radio', { name: /^Troquei/ }).check();
    await conferir(page, `${w}: a troca do óleo`, d.getByLabel('Quanto entrou de óleo de soja, em litros (opcional)', { exact: true }));
    await tirar(page, 'oleo');
    await esc(page, d, null, `${w}: o óleo`);

    // a outra loja: a regra que vem aí e as amostras do almoço
    await escolhaDaLoja(page).selectOption(NORTE.id);
    await mostra(
      main,
      ['A regra nova de São Paulo começa em 01/02/2027 (faltam 13 dias)', 'Abrir a Portaria CVS 3/2026, de São Paulo', 'Tudo na faixa', 'A próxima rodada é às 11:30.', 'Balcão frio do almoço', 'Amostras de segunda, 18/01', 'As amostras já podem ser descartadas.'],
      `${w}: a outra loja, com a regra que vem aí e as amostras`,
    );
    await conferir(page, `${w}: a outra loja`, botao(main, 'Anotar as amostras do almoço'), 'main');
    await tirar(page, 'outra-loja', w < 700 ? 3600 : 2000);
    d = await abrirPainel(page, botao(main, 'Anotar as amostras do almoço'), 'As amostras do almoço', `${w}: as amostras do almoço`, ['Os pratos, um por linha', 'Nenhum prato escrito.', 'Quantos gramas de cada (em branco: 100)', 'art. 99, IV, página 21']);
    await tirar(page, 'amostras');
    await esc(page, d, null, `${w}: as amostras do almoço`);
    d = await abrirPainel(page, botao(main, 'Descartei: amostras de quinta, 14/01'), DE_QUINTA.titulo, `${w}: descartar as amostras`, ['As 8 amostras são de arroz, feijão, frango grelhado', 'Fica anotado que você descartou, com a hora de agora.']);
    await esc(page, d, null, `${w}: descartar as amostras`);
    await fim(t, `${w}: a aba`);

    // a rotina desligada, a leitura que falhou, e as medidas guardadas neste aparelho
    t = await abrir(w, { S: servidor({ quem: 'gerente', aba: R['aba · desligada'] }), espera: 'text="A rotina das medidas está desligada"' });
    await conferir(t.page, `${w}: a rotina desligada`, t.main.getByRole('link', { name: 'Ligar a rotina', exact: true }), 'main');
    await tirar(t.page, 'desligada');
    await fim(t, `${w}: a rotina desligada`);
    t = await abrir(w, { S: servidor({ quem: 'equipe', falhas: { [ABA]: 1 } }), espera: 'text="Não consegui carregar as medidas agora."' });
    ({ page, main } = t);
    await conferir(page, `${w}: a leitura que falhou`, botao(main, 'Tentar de novo'), 'main');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['5 equipamentos'], `${w}: tentar de novo traz a lista`);
    const guardar = async (nome, valor, pergunta = 'Quanto marca o visor?') => {
      const q = painel(page, `Anotar: ${nome}`);
      await q.getByLabel(pergunta, { exact: true }).fill(valor);
      await botao(q, 'Anotar').click();
      return sumiu(q);
    };
    t.S.semRede = true;
    await botao(main, 'Anotar: Freezer da batata').click();
    ok(await guardar('freezer da batata', '-18,4'), `${w}: sem conexão, a medida fica no aparelho`);
    t.S.proximas[ANOTAR] = [R['recusa · desligada']];
    await voltouARede(page, t.S);
    await mostra(main, ['Esta medida não entrou. Freezer da batata: −18,4 °C, às 10:4', 'A rotina das medidas está desligada nesta loja.', 'Tirar daqui'], `${w}: a medida que o servidor recusou fica à vista, com o motivo`);
    t.S.semRede = true;
    await botao(main, 'Anotar a medida: molho da casa').click();
    ok(await guardar('molho da casa', '14', 'Quanto marca agora?'), `${w}: a da comida que esfria também fica`);
    await mostra(main, ['1 medida guardada neste aparelho', 'Molho da casa: 14 °C, às 10:4', 'Sobe sozinha quando a conexão voltar.', 'Sem conexão com o servidor. A lista é a da leitura de antes.'], `${w}: a que espera a conexão`);
    await semAvisos(page);
    await conferir(page, `${w}: as medidas guardadas`, botao(main, 'Tentar agora'), 'main');
    await tirar(page, 'guardadas', w < 700 ? 4200 : 2200);
    await fim(t, `${w}: as medidas guardadas`);

    // os ajustes
    t = await nosAjustes(w);
    ({ page, main } = t);
    await mostra(
      main,
      [
        '5 equipamentos em uso', 'Horas de medir', '11:00, 13:00, 15:00 e 17:00', 'A rotina das medidas', 'Pedir as medidas', 'Fica em branco', 'As faixas', 'Você pode apertar, e não afrouxar.', 'Batata com queijo', 'Óleo de soja',
        'Cardápio, etiqueta e entrega', 'Avisar na impressão da etiqueta', 'Frase do consumo imediato', 'Sai na via do pacote. Aqui a regra não pede.', 'Ligue a frase para escolher.', 'Sempre "não informado"',
        'Guardar as planilhas por', 'Sensor automático de temperatura', 'Última mudança dos ajustes: Marina Lopes',
      ],
      `${w}: os ajustes`,
    );
    await conferir(page, `${w}: os ajustes`, page.locator('#cozinha-ajustes-titulo'), 'main');
    await tirar(page, 'ajustes', w < 700 ? 5500 : 3200);
    g = await abrirPainel(page, botao(main, 'Incluir equipamento'), 'Incluir equipamento', `${w}: incluir equipamento`, ['Nome', 'Geladeira ou câmara fria', 'Freezer', 'Estufa ou balcão quente', 'Balcão frio']);
    await g.getByRole('radio', { name: /^Estufa ou balcão quente/ }).check();
    await mostra(g, ['Começo do serviço', 'Fim do serviço', 'No mínimo, em °C (opcional)', 'Em branco: acima de 60 °C.', 'Quente, acima de 60 °C, por até 6 horas.'], `${w}: a estufa pede o começo e o fim do serviço`);
    await conferir(page, `${w}: incluir uma estufa`, g.getByLabel('Fim do serviço', { exact: true }));
    await g.getByRole('radio', { name: /^Outras horas/ }).check();
    await botao(g, 'Outra hora').click();
    await conferir(page, `${w}: as horas só deste equipamento`, g.getByLabel('Medida 2', { exact: true }));
    await tirar(page, 'incluir', w < 700 ? 1500 : 1300);
    await esc(page, g, null, `${w}: incluir equipamento`);
    d = await abrirPainel(page, botao(main, 'Escolher os produtos'), 'O que vai na fritadeira', `${w}: escolher os produtos`, ['Produto do cardápio', '2 escolhidos.', 'Brownie de nozes', 'X-salada']);
    await tirar(page, 'produtos');
    await esc(page, d, null, `${w}: escolher os produtos`);
    d = await abrirPainel(page, botao(main, 'Trocar o óleo do estoque'), 'O óleo no estoque', `${w}: escolher o óleo`, ['Insumo', 'Óleo de algodão']);
    await esc(page, d, null, `${w}: escolher o óleo`);
    await main.getByLabel('Guardar as planilhas por', { exact: true }).selectOption('1825');
    await mostra(main, ['1 alteração ainda não salva', 'Para trocar de loja, resolva antes as alterações que estão na barra do pé da tela.'], `${w}: a barra do que não foi salvo`);
    await conferir(page, `${w}: a barra dos ajustes`, botao(main, 'Salvar alterações'), 'main');
    await tirar(page, 'barra');
    await botao(main, 'Descartar').click();
    await escolhaDaLoja(page).selectOption(NORTE.id);
    await mostra(main, ['A amostra do almoço', 'A loja serve por quilo, self-service ou bufê', 'Em São Paulo, a partir de 01/02, são no mínimo 2.', 'Portaria CVS 3/2026, de São Paulo, art. 99, VI, página 21'], `${w}: os ajustes da outra loja, com a amostra`);
    await conferir(page, `${w}: os ajustes da outra loja`, page.locator('#cozinha-ajustes-titulo'), 'main');
    await fim(t, `${w}: os ajustes`);

    // Tarefas
    t = await emTarefas(w, servidor({ quem: 'equipe' }));
    await mostra(t.main, ['Medidas da cozinha', 'Geladeira dos molhos', '6,8 °C', 'Medir de novo às 11:05. Abaixo de 5 °C.', 'Freezer da batata', 'Era às 10:00. −18 °C ou menos.', 'Molho da casa, esfriando', 'Abrir a cozinha'], `${w}: Tarefas, com o que pede uma medida agora`);
    await conferir(t.page, `${w}: Tarefas`, botao(t.main, 'Anotar a medida: Freezer da batata'), 'main');
    await tirar(t.page, 'tarefas', w < 700 ? 1500 : 1100);
    await fim(t, `${w}: Tarefas`);
  }

  // ───────────────────────────────────────────── anotar, decidir, consertar e corrigir ─────────────
  {
    const t = await abrir(1280, { S: servidor({ quem: 'equipe' }) });
    const { page, S, main } = t;
    ok(!(await escolhaDaLoja(page).count()) && !(await main.getByRole('link', { name: 'Ajustes', exact: true }).count()), 'a equipe vê só a loja dela, sem o caminho dos ajustes');
    await foi(() => consultas(S, ABA), [{}], 'a aba é lida uma vez, sem pedir loja');

    // o freezer sem o sinal
    await botao(main, 'Anotar: Freezer da batata').click();
    let d = painel(page, 'Anotar: freezer da batata');
    const campo = campoDoVisor(d);
    ok(await comOFoco(campo), 'o quadro abre com o foco no número do visor');
    ok(await botao(d, 'Anotar').isDisabled(), 'sem o número, não há o que anotar');
    await campo.fill('18.44 °C');
    ok((await campo.inputValue()) === '18,4', 'o campo aceita só o número, com vírgula e uma casa');
    await campo.press('Enter');
    ok((await botao(d, 'Anotar').isDisabled()) && !envios(S, ANOTAR).length, 'com a pergunta do sinal aberta, nada é mandado, nem pelo Enter');
    await page.mouse.click(6, 6);
    ok(await d.isVisible(), 'tocar fora não fecha o quadro: o número escrito não se perde');
    await botao(d, 'Trocar o sinal: menos ou mais').click();
    ok((await campo.inputValue()) === '-18,4', 'o botão do sinal põe o menos que o teclado do celular não tem');
    await mostra(d, ['Na faixa'], 'com o sinal, a tela diz que está na faixa');
    const soltar = segurar(S, ANOTAR);
    S.aba = R['aba · tudo medido'];
    await botao(d, 'Anotar').click();
    await mostra(d, ['Um instante…'], 'enquanto manda, o botão diz');
    await campo.press('Enter');
    soltar();
    ok((await avisou(page, 'Anotado, com a hora de agora.')) && (await sumiu(d)), 'anotado: o recado do servidor, e o quadro fecha');
    await mandou(() => envios(S, ANOTAR), { equipamentoId: BATATA.id, valor: '-18,4' }, 'a medida vai uma vez só: o equipamento e o número, sem hora (é a do servidor)');
    await mostra(main, ['Tudo na faixa', 'A próxima rodada é às 11:00.'], 'depois de anotar, a lista é lida de novo');

    // o que não é engano
    S.aba = null;
    await page.reload();
    await botao(main, 'Anotar: Freezer da batata').click();
    d = painel(page, 'Anotar: freezer da batata');
    await campoDoVisor(d).fill('18,4');
    await botao(d, 'É 18,4 °C mesmo').click();
    await mostra(d, ['Fora da faixa'], 'o freezer que parou: a pessoa confirma, e está fora da faixa');
    S.proximas[ANOTAR] = [R['anotada · fora da faixa']];
    await botao(d, 'Anotar').click();
    await mostra(painel(page, 'Freezer da batata'), ['Hoje', 'Congelado a −18 °C ou menos.'], 'fora da faixa abre a gaveta do equipamento');
    await mandou(() => envios(S, ANOTAR), { equipamentoId: BATATA.id, valor: '18,4', confirmado: true }, 'o "é isso mesmo" vai junto do número', 2);
    await page.keyboard.press('Escape');
    // a pergunta que só o servidor faz (o cadastro mudou depois que a tela abriu)
    await botao(main, 'Anotar: Geladeira dos molhos').click();
    d = painel(page, 'Anotar: geladeira dos molhos');
    await campoDoVisor(d).fill('18,4');
    if (await botao(d, 'É 18,4 °C mesmo').count()) await botao(d, 'É 18,4 °C mesmo').click();
    S.proximas[ANOTAR] = [R['recusa · faltou o sinal']];
    await botao(d, 'Anotar').click();
    await mostra(d, [R['recusa · faltou o sinal'].message, 'É −18,4 °C'], 'a pergunta do servidor aparece no próprio quadro');
    ok(await botao(d, 'Anotar').isDisabled(), 'e a medida espera a resposta');
    const primeira = envios(S, ANOTAR).at(-1).id;
    await botao(d, 'É 18,4 °C mesmo').click();
    await botao(d, 'Anotar').click();
    await sumiu(d);
    const segunda = await mandou(() => envios(S, ANOTAR), { equipamentoId: MOLHOS.id, valor: '18,4', confirmado: true }, 'respondida, a medida vai com a confirmação', 4);
    ok(segunda === primeira, 'e com o mesmo id da tentativa de antes');
    ok(await avisou(page, 'Anotado: 8,4 °C, fora da faixa. Medir de novo às 11:12.'), 'o recado diz a hora de medir de novo');

    // a comida
    let g = painel(page, 'Geladeira dos molhos');
    const comida = secao(g, 'E a comida que estava dentro?');
    await mostra(comida, ['A regra nacional não diz o que fazer.', 'Quem decide é quem responde pela cozinha. Eu anoto.'], 'a comida: a regra, e quem decide');
    await comida.getByLabel('O que mais foi feito (opcional)', { exact: true }).fill('x');
    await botao(comida, 'Descartei').click();
    await mostra(comida, ['Escreva o que foi feito com pelo menos 2 letras, ou deixe em branco.'], 'uma letra só não vira anotação');
    ok(!envios(S, DECIDIR).length, 'e nada é mandado');
    await comida.getByLabel('O que mais foi feito (opcional)', { exact: true }).fill('');
    S.cortes[DECIDIR] = 1;
    await botao(comida, 'Separei').click();
    await mostra(comida, ['Sem conexão com o servidor. Não deu para confirmar: tente de novo, e nada entra duas vezes.'], 'sem resposta, a tela não diz que anotou');
    const semConfirmar = envios(S, DECIDIR)[0].id;
    await botao(comida, 'Separei').click();
    await mostra(comida, ['Já anotado', 'Separei. Rafael S., às 10:41.'], 'a decisão aparece com quem decidiu e a hora');
    const MEDIDA_FORA = R['equipamento · molhos'].comida.medidaId;
    ok((await mandou(() => envios(S, DECIDIR), { medidaId: MEDIDA_FORA, destino: 'separei' }, 'a decisão leva a medida que ficou fora e o destino', 2)) === semConfirmar, 'e a segunda tentativa vai com o mesmo id');
    await comida.getByLabel('O que mais foi feito (opcional)', { exact: true }).fill('  passei para a outra geladeira ');
    await botao(comida, 'Anotar').click();
    ok(await ate(() => envios(S, DECIDIR).length === 3), 'a nota vai sozinha');
    await mandou(() => envios(S, DECIDIR), { medidaId: MEDIDA_FORA, nota: 'passei para a outra geladeira' }, 'só com o que a pessoa escreveu, sem destino', 3);

    // o conserto
    const conserto = secao(g, 'A terceira vez');
    S.cortes[CONSERTO] = 1;
    await botao(conserto, 'Abrir pedido de manutenção').click();
    await mostra(conserto, ['Sem conexão com o servidor. Não deu para confirmar: tente de novo, e nada entra duas vezes.'], 'sem resposta, a tela não diz que abriu');
    const doConserto = envios(S, CONSERTO)[0].id;
    await semAvisos(page);
    await botao(conserto, 'Abrir pedido de manutenção').click();
    await mostra(conserto, ['Pedido aberto', 'Acompanhe em Tarefas › Manutenção.'], 'o pedido de conserto abre');
    ok((await mandou(() => envios(S, CONSERTO), R['equipamento · molhos'].conserto.pedido, 'com as três medidas escritas e o equipamento', 2)) === doConserto, 'e com o mesmo id da tentativa de antes');
    ok(S.envios.filter((e) => e.rota === CONSERTO).every((e) => e.loja === CENTRO.id), 'na loja do equipamento');
    await page.keyboard.press('Escape');
    await botao(main, 'Abrir: Geladeira dos molhos').click();
    await mostra(conserto, ['Já há um pedido aberto desde hoje, às 10:41'], 'quem abre a gaveta depois vê o pedido que já existe');
    ok(!(await botao(conserto, 'Abrir pedido de manutenção').count()), 'e não abre outro');
    await page.keyboard.press('Escape');

    // corrigir
    await botao(main, 'Abrir: Geladeira das carnes').click();
    g = painel(page, 'Geladeira das carnes');
    await botao(g, 'Corrigir a medida das 10:02').click();
    d = painel(page, 'Corrigir: geladeira das carnes');
    const marcava = d.getByLabel('Quanto o visor marcava?', { exact: true });
    await marcava.fill('3,1');
    await d.getByLabel('Por que corrigir', { exact: true }).fill('li o visor da geladeira do lado');
    await mostra(d, ['É o mesmo número que já está escrito.'], 'o mesmo número não é correção');
    ok(await botao(d, 'Corrigir').isDisabled(), 'e o botão não manda');
    await marcava.fill('3,7');
    await botao(d, 'Corrigir').click();
    ok((await avisou(page, 'Corrigida para 3,7 °C. A de antes continua à vista.')) && (await sumiu(d)), 'corrigida, com o recado do servidor');
    await mandou(() => envios(S, CORRIGIR), { valor: '3,7', motivo: 'li o visor da geladeira do lado' }, 'a correção leva o número e o motivo');
    ok(S.envios.at(-1).p.includes(R['equipamento · carnes'].hoje[0].id), 'da medida certa');
    await mostra(g, ['3,7 °C', 'Corrigida por Rafael S.: antes, 3,1 °C. Motivo: li o visor da geladeira do lado.'], 'a gaveta mostra a de agora e a de antes');
    await botao(g, 'Corrigir a medida das 10:02').click();
    await marcava.fill('3,9');
    await d.getByLabel('Por que corrigir', { exact: true }).fill('outro motivo');
    S.proximas[CORRIGIR] = [R['recusa · outra pessoa já corrigiu']];
    await botao(d, 'Corrigir').click();
    ok((await avisou(page, R['recusa · outra pessoa já corrigiu'].message)) && (await sumiu(d)), 'o que outra pessoa já corrigiu: o quadro fecha, com o motivo, e a gaveta é lida de novo');
    await fim(t, 'anotar, decidir e corrigir');
  }

  // ───────────────────────────────────────────── a foto propõe, a pessoa confirma ─────────────
  {
    const t = await abrir(1280, { S: servidor({ quem: 'equipe' }) });
    const { page, S, main } = t;
    const [lida, semLeitura] = [R['foto · lida'], R['foto · sem leitura']];
    const abrirOQuadro = async () => {
      await semAvisos(page);
      if (await painel(page, 'Geladeira dos molhos').count()) await page.keyboard.press('Escape');
      await botao(main, 'Anotar: Geladeira dos molhos').click();
      return painel(page, 'Anotar: geladeira dos molhos');
    };
    let d = await abrirOQuadro();
    const soltar = segurar(S, FOTO);
    await escolherFoto(page, d);
    await mostra(d, ['Lendo a foto…', 'Seguir sem a foto'], 'a foto está sendo lida, e dá para seguir sem ela');
    soltar();
    await mostra(d, ['Li 3,1 °C. É isso?', 'Na faixa'], 'a leitura propõe o número');
    ok((await campoDoVisor(d).inputValue()) === '3,1', 'e ele entra no campo que estava em branco');
    await foi(() => envios(S, FOTO), [{ file: 'visor.jpg' }], 'a foto sobe reduzida, em JPG');
    ok(!envios(S, ANOTAR).length, 'nada é anotado antes de a pessoa confirmar');
    await botao(d, 'Anotar').click();
    await sumiu(d);
    await mandou(() => envios(S, ANOTAR), { equipamentoId: MOLHOS.id, valor: '3,1', lido: 3.1, fotoRef: lida.fotoRef }, 'a medida leva a foto, o número lido e o confirmado');

    d = await abrirOQuadro();
    await campoDoVisor(d).fill('4');
    await escolherFoto(page, d);
    await mostra(d, ['Li 3,1 °C, e você escreveu 4 °C. Vale o que você confirmar.'], 'o número da pessoa não é trocado pelo da foto');
    ok((await campoDoVisor(d).inputValue()) === '4', 'o campo continua com o dela');
    await botao(d, 'Anotar').click();
    await sumiu(d);
    await mandou(() => envios(S, ANOTAR), { equipamentoId: MOLHOS.id, valor: '4', lido: 3.1, fotoRef: lida.fotoRef }, 'os dois números vão ao registro', 2);

    d = await abrirOQuadro();
    S.proximas[FOTO] = [semLeitura];
    await escolherFoto(page, d);
    await mostra(d, [semLeitura.texto], 'a foto que não deu para ler fica como prova');
    ok(await botao(d, 'Anotar').isDisabled(), 'e a pessoa escreve o número');
    await campoDoVisor(d).fill('3,6');
    await botao(d, 'Anotar').click();
    await sumiu(d);
    await mandou(() => envios(S, ANOTAR), { equipamentoId: MOLHOS.id, valor: '3,6', fotoRef: semLeitura.fotoRef }, 'sem leitura, a medida leva a foto e não leva número lido', 3);

    // só a foto mais nova vale (V64), e a foto que não subiu não vai na medida
    d = await abrirOQuadro();
    const soltarAPrimeira = segurar(S, FOTO);
    await escolherFoto(page, d);
    await mostra(d, ['Lendo a foto…'], 'a primeira foto demora');
    S.proximas[FOTO] = [semLeitura];
    // A primeira já passou pelo portão; a segunda leva a resposta que está na vez.
    await escolherFoto(page, d, 'Tirar outra foto');
    await mostra(d, [semLeitura.texto], 'a segunda foto responde antes');
    soltarAPrimeira();
    await dormir(600);
    ok((await campoDoVisor(d).inputValue()) === '' && (await chega(d, [semLeitura.texto], 0)).ok, 'a resposta da primeira foto, que chega depois, não entra');
    S.semRede = true;
    await escolherFoto(page, d, 'Tirar outra foto');
    await mostra(d, ['Sem conexão: a foto não foi enviada. Escreva o que o visor marca.'], 'sem conexão, a tela diz que a foto não foi');
    S.semRede = false;
    await campoDoVisor(d).fill('3,5');
    await botao(d, 'Anotar').click();
    await sumiu(d);
    await mandou(() => envios(S, ANOTAR), { equipamentoId: MOLHOS.id, valor: '3,5' }, 'e a medida vai sem foto nenhuma', 4);
    await fim(t, 'a foto do visor');
  }

  // ───────────────────────────────────────────── sem conexão: a medida fica no aparelho e sobe uma vez só ───
  {
    // O relógio do servidor está um minuto e meio na frente do deste aparelho.
    const t = await abrir(1280, { S: servidor({ quem: 'equipe', naFrente: 90_000 }) });
    const { page, S, main } = t;
    const anotarNaBatata = async (valor) => {
      await botao(main, 'Anotar: Freezer da batata').click();
      const d = painel(page, 'Anotar: freezer da batata');
      await campoDoVisor(d).fill(valor);
      await botao(d, 'Anotar').click();
      return sumiu(d);
    };
    S.semRede = true;
    const quando = relogioDoServidor(S);
    ok(await anotarNaBatata('-18,4'), 'sem conexão, a medida é aceita');
    ok(await avisou(page, AVISO_GUARDADA), 'a tela diz que guardou, com a hora de agora');
    await mostra(main, ['1 medida guardada neste aparelho', 'Freezer da batata: −18,4 °C, às 10:4', '−18,4 °C, guardada neste aparelho'], 'e mostra a medida guardada, na faixa e na linha do equipamento');
    ok(!envios(S, ANOTAR).length, 'nada chegou ao servidor');
    ok(!(await page.evaluate(() => JSON.stringify(Object.entries(localStorage)).includes('18,4'))), 'e a medida não fica no localStorage');

    // o aparelho recarrega, ainda sem conexão
    S.tentou = [];
    await page.reload();
    await mostra(main, ['1 medida guardada neste aparelho', 'Freezer da batata: −18,4 °C', 'As medidas feitas sem conexão ficam guardadas neste aparelho e sobem sozinhas.'], 'a página recarregada sem conexão continua com a medida');
    ok(!(await main.locator('#cozinha-equipamentos').count()), 'e a lista que não foi lida não vira "nenhum equipamento"');
    // A medida aparece antes de a primeira tentativa sair. Se a conexão voltasse aqui, a tela de quem saiu ainda a mandaria no meio da troca (ERR-2047).
    ok(await ate(() => S.tentou.includes(ANOTAR)), 'a página recarregada tenta mandar, e a medida continua no aparelho');

    // quem é da outra loja entra no mesmo aparelho: a medida não é dela
    const trocarDePessoa = async (quem) => {
      S.quem = quem;
      await page.evaluate((jwt) => localStorage.setItem('regen_token', jwt), tokenFalso(PESSOAS[quem]));
      S.semRede = false;
      await page.reload();
      await page.locator('#cozinha-equipamentos').waitFor({ state: 'visible', timeout: 20000 });
    };
    await trocarDePessoa('doNorte');
    await ate(() => consultas(S, LOJAS).length > 0);
    await dormir(500);
    ok(!(await chega(main, ['guardada neste aparelho'], 0)).ok && !envios(S, ANOTAR).length, 'quem só vê a outra loja não vê a medida, e ela não sobe por essa pessoa');

    // e volta quem é da loja: ela sobe sozinha, uma vez, com quem mediu e a hora em que mediu
    S.cortes[ANOTAR] = 1;
    await trocarDePessoa('equipe');
    ok(await ate(() => envios(S, ANOTAR).length === 1), 'quem é da loja entra, e a medida sobe sozinha');
    await mostra(main, ['1 medida guardada neste aparelho'], 'a resposta se perdeu: a medida continua guardada');
    await botao(main, 'Tentar agora').click();
    ok(await ate(async () => !(await chega(main, ['guardada neste aparelho'], 0)).ok), 'na outra tentativa ela entra, e a faixa some');
    const [antes, depois] = envios(S, ANOTAR);
    ok(antes?.id === depois?.id && envios(S, ANOTAR).length === 2, 'as duas tentativas levam o mesmo id: nada entra duas vezes');
    const { medidoEm, margemMs, id: _, ...resto } = depois ?? {};
    await foi(resto, { equipamentoId: BATATA.id, valor: '-18,4', quemId: RAFAEL.id }, 'a medida guardada diz quem mediu');
    const desvio = Date.parse(medidoEm) - quando;
    ok(/Z$/.test(medidoEm ?? '') && desvio >= -3000 && desvio < 20_000, `e a hora em que foi feita, no relógio do servidor (${desvio} ms depois de tocar)`);
    ok(Number.isInteger(margemMs) && margemMs >= 0 && margemMs <= 600_000, `com a margem do acerto (${margemMs} ms)`);
    await foi(antes, depois, 'a hora e a margem não mudam de uma tentativa para a outra');
    ok(S.envios.filter((e) => e.rota === ANOTAR).every((e) => e.loja === CENTRO.id), 'a medida vai para a loja em que foi feita');

    // a que o servidor recusa fica à vista até alguém resolver
    S.semRede = true;
    await semAvisos(page);
    await anotarNaBatata('-19');
    S.proximas[ANOTAR] = [R['recusa · desligada'], R['recusa · desligada']];
    await voltouARede(page, S);
    await mostra(main, ['Esta medida não entrou. Freezer da batata: −19 °C', R['recusa · desligada'].message], 'a medida recusada fica, com o motivo');
    const recusadas = envios(S, ANOTAR).length;
    await voltouARede(page, S);
    await dormir(400);
    ok(envios(S, ANOTAR).length === recusadas, 'e não volta ao servidor sozinha');
    await botao(main, 'Tentar de novo: Freezer da batata').click();
    ok(await ate(() => envios(S, ANOTAR).length === recusadas + 1), 'só quando a pessoa pede');
    await botao(main, 'Tirar daqui: Freezer da batata').click();
    ok(await ate(async () => !(await chega(main, ['Esta medida não entrou.'], 0)).ok), '"Tirar daqui" tira');
    await page.reload();
    await mostra(main, ['5 equipamentos'], 'a página recarrega');
    await semOTrecho(main, 'Esta medida não entrou.', 'e ela não volta');
    await fim(t, 'sem conexão');
  }

  // ───────────────────────────────────────────── a cozinha agora: o que esfria, o óleo e as amostras ─────────
  {
    const t = await abrir(1280);
    const { page, S, main } = t;
    const enviarNo = async (d, nome) => {
      await botao(d, nome).click();
      return sumiu(d);
    };
    await botao(main, 'Comida esfriando').click();
    let d = painel(page, 'Comida esfriando');
    await d.getByLabel('O que está esfriando?', { exact: true }).fill('  Molho da casa ');
    await d.getByLabel('Saiu do fogo às (opcional)', { exact: true }).fill('10:20');
    ok((await enviarNo(d, 'Anotar')) && (await avisou(page, 'Anotado. Meça de novo antes de o tempo acabar.')), 'a comida que saiu do fogo');
    await mandou(() => envios(S, ESFRIAR), { lojaId: CENTRO.id, nome: 'Molho da casa', saiuHora: '10:20' }, 'vai com o nome, a hora e a loja que está na tela');
    await botao(main, 'Comida esfriando').click();
    await d.getByLabel('O que está esfriando?', { exact: true }).fill('Arroz');
    await enviarNo(d, 'Anotar');
    await mandou(() => envios(S, ESFRIAR), { lojaId: CENTRO.id, nome: 'Arroz' }, 'sem a hora, ela não vai: o servidor conta de agora', 2);

    await botao(main, 'Anotar a medida: molho da casa').click();
    d = painel(page, 'Anotar: molho da casa');
    await mostra(d, ['A 10 °C até as 11:20', '27 °C', 'Se passar das 11:20 sem chegar, aviso.'], 'a medida do que esfria diz até que hora');
    ok(!(await d.getByText('Foto do visor', { exact: true }).count()), 'sem foto: não há visor');
    await d.getByLabel('Quanto marca agora?', { exact: true }).fill('14');
    await enviarNo(d, 'Anotar');
    await mandou(() => envios(S, ANOTAR), { esfriamentoId: MOLHO.id, valor: '14' }, 'a medida do que esfria');
    await botao(main, 'Tirar da lista: molho da casa').click();
    d = painel(page, 'Tirar da lista: molho da casa');
    ok((await enviarNo(d, 'Tirar da lista')) && (await avisou(page, 'Saiu da lista.')), 'tirar da lista');
    ok(S.envios.at(-1).rota === TIRAR && S.envios.at(-1).p.includes(MOLHO.id) && igual(S.envios.at(-1).corpo, {}), 'o que foi anotado por engano sai, sem mais nada no pedido');
    await botao(main, 'O que foi feito: caldo de feijão').click();
    d = painel(page, 'O que foi feito: caldo de feijão');
    await d.getByLabel('O que mais foi feito (opcional)', { exact: true }).fill('esfriou em duas assadeiras');
    await botao(d, 'Descartei').click();
    ok(await sumiu(d), 'a decisão da comida que passou do tempo fecha o quadro');
    await mandou(() => envios(S, DECIDIR), { esfriamentoId: CALDO.id, destino: 'descartei', nota: 'esfriou em duas assadeiras' }, 'com o destino e o que a pessoa escreveu');

    // o óleo: a troca entra, e a baixa do estoque que falhou se tenta de novo sem anotar outra troca
    await semAvisos(page);
    await botao(main, 'Anotar: óleo da fritadeira').click();
    d = painel(page, 'O óleo da fritadeira');
    ok(await botao(d, 'Anotar').isDisabled(), 'o óleo espera a pessoa dizer o que foi feito');
    ok(!(await d.getByLabel(/^Quanto entrou/).count()), 'a quantidade só aparece na troca');
    await d.getByRole('radio', { name: /^Troquei/ }).check();
    const entrou = d.getByLabel('Quanto entrou de óleo de soja, em litros (opcional)', { exact: true });
    await entrou.fill('sete');
    await botao(d, 'Anotar').click();
    await mostra(d, ['Escreva quanto entrou só com o número. Exemplo: 7,2.'], 'a quantidade é um número');
    ok(!envios(S, OLEO).length, 'e nada vai com a quantidade errada');
    await entrou.fill('7,2');
    const semBaixa = R['oleo · trocou, sem baixa'];
    S.proximas[OLEO] = [semBaixa];
    await botao(d, 'Anotar').click();
    await mostra(d, ['A troca está anotada, e o estoque não baixou', semBaixa.estoque.motivo], 'a troca entrou, e o estoque não: a tela diz os dois');
    const troca = await mandou(() => envios(S, OLEO), { lojaId: CENTRO.id, tipo: 'trocou', quantidade: 7.2, unidade: 'litro' }, 'a troca leva a quantidade e a unidade que a tela mostrou');
    ok((await enviarNo(d, 'Tentar a baixa de novo')) && (await avisou(page, 'O estoque baixou.')), 'tentar de novo baixa o estoque');
    ok((await mandou(() => envios(S, OLEO), { lojaId: CENTRO.id, tipo: 'trocou', quantidade: 7.2, unidade: 'litro' }, 'é o mesmo pedido', 2)) === troca, 'com o mesmo id: não é outra troca');
    await botao(main, 'Anotar: óleo da fritadeira').click();
    await d.getByRole('radio', { name: /^Filtrei/ }).check();
    ok((await enviarNo(d, 'Anotar')) && (await avisou(page, 'Anotado: filtrei.')), 'filtrar');
    await mandou(() => envios(S, OLEO), { lojaId: CENTRO.id, tipo: 'filtrou' }, 'não leva quantidade', 3);

    // as amostras do almoço, na outra loja
    await semAvisos(page);
    await escolhaDaLoja(page).selectOption(NORTE.id);
    await botao(main, 'Anotar as amostras do almoço').click();
    d = painel(page, 'As amostras do almoço');
    const pratos = d.getByLabel('Os pratos, um por linha', { exact: true });
    await pratos.fill('Arroz\nFeijão, arroz\n\n  Frango   grelhado ');
    await mostra(d, ['3 pratos.'], 'os pratos, sem repetir');
    await d.getByLabel('Quantos gramas de cada (em branco: 100)', { exact: true }).fill('120 g');
    ok((await enviarNo(d, 'Anotar')) && (await avisou(page, 'Amostras anotadas.')), 'as amostras');
    await mandou(() => envios(S, AMOSTRAS), { lojaId: NORTE.id, pratos: ['Arroz', 'Feijão', 'Frango grelhado'], gramas: 120 }, 'vão com a loja que está na tela');
    await botao(main, 'Etiquetas: amostras de segunda, 18/01').click();
    ok(await avisou(page, 'As 8 etiquetas foram para a impressora.'), 'as etiquetas');
    ok(S.envios.at(-1).p.includes(DE_SEGUNDA.id), 'da amostra certa');
    await semAvisos(page);
    S.proximas[ETIQUETAS] = [R['recusa · sem impressora']];
    await botao(main, 'Etiquetas: amostras de segunda, 18/01').click();
    ok(await avisou(page, 'Nenhuma impressora cadastrada nesta loja.'), 'sem impressora, a tela diz onde cadastrar');
    await semAvisos(page);
    S.cortes[ETIQUETAS] = 1;
    await botao(main, 'Etiquetas: amostras de segunda, 18/01').click();
    ok(await avisou(page, 'Sem resposta do servidor. Veja se as etiquetas saíram antes de mandar de novo.'), 'sem resposta, a tela não manda imprimir de novo sozinha');
    ok(envios(S, ETIQUETAS).length === 3, 'uma ida por toque');
    ok(!(await botao(main, 'Descartei: amostras de segunda, 18/01').count()), 'a amostra que ainda é para guardar não oferece descartar');
    await botao(main, 'Descartei: amostras de quinta, 14/01').click();
    d = painel(page, DE_QUINTA.titulo);
    ok((await enviarNo(d, 'Descartei')) && S.envios.at(-1).rota === DESCARTAR && S.envios.at(-1).p.includes(DE_QUINTA.id), 'descartar a que já passou do tempo');
    await fim(t, 'a cozinha agora');
  }

  // ───────────────────────────────────────────── as lojas, a planilha, as falhas e a rotina desligada ─────────
  {
    const t = await abrir(1280);
    const { page, S, main } = t;
    const loja = escolhaDaLoja(page);
    const soltar = segurar(S, ABA);
    await loja.selectOption(NORTE.id);
    await loja.selectOption(CENTRO.id);
    await mostra(main, ['Geladeira dos molhos'], 'trocar de loja duas vezes seguidas');
    soltar();
    await dormir(500);
    ok((await chega(main, ['Geladeira dos molhos'], 0)).ok && !(await chega(main, ['Balcão frio do almoço'], 0)).ok, 'a resposta da loja que ficou para trás não entra');
    await foi(() => consultas(S, ABA), [{}, { lojaId: NORTE.id }, { lojaId: CENTRO.id }], 'cada loja é pedida pelo id');

    // as situações filtram
    const situacoes = main.getByRole('group', { name: 'Situação', exact: true });
    await situacoes.getByRole('button', { name: /^Na faixa/ }).click();
    await mostra(main, ['2 de 5 equipamentos', 'Freezer dos hambúrgueres'], 'a situação filtra a lista');
    ok(!(await botao(main, 'Abrir: Geladeira dos molhos').count()), 'só com os dela');
    await situacoes.getByRole('button', { name: /^Todos/ }).click();

    // a planilha: a falha não vira "nenhuma", e só o último mês pedido aparece
    S.falhas[PLANILHA] = 1;
    await botao(main, 'Ver os brancos e o que saiu').click();
    let g = painel(page, 'A planilha de janeiro');
    await mostra(g, ['Não consegui abrir a planilha agora.'], 'a planilha que não abriu diz isso');
    ok(!(await chega(g, ['Nenhuma.'], 0)).ok && (await botao(g, 'Baixar a planilha').isDisabled()), 'e não mostra uma planilha vazia');
    await botao(g, 'Tentar de novo').click();
    await mostra(g, ['202 de 208 medidas feitas'], 'tentar de novo abre');
    await foi(() => consultas(S, PLANILHA), [{ lojaId: CENTRO.id }, { lojaId: CENTRO.id }], 'o mês de agora quem diz é o servidor');
    let [arquivo] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), botao(g, 'Baixar a planilha').click()]);
    ok(arquivo.suggestedFilename() === 'medidas-da-cozinha-2027-01.pdf', `o PDF do mês que está na tela (${arquivo.suggestedFilename()})`);
    S.naLoja = true;
    await g.getByLabel('Mês', { exact: true }).selectOption('2026-12');
    g = painel(page, 'A planilha de dezembro de 2026');
    await mostra(g, ['0 de 48 medidas feitas'], 'outro mês');
    [arquivo] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), botao(g, 'Baixar a planilha').click()]);
    await foi(() => consultas(S, PDF), [{ lojaId: CENTRO.id, mes: '2027-01' }, { lojaId: CENTRO.id, mes: '2026-12' }], 'cada PDF é o do mês que está na tela');
    ok(arquivo.suggestedFilename() === 'Medidas da cozinha - janeiro de 2027 - Loja Centro.pdf', `com o nome que o servidor deu, quando ele chega (${arquivo.suggestedFilename()})`);
    await page.keyboard.press('Escape');

    // o equipamento que não abriu, e a releitura que falhou
    S.falhas[EQUIPAMENTO] = 1;
    await botao(main, 'Abrir: Estufa do balcão').click();
    g = painel(page, 'Estufa do balcão');
    await mostra(g, ['Não consegui abrir este equipamento agora.'], 'o equipamento que não abriu diz isso');
    ok(!(await botao(g, 'Anotar a medida').count()), 'e não oferece anotar às cegas');
    await botao(g, 'Tentar de novo').click();
    await mostra(g, ['Quente, acima de 60 °C, por até 6 horas.'], 'tentar de novo abre');
    await page.keyboard.press('Escape');
    await fim(t, 'as lojas e a planilha');
  }
  {
    // com a loja escolhida no alto da tela, a aba é a dela
    const t = await abrir(1280, { S: servidor({ noAlto: CENTRO.id }) });
    await mostra(t.main, ['Loja Centro', '5 equipamentos'], 'com a loja no alto da tela, a aba é a dela');
    ok(!(await escolhaDaLoja(t.main).count()), 'e não pergunta a loja de novo');
    ok((await t.main.getByRole('link', { name: 'Ajustes', exact: true }).getAttribute('href')) === `/config/cozinha?loja=${CENTRO.id}`, 'os ajustes abrem na mesma loja');
    await fim(t, 'a loja do alto da tela');
  }
  for (const [quem, aba, trecho] of [
    ['gerente', 'aba · desligada', 'Ligar a rotina'],
    ['equipe', 'aba · desligada, da equipe', 'Quem liga é o gerente da loja ou o presidente.'],
  ]) {
    const t = await abrir(1280, { S: servidor({ quem, aba: R[aba] }), espera: 'text="A rotina das medidas está desligada"' });
    await mostra(t.main, ['continua a tarefa de hoje, que só marca feito ou não feito.', trecho], `desligada, ${quem === 'gerente' ? 'a gerente tem' : 'a equipe não tem'} como ligar`);
    ok((await t.main.getByRole('link', { name: 'Ligar a rotina', exact: true }).count()) === (quem === 'gerente' ? 1 : 0), 'o botão só para quem pode');
    ok(!(await t.main.locator('#cozinha-equipamentos').count()) && !(await t.main.getByRole('heading', { name: 'Na cozinha agora', exact: true }).count()), 'e nada das medidas aparece');
    await fim(t, `desligada, ${quem}`);
  }

  // ───────────────────────────────────────────── os ajustes ─────────────
  {
    // do zero: a rotina só liga com um equipamento
    const S = servidor({ quem: 'gerente', ajustes: { [CENTRO.id]: R['ajustes · nada ainda'] } });
    const t = await nosAjustes(1280, S);
    const { page, main } = t;
    const ligar = main.getByRole('switch', { name: 'Pedir as medidas', exact: true });
    await mostra(main, ['0 equipamentos em uso', 'Nenhum equipamento ainda.', 'Inclua um equipamento para poder ligar.', 'Nenhum: a troca não mexe no estoque'], 'do zero, os ajustes dizem por onde começar');
    ok(await ligar.isDisabled(), 'sem equipamento, a rotina não liga');
    await botao(main, 'Incluir equipamento').click();
    const g = painel(page, 'Incluir equipamento');
    const nome = g.getByLabel('Nome', { exact: true });
    ok(await comOFoco(nome), 'a gaveta abre com o foco no nome');
    await botao(g, 'Incluir').click();
    await mostra(g, ['Dê um nome ao equipamento.'], 'sem o nome, diz o que falta');
    await nome.fill(' Geladeira dos molhos ');
    await botao(g, 'Incluir').click();
    await mostra(g, ['Escolha o tipo.'], 'sem o tipo também');
    await g.getByRole('radio', { name: /^Geladeira ou câmara fria/ }).check();
    await mostra(g, ['10:00 e 17:00.', 'Em branco: abaixo de 5 °C. Você pode apertar, e não afrouxar.'], 'a geladeira vem com as horas da loja e a faixa da regra');
    const faixa = g.getByLabel('No máximo, em °C (opcional)', { exact: true });
    await faixa.fill('7');
    S.proximas[INCLUIR] = [R['recusa · faixa mais frouxa']];
    await botao(g, 'Incluir').click();
    await mostra(g, [R['recusa · faixa mais frouxa'].message], 'a faixa mais frouxa que a regra é recusada, com o motivo');
    await faixa.fill('4');
    S.cortes[INCLUIR] = 1;
    await botao(g, 'Incluir').click();
    await mostra(g, ['Sem conexão com o servidor.'], 'sem resposta, a gaveta continua aberta');
    await botao(g, 'Incluir').click();
    ok((await avisou(page, 'Equipamento incluído.')) && (await sumiu(g)), 'incluído');
    const ids = new Set(envios(S, INCLUIR).map((x) => x.id));
    await mandou(() => envios(S, INCLUIR), { lojaId: CENTRO.id, nome: 'Geladeira dos molhos', tipo: 'frio', limite: 4 }, 'o equipamento vai com o que foi preenchido', 3);
    ok(ids.size === 1, 'as três tentativas são o mesmo cadastro');
    await mostra(main, ['1 equipamento em uso', 'Geladeira dos molhos'], 'ele aparece na lista');
    await ligar.click();
    await botao(main, 'Salvar alterações').click();
    ok(await avisou(page, 'Rotina ligada. As medidas aparecem em Checklist & registros › Cozinha.'), 'ligada, a tela diz onde medir');
    await foi(() => envios(S, SALVAR), [{ versao: '0', lojaId: CENTRO.id, ligada: true }], 'só a chave vai ao servidor, com a versão que a tela leu');
    await fim(t, 'ligar a rotina');
  }
  {
    const S = servidor({ quem: 'gerente' });
    const t = await nosAjustes(1280, S);
    const { page, main } = t;
    const deNovo = main.getByLabel('Saiu da faixa, pedir de novo em', { exact: true });
    const exposta = main.getByLabel('Comida exposta no balcão', { exact: true });
    const planilhas = main.getByLabel('Guardar as planilhas por', { exact: true });
    const salvar = botao(main, 'Salvar alterações');
    const versao = () => S.ajustes[CENTRO.id].ajustes.versao;

    // o que a pessoa mexe enquanto salva fica na tela (V64)
    await deNovo.selectOption('15');
    const soltar = segurar(S, SALVAR);
    const [lida] = [versao()];
    await salvar.click();
    ok(await ate(() => envios(S, SALVAR).length === 1), 'o primeiro envio saiu');
    await exposta.selectOption('60');
    soltar();
    ok(await avisou(page, 'Ajustes salvos.'), 'os ajustes foram salvos');
    await mostra(main, ['1 alteração ainda não salva'], 'o que foi mexido enquanto salvava continua como alteração não salva');
    ok((await exposta.inputValue()) === '60' && (await deNovo.inputValue()) === '15', 'com o valor que a pessoa escolheu, e o que foi salvo também');
    const gravada = versao();
    await salvar.click();
    ok(await ate(async () => !(await chega(main, ['ainda não salva'], 0)).ok), 'salvar de novo leva o que faltava');
    await foi(() => envios(S, SALVAR), [{ versao: lida, lojaId: CENTRO.id, deNovoMinutos: 15 }, { versao: gravada, lojaId: CENTRO.id, expostoMinutos: 60 }], 'cada envio leva só o que mudou, com a versão da vez');

    // o óleo no estoque: "Trocar" e "Usar este" sem escolher outro
    const oleo = main.getByRole('group', { name: 'O óleo no estoque', exact: true });
    const trocar = botao(oleo, 'Trocar o óleo do estoque');
    const d = painel(page, 'O óleo no estoque');
    await trocar.click();
    ok(await ate(() => d.getByRole('radio', { name: 'Óleo de soja', exact: true }).isChecked()), 'a escolha abre com o óleo de agora marcado');
    await botao(d, 'Usar este').click();
    await mostra(oleo, ['Óleo de soja'], '"Usar este" sem escolher outro mantém o nome');
    await semOTrecho(main, 'ainda não salva', 'e nada fica por salvar');
    await trocar.click();
    await d.getByRole('radio', { name: 'Óleo de algodão', exact: true }).check();
    await botao(d, 'Usar este').click();
    await mostra(oleo, ['Óleo de algodão'], 'outro óleo, com o nome dele');
    await trocar.click();
    await botao(d, 'Usar este').click();
    await mostra(oleo, ['Óleo de algodão'], 'e o nome continua ao abrir e fechar a escolha antes de salvar');
    await botao(oleo, 'Tirar o óleo do estoque').click();
    await mostra(oleo, ['Nenhum: a troca não mexe no estoque'], 'dá para tirar');
    await botao(main, 'Descartar').click();
    await mostra(oleo, ['Óleo de soja'], 'descartar volta ao que está gravado');

    // os produtos da fritadeira
    const produtos = main.getByRole('group', { name: 'O que vai na fritadeira', exact: true });
    await botao(produtos, 'Escolher os produtos').click();
    const q = painel(page, 'O que vai na fritadeira');
    await mostra(q, ['X-salada'], 'o cardápio, para escolher');
    const lidasAntes = consultas(S, PROCURAR).length;
    await q.getByLabel('Produto do cardápio', { exact: true }).pressSequentially('batata', { delay: 40 });
    ok(await ate(async () => !(await chega(q, ['X-salada'], 0)).ok && (await chega(q, ['Batata com queijo'], 0)).ok), 'a busca é do servidor');
    await foi(() => consultas(S, PROCURAR).slice(lidasAntes), [{ que: 'produto', busca: 'batata', lojaId: CENTRO.id }], 'uma leitura quando a pessoa para de escrever, e não uma por letra');
    await q.getByLabel('Produto do cardápio', { exact: true }).fill('zzz');
    await mostra(q, ['Nada com esse nome.', '2 escolhidos.'], 'sem resultado, a tela diz, e o que estava escolhido continua');
    await q.getByLabel('Produto do cardápio', { exact: true }).fill('');
    await q.getByRole('checkbox', { name: 'X-bacon especial', exact: true }).check();
    await botao(q, 'Usar estes').click();
    await mostra(produtos, ['X-bacon especial'], 'o combo com fritura entra na lista');
    await botao(produtos, 'Tirar: Batata com queijo').click();

    // alguém salvou antes: o que a pessoa mexeu fica, e o resto passa a ser o de agora
    const vizinho = S.ajustes[CENTRO.id];
    S.ajustes[CENTRO.id] = { ...vizinho, ajustes: { ...vizinho.ajustes, guardarDias: 365, versao: String(BigInt(vizinho.ajustes.versao) + 5n) } };
    S.proximas[SALVAR] = [R['recusa · os ajustes mudaram']];
    await salvar.click();
    await mostra(main, ['Não foi possível salvar: alguém mudou os ajustes enquanto você estava aqui. O que você mexeu continua na tela: confira e salve de novo.'], 'alguém salvou antes: a tela diz');
    ok(await ate(async () => (await planilhas.inputValue()) === '365'), 'o que o outro mudou aparece');
    await mostra(produtos, ['X-bacon especial'], 'e o que a pessoa mexeu continua');
    await salvar.click();
    await ate(async () => !(await chega(main, ['ainda não salva'], 0)).ok);
    const FRITURAS = [vizinho.ajustes.oleoProdutos.find((id) => R['procurar · produtos'].itens.find((x) => x.id === id).nome === 'Batata frita'), R['procurar · produtos'].itens.find((x) => x.nome === 'X-bacon especial').id];
    await foi(() => envios(S, SALVAR).at(-1), { versao: String(BigInt(vizinho.ajustes.versao) + 5n), lojaId: CENTRO.id, oleoProdutos: FRITURAS }, 'salvar de novo leva a versão de agora, e só a lista da fritadeira');

    // as horas das geladeiras
    const vezesPorDia = main.getByLabel('Quantas vezes por dia', { exact: true });
    await vezesPorDia.selectOption('outras');
    const horas = main.getByRole('group', { name: 'As horas das geladeiras e dos freezers', exact: true });
    await botao(horas, 'Outra hora').click();
    await mostra(main, ['Complete a hora que está em branco.', 'corrija o campo marcado'], 'a hora em branco não deixa salvar, com o motivo');
    ok(await salvar.isDisabled(), 'e o botão espera');
    await horas.getByLabel('Medida 3', { exact: true }).fill('17:30');
    await mostra(main, ['Deixe pelo menos 1 hora entre uma medida e outra: 17:00 e 17:30 estão perto demais.'], 'duas horas perto demais também');
    await horas.getByLabel('Medida 3', { exact: true }).fill('22:00');
    await salvar.click();
    await ate(async () => !(await chega(main, ['ainda não salva'], 0)).ok);
    const semAVersao = ({ versao: _, ...corpo } = {}) => corpo;
    await foi(() => semAVersao(envios(S, SALVAR).at(-1)), { lojaId: CENTRO.id, horasFrio: ['10:00', '17:00', '22:00'] }, 'as horas da loja vão na ordem do turno');

    // mudar, tirar de uso e voltar a usar um equipamento
    await semAvisos(page);
    await botao(main, 'Mudar: Geladeira das carnes').click();
    let g = painel(page, 'Geladeira das carnes');
    await botao(g, 'Salvar').click();
    ok((await sumiu(g)) && !envios(S, MUDAR).length, 'salvar sem mudar nada só fecha');
    await botao(main, 'Mudar: Geladeira das carnes').click();
    await g.getByLabel('Nome', { exact: true }).fill('Câmara das carnes');
    await botao(g, 'Salvar').click();
    ok((await avisou(page, 'Equipamento salvo.')) && (await sumiu(g)), 'mudar o nome');
    await foi(() => envios(S, MUDAR), [{ versao: R['ajustes · Loja Centro'].equipamentos.find((e) => e.id === CARNES.id).versao, nome: 'Câmara das carnes' }], 'só o nome vai, com a versão que a pessoa viu');
    await mostra(main, ['Câmara das carnes'], 'a lista mostra o nome novo');
    await semAvisos(page);
    await botao(main, 'Tirar de uso: Estufa do balcão').click();
    ok(await avisou(page, 'Estufa do balcão: fora de uso. As medidas dele continuam na planilha.'), 'tirar de uso não apaga o que foi medido');
    await mostra(main, ['4 equipamentos em uso', 'Fora de uso'], 'ela vai para o grupo dos que estão fora de uso');
    ok(!(await botao(main, 'Mudar: Estufa do balcão').count()), 'sem o "Mudar"');
    await botao(main, 'Voltar a usar: Estufa do balcão').click();
    await mostra(main, ['5 equipamentos em uso'], 'e volta');
    await foi(() => envios(S, MUDAR).slice(1).map((x) => x.emUso), [false, true], 'cada toque manda só a situação');
    await fim(t, 'os ajustes');
  }
  {
    // o presidente com as duas lojas: não se troca de loja com alteração pendente
    const t = await nosAjustes(1280, servidor(), NORTE.id);
    const { page, S, main } = t;
    const loja = escolhaDaLoja(page);
    ok((await loja.inputValue()) === NORTE.id, 'a loja que estava aberta na aba vem escolhida');
    const amostra = main.getByRole('switch', { name: 'A loja serve por quilo, self-service ou bufê', exact: true });
    await amostra.click();
    ok(await ate(() => loja.isDisabled()), 'com alteração pendente, a loja não troca');
    await botao(main, 'Descartar').click();
    ok(await ate(async () => !(await loja.isDisabled())), 'descartada, troca');
    await loja.selectOption(CENTRO.id);
    await mostra(main, ['Batata frita'], 'a outra loja');
    ok(!(await amostra.count()), 'onde a regra não pede amostra, o ajuste não aparece');
    await foi(() => consultas(S, AJUSTES), [{ lojaId: NORTE.id }, { lojaId: CENTRO.id }], 'os ajustes de cada loja, pelo id');
    await fim(t, 'os ajustes das duas lojas');
  }
  {
    // o aviso da etiqueta e a frase do pacote, que só escolhe a impressora depois de ligada
    const t = await nosAjustes(1280, servidor(), NORTE.id);
    const { page, S, main } = t;
    const aviso = main.getByRole('switch', { name: 'Avisar na impressão da etiqueta', exact: true });
    const frase = main.getByRole('switch', { name: 'Frase do consumo imediato', exact: true });
    const onde = main.getByLabel('Onde a frase sai', { exact: true });
    await mostra(
      main,
      ['Sai na via do pacote. Em São Paulo, é obrigatória a partir de 01/02.', 'A partir de 01/02, todo pacote leva o lacre e a frase.', 'Portaria CVS 3/2026', 'Ligue a frase para escolher.', 'É o que o cliente e o atendente leem.'],
      'o que a regra do estado diz do pacote',
    );
    ok((await aviso.isChecked()) && !(await frase.isChecked()) && (await onde.isDisabled()), 'o aviso da etiqueta nasce ligado; a frase, desligada, e o lugar dela espera');
    await frase.click();
    ok(await ate(async () => !(await onde.isDisabled())), 'ligada a frase, dá para escolher onde ela sai');
    const [balcao] = R['ajustes · Loja Norte'].opcoes.pacote.impressoras;
    await onde.selectOption({ label: `Numa etiqueta, em ${balcao.nome}` });
    await aviso.click();
    await mostra(main, ['3 alterações ainda não salvas'], 'as três mudanças esperam na barra');
    await botao(main, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'os ajustes do pacote foram salvos');
    await foi(
      () => envios(S, SALVAR),
      [{ versao: R['ajustes · Loja Norte'].ajustes.versao, lojaId: NORTE.id, avisarEtiqueta: false, frasePacote: true, pacoteImpressoraId: balcao.id }],
      'só os três ajustes vão ao servidor',
    );
    // a impressora escolhida saiu de uso: continua à vista, com o que acontece enquanto isso
    const { opcoes } = S.ajustes[NORTE.id];
    S.ajustes[NORTE.id] = { ...S.ajustes[NORTE.id], opcoes: { ...opcoes, pacote: { ...opcoes.pacote, impressoras: [{ ...balcao, emUso: false }] } } };
    await page.reload();
    await mostra(main, ['A impressora escolhida saiu de uso: a frase sai na via do pacote até você escolher outra.'], 'a impressora fora de uso é dita');
    ok((await onde.evaluate((s) => s.selectedOptions[0].textContent)) === `${balcao.nome} (fora de uso)`, 'a escolha continua a que era');
    await fim(t, 'os ajustes do pacote');
  }
  {
    // a leitura que falhou, e quem não pode
    let t = await abrir(1280, { S: servidor({ quem: 'gerente', falhas: { [AJUSTES]: 1 } }), caminho: '/config/cozinha', espera: 'text="Não consegui ler os ajustes da cozinha agora."' });
    ok(!(await t.main.locator('#cozinha-cadastro').count()), 'os ajustes que não foram lidos não aparecem em branco');
    await botao(t.main, 'Tentar de novo').click();
    await mostra(t.main, ['5 equipamentos em uso'], 'tentar de novo traz os ajustes');
    await fim(t, 'os ajustes que não abriram');
    t = await abrir(1280, { S: servidor({ quem: 'equipe' }), caminho: '/config/cozinha', espera: 'text="Estes ajustes são do gerente da loja e do presidente"' });
    ok(!t.S.pedidos.some((x) => x.includes('/cozinha/ajustes')), 'a equipe não abre os ajustes, e a tela nem os pede');
    await fim(t, 'os ajustes para a equipe');
  }

  // ───────────────────────────────────────────── Tarefas ─────────────
  {
    const t = await emTarefas(1280, servidor({ quem: 'equipe' }));
    const { page, S, main } = t;
    await botao(main, 'Anotar a medida: Freezer da batata').click();
    let d = painel(page, 'Anotar: freezer da batata');
    await campoDoVisor(d).fill('-18,4');
    S.turno = R['turno · tudo medido'];
    await botao(d, 'Anotar').click();
    ok(await sumiu(d), 'a medida se anota de Tarefas');
    await mandou(() => envios(S, ANOTAR), { equipamentoId: BATATA.id, valor: '-18,4' }, 'pela mesma porta da aba');
    await mostra(main, ['Tudo na faixa', 'A próxima rodada é às 11:00.'], 'e o bloco relê');
    S.turno = R['turno · da equipe'];
    await page.reload();
    await botao(main, 'Anotar a medida: Geladeira dos molhos').click();
    d = painel(page, 'Anotar: geladeira dos molhos');
    await campoDoVisor(d).fill('8,4');
    await botao(d, 'Anotar').click();
    await mostra(painel(page, 'Geladeira dos molhos'), ['O que conferir'], 'fora da faixa, a gaveta abre em Tarefas também');
    await page.keyboard.press('Escape');
    await botao(main, 'O que foi feito: Caldo de feijão').click();
    d = painel(page, 'O que foi feito: caldo de feijão');
    await botao(d, 'Segue em uso').click();
    ok(await sumiu(d), 'a decisão da comida, de Tarefas');
    await mandou(() => envios(S, DECIDIR), { esfriamentoId: CALDO.id, destino: 'segue' }, 'a decisão');
    await fim(t, 'Tarefas');
  }
  for (const [rotulo, S, trechos] of [
    ['desligada', servidor({ quem: 'equipe', turno: R['turno · desligada'] }), []],
    ['para quem não mede', servidor({ quem: 'semMedir' }), []],
    ['com as duas lojas', servidor({ turno: R['turno · escolha a loja'] }), ['Para ver o que falta medir, escolha a loja no alto da tela: Loja Centro, Loja Norte.']],
    ['que não leu', servidor({ quem: 'equipe', falhas: { [TURNO]: 1 } }), ['Não consegui ler as medidas da cozinha agora.']],
  ]) {
    const t = await emTarefas(1280, S, 'main');
    if (trechos.length) await mostra(t.main, ['Medidas da cozinha', ...trechos], `Tarefas ${rotulo}: a tela diz`);
    else {
      await ate(() => S.quem === 'semMedir' || consultas(S, TURNO).length > 0);
      await dormir(500);
      await semOTrecho(t.main, 'Medidas da cozinha', `Tarefas ${rotulo}: nada das medidas aparece`);
      if (S.quem === 'semMedir') ok(!consultas(S, TURNO).length, 'e nem é pedido ao servidor');
    }
    await fim(t, `Tarefas ${rotulo}`);
  }
}
