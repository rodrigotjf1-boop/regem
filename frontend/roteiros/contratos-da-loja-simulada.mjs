// O servidor simulado dos Contratos (`contratos-da-loja.mjs`): Vencimentos com o aluguel, o seguro, os serviços, o que é emprestado, a marca e a proposta ligados.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `contratos-da-loja-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela `contratos-da-loja-pg.spec.ts`
// (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). O resto de Vencimentos é o do roteiro das certidões, com os papéis do leitor de documentos.
// Nomes e números são inventados. Cada ação leva o contrato à gaveta que o servidor devolveu depois dela (`PASSOS`), e só com o corpo que a porta aceitou: o que a tela mandar
// diferente fica em `desconhecidos`, e o roteiro reprova. A lista acompanha: quem acabou sai, e quem mudou de situação conta na nova.
import { readFileSync } from 'node:fs';
import { responder } from './comum.mjs';
import { igual } from './medidas.mjs';
import { atender as atenderVencimentos, L, semOLeitor, servidor as servidorDeVencimentos } from './certidoes-e-caixas-simulada.mjs';

/** As duas gravações usam os mesmos ids: os daqui mudam de faixa, e as duas lojas ficam sendo as de lá. */
export const R = (() => {
  const daqui = readFileSync(new URL('./contratos-da-loja-respostas.json', import.meta.url), 'utf8').replaceAll('-8000-', '-b000-');
  const lojaDeLa = (nome) => L['opções'].lojas.find((l) => l.nome === nome).id;
  return JSON.parse(JSON.parse(daqui).opcoes.lojas.reduce((t, l) => t.replaceAll(l.id, lojaDeLa(l.nome)), daqui));
})();
export const [CENTRO, NORTE] = R.opcoes.lojas;
export const HOJE = CENTRO.hoje;
/** O contrato como a gaveta gravada mostra. */
export const G = (nome) => R[`contrato · ${nome}`];
const DE_INICIO = ['aluguel', 'internet', 'porta', 'marca', 'proposta', 'freezer', 'velho', 'duvida', 'seguro'];
export const ID = Object.fromEntries(DE_INICIO.map((nome) => [nome, G(nome).id]));
/** O PIN de aprovação que o servidor de teste aceitou. */
export const PIN = R['recado · mandar'].corpo.pin;
export const RECADO = (qual) => R[`recado · ${qual}`].resposta ?? R[`recado · ${qual}`];

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const ehUuid = (v) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v ?? '');
const BASE = '/contratos-da-loja';
export const LISTA = `GET ${BASE}`;
export const ABRIR = `GET ${BASE}/:id`;
export const ENCERRADOS = `GET ${BASE}/encerrados`;
export const OPCOES = `GET ${BASE}/opcoes`;
export const AJUSTES = `GET ${BASE}/ajustes`;
export const SALVAR = `PUT ${BASE}/ajustes`;
export const GUARDAR = `POST ${BASE}`;
export const MUDAR = `PUT ${BASE}/:id`;
export const NO = `POST ${BASE}/:id/`;
export const PASTA = `GET ${BASE}/:id/pasta`;
export const MANDAR = `POST ${BASE}/recados/mandar`;
export const DA_COMPRA = `POST ${BASE}/recados/compra`;
const DO_RECADO = `POST ${BASE}/recados/:id/`;

// ── o que cada ação faz ──────────────────────────────────────────────────────────────────────────
/** O que nasce na tela a cada toque, ou é conferido à parte, não entra na comparação do corpo. */
const semOsDoToque = ({ id, tentativa, chave, versao, ...resto }) => resto;
const mesmoCorpo = (corpo, nome) => igual(semOsDoToque(corpo), semOsDoToque(R[nome].corpo));
/** Mudar os dados leva só o que a pessoa mudou: a porta aceita cada campo sozinho. */
const parteDoCorpo = (corpo, nome) => {
  const [dito, gravado] = [semOsDoToque(corpo), R[nome].corpo];
  return Object.keys(dito).length > 0 && Object.entries(dito).every(([k, v]) => k in gravado && igual(v, gravado[k]));
};

