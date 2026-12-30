// O servidor simulado do roteiro `certidoes-e-caixas.mjs`: Vencimentos com as certidões, as caixas do governo e o Diário da Justiça ligados.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `certidoes-e-caixas-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela
// `governo-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). Os papéis de Vencimentos são os do leitor
// de documentos, gravados no mesmo dia. Nomes e números são inventados. O nome do arquivo escolhido diz que leitura volta, e cada ação leva
// à lista que o servidor devolveu depois dela. Só os filtros das três listas são refeitos aqui: o roteiro prova que batem com o gravado.
import { readFileSync } from 'node:fs';
import { responder } from './comum.mjs';
import { semAcento } from './medidas.mjs';

const texto = (nome) => readFileSync(new URL(`./${nome}`, import.meta.url), 'utf8');
/** Os papéis, as opções e os ajustes do leitor de documentos. */
export const L = JSON.parse(texto('leitor-de-documentos-respostas.json'));
/** As duas gravações usam os mesmos ids: os daqui mudam de faixa, e as duas lojas ficam sendo as de lá. */
export const R = (() => {
  const daqui = texto('certidoes-e-caixas-respostas.json').replaceAll('-8000-', '-9000-');
  const lojaDeLa = (nome) => L['opções'].lojas.find((l) => l.nome === nome).id;
  return JSON.parse(JSON.parse(daqui).lojas.reduce((t, l) => t.replaceAll(l.id, lojaDeLa(l.nome)), daqui));
})();

export const [CENTRO, NORTE] = R.lojas;
export const certidao = (nome) => R[`certidão · ${nome}`];
export const publicacao = (nome) => R[`publicação · ${nome}`];
const CERTIDOES = ['federal', 'trabalhista', 'fgts', 'estado, Loja Centro', 'estado, Loja Norte', 'cidade, Loja Centro', 'cidade, Loja Norte'];
const CAIXAS = ['receita', 'simples', 'justica', 'trabalho', 'banco_central'];
const PUBLICACOES = ['nova', 'da empresa', 'não era', 'antiga'];

// ── os filtros, como os do servidor ──────────────────────────────────────────────────────────────────────────────────
const achou = (busca, campos) => !busca || semAcento(campos.join(' ')).includes(semAcento(busca));
/** A contagem ignora só a situação; os quadros do alto não mudam com filtro nenhum. */
function contar(lista, naBase, situacao) {
  const contagens = Object.fromEntries(Object.keys(lista.contagens).map((s) => [s, s === 'todos' ? naBase.length : naBase.filter((i) => i.situacao === s).length]));
  const itens = naBase.filter((i) => !situacao || i.situacao === situacao);
  return { ...lista, itens, total: itens.length, contagens };
}
export const listarCertidoes = (lista, { busca, loja, situacao } = {}) =>
  contar(
    lista,
    lista.itens.filter((c) => (!loja || (loja === 'empresa' ? !c.unidadeId : c.unidadeId === loja)) && achou(busca, [c.nome, c.orgao, c.loja ?? 'Empresa toda', c.numero ?? ''])),
    situacao,
  );
export const listarCaixas = (lista, { busca, quem, situacao } = {}) =>
  contar(lista, lista.itens.filter((c) => (!quem || c.quem === quem) && achou(busca, [c.nome, c.sistema])), situacao);
export function listarDiario(lista, { busca, dias = '30', situacao } = {}) {
  const desde = new Date(Date.parse(`${lista.hoje}T00:00:00Z`) + (1 - Number(dias)) * 86_400_000).toISOString().slice(0, 10);
  return contar(
    lista,
    lista.itens.filter((p) => (p.situacao === 'a_confirmar' || p.dia >= desde) && achou(busca, [p.processo ?? '', p.tribunal, p.orgao ?? '', p.tipo ?? '', p.nomeAchado])),
    situacao,
  );
}
/** Os papéis, como no roteiro do leitor. */
export function listarPapeis(lista, { busca, categoria, unidadeId, situacao } = {}) {
  const ache = (busca ?? '').toLowerCase();
  const naBase = lista.itens.filter(
    (i) => (!categoria || i.categoria === categoria) && (!unidadeId || i.unidadeId === unidadeId) && (!ache || [i.nome, i.numero, i.orgao].some((t) => (t ?? '').toLowerCase().includes(ache))),
  );
  return contar(lista, naBase, situacao);
}

