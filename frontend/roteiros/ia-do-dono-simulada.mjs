// O SERVIDOR SIMULADO do roteiro `ia-do-dono.mjs`: o cartão "Assistentes de IA", Configurações › Aplicativos conectados › "A sua IA" e a página de
// autorizar (fases VI1 e VI3, mig 655 — `mockups/regem-ia-do-dono.html`).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `ia-do-dono-respostas.json` guarda o que os serviços devolveram num banco de teste, gravado e conferido pela
// `ia-do-dono-pg.spec.ts` (GRAVAR_RESPOSTAS=1; V47, ERR-1919). Cada gravação só é aceita com o corpo que a porta lê e, quando pede o PIN, com ele. O
// que muda na tela depois dela é o que a parte do roteiro disser. Nomes e números são inventados, e o endereço do arquivo não abre nada.
import { readFileSync } from 'node:fs';
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { chaves, igual } from './medidas.mjs';

export const R = JSON.parse(readFileSync(new URL('./ia-do-dono-respostas.json', import.meta.url), 'utf8'));
export const PIN = '482615';
export const Q = R['quadro · presidente'];
export const CARTAO_DELE = R['cartão · presidente'];
/** As duas lojas do cartão: a do topo da tela de cada um. */
export const [CENTRO, VILA] = ['Loja Centro', 'Loja Vila Nova'].map((nome) => ({ id: CARTAO_DELE.cardapios.find((k) => k.loja === nome).unidadeId, nome }));

const BASE = '/ia-do-dono';
export const LER = `GET ${BASE}`;
export const CONSULTAS = `GET ${BASE}/consultas`;
export const CRIAR = `POST ${BASE}/ligacoes`;
export const MUDAR = `PATCH ${BASE}/ligacoes/:id`;
export const RENOVAR = `POST ${BASE}/ligacoes/:id/renovar`;
export const RELIGAR = `POST ${BASE}/ligacoes/:id/religar`;
export const DESLIGAR = `POST ${BASE}/ligacoes/:id/desligar`;
export const AJUSTAR = `PATCH ${BASE}/ajustes`;
export const PEDIR = `POST ${BASE}/pedidos`;
export const AGORA_NAO = `POST ${BASE}/pedidos/:id/agora-nao`;
export const LER_PEDIDO = `POST ${BASE}/autorizar/ler`;
export const AUTORIZAR = `POST ${BASE}/autorizar`;
const CARTAO = '/assistentes-de-ia';
export const LER_CARTAO = `GET ${CARTAO}`;
export const LEEM = `PATCH ${CARTAO}/cardapios/:id`;
export const PEDIR_ITEM = `POST ${CARTAO}/pedidos`;
export const RESPONDER_ITEM = `PATCH ${CARTAO}/pedidos/:id`;
export const PREVIA = `POST ${CARTAO}/google/previa`;
export const CORRIGIR = `POST ${CARTAO}/google/corrigir`;
export const DEIXAR = `POST ${CARTAO}/google/deixar`;

const UM_ID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/;
const rotaDe = (metodo, p) => `${metodo} ${p.replace(UM_ID, ':id')}`;
const EH_UUID = new RegExp(`^${UM_ID.source}$`);

const daGestao = { loja: { ver: true, editar: true }, delivery: true, relatorios_vendas: true, estoque: true, financeiro: true };
export const PESSOAS = {
  presidente: tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Ana Souza', sub: 'c1', colaboradorId: 'c1', perm: { ...daGestao, cadastros: true } }),
  gerente: tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', sub: 'c2', colaboradorId: 'c2', uni: VILA.id, perm: daGestao }),
};

/** O pedido que a IA põe no endereço da página de autorizar. */
export const PEDIDO = {
  response_type: 'code', client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', redirect_uri: 'https://claude.ai/api/mcp/auth_callback', code_challenge: 'a'.repeat(43), code_challenge_method: 'S256',
  resource: 'https://api.dmsregem.com/api/v1/conector/endereco-de-exemplo', scope: 'consultar', state: 'estado-da-ia',
};

/** A falha de dentro, como o servidor a manda: com o código e o texto de sempre, que a tela nunca mostra. */
const DE_DENTRO = [{ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }, 500];