/** A rota → os corpos gravados que ela aceita, e para que gaveta o contrato vai. Sem gaveta seguinte gravada, ele fica na que está. */
const PASSOS = {
  [MUDAR]: { corpos: ['mudar'], serve: parteDoCorpo, de: { freezer: 'freezer' } },
  [`${NO}conferir`]: { corpos: ['data · conferir'], de: { duvida: 'duvida conferida' } },
  [`${NO}data`]: { corpos: ['data · corrigir', 'data · o mês do reajuste'], de: { 'duvida conferida': 'duvida conferida' } },
  [`${NO}lembrete`]: { corpos: ['lembrete'], de: { marca: 'marca com lembrete' } },
  [`${NO}certificado`]: { corpos: ['certificado'], de: { porta: 'porta' } },
  [`${NO}quedas`]: {
    corpos: ['queda', 'queda · a vista'],
    de: { internet: 'internet com mais uma queda', 'internet com queda vista': 'internet com a vista anotada', 'internet, do gerente': 'internet, do gerente' },
  },
  [`${NO}quedas/:id/tirar`]: { corpos: [], de: { 'internet com mais uma queda': 'internet' }, soEsta: () => R.queda.corpo.id },
  [`${NO}reajuste`]: { corpos: ['boleto · conferir'], de: { aluguel: 'aluguel com o boleto' } },
  [`${NO}reajuste/:id/desfazer`]: { corpos: [], de: { 'aluguel com o boleto': 'aluguel' }, soEsta: () => G('aluguel com o boleto').preencher.reajusteId },
  [`${NO}exclusividade`]: { corpos: ['exclusividade · conta'], de: { proposta: 'proposta com a conta' } },
  [`${NO}encerrar`]: { corpos: ['encerrar'], de: { freezer: 'freezer encerrado' } },
  [`${NO}voltar`]: { corpos: ['voltar'], de: { 'freezer encerrado': 'freezer' } },
};
/** O lembrete sem o dia é "não lembrar mais": a gaveta volta a ser a de antes dele. */
const TIRAR_O_LEMBRETE = { corpos: ['lembrete'], serve: (corpo) => igual(semOsDoToque(corpo), { dia: null }), de: { 'marca com lembrete': 'marca' } };
/** O pedido que não leva a versão: a queda é sempre uma linha a mais, ou a menos. */
const SEM_VERSAO = new Set([`${NO}quedas`, `${NO}quedas/:id/tirar`]);

/** `leitor`: com a leitura dos papéis ligada. */
export function servidor({ leitor = false, ...mudou } = {}) {
  const gerente = mudou.nivel === 'gerente';
  const nomes = gerente ? { [ID.internet]: 'internet, do gerente' } : Object.fromEntries(DE_INICIO.map((n) => [ID[n], n]));
  const S = {
    nivel: 'presidente',
    /** `CONTRATOS_DA_LOJA=1`. */
    ligada: true,
    /** Cada chamada, com a consulta: "GET /contratos-da-loja/pin". */
    pedidos: [],
    /** Cada envio: a rota (com `:id`), o caminho e o corpo, campo a campo. */
    envios: [],
    /** O que a tela pediu e este servidor não conhece, ou mandou com outro corpo: nunca pode ter nada. */
    desconhecidos: [],
    lista: gerente ? 'lista · gerente' : 'lista',
    /** O contrato → a gaveta gravada que ele mostra agora. */
    gavetas: nomes,
    versoes: Object.fromEntries(Object.entries(nomes).map(([id, n]) => [id, G(n).versao])),
    /** O contrato cujo papel chegou agora. */
    comPapel: new Set(),
    /** O envio → como ele está agora, quando mudou depois da gaveta gravada. */
    mandados: {},
    ajustes: R.ajustes,
    pasta: 'pasta',
    vendas: R['exclusividade · vendas'],
    /** O recado das quedas: a resposta do e-mail se perdeu. */
    naoSeSabe: false,
    /** O que muda em toda resposta de leitura (os valores de milhões). */
    aoLer: (x) => x,
    /** rota → a promessa que a PRÓXIMA chamada espera (`segurar`). */
    portoes: {},
    /** rota → quantas vezes ainda responde 500. */
    falhas: {},
    /** rota → as recusas gravadas, pelo nome, que as próximas chamadas devolvem. */
    recusas: {},
    /** rota → quantas vezes ainda grava e a resposta se perde no caminho. */
    perdidas: {},
    ...mudou,
  };
  // O resto de Vencimentos anota as chamadas no mesmo lugar, e falha pelos mesmos marcadores.
  const { nivel, pedidos, envios, desconhecidos, portoes, falhas, perdidas } = S;
  S.vencimentos = servidorDeVencimentos({ nivel, pedidos, envios, desconhecidos, portoes, falhas, perdidas, disponivel: [] });
  if (!leitor) semOLeitor(S.vencimentos);
  return S;
}
/** Contratos já noutro ponto da história: é de onde o servidor gravou os passos seguintes. */
export const comEstes = (nomes, mudou = {}) => {
  const S = servidor(mudou);
  for (const nome of nomes) {
    S.gavetas[G(nome).id] = nome;
    S.versoes[G(nome).id] = G(nome).versao;
  }
  return S;
};