// ── o que cada um tem na tela ────────────────────────────────────────────────────────────────────────────────────────
/** Nenhum papel guardado. */
export const SEM_PAPEIS = { ...L.lista, itens: [], total: 0, contagens: Object.fromEntries(Object.keys(L.lista.contagens).map((s) => [s, 0])) };
/** O leitor de documentos desligado: Vencimentos sem o que é dele. */
export function semOLeitor(S) {
  const { leitor, ...opcoes } = S.opcoes;
  const { para_conferir, sem_ler, ...contagens } = S.papeis.contagens;
  return Object.assign(S, { opcoes, papeis: { ...S.papeis, contagens } });
}

export function servidor(mudou = {}) {
  const gerente = mudou.nivel === 'gerente';
  return {
    nivel: 'presidente',
    /** Cada chamada, com a consulta: "GET /governo/certidoes?busca=fgts". */
    pedidos: [],
    /** Cada envio: a rota (com `:id`), o caminho e o corpo, campo a campo. */
    envios: [],
    /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
    desconhecidos: [],
    disponivel: R['disponível'],
    opcoes: L[gerente ? 'opções · gerente' : 'opções'],
    papeis: L[gerente ? 'lista · gerente' : 'lista'],
    certidoes: R[gerente ? 'certidões · gerente' : 'certidões'],
    gavetas: new Map((gerente ? ['do gerente'] : CERTIDOES).map((n) => [certidao(n).id, certidao(n)])),
    caixas: R.caixas,
    daCaixa: Object.fromEntries(CAIXAS.map((c) => [c, R[`caixa · ${c}`]])),
    diario: R['diário'],
    publicacoes: new Map(PUBLICACOES.map((n) => [publicacao(n).id, publicacao(n)])),
    tarefas: R.tarefas,
    ajustes: R.ajustes,
    pin: R.pin,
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
}
/** A empresa que está começando: sem contador, sem advogado e sem os nomes para procurar. */
export const servidorDoComeco = () =>
  servidor({
    papeis: SEM_PAPEIS, certidoes: R['começo · certidões'], gavetas: new Map([[R['começo · certidão'].id, R['começo · certidão']]]), caixas: R['começo · caixas'],
    daCaixa: { justica: R['começo · caixa'] }, diario: R['diário · sem os nomes'], tarefas: R['começo · tarefas'], ajustes: R['começo · ajustes'], pin: R['pin · criar'],
  });

/** A próxima chamada da rota fica sem resposta até o `soltar()`. */
export function segurar(S, rota) {
  let soltar;
  S.portoes[rota] = new Promise((r) => {
    soltar = r;
  });
  return soltar;
}
export const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
/** As consultas de uma leitura, em ordem: {}, { busca: 'fgts' }… */
export const consultas = (S, rota) => S.pedidos.filter((x) => x === rota || x.startsWith(`${rota}?`)).map((x) => Object.fromEntries(new URLSearchParams(x.slice(rota.length))));

// ── as rotas ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
export const DISPONIVEL = 'GET /governo/disponivel';
export const LISTA = 'GET /governo/certidoes';
export const PAPEIS = 'GET /vencimentos';
export const CAIXAS_DA_TELA = 'GET /governo/caixas';
export const DIARIO = 'GET /governo/diario';
export const TAREFAS = 'GET /governo/tarefas';
export const LER = 'POST /governo/certidoes/ler';
export const NA_CERTIDAO = 'POST /governo/certidoes/:id/';
export const NA_PUBLICACAO = 'POST /governo/diario/:id/';
export const DEPENDENCIAS = 'POST /governo/dependencias';
export const RELATORIO = 'POST /governo/banco-central/relatorio';
export const AJUSTES = 'POST /governo/ajustes';

/** Que leitura volta, pelo nome do arquivo. */
const LEITURA_DE = {
  'cidade-norte.pdf': 'ler · cidade, Loja Norte', 'na-gaveta-de-outra.pdf': 'ler · na gaveta de outra', 'sem-cnpj.pdf': 'ler · sem CNPJ', 'de-outra-empresa.pdf': 'ler · de outra empresa',
  'positiva.pdf': 'ler · positiva', 'nao-saiu.pdf': 'ler · não saiu', 'sem-o-motivo.pdf': 'ler · não saiu, sem o motivo', 'cardapio.pdf': 'ler · não é certidão', 'atestado.pdf': 'ler · papel de saúde',
  'sem-ia.pdf': 'ler · sem leitura', 'federal.pdf': 'recusa · já guardada',
};
/** Que ação é, pela rota e pelo corpo. */
const ACAO_DE = {
  [`${NA_CERTIDAO}enviar`]: () => 'guardar',
  [`${NA_CERTIDAO}tirando`]: (c) => (c.ate ? 'estou tirando' : 'não estou mais tirando'),
  [`${NA_CERTIDAO}modo`]: () => 'modo',
  [`${NA_CERTIDAO}liberar`]: () => 'liberar',
  [`${NA_CERTIDAO}pendencia`]: () => 'não saiu',
  [`${NA_CERTIDAO}pendencia/:id/resolvida`]: () => 'já se resolveu',
  [`${NA_CERTIDAO}documentos/:id/apagar`]: () => 'apagar',
  // "Preciso ter" desfaz o "Não se aplica": volta a ser como era antes dele.
  [`${NA_CERTIDAO}precisa`]: (c) => (c.precisa ? 'apagar' : 'não se aplica'),
  [`${NA_CERTIDAO}contador`]: () => 'contador · fgts',
  [DEPENDENCIAS]: () => 'quem depende',
  [`${DEPENDENCIAS}/:id/encerrar`]: () => 'não depende mais',
  'POST /governo/caixas/receita/olhada': () => 'olhei, nada novo',
  'POST /governo/caixas/trabalho/olhada': () => 'olhei e abri',
  'POST /governo/caixas/simples/olhada': () => 'olhei, o contador abre',
  'POST /governo/caixas/simples/perguntar': () => 'perguntar ao contador',
  'POST /governo/caixas/justica/perguntar': () => 'perguntar ao advogado',
  [RELATORIO]: () => 'li o relatório',
  'POST /governo/tarefas/:id/feita': (c) => (c.feita ? 'tarefa feita' : 'tarefa reaberta'),
  [`${NA_PUBLICACAO}advogado`]: () => 'ao advogado',
  [`${NA_PUBLICACAO}nao-e`]: () => 'não é',
  [`${NA_PUBLICACAO}perguntar-de-novo`]: () => 'perguntar de novo',
  [`${NA_PUBLICACAO}da-empresa`]: () => 'é da empresa',
  [AJUSTES]: (c) => (c.pin ? 'ajustes · com o PIN' : 'ajustes · salvos'),
};
/** Grava a ação: as listas passam a ser as que o servidor devolveu depois dela, e a gaveta, a da resposta. */
function fazer(S, nome) {
  const r = R[nome];
  for (const [de, onde] of [['certidões', 'certidoes'], ['caixas', 'caixas'], ['tarefas', 'tarefas'], ['diário', 'diario']]) if (R[`${de} · depois de ${nome}`]) S[onde] = R[`${de} · depois de ${nome}`];
  // Deixou de tirar: a lista volta a ser a de antes do combinado.
  if (nome === 'não estou mais tirando') S.certidoes = R['certidões · depois de guardar'];
  if (r.certidao) S.gavetas.set(r.certidao.id, r.certidao);
  if (r.caixa) S.daCaixa[r.caixa.caixa] = r.caixa;
  if (r.publicacao) S.publicacoes.set(r.publicacao.id, r.publicacao);
  if (r.tarefa) {
    // A mesma tarefa aparece na lista e na gaveta da caixa dela.
    const trocar = (itens) => itens.map((t) => (t.id === r.tarefa.id ? r.tarefa : t));
    S.tarefas = { ...S.tarefas, itens: trocar(S.tarefas.itens) };
    const caixa = S.daCaixa[r.tarefa.caixa];
    if (caixa) S.daCaixa[r.tarefa.caixa] = { ...caixa, tarefas: trocar(caixa.tarefas) };
  }
  if (nome === 'ao advogado') S.publicacoes.set(publicacao('já mandada').id, publicacao('já mandada'));
  if (nome.startsWith('ajustes · ')) S.ajustes = r;
  return r;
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
  if (!r.code) return responder(route, r);
  const { status, ...corpo } = r;
  return responder(route, { statusCode: status, ...corpo }, status);
}

export async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  const metodo = req.method();
  const rota = `${metodo} ${p.replace(UUID, ':id')}`;
  S.pedidos.push(`${metodo} ${p}${u.search}`);
  if (!/^\/(vencimentos|governo)(\/|$)/.test(p)) return responder(route, metodo === 'GET' && p !== '/modulos/meus' ? [] : {});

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

  const q = Object.fromEntries(u.searchParams);
  const id = p.match(UUID)?.[0];
  const acao = ACAO_DE[rota]?.(corpo);
  if (acao) {
    const r = fazer(S, acao);
    if (S.perdidas[rota] > 0) {
      S.perdidas[rota]--;
      return route.abort('failed');
    }
    return responder(route, r);
  }
  const daCaixa = /^GET \/governo\/caixas\/(\w+)$/.exec(rota)?.[1];
  if (daCaixa && S.daCaixa[daCaixa]) return responder(route, S.daCaixa[daCaixa]);
  switch (rota) {
    case DISPONIVEL:
      return responder(route, S.disponivel);
    case LISTA:
      return responder(route, listarCertidoes(S.certidoes, q));
    case 'GET /governo/certidoes/:id':
      if (S.gavetas.has(id)) return responder(route, S.gavetas.get(id));
      break;
    case 'GET /governo/certidoes/:id/documentos/:id/arquivo':
      return route.fulfill({ status: 200, contentType: 'application/pdf', body: Buffer.from('%PDF-1.4 exemplo') });
    case LER:
      return devolver(route, R[LEITURA_DE[corpo.arquivo]]);
    case CAIXAS_DA_TELA:
      return responder(route, listarCaixas(S.caixas, q));
    case DIARIO:
      return responder(route, listarDiario(S.diario, q));
    case 'GET /governo/diario/:id':
      if (S.publicacoes.has(id)) return responder(route, S.publicacoes.get(id));
      break;
    case TAREFAS:
      return responder(route, S.tarefas);
    case 'GET /governo/ajustes':
      return responder(route, S.ajustes);
    case 'GET /governo/pin':
      return responder(route, S.pin);

    // Vencimentos, como no roteiro do leitor.
    case 'GET /vencimentos/opcoes':
      return responder(route, S.opcoes);
    case PAPEIS:
      return responder(route, listarPapeis(S.papeis, q));
    case 'GET /vencimentos/precisa': {
      const loja = S.opcoes.lojas.find((l) => l.id === q.unidadeId) ?? S.opcoes.lojas[0];
      return responder(route, {
        loja: { id: loja.id, nome: loja.nome, cidade: null },
        semCidade: 'A cidade desta loja não está no cadastro: os prazos são os de uso geral.',
        itens: [{ tipo: 'alvara', nome: 'Alvará de funcionamento', estado: 'guardado' }, { tipo: 'extintores', nome: 'Extintores', estado: null }],
      });
    }
    case 'GET /vencimentos/leitor/consumo':
      return responder(route, L.consumo);
    case 'GET /vencimentos/leitor/ajustes':
      return responder(route, L.ajustes);
  }
  S.desconhecidos.push(rota);
  return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
}
