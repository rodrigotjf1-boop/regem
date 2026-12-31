// O servidor das campanhas com teto, simulado para o roteiro de tela (`campanhas-com-teto.mjs`). As respostas são as que os serviços devolveram num
// banco de teste (`campanhas-com-teto-respostas.json`, gravado e conferido pela `campanhas-com-teto-pg.spec.ts`; gravar de novo:
// `GRAVAR_RESPOSTAS=1`): a tela só mostra o que chega (ERR-1919). Aqui se escolhe a resposta de cada pedido, e cada gravação só é aceita com o corpo
// que a porta lê: a versão da tela, a frase, o PIN e quantas pessoas ela mostrou. O resto da página de Marketing responde o mínimo.
// Nada é de verdade: loja, pessoa, telefone e valor são de exemplo.
import { readFileSync } from 'node:fs';
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { chaves } from './medidas.mjs';

export const R = JSON.parse(readFileSync(new URL('./campanhas-com-teto-respostas.json', import.meta.url), 'utf8'));
export const LOJAS = R['tela · presidente'].lojas;
export const CENTRO = LOJAS[0].id;
export const AGORA = new Date(`${R['tela · presidente'].hoje}T10:00:00-03:00`);
export const PIN = '482615';

export const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Paula', perm: { delivery: true } });
export const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Gil Exemplo', uni: CENTRO, perm: { delivery: true } });

const BASE = '/campanhas-com-teto';
export const LER = `GET ${BASE}`;
export const RESULTADOS = `GET ${BASE}/resultados`;
export const UMA = `GET ${BASE}/:id`;
export const APROVACAO = `GET ${BASE}/aprovacao`;
export const TETO = `POST ${BASE}/teto`;
export const AJUSTES = `POST ${BASE}/ajustes`;
export const MONTAR = `POST ${BASE}/montar`;
export const MODELO = `POST ${BASE}/modelo`;
export const CONFERIR = `POST ${BASE}/conferir`;
export const PEDIR = `POST ${BASE}/pedir`;
export const MANDAR = `POST ${BASE}/:id/mandar`;
export const DESISTIR = `POST ${BASE}/:id/desistir`;
export const TEXTO = `POST ${BASE}/:id/texto`;
export const USAR = `POST ${BASE}/:id/usar`;
export const PRECO = `POST ${BASE}/:id/preco`;
export const NAO = `POST ${BASE}/:id/agora-nao`;
export const PEDIR_ESTA = `POST ${BASE}/:id/pedir`;
/** A criação da aba Campanhas, que já existia: com o texto que a lei não deixa, ela responde com a segurada. */
export const CRIAR = 'POST /campanhas';
/** "POST /campanhas-com-teto/<id>/mandar" → "POST /campanhas-com-teto/:id/mandar". */
const rotaDe = (metodo, p) => `${metodo} ${p.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/, ':id')}`;

const idDe = (nome) => R[`campanha · ${nome}`].id;
export const ID = { terca: idDe('terca'), batata: idDe('batata'), maes: idDe('maes'), tiradentes: idDe('tiradentes'), chuva: idDe('chuva'), sorteio: idDe('sorteio'), pressa: idDe('pressa'), chope: idDe('chope') };
/** A campanha do preço que muda: em `campanhas`, a situação em que ela está. */
export const VELHO = idDe('o preço mudou');

/** A falha de dentro, como o servidor a manda: com o código e o texto de sempre, que a tela nunca mostra. */
const DE_DENTRO = R['falha · de dentro'];

/** Um servidor novo, no mês do desenho. `campos` muda o que o caso pede. */
export function servidor(campos = {}) {
  return {
    /** `CAMPANHAS_COM_TETO=1`, o que `/modulos/meus` diz. */
    ligada: true, gerente: false,
    /** O nome da resposta gravada que cada leitura devolve agora. */
    tela: 'presidente', resultados: 'presidente', pin: 'já criou',
    /** Que gravação responde por cada campanha, quando não é a dela. */
    campanhas: {},
    /** O que "Olhar agora" encontra. */
    achado: 'presidente',
    /** O que muda em toda resposta de leitura (os valores de milhões). */
    aoLer: (x) => x,
    /** Quantas vezes cada rota ainda falha por dentro; a que grava e perde a resposta; a que recusa, pelo nome da gravada; a que espera. */
    falhas: {}, perdidas: {}, recusas: {}, portoes: {},
    feitos: new Map(), pedidos: [], envios: [], desconhecidos: [],
    ...campos,
  };
}

