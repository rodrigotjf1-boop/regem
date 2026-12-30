// O servidor simulado da Fiscalização (`fiscalizacao.mjs`): Vencimentos com os papéis de fiscal ligados. Entram por cima dele "O fiscal está aqui"
// (`fiscalizacao-visita-simulada.mjs`), por `daVisita`, e a pasta de um papel (`fiscalizacao-pasta-simulada.mjs`), por `daPasta`.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `fiscalizacao-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela `fiscalizacao-pg.spec.ts`
// (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). O resto de Vencimentos é o do roteiro das certidões, com os papéis do leitor
// de documentos. Nomes e números são inventados. Cada ação leva o papel à gaveta que o servidor devolveu depois dela (`PASSOS`), e a lista também. Só o
// filtro da lista é refeito aqui: o roteiro prova que ele bate com o gravado.
import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { responder } from './comum.mjs';
import { semAcento } from './medidas.mjs';
import { atender as atenderVencimentos, L, semOLeitor, servidor as servidorDeVencimentos } from './certidoes-e-caixas-simulada.mjs';

export { L };
/** As duas gravações usam os mesmos ids: os daqui mudam de faixa, e as duas lojas ficam sendo as de lá. */
export const R = (() => {
  const daqui = readFileSync(new URL('./fiscalizacao-respostas.json', import.meta.url), 'utf8').replaceAll('-8000-', '-a000-');
  const lojaDeLa = (nome) => L['opções'].lojas.find((l) => l.nome === nome).id;
  return JSON.parse(JSON.parse(daqui).lista.lojas.reduce((t, l) => t.replaceAll(l.id, lojaDeLa(l.nome)), daqui));
})();
export const [CENTRO, NORTE] = R.lista.lojas;
/** O papel como a gaveta gravada mostra. */
export const G = (nome) => R[`aberto · ${nome}`];
const DE_INICIO = ['procon', 'vigi', 'trab', 'bomb', 'dez', 'bal'];
export const ID = Object.fromEntries([...DE_INICIO, 'chegou', 'guardado agora'].map((nome) => [nome, G(nome).id]));
/** O auto que já estava em Vencimentos é o mesmo papel que a Fiscalização mostra com a defesa entregue. */
export const O_AUTO = L['papel · auto'];
/** O papel que pede Pix para uma pessoa, guardado como suspeito: não é de fiscal nenhum, e a Fiscalização não o conta. */
export const O_SUSPEITO = L['papel · suspeito'];
/** O papel que a gaveta do leitor de documentos guardou passa a valer por outro id. */
const GUARDADO_PELO_LEITOR = L['guardar · da caixa'].id;

// ── as rotas ──────────────────────────────────────────────────────────────────────────────────
export const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
export const PORTA = 'GET /fiscalizacao/disponivel';
export const LISTA = 'GET /fiscalizacao/papeis';
export const MANDAR = 'POST /fiscalizacao/papeis';
export const ABRIR = 'GET /fiscalizacao/casos/:id';
export const CORRIGIR = 'PUT /fiscalizacao/casos/:id';
export const NO_CASO = 'POST /fiscalizacao/casos/:id/';
export const NO_PONTO = 'POST /fiscalizacao/pontos/:id/';
export const AJUSTES = 'GET /fiscalizacao/ajustes';
export const SALVAR = 'PUT /fiscalizacao/ajustes';
export const CAIXA = 'GET /vencimentos/leitor/mandados';
export const GUARDAR_NO_LEITOR = 'POST /vencimentos/leitor/guardar';