/** Um servidor novo. `campos` muda o que o caso pede. */
export function servidor(campos = {}) {
  return {
    quem: 'presidente',
    /** Sem `IA_DO_DONO=1`, toda rota da porta responde "não existe". */
    fechada: false,
    /** O nome da resposta gravada que cada leitura devolve agora; sem ele, o de quem está na tela. */
    quadro: null, consultas: null, cartao: null,
    /** O que o Google responde à correção: o nome da gravada. */
    google: 'mandou',
    /** Os ajustes depois de uma gravação deste servidor. */
    ajuste: null,
    /** O que muda em toda resposta de leitura (os nomes e os números maiores que uma loja pode ter). */
    aoLer: (x) => x,
    /** rota → o que muda neste servidor a cada gravação que dá certo. */
    depois: {},
    /** Quantas vezes cada rota ainda falha por dentro; a que grava e perde a resposta; a que recusa, pelo nome da gravada; a que espera. */
    falhas: {}, perdidas: {}, recusas: {}, portoes: {},
    criadas: new Map(), pedidos: [], buscas: [], envios: [], chegadas: [], desconhecidos: [],
    ...campos,
  };
}
/** A próxima chamada da rota fica sem resposta até o `soltar()`. */
export function segurar(S, rota) {
  let soltar;
  S.portoes[rota] = new Promise((r) => {
    soltar = r;
  });
  return soltar;
}
export const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
/** De quais registros foram os envios desta rota, na ordem. */
export const deQuais = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.id);
export const vezes = (S, rota) => S.pedidos.filter((x) => x === rota).length;
export const daLigacao = (qual) => Q.ligacoes.find(qual);
export const DA_MARINA = Q.ligacoes.find((l) => !l.eu && l.dono === 'Marina Lopes');

/** A resposta gravada desta consulta: a que ninguém gravou reprova. */
function asConsultas(S, q) {
  if (S.consultas) return R[`consultas · ${S.consultas}`];
  const f = Object.fromEntries(q);
  if (igual(f, {})) return R['consultas · todas'];
  if (igual(f, { pagina: '2' })) return R['consultas · a segunda página'];
  if (chaves(f) === 'situacao') return R[`consultas · ${f.situacao}`];
  if (igual(f, { ligacao: DA_MARINA.id })) return R['consultas · só as da Marina'];
  if (igual(f, { busca: 'mais saiu' })) return R['consultas · busca pelo que mais saiu'];
  return chaves(f) === 'busca' ? R['consultas · busca por queijo'] : undefined;
}
function ler(S, rota, q) {
  if (rota === LER_CARTAO) return R[`cartão · ${S.cartao ?? S.quem}`];
  if (rota === LER) {
    const r = R[`quadro · ${S.quadro ?? (S.quem === 'gerente' ? 'gerente, nada pedido' : 'presidente')}`];
    return r && S.ajuste ? { ...r, ajuste: S.ajuste } : r;
  }
  return rota === CONSULTAS && S.quem === 'presidente' ? asConsultas(S, q) : undefined;
}

/** O antes e o depois gravados desta loja e deste item. */
const daPrevia = ({ unidadeId, item }) => ['o horário', 'o feriado', 'o telefone'].map((x) => R[`google · prévia, ${x}`]).find((r) => r.unidadeId === unidadeId && r.item === item);