/** A do gerente é a gravada com ele: sem ela, o `fim` da parte reprova, e a tela nunca se prova com a do presidente. */
function gravada(nome, S) {
  if (!S.gerente) return R[nome];
  const dele = R[`${nome}, gerente`];
  if (!dele) S.desconhecidos.push(`sem a resposta do gerente gravada: ${nome}`);
  return dele;
}
const aTela = (S) => (S.gerente && S.tela === 'presidente' ? R['tela · gerente'] : gravada(`tela · ${S.tela}`, S));
function aCampanha(S, id) {
  const nome = S.campanhas[id] ?? Object.keys(ID).find((k) => ID[k] === id) ?? S.aNova?.[id];
  return nome && gravada(`campanha · ${nome}`, S);
}
function ler(S, rota, id) {
  if (rota === LER) return aTela(S);
  if (rota === RESULTADOS) return R[`resultados · ${S.gerente ? 'gerente' : S.resultados}`];
  if (rota === APROVACAO) return R[`PIN · ${S.pin}`];
  if (rota === UMA) return aCampanha(S, id);
  return undefined;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const recusado = (nome) => ({ recusa: nome });
/** O que a regra da lei diz de um texto: as três respostas que o serviço deu, pelo que o texto tem. */
const conferir = (texto) => R[`conferir · ${/concorra/i.test(texto) ? 'a lei segura' : /última chance/i.test(texto) ? 'peça cuidado' : 'a lei deixa'}`];

/** O que cada gravação muda. Devolve a resposta da porta, `{ recusa }`, ou nada quando o corpo não é o que a porta lê. */
function gravar(S, rota, id, corpo) {
  const c = id && aCampanha(S, id);
  const tem = (...campos) => chaves(corpo) === campos.sort().join(',');
  const daTela = () => corpo.versao === aTela(S).ajustes.versao;
  const doPin = () => (corpo.pin === PIN ? null : recusado('PIN errado'));
  if (rota === CONFERIR && tem('texto')) return conferir(corpo.texto);
  if (rota === MONTAR && tem()) return (S.tela = S.achado), aTela(S);
  if (rota === PEDIR && tem('pedido', 'texto') && UUID.test(corpo.pedido)) {
    if (!S.gerente) return undefined;
    S.tela = 'a que o gerente pediu';
    S.campanhas[R['feito · o gerente pediu uma'].id] = 'a que o gerente pediu';
    return R['feito · o gerente pediu uma'];
  }
  if (rota === PEDIR_ESTA && tem() && S.gerente && id === ID.terca) {
    S.tela = 'o gerente pediu a terça';
    S.campanhas[id] = 'terca pedida';
    return R['feito · o gerente pediu esta'];
  }
  // Daqui para baixo, só o presidente.
  if (S.gerente) return undefined;
  if (rota === MODELO && tem()) return (S.tela = 'o modelo em análise'), R['feito · pediu o modelo'];
  if (rota === TETO && tem('versao', 'centavos', 'pin')) {
    if (!daTela()) return recusado('os ajustes mudaram');
    if (doPin()) return doPin();
    if (corpo.centavos !== 40_000) return undefined;
    return (S.tela = 'o teto novo'), R['feito · o teto'];
  }
  if (rota === AJUSTES && tem('versao', 'porSemana')) {
    if (!daTela()) return recusado('os ajustes mudaram');
    if (corpo.porSemana !== 1) return undefined;
    return (S.tela = 'os ajustes novos'), R['feito · os ajustes'];
  }
  if (!c) return undefined;
  if (corpo.versao !== c.versao) return recusado('a campanha mudou');
  if (rota === MANDAR && tem('versao', 'pedido', 'quantos', 'frase', 'pin') && id === ID.terca && UUID.test(corpo.pedido)) {
    if (corpo.quantos !== c.quem.recebem || corpo.frase !== `enviar ${c.numero}`) return undefined;
    if (doPin()) return doPin();
    S.tela = 'a terça marcada';
    S.campanhas[id] = 'terca marcada';
    return R['feito · mandada'];
  }
  if (rota === TEXTO && tem('versao', 'texto') && id === ID.terca) {
    if (conferir(corpo.texto).segura) return recusado('a lei não deixa');
    S.campanhas[id] = 'terca com outro texto';
    return R['feito · o texto'];
  }
  if (rota === PRECO && tem('versao', 'para') && id === VELHO && c.mudou && corpo.para === c.mudou.para) {
    S.tela = S.campanhas[id] = c.sit === 'pedir' ? 'com o preço novo' : 'de novo na espera';
    return R['feito · o preço novo'];
  }
  // "Propor de novo": o mesmo texto, que voltou a valer.
  if (rota === TEXTO && tem('versao', 'texto') && id === VELHO && c.sit === 'nao_saiu' && corpo.texto === c.mensagem) {
    S.tela = S.campanhas[id] = 'de novo na espera';
    return R['feito · o texto'];
  }
  if (rota === USAR && tem('versao') && id === ID.pressa) {
    S.tela = 'o texto novo virou proposta';
    S.campanhas[id] = 'pressa virou proposta';
    return R['feito · usou'];
  }
  if (rota === DESISTIR && tem('versao') && id === ID.tiradentes) return (S.tela = 'sem a marcada'), R['feito · desistiu'];
  if (rota === NAO && tem('versao', 'motivo') && id === ID.batata && corpo.motivo === 'nao_gostei') return (S.tela = 'sem a batata'), R['feito · agora não'];
  return undefined;
}

const recusar = (route, nome) => responder(route, R[`recusa · ${nome}`].corpo, R[`recusa · ${nome}`].status);
const tirarUm = (lista, rota) => {
  if (!lista[rota]) return false;
  lista[rota]--;
  return true;
};
async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = decodeURIComponent(u.pathname.replace(/^.*\/api\/v1/, ''));
  const metodo = req.method();
  const minha = p === BASE || p.startsWith(`${BASE}/`);
  // O painel das Automáticas não é daqui: sem resposta, ele diz que não leu, e o recado do teto fica em cima.
  if (p === '/marketing/automaticas') return responder(route, DE_DENTRO.corpo, DE_DENTRO.status);
  if (!minha && !(p === '/campanhas' && metodo === 'POST')) return responder(route, doResto(p, S));
  const rota = rotaDe(metodo, p);
  S.pedidos.push(`${metodo} ${p}${u.search}`);
  const corpo = metodo === 'GET' ? null : (req.postDataJSON() ?? {});
  if (corpo) S.envios.push({ rota, p, corpo });
  if (S.portoes[rota]) {
    const portao = S.portoes[rota];
    delete S.portoes[rota];
    await portao;
  }
  if (tirarUm(S.falhas, rota)) return responder(route, DE_DENTRO.corpo, DE_DENTRO.status);
  if (S.recusas[rota]?.length) return recusar(route, S.recusas[rota].shift());
  const id = p.split('/')[2];
  if (!corpo) {
    const r = ler(S, rota, id);
    if (r) return responder(route, S.aoLer(structuredClone(r)));
  } else {
    // O mesmo toque outra vez: já foi feito, e a resposta é a de antes.
    const r = S.feitos.get(corpo.pedido) ?? gravar(S, rota, id, corpo);
    if (r?.recusa) return recusar(route, r.recusa);
    if (r) {
      if (corpo.pedido) S.feitos.set(corpo.pedido, r);
      return tirarUm(S.perdidas, rota) ? route.abort('connectionreset') : responder(route, r);
    }
  }
  S.desconhecidos.push(`${metodo} ${p}${u.search}${corpo ? ` ${JSON.stringify(corpo)}` : ''}`);
  return responder(route, { statusCode: 404, message: 'Ninguém gravou esta chamada.' }, 404);
}

