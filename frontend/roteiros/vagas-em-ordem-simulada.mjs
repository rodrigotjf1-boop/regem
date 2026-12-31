// O servidor das vagas em ordem, simulado para o roteiro de tela (`vagas-em-ordem.mjs`). As respostas são as que os serviços devolveram num banco de
// teste (`vagas-em-ordem-respostas.json`, gravado e conferido pela `vagas-em-ordem-pg.spec.ts`; gravar de novo: `GRAVAR_RESPOSTAS=1`): a tela só
// mostra o que chega (ERR-1919). Aqui se escolhe a resposta de cada pedido, e cada gravação só é aceita com o corpo que a porta lê. A página pública
// da entrevista (`/h/<código>`) usa as mesmas respostas. O resto de Pessoas › Candidatos responde o mínimo.
// Nada é de verdade: loja, pessoa, telefone e link são de exemplo.
import { readFileSync } from 'node:fs';
import { ficha as fichaInteira, linha } from './candidatos-ficha.mjs';
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { chaves } from './medidas.mjs';

const lerJson = (nome) => JSON.parse(readFileSync(new URL(`./${nome}`, import.meta.url), 'utf8'));
export const R = lerJson('vagas-em-ordem-respostas.json');
export const TELA = R['tela · presidente'];
export const CENTRO = TELA.lojas[0].id;
export const AGORA = new Date(`${TELA.hoje}T10:00:00-03:00`);
export const PIN = '482615';
export const CODIGO = 'CODIGO-DE-EXEMPLO';

const PERM = { candidatos: { ver: true, editar: true } };
export const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Paula', perm: PERM });
export const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Gil Exemplo', uni: CENTRO, perm: PERM });

const BASE = '/vagas/em-ordem';
export const LER = `GET ${BASE}`;
export const FICHA = `GET ${BASE}/fichas/:id`;
export const TEXTOS = `GET ${BASE}/vagas/:id/texto`;
export const CONVITE = `GET ${BASE}/vagas/:id/convite`;
export const BANCO = `GET ${BASE}/vagas/:id/banco`;
export const ABRIR = `POST ${BASE}/vagas`;
export const MUDAR = `POST ${BASE}/vagas/:id`;
export const FECHAR = `POST ${BASE}/vagas/:id/fechar`;
export const GUARDAR = `POST ${BASE}/vagas/:id/texto`;
export const CONVIDAR = `POST ${BASE}/vagas/:id/convidar`;
export const RESPONDER = `POST ${BASE}/vagas/:id/responder`;
export const LINK = `POST ${BASE}/convites/:id/link`;
export const MANDEI = `POST ${BASE}/convites/:id/mandei`;
export const HORARIOS = `POST ${BASE}/horarios`;
export const TIRAR = `POST ${BASE}/horarios/:id/tirar`;
export const AJUSTES = `POST ${BASE}/ajustes`;
export const AVISAR = `POST ${BASE}/vagas/:id/banco`;
const PUBLICA = `/publico/entrevista/${CODIGO}`;
export const ESCOLHER = 'POST /publico/entrevista';
export const NAO_POSSO = 'POST /publico/entrevista/nao-posso';
const ID = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/;
/** "POST /vagas/em-ordem/vagas/<id>/fechar" → "POST /vagas/em-ordem/vagas/:id/fechar". */
const rotaDe = (metodo, p) => `${metodo} ${p.replace(ID, ':id')}`;

/** A falha de dentro, como o servidor a manda: com o código e o texto de sempre, que a tela nunca mostra. */
const DE_DENTRO = lerJson('campanhas-com-teto-respostas.json')['falha · de dentro'];

/** Um servidor novo, no dia do desenho. `campos` muda o que o caso pede. */
export function servidor(campos = {}) {
  return {
    /** `VAGAS_EM_ORDEM=1`, o que `/modulos/meus` diz. */
    ligada: true, gerente: false,
    /** O nome da resposta gravada que cada leitura devolve agora. */
    tela: 'presidente', pagina: 'escolher',
    /** Que resposta gravada vale por uma ficha, quando não é a primeira com o id dela. */
    fichas: {},
    /** O que muda em toda resposta de leitura. */
    aoLer: (x) => x,
    /** Quantas vezes cada rota ainda falha por dentro; a que grava e perde a resposta; a que recusa, pelo nome da gravada; a que espera. */
    falhas: {}, perdidas: {}, recusas: {}, portoes: {},
    /** O texto da vaga que a pessoa guardou. */
    texto: null,
    /** O que o convite devolve, quando o caso pede outra resposta. */
    convidou: null,
    feitos: new Map(), pedidos: [], envios: [], desconhecidos: [], autorizacoes: [],
    ...campos,
  };
}