/** A rota → a resposta gravada dela, e para que gaveta o papel vai: pela de agora e, às vezes, pelo que foi mandado. */
const PASSOS = {
  [CORRIGIR]: ['corrigir', { trab: 'trab, corrigido', bal: 'bal, corrigido' }],
  [`${NO_CASO}conferir`]: ['conferir', { chegou: 'chegou, conferido' }],
  [`${NO_CASO}protocolo`]: ['protocolo', { vigi: (c) => (c.como === 'multa' ? 'vigi, multa paga' : 'vigi, entregue'), trab: 'trab, respondido' }],
  [`${NO_CASO}decisao`]: [
    'decisao',
    { dez: (c) => ({ aceita: 'dez, aceita', mais_papeis: 'dez, mais papéis', multa: c.prazoComo === 'sem' ? 'dez, multa sem prazo' : 'dez, a multa ficou' })[c.como] },
  ],
  [`${NO_CASO}desfazer`]: [
    'desfazer',
    {
      'vigi, entregue': 'vigi, de volta', 'vigi, multa paga': 'vigi, de volta',
      ...Object.fromEntries(['aceita', 'a multa ficou', 'multa sem prazo', 'mais papéis'].map((x) => [`dez, ${x}`, 'dez, de volta'])),
    },
  ],
  [`${NO_CASO}pontos`]: ['pontos', { procon: 'procon, mais duas coisas' }],
  [`${NO_PONTO}tirar`]: ['descartar', { 'procon, mais duas coisas': 'procon, uma a menos' }],
  [`${NO_PONTO}feito`]: ['feito', { 'procon, uma a menos': 'procon, nota achada' }],
  [`${NO_PONTO}desfazer`]: ['feito', { 'procon, nota achada': 'procon, nota de novo' }],
};
/** O mesmo para a gerência, que só recebe a parte dela: a lista seguinte. */
const DA_GERENCIA = {
  [`${NO_PONTO}feito`]: (c) => (c.arquivo ? 'lista · gerente, com a foto' : 'lista · gerente, sem a foto'),
  [`${NO_PONTO}desfazer`]: () => 'lista · gerente',
};
/** O papel que sai do Regem → a lista sem ele. */
const SEM_ELE = { 'guardado agora': 'lista · sem o descartado', bal: 'lista · sem a balança', 'bal, corrigido': 'lista · sem a balança' };

/** O filtro da lista, como o do servidor: a busca e a loja valem para tudo; a contagem ignora só a situação. O número do papel não vem na linha da lista. */
export function listar(lista, { situacao, busca, lojaId } = {}) {
  if (lista.papel !== 'presidente') return lista;
  const naBase = lista.itens.filter((i) => (!lojaId || i.lojaId === lojaId) && (!busca || [i.orgao, i.assunto].some((t) => semAcento(t).includes(semAcento(busca)))));
  const contagem = Object.fromEntries(Object.keys(lista.contagem).map((s) => [s, s === 'todos' ? naBase.length : naBase.filter((i) => i.situacao === s).length]));
  const itens = naBase.filter((i) => !situacao || i.situacao === situacao);
  return { ...lista, contagem, itens, total: itens.length };
}

/** `governo`: com as certidões, as caixas do governo e o Diário ligados. `leitor`: com a leitura dos papéis ligada. */
export function servidor({ governo = false, leitor = false, ...mudou } = {}) {
  const gerente = mudou.nivel === 'gerente';
  const S = {
    nivel: 'presidente',
    /** Cada chamada, com a consulta: "GET /fiscalizacao/papeis?busca=camara". */
    pedidos: [],
    /** Cada envio: a rota (com `:id`), o caminho e o corpo, campo a campo. */
    envios: [],
    /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
    desconhecidos: [],
    disponivel: R[gerente ? 'disponivel · gerente' : 'disponivel'],
    lista: R[gerente ? 'lista · gerente' : 'lista'],
    /** O papel → a gaveta gravada que ele mostra agora. */
    gavetas: Object.fromEntries((gerente ? [] : DE_INICIO).map((nome) => [ID[nome], nome])),
    /** O que o "Guardar um papel" devolve. */
    mandar: gerente ? 'mandar · gerente' : 'mandar',
    ajustes: R.ajustes,
    /** rota → quem responde por ela, antes deste aqui: `undefined` deixa seguir. */
    daVisita: {},
    /** Quem responde pela pasta de um papel (`fiscalizacao-pasta-simulada.mjs`): diz se respondeu. */
    daPasta: async () => false,
    /** rota → a promessa que a PRÓXIMA chamada espera (`segurar`). */
    portoes: {},
    /** rota → quantas vezes ainda responde 500. */
    falhas: {},
    /** rota → as recusas gravadas que as próximas chamadas devolvem. */
    recusas: {},
    /** rota → quantas vezes ainda grava e a resposta se perde no caminho. */
    perdidas: {},
    ...mudou,
  };
  // O resto de Vencimentos anota as chamadas no mesmo lugar, e falha e recusa pelos mesmos marcadores.
  const { nivel, pedidos, envios, desconhecidos, portoes, falhas, recusas, perdidas } = S;
  S.vencimentos = servidorDeVencimentos({ nivel, pedidos, envios, desconhecidos, portoes, falhas, recusas, perdidas, ...(governo ? {} : { disponivel: [] }) });
  if (!leitor) semOLeitor(S.vencimentos);
  return S;
}
/** O papel que a gerência mandou espera o presidente conferir. Com o leitor de documentos ligado, é na gaveta dele. */
export const comOQueChegou = (mudou = {}) => {
  const S = servidor({ lista: R['lista · chegou'], ...mudou });
  S.gavetas[ID.chegou] = mudou.leitor ? 'chegou, com o leitor' : 'chegou';
  return S;
};
/** Depois de guardar um papel e de o descartar: é de onde o servidor gravou os acertos seguintes. */
export const comOConferido = (mudou = {}) => {
  const S = servidor({ lista: R['lista · sem o descartado'], ...mudou });
  S.gavetas[ID.chegou] = 'chegou, conferido';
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
/** As consultas de uma leitura, em ordem: {}, { situacao: 'urgente' }… */
export const consultas = (S, rota = LISTA) => S.pedidos.filter((x) => x === rota || x.startsWith(`${rota}?`)).map((x) => Object.fromEntries(new URLSearchParams(x.slice(rota.length))));
export const semChave = ({ chave, ...resto }) => resto;

/** Uma foto de verdade (PNG cinza), para virar JPG na tela. */
export function imagem(name = 'papel.png') {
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
  return { name, mimeType: 'image/png', buffer };
}
export const pdf = (name = 'papel.pdf') => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 exemplo') });

/** O corpo do envio: o multipart lido campo a campo (o arquivo vira o nome dele, e as páginas, uma lista) ou o JSON. */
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
  if (!r?.code) return responder(route, r);
  const { status, ...corpo } = r;
  return responder(route, { statusCode: status, ...corpo }, status);
}
const arquivoPdf = (route) => route.fulfill({ status: 200, contentType: 'application/pdf', body: Buffer.from('%PDF-1.4 exemplo') });