/** O que cada gravação responde. `{ recusa }` é a recusa gravada; sem nada, o corpo não é o que a porta lê. */
function gravar(S, rota, id, corpo) {
  const tem = (...campos) => chaves(corpo) === campos.sort().join(',');
  if (rota === PEDIR_ITEM) return S.quem === 'gerente' && tem('item') ? R[S.cartao === 'gerente, já pediu' ? 'pedido · repetido' : 'pedido · feito'] : undefined;
  if (rota === LER_PEDIDO) return igual(corpo, PEDIDO) ? R['autorizar · o pedido'] : { recusa: 'o pedido não vale' };
  if (rota === AUTORIZAR) {
    const { resposta, ...pedido } = corpo;
    return igual(pedido, PEDIDO) ? { autorizar: R['autorizar · sim'], nao: R['autorizar · não'] }[resposta] : { recusa: 'o pedido não vale' };
  }
  if (S.quem === 'gerente') return rota === PEDIR && tem('ia') && ['claude', 'chatgpt'].includes(corpo.ia) ? R['feito · pediu'] : undefined;
  if (rota === LEEM && tem('leem') && typeof corpo.leem === 'boolean') return { ...R['leem · tirou'], id, leem: corpo.leem };
  if (rota === RESPONDER_ITEM && tem('situacao')) return { ...R['pedido · resolvido'], id, situacao: corpo.situacao };
  if (rota === AGORA_NAO && tem()) return R['feito · agora não'];
  if (rota === DESLIGAR && tem()) return { ...R['feito · desligou'], id };

  if (rota === PREVIA) return tem('unidadeId', 'item') ? daPrevia(corpo) : undefined;
  if (rota === CORRIGIR) {
    if (!tem('chave', 'unidadeId', 'item', 'marca', 'pin') || !EH_UUID.test(corpo.chave) || daPrevia(corpo)?.marca !== corpo.marca) return undefined;
    return corpo.pin === PIN ? R[`google · ${S.google}`] : { recusa: 'o PIN errado no Google' };
  }
  if (rota === DEIXAR && corpo.deixar === false) return tem('unidadeId', 'item', 'deixar') ? R['deixar · voltou a comparar'] : undefined;
  if (rota === DEIXAR) {
    const f = R['cartão · Google, presidente'].fatos.find((x) => x.unidadeId === corpo.unidadeId && x.item === corpo.item);
    return tem('unidadeId', 'item', 'deixar', 'marca') && corpo.deixar === true && f?.marca && f.marca === corpo.marca ? R['deixar · assim'] : undefined;
  }

  const comPin = (r) => (corpo.pin === PIN ? r : { recusa: 'PIN errado' });
  if (rota === CRIAR && tem('id', 'ia', 'pessoaId', 'assuntos', 'entendi', 'pin') && EH_UUID.test(corpo.id) && corpo.entendi === true && corpo.assuntos.length && Q.pessoas.some((p) => p.id === corpo.pessoaId)) {
    // O mesmo toque outra vez: a ligação já existe, e o endereço não aparece de novo.
    if (S.criadas.has(corpo.id)) return R['feito · já estava ligada'];
    if (corpo.pin === PIN) S.criadas.set(corpo.id, corpo);
    return comPin(R['feito · ligou']);
  }
  if (rota === AJUSTAR) {
    const { pin, ...a } = corpo;
    const antes = S.ajuste ?? Q.ajuste;
    if (chaves(a) !== 'limiteHora,valeDias,venda99,versao') return undefined;
    if (a.versao !== antes.versao) return { recusa: 'os ajustes mudaram' };
    // O PIN só quando a venda da 99 passa a entrar; nos outros casos ele nem vai.
    if ((a.venda99 && !antes.venda99) !== (pin !== undefined)) return undefined;
    if (pin !== undefined && pin !== PIN) return { recusa: 'PIN errado' };
    return (S.ajuste = { ...a, versao: a.versao + 1 });
  }
  const l = Q.ligacoes.find((x) => x.id === id);
  if (!l) return undefined;
  const daVez = (r) => (corpo.versao === l.versao ? comPin(r) : { recusa: 'a tela está velha' });
  if (rota === MUDAR && tem('assuntos', 'versao', 'pin') && corpo.assuntos.length) return daVez({ ...R['feito · mudou'], id, assuntos: corpo.assuntos });
  if (rota === RENOVAR && tem('versao', 'pin') && ['vencendo', 'vencida'].includes(l.situacao)) return daVez({ ...R['feito · renovou'], id });
  if (rota === RELIGAR && l.parou?.por === 'limite' && tem('porque', 'versao', 'pin') && ['pergunta', 'tarefa'].includes(corpo.porque)) return daVez(R['feito · religou']);
  if (rota === RELIGAR && l.parou?.por === 'codigo' && tem('versao', 'pin')) return daVez(R['feito · religou, e autoriza de novo']);
  return undefined;
}

const tirarUm = (lista, rota) => {
  if (!lista[rota]) return false;
  lista[rota]--;
  return true;
};
/** O resto do app, que tem os roteiros dele: só o que cada tela precisa para abrir. */
function doResto(S, metodo, p) {
  if (p === '/modulos/meus') return S.quem === 'gerente' && !S.fechada ? { ia_do_dono: true } : {};
  if (p === '/unidades') return [{ ...CENTRO, tipo: 'matriz' }, { ...VILA, tipo: 'filial' }];
  if (p === '/mister/avisos/abertos') return { avisos: [] };
  if (p === '/mister/para-voce/contagem') return { espera: 0 };
  if (p === '/aplicativos-conectados') return { aplicativos: [] };
  if (p === '/atendimento/ajustes') return { ajuste99: null, conectado99: false, conectadoIfood: false, horasPermitidas: [1, 2, 4], minutosDoAviso: [1, 2, 3], fila: { avisarGerenteMin: 0, dizerPosicao: false }, alterado: {} };
  if (/banners|cupons|regras-sinal|formas|impressoras|integrac|numeros|robo|eventos|fidelidade|cashback|bairros|areas-entrega|entregadores|produtos|categorias/.test(p)) return [];
  return {};
}