/** A próxima chamada da rota fica sem resposta até o `soltar()`. */
export function segurar(S, rota) {
  let soltar;
  S.portoes[rota] = new Promise((r) => {
    soltar = r;
  });
  return soltar;
}
export const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);

// ── o que a tela lê ──────────────────────────────────────────────────────────────────────────────
function gavetaDe(S, id) {
  const nome = S.gavetas[id];
  if (!nome) return null;
  const g = structuredClone(G(nome));
  g.versao = S.versoes[id];
  g.recados = g.recados.map((r) => (S.mandados[r.envio.id] ? { ...r, envio: S.mandados[r.envio.id], lembroEm: S.mandados[r.envio.id].situacao === 'mandado' ? r.lembroEm : null } : r));
  if (S.comPapel.has(id) && g.preencher) g.preencher.papel = G('freezer encerrado').preencher.papel;
  return g;
}
const TOM_DA_SITUACAO = Object.fromEntries(R.lista.contratos.map((c) => [c.situacao, c.tom]));
/** A lista gravada, com o que mudou desde então: quem acabou saiu, e quem mudou de situação conta na nova. */
export function listar(S) {
  const antes = R[S.lista];
  if (!antes.contratos?.length) return antes;
  const agora = (id) => (S.gavetas[id] ? G(S.gavetas[id]) : null);
  const mudou = (id) => {
    const [g, c] = [agora(id), antes.contratos.find((x) => x.id === id)];
    return !!g && (g.encerrado || g.situacao !== c?.situacao);
  };
  const contratos = antes.contratos
    .filter((c) => !agora(c.id)?.encerrado)
    .map((c) => {
      const g = agora(c.id);
      return mudou(c.id) ? { ...c, situacao: g.situacao, situacaoNome: g.situacaoNome, tom: TOM_DA_SITUACAO[g.situacao], quando: g.gaveta.topo.frase, falta: null } : c;
    });
  const situacoes = antes.situacoes.map((s) => ({ ...s, quantos: contratos.filter((c) => c.situacao === s.valor).length }));
  const fora = antes.contratos.length - contratos.length;
  return { ...antes, contratos, situacoes, pede: antes.pede.filter((p) => !mudou(p.contratoId)), proximas: antes.proximas.filter((p) => !agora(p.contratoId)?.encerrado), encerrados: antes.encerrados + fora };
}
/** Os que acabaram: o gravado, e quem acabou agora. */
const encerrados = (S) => [...R.encerrados, ...(R[S.lista].contratos ?? []).filter((c) => S.gavetas[c.id] && G(S.gavetas[c.id]).encerrado)];

// ── o que a tela grava ───────────────────────────────────────────────────────────────────────────
const recusa = (nome) => R[`recusa · ${nome}`].resposta ?? R[`recusa · ${nome}`];

/**
 * O mesmo pedido de novo (a resposta que se perdeu no caminho) devolve o que já foi feito, como no servidor: nem outra ação, nem a recusa de quem mudou.
 * `null`: ninguém gravou este corpo.
 */
function agir(S, rota, ids, corpo) {
  const pedido = JSON.stringify([rota, ids, corpo]);
  if (S.ultimo?.pedido === pedido) return 'repetido' in S.ultimo.r ? { ...S.ultimo.r, repetido: true } : S.ultimo.r;
  const r = passo(S, rota, ids, corpo);
  if (r && !(r.status >= 400)) S.ultimo = { pedido, r };
  return r;
}
/** O contrato foi para outra gaveta, com uma versão a mais. */
function andou(S, id, nome) {
  S.gavetas[id] = nome;
  S.versoes[id]++;
  return { ok: true, id, versao: S.versoes[id] };
}