/** A gaveta do papel: o id serve pelo do caso, pelo do papel guardado ou pelo do que ainda espera na caixa. */
function gavetaDe(S, id) {
  const certo = id === O_AUTO.id ? ID.dez : id === GUARDADO_PELO_LEITOR ? ID.chegou : id;
  return Object.values(S.gavetas).find((nome) => [G(nome).id, G(nome).papelId, G(nome).mandadoId].includes(certo));
}

/**
 * O mesmo pedido de novo (a resposta que se perdeu no caminho) devolve o que já foi feito, como no servidor: nem outra ação, nem a recusa de quem mudou.
 * `null`: este papel não tem esse passo gravado.
 */
function agir(S, rota, id, corpo) {
  const pedido = JSON.stringify([rota, id, corpo]);
  if (S.ultimo?.pedido === pedido) return S.ultimo.denovo;
  const r = passo(S, rota, id, corpo);
  if (r && !r.code) S.ultimo = { pedido, denovo: 'jaEstava' in r ? { ...r, jaEstava: true } : r };
  return r;
}

/** Grava a ação e diz a resposta: a do servidor, com o id e a versão da gaveta seguinte. */
function passo(S, rota, id, corpo) {
  const daVisita = S.daVisita[rota]?.(S, id, corpo);
  if (daVisita !== undefined || !EH_ACAO.has(rota)) return daVisita ?? null;
  if (S.nivel === 'gerente') {
    if (rota === MANDAR) return R[S.mandar];
    const seguinte = DA_GERENCIA[rota]?.(corpo);
    if (!seguinte) return R['recusa · não encontrado'];
    S.lista = R[seguinte];
    return R.feito;
  }
  if (rota === MANDAR) {
    // O servidor gravou esta parte depois de conferir o papel que a gerência tinha mandado.
    Object.assign(S.gavetas, { [ID['guardado agora']]: 'guardado agora', [ID.chegou]: 'chegou, conferido' });
    S.lista = R['lista · guardado agora'];
    return R[S.mandar];
  }
  const agora = rota.startsWith(NO_PONTO) ? Object.values(S.gavetas).find((nome) => G(nome).pontos.some((x) => x.id === id)) : gavetaDe(S, id);
  if (!agora) return R['recusa · não encontrado'];
  if (corpo.versao !== undefined && Number(corpo.versao) !== G(agora).versao) return R['recusa · mudou'];
  if (rota === `${NO_CASO}descartar`) {
    if (!SEM_ELE[agora]) return null;
    delete S.gavetas[G(agora).id];
    S.lista = R[SEM_ELE[agora]];
    return R.descartar;
  }
  const [resposta, daqui] = PASSOS[rota];
  const para = daqui[agora] ?? daqui[agora.replace(/, de volta$/, '')];
  const seguinte = typeof para === 'function' ? para(corpo) : para;
  if (!seguinte) return null;
  S.gavetas[G(seguinte).id] = seguinte;
  S.lista = R[`lista · ${seguinte}`] ?? S.lista;
  const r = R[resposta];
  return 'versao' in r ? { ...r, id: G(seguinte).id, versao: G(seguinte).versao } : r;
}
const EH_ACAO = new Set([MANDAR, `${NO_CASO}descartar`, ...Object.keys(PASSOS)]);