async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = decodeURIComponent(u.pathname.replace(/^.*\/api\/v1/, ''));
  const metodo = req.method();
  const chegada = /^\/publico\/cardapio\/([^/]+)\/chegada-assistente$/.exec(p);
  if (chegada) {
    S.chegadas.push({ token: chegada[1], corpo: req.postData(), tipo: req.headers()['content-type'] ?? '', referer: req.headers().referer ?? null });
    return route.fulfill({ status: 204, body: '' });
  }
  if (p.startsWith('/publico/cardapio/')) return responder(route, { statusCode: 404, message: 'Cardápio não encontrado.' }, 404);
  const daPorta = p === BASE || p.startsWith(`${BASE}/`);
  if (!daPorta && p !== CARTAO && !p.startsWith(`${CARTAO}/`)) return responder(route, doResto(S, metodo, p));

  const rota = rotaDe(metodo, p);
  const id = UM_ID.exec(p)?.[0];
  const corpo = metodo === 'GET' ? null : (req.postDataJSON() ?? {});
  S.pedidos.push(rota);
  if (metodo === 'GET') S.buscas.push({ rota, busca: decodeURIComponent(u.search) });
  if (corpo) S.envios.push(id ? { rota, corpo, id } : { rota, corpo });
  const recusar = (nome) => responder(route, R[`recusa · ${nome}`].corpo, R[`recusa · ${nome}`].status);
  if (S.portoes[rota]) {
    const portao = S.portoes[rota];
    delete S.portoes[rota];
    await portao;
  }
  if (daPorta && S.fechada) return recusar('a porta fechada');
  if (tirarUm(S.falhas, rota)) return responder(route, ...DE_DENTRO);
  if (S.recusas[rota]?.length) return recusar(S.recusas[rota].shift());
  const r = corpo ? gravar(S, rota, id, corpo) : ler(S, rota, u.searchParams);
  if (r?.recusa) return recusar(r.recusa);
  if (r) {
    if (!corpo) return responder(route, S.aoLer(structuredClone(r)));
    Object.assign(S, S.depois[rota]?.shift());
    return tirarUm(S.perdidas, rota) ? route.abort('connectionreset') : responder(route, r);
  }
  S.desconhecidos.push(`${metodo} ${p}${decodeURIComponent(u.search)}${corpo ? ` ${JSON.stringify(corpo)}` : ''}`);
  return responder(route, { statusCode: 404, message: 'Ninguém gravou esta chamada.' }, 404);
}

/** Um erro aqui dentro deixaria a tela esperando: ele aparece no fim da parte. */
export async function ligarServidor(page, S) {
  await page.route('**/socket.io/**', (r) => r.abort());
  // A volta para a IA: a página dela, e nada mais, só para ver a que endereço a pessoa chegou.
  await page.route((u) => u.hostname === 'claude.ai', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Claude</title><h1>A IA (simulada)</h1>' }));
  await page.route(
    (u) => u.pathname.includes('/api/v1/'),
    (route) =>
      atender(route, S).catch((e) => {
        if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 160));
      }),
  );
}

// ── o maior que uma loja pode ter ──
const LOJA_COMPRIDA = 'Restaurante e Lanchonete Demonstração do Aeroporto Internacional';
const PESSOA_COMPRIDA = 'Maria Fernanda Albuquerque de Vasconcelos';
/** Os mesmos textos, com o nome de loja e o de pessoa mais compridos e os números de uma empresa grande. */
export function osMaiores(v, campo = '') {
  if (typeof v === 'string') return v.replaceAll(CENTRO.nome, LOJA_COMPRIDA).replaceAll(VILA.nome, LOJA_COMPRIDA).replaceAll('Marina Lopes', PESSOA_COMPRIDA).replaceAll('Carlos Lima', PESSOA_COMPRIDA).replace(/R\$\s[\d.]+,\d\d/g, 'R$\u00a011.234.567,89');
  if (typeof v === 'number') return ['consultas', 'recusadas', 'ok', 'parte', 'nao', 'falhou', 'quantos'].includes(campo) ? 123_456 : v;
  if (Array.isArray(v)) return v.map((x) => osMaiores(x, campo));
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, osMaiores(x, k)])) : v;
}