function passo(S, rota, [id, segundo], corpo) {
  if (rota === GUARDAR) {
    if (!ehUuid(corpo.id) || !mesmoCorpo(corpo, 'guardar · o aluguel')) return null;
    S.lista = 'lista';
    return R['guardar · o aluguel'].resposta;
  }
  if (rota === MANDAR) return mandar(S, corpo);
  if (rota === DA_COMPRA) return igual(corpo, R['recado · compra'].corpo) ? RECADO('compra') : null;
  if (rota === `${DO_RECADO}resolver` && mesmoCorpo(corpo, 'recado · chegou')) return doEnvio(S, id, 'recado · chegou', (r) => r.envios[0]);
  if (rota === `${DO_RECADO}resposta` && mesmoCorpo(corpo, 'recado · responderam')) return doEnvio(S, id, 'recado · responderam', (r) => r.envio);
  if (rota === SALVAR) {
    if (corpo.versao !== S.ajustes.versao) return recusa('os ajustes mudaram');
    const { versao, ...mudou } = corpo;
    if (!Object.keys(mudou).length || !Object.keys(mudou).every((k) => k in R.ajustes)) return null;
    S.ajustes = { ...S.ajustes, ...mudou, versao: versao + 1 };
    return { ok: true, ...S.ajustes };
  }

  const agora = S.gavetas[id];
  if (!agora) return recusa('não encontrado');
  const recado = /\/recado\/(\w+)$/.exec(rota)?.[1];
  if (recado) return Object.keys(corpo).length || !R[`recado · ${recado}`] ? null : RECADO(recado);
  if (rota === `${NO}papel`) {
    // O arquivo é um só, com o nome dele; a loja vai só no contrato que vale para todas.
    if (Object.keys(corpo).join() !== (G(agora).lojaId ? 'arquivo' : 'lojaId,arquivo')) return null;
    S.comPapel.add(id);
    return andou(S, id, agora);
  }
  if (rota === `${NO}pasta/mandar`) {
    if (corpo.pin !== PIN) return recusa('PIN errado');
    if (!ehUuid(corpo.chave) || !mesmoCorpo(corpo, 'pasta · mandar')) return null;
    S.gavetas[id] = 'aluguel com a pasta';
    return R['pasta · mandar'].resposta;
  }
  const daPasta = agora === 'aluguel com a pasta' && segundo === G(agora).pastas[0].id && !Object.keys(corpo).length;
  if (daPasta && rota === `${NO}pasta/:id/lembrar`) return R['pasta · lembrar'];
  if (daPasta && rota === `${NO}pasta/:id/parar`) {
    S.gavetas[id] = 'aluguel com a pasta parada';
    return R['pasta · parar'];
  }

  const p = rota === `${NO}lembrete` && corpo.dia === null ? TIRAR_O_LEMBRETE : PASSOS[rota];
  if (!p || !p.de[agora] || (p.soEsta && segundo !== p.soEsta())) return null;
  // A história anda por aqui: a versão é a que a gaveta mostrou, e o resto é o que a porta aceitou.
  if (SEM_VERSAO.has(rota) ? 'versao' in corpo : corpo.versao !== S.versoes[id]) return 'versao' in corpo && !SEM_VERSAO.has(rota) ? recusa('o contrato mudou') : null;
  if (p.corpos.length ? !p.corpos.some((nome) => (p.serve ?? mesmoCorpo)(corpo, nome) && (!('id' in R[nome].corpo) || ehUuid(corpo.id))) : Object.keys(semOsDoToque(corpo)).length) return null;
  return andou(S, id, p.de[agora]);
}
function doEnvio(S, id, nome, qual) {
  const r = R[nome].resposta;
  if (qual(r).id !== id) return null;
  S.mandados[id] = qual(r);
  return r;
}