const DAS_FICHAS = Object.keys(R).filter((k) => k.startsWith('ficha · '));
function aFicha(S, id) {
  const nome = S.fichas[id] ?? DAS_FICHAS.find((k) => R[k].id === id && k.endsWith(', gerente') === S.gerente) ?? DAS_FICHAS.find((k) => R[k].id === id);
  return nome && R[nome];
}
const aTela = (S) => R[S.gerente ? 'tela · gerente' : `tela · ${S.tela}`];
const aVaga = (S, id) => aTela(S).vagas.find((v) => v.id === id);
/** O texto guardado vai para os três lugares, cada um com o link dele: é o que o serviço faz. */
function osTextos(S) {
  const t = structuredClone(R['textos · chapa']);
  if (S.texto === null) return t;
  return { ...t, versao: 2, texto: S.texto, lugares: t.lugares.map((l) => ({ ...l, texto: l.texto.replace(t.texto, S.texto) })) };
}

function ler(S, rota, id, u) {
  if (rota === LER) return aTela(S);
  if (rota === FICHA && u.searchParams.get('vaga') === aFicha(S, id)?.vagaId) return aFicha(S, id);
  if (rota === TEXTOS) return osTextos(S);
  if (rota === CONVITE) return R[`convite · ${u.searchParams.get('mudar') === 'sim' ? 'mudar' : 'chapa'}`];
  // Só o presidente vê quanto custa.
  if (rota === BANCO && !S.gerente) return R['banco · chapa'];
  return undefined;
}

const UUID = new RegExp(`^${ID.source}$`);
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const recusado = (nome) => ({ recusa: nome });
const horarioCerto = (c) => Array.isArray(c.dias) && c.dias.length > 0 && HORA.test(c.entrada) && HORA.test(c.saida);

/** O que cada gravação muda. Devolve a resposta da porta, `{ recusa }`, ou nada quando o corpo não é o que a porta lê. */
function gravar(S, rota, id, corpo) {
  const tem = (...campos) => chaves(corpo) === campos.sort().join(',');
  const vaga = aVaga(S, id);
  const daVersao = () => corpo.versao === vaga?.versao;
  if (rota === ABRIR && tem('lojaId', 'funcao', 'dias', 'entrada', 'saida') && horarioCerto(corpo)) {
    S.tela = 'presidente';
    return R['feito · abriu a vaga'];
  }
  if (rota === MUDAR && tem('versao', 'dias', 'entrada', 'saida') && horarioCerto(corpo)) return daVersao() ? R['feito · mudou a vaga'] : recusado('a vaga mudou');
  if (rota === FECHAR && tem('versao')) {
    if (!daVersao()) return recusado('a vaga mudou');
    S.tela = 'nenhuma vaga';
    return R['feito · fechou a vaga'];
  }
  if (rota === GUARDAR && tem('versao', 'texto')) {
    if (/rapaz/i.test(corpo.texto)) return recusado('o texto que a lei não deixa');
    S.texto = corpo.texto;
    return R['feito · guardou o texto'];
  }
  if (rota === CONVIDAR && (tem('pedido', 'candidatoIds', 'mensagem') || (tem('pedido', 'candidatoIds', 'mensagem', 'mudar') && corpo.mudar === true)) && UUID.test(corpo.pedido) && corpo.candidatoIds.every((x) => UUID.test(x))) {
    if (S.convidou) return S.convidou;
    S.tela = 'convidou';
    return R['feito · convidou'];
  }
  if (rota === RESPONDER && tem('pedido', 'candidatoId', 'texto', ...(corpo.aMao === true ? ['aMao'] : [])) && UUID.test(corpo.pedido)) {
    // Pelo número da loja quando a conversa está aberta; senão, volta a conversa pronta.
    if (corpo.aMao || S.conversaAberta) return { saiu: true, waMe: null };
    return R['feito · respondeu'];
  }
  if (rota === LINK && tem()) return R['feito · o link do convite'];
  if (rota === MANDEI && tem()) return R['feito · mandei'];
  if (rota === HORARIOS && tem('lojaId', 'dia', 'aPartir', 'quantas') && DIA.test(corpo.dia) && HORA.test(corpo.aPartir) && Number.isInteger(corpo.quantas)) {
    if (S.tela === 'sem horário') S.tela = 'presidente';
    return R['feito · abriu horários'];
  }
  if (rota === TIRAR && tem()) return R['feito · tirou o horário'];
  // Daqui para baixo, só o presidente.
  if (S.gerente) return undefined;
  if (rota === AJUSTES && tem('versao', 'peso', 'diasSemResposta') && corpo.versao === aTela(S).ajustes.versao) return R['feito · os ajustes'];
  if (rota === AVISAR && tem('pessoas', 'frase', 'pin')) {
    const a = R['banco · chapa'];
    if (corpo.pessoas !== a.pessoas || corpo.frase !== a.frase) return undefined;
    return corpo.pin === PIN ? R['feito · avisou o banco'] : recusado('PIN errado');
  }
  return undefined;
}