/** Quem salva os ajustes manda só o que mudou, com a versão que viu. */
export const salvarAjustes = (de, { versao, ...mudou }) =>
  versao === de.versao ? { ...de, ...mudou, versao: versao + 1, quem: R['ajustes · salvos'].quem, quando: R['ajustes · salvos'].quando } : R['recusa · ajustes mudaram'];

/** O que a gaveta do leitor de documentos e a do papel guardado pedem, e que o servidor simulado das certidões não tem. */
const DE_VENCIMENTOS = {
  'GET /vencimentos/:id': (S, id) => [O_AUTO, O_SUSPEITO].find((x) => x.id === id) ?? R['recusa · não encontrado'],
  'GET /vencimentos/:id/arquivo': 'pdf',
  'GET /vencimentos/leitor/mandados/:id/arquivo': 'pdf',
  // A planilha das medidas, que a visita mostra ao fiscal: ela é da cozinha.
  'GET /cozinha/medidas/planilha.pdf': 'pdf',
  [CAIXA]: (S) => (S.gavetas[ID.chegou] === 'chegou, com o leitor' ? R['leitor · mandados'] : { total: 0, itens: [] }),
  'POST /vencimentos/leitor/mandados/:id/ler': () => L['mandado · lido'],
  'POST /vencimentos/leitor/conta': () => L['mandado · lido'].leitura,
  [GUARDAR_NO_LEITOR]: (S) => {
    S.gavetas[ID.chegou] = 'chegou, conferido';
    S.lista = R['lista · chegou, conferido'];
    return L['guardar · da caixa'];
  },
};

export async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  const metodo = req.method();
  const rota = `${metodo} ${p.replace(UUID, ':id')}`;
  const deLa = DE_VENCIMENTOS[rota];
  if (!deLa && !/^\/fiscalizacao(\/|$)/.test(p)) return atenderVencimentos(route, S.vencimentos);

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
  if (S.recusas[rota]?.length) return devolver(route, S.recusas[rota].shift());

  const id = p.match(UUID)?.[0];
  if (await S.daPasta(route, S, { rota, id, p, corpo })) return undefined;
  if (deLa) return deLa === 'pdf' ? arquivoPdf(route) : devolver(route, deLa(S, id));
  if (corpo && (EH_ACAO.has(rota) || S.daVisita[rota])) {
    const r = agir(S, rota, id, corpo);
    if (r) {
      if (!(S.perdidas[rota] > 0)) return devolver(route, r);
      S.perdidas[rota]--;
      return route.abort('failed');
    }
  }
  const lida = corpo ? undefined : S.daVisita[rota]?.(S, id, Object.fromEntries(u.searchParams));
  if (lida !== undefined) return devolver(route, lida);
  switch (rota) {
    case PORTA:
      return devolver(route, S.disponivel);
    case LISTA:
      return responder(route, listar(S.lista, Object.fromEntries(u.searchParams)));
    case ABRIR: {
      const nome = S.nivel === 'gerente' ? null : gavetaDe(S, id);
      return devolver(route, nome ? G(nome) : R['recusa · não encontrado']);
    }
    case `${ABRIR}/arquivo`:
    case 'GET /fiscalizacao/fotos/:id':
      return arquivoPdf(route);
    case AJUSTES:
      return responder(route, S.ajustes);
    case SALVAR: {
      const r = salvarAjustes(S.ajustes, corpo);
      if (!r.code) S.ajustes = r;
      return devolver(route, r);
    }
  }
  S.desconhecidos.push(rota);
  return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
}