/** Mandar: um recado por vez, com "enviar" e o número, o PIN, o rascunho que a pessoa viu e o contato do cadastro. */
function mandar(S, corpo) {
  const { enviar, itens, tentativa, pin, ...sobra } = corpo;
  const qual = ['boleto', 'quedas', 'compra'].find((q) => RECADO(q).previa.mensagens[0].rascunhoId === itens?.[0]?.id);
  if (!qual || itens.length !== 1 || Object.keys(sobra).length || !ehUuid(tentativa)) return null;
  const [previa, { texto, ...item }] = [RECADO(qual).previa, itens[0]];
  const m = previa.mensagens[0];
  if (enviar !== previa.frase || !texto || !igual(item, { id: m.rascunhoId, versao: m.versao, canal: m.canal, para: m.para })) return null;
  if (pin !== PIN) return recusa('PIN errado');
  if (qual === 'boleto') {
    S.gavetas[ID.aluguel] = 'aluguel com o recado';
    return R['recado · mandar'].resposta;
  }
  if (qual === 'quedas') {
    S.gavetas[ID.internet] = 'internet com o recado em dúvida';
    if (S.naoSeSabe) return R['recado · não sei se foi'].resposta;
    const r = R['recado · chegou'].resposta;
    S.mandados[r.envios[0].id] = r.envios[0];
    return r;
  }
  // O da compra foi gravado até a prévia: o envio é o do boleto, com o que é desta mensagem.
  const { envios: [e] } = R['recado · mandar'].resposta;
  const frase = e.frase.replaceAll(RECADO('boleto').comQuem, m.fornecedor.nome);
  return { repetido: false, avisos: [], depois: 'Quando o fornecedor disser que sim, mude a data no caixa.', envios: [{ ...e, rascunhoId: m.rascunhoId, numero: m.numero, para: m.quem, onde: m.onde, texto, frase }] };
}

// ── a porta ──────────────────────────────────────────────────────────────────────────────────────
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
  if (!(r?.status >= 400)) return responder(route, r);
  const { status, ...corpo } = r;
  return responder(route, { statusCode: status, ...corpo }, status);
}
const arquivo = (route, tipo, nome) =>
  route.fulfill({
    status: 200,
    headers: { 'content-type': tipo, 'content-disposition': `attachment; filename="${nome}"`, 'access-control-expose-headers': 'Content-Disposition' },
    body: Buffer.from('exemplo'),
  });

function ler(S, rota, id, q) {
  switch (rota) {
    case LISTA:
      return S.ligada ? listar(S) : R['lista · desligada'];
    case ENCERRADOS:
      return encerrados(S);
    case ABRIR:
      return gavetaDe(S, id) ?? recusa('não encontrado');
    case OPCOES:
      return R.opcoes;
    case `GET ${BASE}/pin`:
      return R.pin;
    case AJUSTES:
      return S.ajustes;
    case `${ABRIR}/vendas-por-aplicativo`:
      return S.vendas;
    case `${ABRIR}/resposta`:
      return q.get('qual') === 'nao_aceito' && id === ID.proposta ? R['resposta · não aceito'] : undefined;
    case PASTA:
      return id === ID.aluguel ? R[S.pasta] : undefined;
  }
  return undefined;
}

/** Só a rota dos contratos, para quem já tem o próprio servidor simulado (o do caixa). */
export const ehDosContratos = (p) => p === BASE || p.startsWith(`${BASE}/`);

export async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  const metodo = req.method();
  const rota = `${metodo} ${p.replace(UUID, ':id')}`;
  // O papel guardado abre pela porta de Vencimentos, que o servidor simulado das certidões não tem.
  if (rota === 'GET /vencimentos/:id/arquivo') {
    S.pedidos.push(`${metodo} ${p}`);
    return route.fulfill({ status: 200, contentType: 'application/pdf', body: Buffer.from('%PDF-1.4 exemplo') });
  }
  if (!ehDosContratos(p)) return atenderVencimentos(route, S.vencimentos);

  S.pedidos.push(`${metodo} ${p}${u.search}`);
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
  if (S.recusas[rota]?.length) return devolver(route, recusa(S.recusas[rota].shift()));
  if (!S.ligada && rota !== LISTA) return devolver(route, recusa('desligada'));

  const ids = p.match(UUID) ?? [];
  if (corpo) {
    if (rota === `${NO}pasta/arquivo` && ids[0] === ID.aluguel && corpo.itens?.length && corpo.itens.every((c) => R[S.pasta].itens.some((i) => i.chave === c && !i.porque))) return arquivo(route, 'application/zip', 'Pasta.zip');
    const r = agir(S, rota, ids, corpo);
    if (r) {
      if (!(S.perdidas[rota] > 0)) return devolver(route, r);
      S.perdidas[rota]--;
      return route.abort('failed');
    }
  } else {
    const r = ler(S, rota, ids[0], u.searchParams);
    if (r !== undefined) return devolver(route, S.aoLer(structuredClone(r)));
  }
  S.desconhecidos.push(`${metodo} ${p}${u.search}${corpo ? ` ${JSON.stringify(corpo)}` : ''}`);
  return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
}