/** A página da entrevista: o que ela lê e os dois toques dela. */
function daPagina(S, metodo, p, corpo) {
  if (metodo === 'GET' && p === PUBLICA) return R[`página · ${S.pagina}`];
  if (metodo === 'POST' && p === PUBLICA && chaves(corpo) === 'horarioId' && UUID.test(corpo.horarioId)) {
    S.pagina = 'marcado';
    return R['página · marcado'];
  }
  if (metodo === 'POST' && p === `${PUBLICA}/nao-posso` && !chaves(corpo)) {
    S.pagina = 'avisado';
    return R['página · avisado'];
  }
  // O código que não existe responde como o que venceu.
  if (metodo === 'GET') return R['página · encerrado'];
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
  const publica = p.startsWith('/publico/entrevista/');
  if (!publica && p !== BASE && !p.startsWith(`${BASE}/`)) return responder(route, doResto(p, S, u));
  const rota = publica ? `${metodo} /publico/entrevista${p.endsWith('/nao-posso') ? '/nao-posso' : ''}` : rotaDe(metodo, p);
  S.pedidos.push(`${metodo} ${p}${u.search}`);
  if (publica) S.autorizacoes.push(req.headers().authorization ?? null);
  const corpo = metodo === 'GET' ? null : (req.postDataJSON() ?? {});
  if (corpo) S.envios.push({ rota, p, corpo });
  if (S.portoes[rota]) {
    const portao = S.portoes[rota];
    delete S.portoes[rota];
    await portao;
  }
  if (tirarUm(S.falhas, rota)) return responder(route, DE_DENTRO.corpo, DE_DENTRO.status);
  if (S.recusas[rota]?.length) return recusar(route, S.recusas[rota].shift());
  const id = ID.exec(p)?.[0];
  if (publica) {
    const r = daPagina(S, metodo, p, corpo);
    if (r) return responder(route, r);
  } else if (!corpo) {
    const r = ler(S, rota, id, u);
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

/** O que Pessoas › Candidatos pede fora da parte nova. */
function doResto(p, S, u) {
  if (p === '/unidades') return TELA.lojas.map((l) => ({ id: l.id, nome: l.nome, cidade: null, endereco: null }));
  if (p === '/modulos/meus') return S.ligada ? { vagas_em_ordem: true } : {};
  if (p === '/vagas/pagina') return { pagina: { funcoes: [{ codigo: 'chapa', nome: 'Chapa' }, { codigo: 'salao', nome: 'Salão' }] } };
  if (p === '/vagas/candidatos') return [linha('f1', 'Ariel Souza', 'novo')];
  if (p === '/vagas/candidatos/conducao') return { pessoas: [], porMes: 0, porDia: 0, somadas: 0, foraDaSoma: 0 };
  if (/^\/vagas\/candidatos\/[^/]+$/.test(p)) return fichaInteira(p.split('/').pop(), 'Ariel Souza');
  if (p === '/vagas/banco/aviso') return { funcoes: [{ codigo: 'chapa', nome: 'Chapa', detalhe: '', dentro: 0 }], funcao: u.searchParams.get('funcao'), dentro: [], fora: [], naFila: 0 };
  if (p === '/vagas/aberturas') return { dias: 30, total: 0, origens: [] };
  return {};
}

/** Um erro aqui dentro deixaria a tela esperando: ele aparece no fim da parte. O WhatsApp nunca abre de verdade. */
export async function ligarServidor(ctx, page, S) {
  await ctx.route('https://wa.me/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>WhatsApp de exemplo</title>' }));
  await page.route('**/socket.io/**', (r) => r.abort());
  await page.route('**/api/v1/**', (route) =>
    atender(route, S).catch((e) => {
      if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 160));
    }),
  );
}

/** O nome mais comprido que uma ficha pode ter: é a letra que a caixa tem de aguentar. */
export const COMPRIDO = 'Maria Eduarda dos Santos de Albuquerque Cavalcanti';
export function comNomesCompridos(v, campo = '') {
  if (typeof v === 'string') return campo === 'nome' && / Souza$/.test(v) ? COMPRIDO : v;
  if (Array.isArray(v)) return v.map((x) => comNomesCompridos(x, campo));
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, comNomesCompridos(x, k)])) : v;
}