/** O que a página de Marketing pede ao abrir, fora das duas abas novas. */
function doResto(p, S) {
  if (p === '/unidades') return LOJAS.map((l) => ({ ...l, cidade: null, endereco: null }));
  if (p === '/modulos/meus') return { perfil_cliente: false, ...(S.ligada ? { campanhas_com_teto: true } : {}) };
  // Pela API oficial, a página tem uma aba a mais: é a linha de abas mais larga.
  if (p === '/whatsapp/numeros') return { principal: { provedor: S.provedor ?? 'cloud', vinculado: true }, marketing: { provedor: S.provedor ?? 'cloud', vinculado: true } };
  if (p === '/whatsapp/marketing/status') return { conectado: true };
  if (p === '/campanhas/previa') return { total: 36, foraPorOferta: 0, intervaloOfertasDias: 7 };
  if (p === '/marketing/clube') return { config: { surpresaAtivo: false }, gatilhos: {}, premios: [] };
  if (p === '/clientes/crm/resumo') return { total: 0 };
  if (p === '/campanhas' || p.startsWith('/campanhas/') || p.startsWith('/clientes/crm') || p.startsWith('/whatsapp/cloud/templates')) return [];
  return {};
}

/** Um erro aqui dentro deixaria a tela esperando: ele aparece no fim da parte. */
export async function ligarServidor(page, S) {
  await page.route('**/socket.io/**', (r) => r.abort());
  await page.route('**/api/v1/**', (route) =>
    atender(route, S).catch((e) => {
      if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 160));
    }),
  );
}

/** Os mesmos textos e contas, com os valores de uma empresa grande: é a letra que a caixa tem de aguentar. */
const GRANDE = 1_123_456_789;
const DE_DINHEIRO = /^(centavos|saiu|marcado|cabe|sobra|custo|media|vizinhos|cheio|preco|embalagem|impostoETaxa|ingredientes|desconto|sobrou|verba|gasto|porPedido|sobraNoFim|porDia|de|para)$/;
export function emMilhoes(v, campo = '', dentro = '') {
  // A sobra do estoque é quilo, e a "mensagens" da conta é dinheiro.
  if (typeof v === 'number') return (DE_DINHEIRO.test(campo) && dentro !== 'sobra') || (campo === 'mensagens' && dentro === 'conta') ? Math.sign(v) * GRANDE : v;
  if (Array.isArray(v)) return v.map((x) => emMilhoes(x, campo, dentro));
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, emMilhoes(x, k, Array.isArray(v) ? dentro : campo)])) : v;
}
