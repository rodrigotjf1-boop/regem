// O SERVIDOR SIMULADO dos dois roteiros da segurança dos alimentos, fases S3 e S4 (mig 637; `mockups/regem-seguranca-dos-alimentos.html`):
// `alimentos-equipe.mjs` (a equipe, os procedimentos, a pasta, os ajustes e Tarefas) e `alimentos-recolhidos.mjs` (os recolhidos da Anvisa, o
// prato fora de venda e o caso "passei mal"). Cada resposta é a que a porta da API devolveu num banco de teste (`alimentos-respostas.json`,
// gravada por `backend/src/modules/seguranca-alimentos/seguranca-alimentos-pg.spec.ts` com GRAVAR_RESPOSTAS=1; ERR-1919). Aqui só se escolhe
// qual delas vale, se guarda o que mudou para a leitura seguinte e se confere a versão que a tela mandou. O que ninguém gravou não é
// inventado: fica em `desconhecidos`, e o roteiro reprova. Nada é de verdade: nem as lojas, nem as pessoas, nem as marcas.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { partes } from './conciliacao-simulada.mjs';
import { fotoDoVisor } from './cozinha.mjs';
import { ate, conferencias, dormir, sumiu } from './medidas.mjs';

const lerJson = (nome) => JSON.parse(readFileSync(new URL(`./${nome}`, import.meta.url), 'utf8'));
export const R = lerJson('alimentos-respostas.json');
/** O relógio do navegador fica na hora das respostas: 10:40 de terça, 19/01/2027. */
export const HOJE = '2027-01-19';
export const AGORA = new Date(`${HOJE}T10:40:00-03:00`);
export const [CENTRO, NORTE] = [R.abas.centro.loja, R.abas.norte.loja];
export const PIN = '482913';

// ── quem entra ───────────────────────────────────────────────────────────────────────────
const TUDO = { ver: true, criar: true, editar: true, excluir: true };
const daGestao = Object.fromEntries(['checklist', 'meu_dia', 'cadastros', 'estoque', 'pedidos', 'loja', 'desperdicio', 'ponto_gerencial', 'auditoria', 'manutencao'].map((m) => [m, TUDO]));
const PESSOAS = {
  presidente: { nome: 'Paula Presidente', uni: null, perm: daGestao },
  gerente: { nome: 'Gil Gerente', uni: CENTRO.id, perm: daGestao },
  /** A gerente sem a permissão de quem cuida das datas do exame. */
  gerenteSemPonto: { cat: 'gerente', nome: 'Gil Gerente', uni: CENTRO.id, perm: { ...daGestao, ponto_gerencial: { ver: false } } },
  supervisao: { nome: 'Sônia Supervisora', uni: CENTRO.id, perm: { ...daGestao, ponto_gerencial: { ver: false } } },
  execucao: { nome: 'Bia', uni: CENTRO.id, perm: { meu_dia: TUDO, checklist: { ver: true } } },
};
const catDe = (quem) => PESSOAS[quem].cat ?? quem;
export const tokenDe = (quem) => {
  const { nome, uni, perm } = PESSOAS[quem];
  return tokenFalso({ cat: catDe(quem), perfil: catDe(quem), nome, uni, perm });
};

// ── o que se acha pelo apelido ───────────────────────────────────────────────────────────
/** O id de cada pessoa da equipe, pelo apelido. */
export const PESSOA = Object.fromEntries(Object.entries(R.gavetas).map(([apelido, g]) => [apelido, g.id]));
/** O id de cada produto recolhido: pimenta, orégano e leite de coco. */
export const RECOLHIDO = Object.fromEntries(Object.entries(R['gavetas dos recolhidos']).map(([apelido, g]) => [apelido, g.id]));
export const CASO = R.caso.id;
/** O prato que se tira de venda pelos recolhidos, o que se tira pelo caso, e os que já estão fora (cada mundo gravado tem os seus ids). */
export const [XBACON_DO_RECOLHIDO, XBACON_DO_CASO] = [R.retrato.produto.id, R['retrato · pelo caso'].produto.id];
export const [A_BATATA, O_XBACON] = R['fora de venda'].itens;

class Recusa extends Error {
  constructor({ status, corpo }, details) {
    super(corpo.message);
    this.status = status;
    this.corpo = { statusCode: status, ...corpo, ...(details && { details }) };
  }
}
const recusa = (nome, details) => new Recusa(R[`recusa · ${nome}`], details);
const copia = (x) => structuredClone(x);
const porId = (nome) => Object.fromEntries(Object.values(R[nome]).map((g) => [g.id, copia(g)]));

/** O estado do servidor. Um texto em `aba`, `recolhidos`, `fora` ou `caso` é o nome da resposta gravada. */
export function servidor(campos = {}) {
  const quem = campos.quem ?? 'presidente';
  const gerente = catDe(quem) === 'gerente';
  const S = {
    quem,
    ligada: true,
    /** Cada loja, com a aba, os procedimentos e os ajustes dela. */
    abas: { [CENTRO.id]: copia(gerente ? R['aba · gerente'] : R.abas.centro), [NORTE.id]: copia(R.abas.norte) },
    gavetas: porId('gavetas'),
    procedimentos: { [CENTRO.id]: copia(R['procedimentos · centro']), [NORTE.id]: copia(R['procedimentos · norte']) },
    ajustes: { [CENTRO.id]: copia(gerente ? R['ajustes · gerente'] : R.ajustes.centro), [NORTE.id]: copia(R.ajustes.norte) },
    funcoes: copia(R.funcoes.funcoes),
    /** O que espera quem entrou, em Tarefas. */
    paraMim: copia(R['para mim · nada']),
    pin: R.pin,
    /** O que a próxima foto do certificado e a do lote dizem. */
    certificado: 'certificado · lido',
    lote: 'lote · lido',
    listas: { [CENTRO.id]: copia(gerente ? R['recolhidos · gerente'] : R.recolhidos.centro), [NORTE.id]: copia(R.recolhidos.norte) },
    recolhidos: porId('gavetas dos recolhidos'),
    /** O que "Ler agora" responde, e a lista que a leitura seguinte já traz. */
    lerAgora: 'feito · espere',
    depoisDeLer: null,
    fora: copia(R['fora de venda · nenhum']),
    caso: null,

    /** `atrasos`: rota → a promessa que segura a resposta; quem a solta é a prova, nunca o relógio (a máquina lenta perdia o "carregando"). */
    falhas: [], atrasos: {}, trocas: {}, pedidos: [], envios: [], desconhecidos: [], feitos: {},
    /** rota → o que ela responde às telas em volta, por cima do que está aqui. */
    emVolta: {},
    ...campos,
  };
  if (campos.aba) S.abas[CENTRO.id] = copia(R[campos.aba]);
  if (campos.recolhidos) {
    S.listas[CENTRO.id] = copia(R[campos.recolhidos].centro ?? R[campos.recolhidos]);
    S.recolhidos = porId('gavetas dos recolhidos');
  }
  for (const parte of ['fora', 'caso', 'pin', 'paraMim']) if (typeof S[parte] === 'string') S[parte] = copia(R[S[parte]]);
  return S;
}

// ── a equipe ─────────────────────────────────────────────────────────────────────────────
/** O curso do Diego, como foi gravado: os mesmos campos, ou não há resposta. */
export const O_CURSO = { dia: '2027-01-12', horas: 8, certificado: 'sim', escola: 'Escola de Teste' };
export const CURSO_ONDE = R.ajustes.centro.cursoOnde;
const novaAba = (S, loja, nome) => {
  S.abas[loja] = copia(R[nome]);
};
function naPessoa(S, metodo, id, acao, corpo, q) {
  const g = S.gavetas[id];
  if (!g || g.loja.id !== (metodo === 'GET' ? q.lojaId : corpo.lojaId)) return undefined;
  if (metodo === 'GET') return acao ? undefined : g;
  if ('versao' in corpo && corpo.versao !== g.versao) throw recusa('pessoa mudou', { gaveta: g });
  const { lojaId, versao, pedido, ...oQue } = corpo;
  const grava = (nome, aba) => {
    S.gavetas[id] = copia(R[nome].gaveta);
    if (aba) novaAba(S, lojaId, aba);
    return R[nome];
  };
  if (id === PESSOA.diego && acao === 'curso' && isDeepStrictEqual(oQue, O_CURSO)) return grava('feito · curso', 'aba · depois do curso');
  if (id === PESSOA.rafael && acao === 'fora-da-comida' && isDeepStrictEqual(oQue, {})) return grava('feito · fora da comida', 'aba · com alguém fora');
  if (id === PESSOA.rafael && acao === 'voltou' && corpo.fora === g.hoje.fora?.id) {
    const feito = grava('feito · voltou');
    S.abas[lojaId] = copia(R.abas.centro);
    return feito;
  }
  return undefined;
}
function nosCursos(S, id, acao, corpo) {
  if (id === 'ler') return R[S.certificado];
  if (id === 'mandar') {
    if (/localhost/.test(corpo.onde)) throw recusa('endereço do curso');
    if (!isDeepStrictEqual([corpo.lojaId, corpo.pessoas, corpo.onde, corpo.prazo], [NORTE.id, [PESSOA.diego], CURSO_ONDE, '2027-01-29'])) return undefined;
    S.gavetas[PESSOA.diego] = copia(R['gaveta · curso mandado']);
    return R['feito · curso mandado'];
  }
  const g = S.gavetas[PESSOA.diego];
  if (acao !== 'desfazer' || g.curso.todos[0]?.id !== id) return undefined;
  if (corpo.versao !== g.versao) throw recusa('pessoa mudou', { gaveta: g });
  S.gavetas[PESSOA.diego] = copia(R['desfeito · curso'].gaveta);
  S.abas[NORTE.id] = copia(R.abas.norte);
  return R['desfeito · curso'];
}
/** As respostas que a prova mandou, tiradas do que ela devolveu. */
export const RESPOSTAS = Object.fromEntries(R['feito · respondeu tudo'].gaveta.perguntas.map((p) => [p.chave, p.resposta]));
function noProcedimento(S, metodo, peca, acao, corpo, q) {
  const loja = metodo === 'GET' ? q.lojaId : corpo.lojaId;
  const p = S.procedimentos[loja]?.[peca];
  if (!p || metodo === 'GET') return acao ? undefined : p;
  if ('versao' in corpo && corpo.versao !== p.versao) throw recusa('procedimento mudou', { gaveta: p });
  if (loja !== CENTRO.id || peca !== 'limpeza') return undefined;
  // A tela manda todas as respostas, também as que ainda estão em branco; o servidor lê a em branco como "sem resposta".
  const disse = Object.fromEntries(Object.entries(corpo.respostas ?? {}).filter(([, v]) => v !== ''));
  const oTexto = R['feito · texto mudado'].gaveta.texto;
  const nome = {
    respostas: () => (isDeepStrictEqual(disse, RESPOSTAS) ? 'feito · respondeu tudo' : isDeepStrictEqual(disse, { quem: RESPOSTAS.quem }) ? 'feito · respondeu uma' : null),
    texto: () => (corpo.texto === null ? 'feito · texto pronto' : isDeepStrictEqual(corpo.texto, oTexto) ? 'feito · texto mudado' : null),
    assinar: () => {
      if (corpo.pin !== PIN) throw recusa('PIN errado');
      return 'feito · assinou';
    },
    mandar: () => 'feito · mandou para quem falta',
  }[acao]?.();
  if (!nome) return undefined;
  S.procedimentos[loja][peca] = copia(R[nome].gaveta);
  if (acao === 'mandar') novaAba(S, loja, 'aba · depois de assinar');
  return R[nome];
}
/** As pias, na ordem em que a prova as gravou: cada passo só vale depois do anterior. */
function nasPias(S, id, acao, corpo) {
  const aba = S.abas[CENTRO.id];
  if (corpo.lojaId !== CENTRO.id) return undefined;
  const esta = aba.pias.lista.find((p) => p.id === id);
  if (id && corpo.versao !== esta?.versao) throw recusa('pia mudou', { pias: aba.pias });
  const nomes = aba.pias.lista.map((p) => p.nome);
  if (corpo.nome && nomes.includes(corpo.nome)) throw recusa('nome da pia repetido');
  const nome = !id
    ? { Cozinha: 'feito · pia', 'Banheiro da equipe': 'feito · outra pia' }[corpo.nome]
    : acao === 'foto'
      ? 'feito · foto da pia'
      : acao === 'tirar'
        ? 'feito · pia tirada'
        : corpo.nome === 'Vestiário' && 'feito · nome da pia';
  if (!nome) return undefined;
  aba.pias = copia(R[nome].pias);
  return R[nome];
}
function dizerAsFuncoes(S, { funcoes }) {
  S.funcoes = S.funcoes.map((f) => ({ ...f, mexe: { sim: true, nao: false }[funcoes.find((x) => x.id === f.id)?.mexe] ?? f.mexe }));
  return { ...R['feito · funções'], funcoes: S.funcoes };
}
/** Os ajustes com o que a tela mandou: só os campos que vieram mudam, e a versão anda. */
export function gravarAjustes(S, { lojaId, versao, ...mudou }) {
  const antes = S.ajustes[lojaId];
  if (!antes) return undefined;
  if (versao !== antes.versao) throw recusa('ajustes mudaram', { ajustes: antes });
  S.ajustes[lojaId] = { ...antes, ...mudou, versao: `${versao.slice(0, 22)}${(parseInt(versao.slice(22), 16) + 1).toString(16).padStart(2, '0').slice(-2)}` };
  return { ...R['feito · ajustes'], ajustes: S.ajustes[lojaId] };
}

// ── os recolhidos ────────────────────────────────────────────────────────────────────────
function nosRecolhidos(S, metodo, id, acao, corpo, q) {
  if (!id && metodo === 'GET') {
    const r = S.listas[q.lojaId || CENTRO.id];
    // A leitura que a pessoa pediu termina depois desta: a próxima já traz a lista.
    if (S.depoisDeLer && r.leitura.lendo) {
      S.listas[CENTRO.id] = copia(R[S.depoisDeLer].centro ?? R[S.depoisDeLer]);
      S.depoisDeLer = null;
    }
    return r;
  }
  if (id === 'ler-agora') {
    S.listas[CENTRO.id] = copia(R[S.lerAgora].lista);
    return R[S.lerAgora];
  }
  const g = S.recolhidos[id];
  if (!g) return undefined;
  if (metodo === 'GET') return acao ? undefined : g;
  if (acao === 'lote/ler') return R[S.lote];
  if (acao === 'etiquetas') {
    if (S.semImpressora) throw recusa('sem impressora');
    return corpo.quantas === R['feito · etiquetas'].etiquetas ? R['feito · etiquetas'] : undefined;
  }
  if (acao !== 'lote') return undefined;
  // A versão da gaveta anda com a conferência: a que a tela mandou é a do que ela mostrou.
  if (corpo.versao !== g.versao) throw recusa('lote mudou', { gaveta: g });
  const nome =
    id === RECOLHIDO.oregano && corpo.resposta === 'outro' && corpo.lote === R['lote · lido'].lote
      ? 'feito · outro lote'
      : id === RECOLHIDO.pimenta && corpo.resposta === 'ilegivel' && !('lote' in corpo)
        ? 'feito · não dá para ler'
        : id === RECOLHIDO.pimenta && corpo.resposta === 'recolhido' && corpo.lote === 'SS-0457'
          ? 'feito · é o recolhido'
          : null;
  if (!nome) return undefined;
  S.recolhidos[id] = copia(R[nome].gaveta);
  const conferidos = [RECOLHIDO.oregano, RECOLHIDO.pimenta].every((x) => S.recolhidos[x].conferencias.length);
  if (conferidos && nome === 'feito · é o recolhido') S.listas[CENTRO.id] = copia(R['recolhidos · depois de conferir']);
  return R[nome];
}

// ── tirar de venda e voltar a vender ─────────────────────────────────────────────────────
function foraDeVenda(S, metodo, id, acao, corpo, q) {
  if (id === 'aprovacao') return S.pin;
  if (metodo === 'GET') {
    if (!id) return S.fora;
    if (q.origem === 'recolhido' && id === XBACON_DO_RECOLHIDO) return R[S.tirouORecolhido ? 'retrato · já fora' : 'retrato'];
    return q.origem === 'caso' && q.origemId === CASO && id === XBACON_DO_CASO ? R['retrato · pelo caso'] : undefined;
  }
  if (!id) {
    if (corpo.origem === 'recolhido' && corpo.origemId === RECOLHIDO.pimenta && corpo.produtoId === XBACON_DO_RECOLHIDO) {
      S.tirouORecolhido = true;
      S.recolhidos[RECOLHIDO.pimenta] = copia(R['gaveta do recolhido · com o prato fora']);
      return R['feito · tirou de venda'];
    }
    if (corpo.origem !== 'caso' || corpo.origemId !== CASO || corpo.produtoId !== XBACON_DO_CASO) return undefined;
    S.caso = copia(R['caso · com o prato fora']);
    return R['feito · tirou pelo caso'];
  }
  if (acao !== 'voltar') return undefined;
  const item = S.fora.itens.find((i) => i.produto.id === id);
  if (corpo.visto !== item?.visto) throw recusa('a lista mudou');
  if (corpo.pin !== PIN) throw recusa('PIN errado ao voltar');
  const lojas = item.lojas.map((l) => l.id);
  if (id === A_BATATA.produto.id && isDeepStrictEqual(corpo.lojaIds, lojas)) {
    S.fora = copia(R[S.fora.itens.length > 1 ? 'fora de venda · depois de um voltar' : 'fora de venda · nenhum']);
    return R['feito · voltou a vender'];
  }
  if (id !== O_XBACON.produto.id || !isDeepStrictEqual(corpo.lojaIds, [lojas[0]])) return undefined;
  S.fora = copia(R['fora de venda · falta uma loja']);
  return R['feito · voltou numa loja'];
}

// ── o caso "passei mal" ──────────────────────────────────────────────────────────────────
const MARCOU = { responder: 'feito · já falei', separar: 'feito · já separei', vigilancia: 'feito · já avisei', mais_de_uma: 'feito · mais de uma pessoa' };
const DESMARCOU = { responder: 'desfeito · já falei', mais_de_uma: 'desfeito · mais de uma pessoa' };
const marcaDe = (c, passo) => (passo === 'mais_de_uma' ? c.maisDeUma?.marca : c.fazer.find((p) => p.passo === passo)?.marca);
function noCaso(S, metodo, id, acao, corpo) {
  if (!S.caso || id !== S.caso.id) throw recusa('caso não encontrado');
  if (metodo === 'GET') return acao ? undefined : S.caso;
  if (acao === 'etiquetas') {
    if (S.semImpressora) throw recusa('sem impressora, no caso');
    return corpo.copias === R['feito · etiquetas do caso'].etiquetas ? R['feito · etiquetas do caso'] : undefined;
  }
  const [passos, marca, desfazer] = acao.split('/');
  const nome = passos !== 'passos' ? null : desfazer ? DESMARCOU[Object.keys(DESMARCOU).find((p) => marcaDe(S.caso, p) === marca)] : MARCOU[corpo.passo];
  if (!nome) return undefined;
  S.caso = copia(R[nome].caso);
  return R[nome];
}

// ── as portas ────────────────────────────────────────────────────────────────────────────
/** Só isto responde com a peça desligada: o que já está fora de venda continua podendo voltar, e Tarefas só fica sem o bloco. */
const VALE_DESLIGADA = /^\/(para-mim$|fora-de-venda($|\/aprovacao$|\/[^/]+\/voltar$))/;
function daPeca(S, metodo, caminho, q, corpo) {
  if (!S.ligada && !VALE_DESLIGADA.test(caminho)) throw recusa('desligada');
  const [, parte, id, ...resto] = caminho.split('/');
  const acao = resto.join('/');
  switch (parte) {
    case 'equipe': return S.abas[q.lojaId || CENTRO.id];
    case 'pessoas': return naPessoa(S, metodo, id, acao, corpo, q);
    case 'cursos': return nosCursos(S, id, acao, corpo);
    case 'procedimentos': return noProcedimento(S, metodo, id, acao, corpo, q);
    case 'pias': return nasPias(S, id, acao, corpo);
    case 'funcoes': return metodo === 'GET' ? { funcoes: S.funcoes } : dizerAsFuncoes(S, corpo);
    case 'ajustes': return metodo === 'GET' ? S.ajustes[q.lojaId || CENTRO.id] : gravarAjustes(S, corpo);
    case 'para-mim': {
      if (metodo === 'GET') return S.paraMim;
      const [leitura] = S.paraMim.leituras;
      if (corpo.documento !== leitura?.documento || corpo.versao !== leitura.versao) return undefined;
      const { feito, repetido, ...resta } = R['feito · li'];
      S.paraMim = copia(resta);
      return { feito, repetido, ...resta };
    }
    case 'recolhidos': return nosRecolhidos(S, metodo, id, acao, corpo, q);
    case 'fora-de-venda': return foraDeVenda(S, metodo, id, acao, corpo, q);
    case 'casos': return noCaso(S, metodo, id, acao, corpo);
    default: return undefined;
  }
}

/** Os ajustes da cozinha (fase S1), com as lojas deste exemplo: é a mesma tela. */
const DA_COZINHA = lerJson('cozinha-respostas.json');
function ajustesDaCozinha(lojaId) {
  const nome = lojaId === NORTE.id ? 'Loja Norte' : 'Loja Centro';
  let texto = JSON.stringify(DA_COZINHA[`ajustes · ${nome}`]);
  for (const l of [CENTRO, NORTE]) texto = texto.replaceAll(DA_COZINHA[`aba · ${l.nome}`].loja.id, l.id);
  return JSON.parse(texto);
}
/** A data do exame é da Saúde e segurança (mig 632): a gaveta dela, com o nome de quem está aberta aqui. */
const DA_SAUDE = lerJson('saude-trabalho-respostas.json');
const HOJE_NA_SAUDE = '2027-02-23';
function naSaude(S, metodo, id, acao) {
  const g = S.gavetas[id];
  if (!g || !['', 'exame'].includes(acao)) return undefined;
  const dela = metodo === 'GET' ? DA_SAUDE.gavetas.dora : DA_SAUDE['feito · exame'];
  return JSON.parse(JSON.stringify(dela).replaceAll(DA_SAUDE.gavetas.dora.id, id).replaceAll('Dora', g.nome).replaceAll(HOJE_NA_SAUDE, HOJE));
}
/**
 * O cardápio (as linhas da fase S2, `avisos-respostas.json`), com os dois pratos que saem de venda: o produto vem marcado enquanto está na
 * lista dos fora de venda e, a quem vê todas as lojas, com o nome delas (`cardapio/fora-de-venda-pg.spec.ts` prova os dois campos).
 */
const DO_CARDAPIO = lerJson('avisos-respostas.json');
export function cardapio(S) {
  const daqui = [A_BATATA, O_XBACON].map((i) => i.produto);
  return DO_CARDAPIO['produtos · lista'].map((p) => {
    const id = daqui.find((x) => x.nome === p.nome)?.id ?? p.id;
    const fora = S.fora.itens.find((i) => i.produto.id === id);
    return { ...p, id, ...(fora && { foraDeVenda: true, ...(catDe(S.quem) === 'presidente' && { lojasForaDeVenda: fora.lojas.map((l) => l.nome) }) }) };
  });
}
/** O que as telas em volta pedem. Em outra rota, uma lista vazia: nada aparece. */
function deFora(S, metodo, caminho, q) {
  const rota = `${metodo} ${caminho}`;
  if (rota in S.emVolta) return typeof S.emVolta[rota] === 'function' ? S.emVolta[rota](S, q) : S.emVolta[rota];
  if (caminho.startsWith('/saude-trabalho/pessoas/')) {
    const [id, acao = ''] = caminho.split('/').slice(3);
    return naSaude(S, metodo, id, acao);
  }
  // A conferência com os apps, desligada: o resto dela não existe.
  if (caminho.startsWith('/catalogo/conferencia/') && rota !== 'GET /catalogo/conferencia/ligada') throw new Recusa({ status: 404, corpo: { message: 'A conferência com os apps não está ligada.' } });
  const produto = /^GET \/produtos\/([0-9a-f-]{36})$/.exec(rota);
  if (produto) return { ...cardapio(S).find((p) => p.id === produto[1]), variacoes: [], complementos: [] };
  switch (rota) {
    case 'GET /produtos': return cardapio(S);
    case 'GET /produtos/categorias': return DO_CARDAPIO['produtos · categorias'];
    case 'GET /cardapio-papel': return { folhas: [] };
    case 'GET /cardapio/auto-pausa': return { ativo: false };
    case 'GET /produtos/ifood-pelo-orzuni':
    case 'GET /produtos/precos-na-99': return { ligado: false };
    case 'GET /catalogo/conferencia/ligada': return { ligada: false };
    // A peça ligada chega às telas por aqui, só para quem é da gestão.
    case 'GET /modulos/meus': return S.ligada && ['presidente', 'gerente'].includes(catDe(S.quem)) ? { seguranca_alimentos: true, saude_seguranca: true } : {};
    case 'GET /unidades': return [CENTRO, NORTE].map((l) => ({ ...l, cidade: null, endereco: null }));
    case 'GET /cozinha/ajustes': return ajustesDaCozinha(q.lojaId);
    case 'GET /tarefas-instancias/politica-foto': return { conclusao: false, parcial: false };
    case 'POST /midia/upload': return { url: FOTO_GUARDADA };
    default: return metodo === 'GET' ? [] : {};
  }
}
export const FOTO_GUARDADA = R['feito · foto da pia'].pias.lista[0].foto;

function rotear(S, metodo, caminho, q, corpo) {
  const daqui = /^\/seguranca-alimentos(\/|$)/.test(caminho);
  // A mesma tentativa de novo: o que já foi feito, sem fazer outra vez.
  if (daqui && corpo.pedido && S.feitos[corpo.pedido]) return { ...S.feitos[corpo.pedido], repetido: true };
  const r = daqui ? daPeca(S, metodo, caminho.slice('/seguranca-alimentos'.length), q, corpo) : deFora(S, metodo, caminho, q);
  if (r === undefined) {
    S.desconhecidos.push(`${metodo} ${caminho}${Object.keys(q).length ? `?${new URLSearchParams(q)}` : ''} ${JSON.stringify(corpo)}`);
    throw new Recusa({ status: 404, corpo: { message: 'O roteiro não tem esta resposta gravada.' } });
  }
  if (daqui && corpo.pedido) S.feitos[corpo.pedido] = r;
  return r;
}

/** Os nomes compridos entram só na hora de responder: a simulação continua achando cada um pelo gravado. */
const comNomesCompridos = (S, corpo) => {
  if (!Object.keys(S.trocas).length) return corpo;
  let texto = JSON.stringify(corpo);
  for (const [de, para] of Object.entries(S.trocas)) texto = texto.replaceAll(de, para);
  return JSON.parse(texto);
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function ligarServidor(page, S) {
  await page.route('**/socket.io/**', (r) => r.abort());
  await page.route(`${new URL(FOTO_GUARDADA).origin}/**`, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const p = u.pathname.replace(/^.*\/api\/v1/, '');
    const chave = `${req.method()} ${p}`;
    let corpo = {};
    if (/multipart/.test(req.headers()['content-type'] ?? '')) {
      const { campos, arquivo } = partes(req);
      corpo = campos;
      S.arquivo = arquivo;
    } else
      try {
        corpo = req.postDataJSON() ?? {};
      } catch {
        /* sem corpo */
      }
    S.pedidos.push(`${chave}${decodeURIComponent(u.search)}`);
    if (req.method() !== 'GET') S.envios.push({ rota: chave, corpo, loja: req.headers()['x-unidade-id'] ?? '' });
    await S.atrasos[chave];
    const i = S.falhas.findIndex((f) => f.rota === chave);
    const falha = i < 0 ? null : S.falhas[i];
    if (falha && !falha.sempre) S.falhas.splice(i, 1);
    try {
      const q = Object.fromEntries(u.searchParams);
      // `aplica`: gravou, e a resposta se perdeu no caminho.
      if (falha?.aplica) rotear(S, req.method(), p, q, corpo);
      if (falha?.semRede) return await route.abort('failed');
      // A falha de dentro chega como o filtro do servidor a escreve, com o código (ERR-1919).
      if (falha) return await responder(route, falha.corpo ?? { statusCode: falha.status, message: 'Ocorreu um erro interno.', error: 'Internal Server Error', code: 'INTERNAL_ERROR' }, falha.status);
      if (req.method() === 'GET' && /^\/seguranca-alimentos\/.*(\.pdf|\/pdf)$/.test(p))
        return await route.fulfill({
          status: 200,
          contentType: 'application/pdf',
          headers: { 'Content-Disposition': `attachment; filename="${p.split('/').at(-1).replace(/^pdf$/, 'caso.pdf')}"`, 'Access-Control-Expose-Headers': 'Content-Disposition' },
          body: Buffer.from('%PDF-1.4 exemplo'),
        });
      return await responder(route, comNomesCompridos(S, rotear(S, req.method(), p, q, corpo)), req.method() === 'POST' ? 201 : 200);
    } catch (e) {
      if (e instanceof Recusa) return await responder(route, comNomesCompridos(S, e.corpo), e.status).catch(() => {});
      // A página fechou no meio da resposta: não é falha da tela.
      if (/closed|Target|has been/i.test(String(e?.message))) return undefined;
      S.desconhecidos.push(`${chave}: ${umaLinha(e?.message, 160)}`);
      return await responder(route, { statusCode: 500, message: 'O roteiro errou.' }, 500).catch(() => {});
    }
  });
}

// ── as peças que os dois roteiros usam ───────────────────────────────────────────────────
export const limpo = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
const escapado = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s');
export const inteiro = (t) => new RegExp(`^${escapado(t)}$`);
export const comeca = (t) => new RegExp(`^${escapado(t)}`);
export const painel = (page, nome) => page.getByRole('dialog', { name: inteiro(nome) });
export const botao = (onde, nome) => onde.getByRole('button', { name: inteiro(nome) });
export const elo = (onde, nome) => onde.getByRole('link', { name: comeca(nome) });
export const campo = (onde, nome) => onde.getByLabel(nome, { exact: true });
export const escolha = (onde, nome) => onde.getByRole('radio', { name: inteiro(nome) });
export const aparece = (loc, prazo = 8000) => loc.first().waitFor({ state: 'visible', timeout: prazo }).then(() => true, () => false);
export const texto = (x) => umaLinha(JSON.stringify(x), 300);
export const desligado = (loc) => loc.isDisabled({ timeout: 2000 }).catch(() => false);
export const osNomes = (loc) => loc.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? e.textContent.trim()));

export const envios = (S, rota) => S.envios.filter((e) => e.rota === rota);
export const ultimo = (S, rota) => envios(S, rota).at(-1)?.corpo;
const semPedido = (corpo) => {
  if (!corpo) return corpo;
  const { pedido, ...resto } = corpo;
  return resto;
};
/** O último envio da rota levou este corpo (sem a chave do toque). Espera por ele. */
export const levou = (S, rota, corpo) => ate(() => isDeepStrictEqual(semPedido(ultimo(S, rota)), corpo));
export const CHAVE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const leituras = (S, rota) => S.pedidos.filter((p) => p === rota || p.startsWith(`${rota}?`));
export const DA_REDE = 'A resposta não chegou. Toque de novo: se já tinha gravado, não grava duas vezes.';
/** O diálogo aberto por um botão. O título é o do botão, quando não se diz outro. */
export async function dialogo(page, onde, toque, titulo = toque) {
  await botao(onde, toque).first().click();
  const d = painel(page, titulo);
  await aparece(d);
  return d;
}
/** Digita no PIN de quem aprova, seis números em campos separados ou num só, sem depender de quantos são. */
export async function porOPin(d, pin = PIN) {
  const campos = d.locator('input[inputmode="numeric"]');
  await aparece(campos);
  await campos.first().click();
  await campos.first().page().keyboard.type(pin, { delay: 15 });
}
/** Uma imagem de verdade: a tela a reduz antes de mandar. */
export const UMA_FOTO = fotoDoVisor('foto.png');
/** As gavetas e os diálogos que ainda estão abertos, fechados um a um pelo Esc. */
export async function fecharTudo(page) {
  for (let i = 0; i < 6; i++) {
    const n = await page.locator('[role="dialog"], [role="alertdialog"]').count();
    if (!n) return true;
    await page.keyboard.press('Escape');
    await ate(async () => (await page.locator('[role="dialog"], [role="alertdialog"]').count()) < n, 3000);
  }
  return false;
}

/** Dois quadros depois: a lista está em tabela? E o que rola para o lado, nem que seja 1 px? (a faixa das abas é a única que pode) */
const formaDaLista = (page) =>
  page.evaluate(
    () =>
      new Promise((pronto) => {
        const ver = () =>
          pronto({
            tabela: !!document.querySelector('main table'),
            rolam: [...document.querySelectorAll('main *')]
              .filter((el) => el.scrollWidth > el.clientWidth && ['auto', 'scroll'].includes(getComputedStyle(el).overflowX) && !el.classList.contains('faixa-abas'))
              .map((el) => `${el.tagName.toLowerCase()} ${el.scrollWidth}>${el.clientWidth}`),
          });
        requestAnimationFrame(() => requestAnimationFrame(ver));
      }),
  );

/** O palco dos dois roteiros: abrir a página com a API simulada e o relógio parado, o fim de cada parte e a medida de uma peça aberta. */
export function palco({ nav, base, ok, foto }) {
  const { conferir, esc } = conferencias(ok);
  const FOTOS = [375, 1280];
  async function abrir(w, { S = servidor(), caminho, espera = 'main', noAlto = null, guardado = {} } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    if (noAlto) await comALojaEscolhida(ctx, noAlto);
    await ctx.addInitScript((itens) => Object.entries(itens).forEach(([k, v]) => localStorage.setItem(k, v)), { regen_token: tokenDe(S.quem), ...guardado });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15_000);
    await page.clock.setFixedTime(AGORA);
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await ligarServidor(page, S);
    await page.goto(base + caminho);
    await page
      .locator(espera)
      .first()
      .waitFor({ state: 'visible', timeout: 20_000 })
      .catch(async (e) => {
        const naTela = umaLinha(await page.locator('body').innerText().catch(() => ''), 300);
        throw new Error(`a tela não abriu (${caminho}, ${w} px, esperando ${espera}). Na tela: ${naTela || 'nada'}. Erros: ${umaLinha([...erros, ...S.desconhecidos].join(' | '), 300) || 'nenhum'}`, { cause: e });
      });
    return { ctx, page, S, erros, main: page.locator('main') };
  }
  /** Fecha a página: nenhum erro nela, e nenhuma chamada que o servidor de exemplo não tenha gravado. */
  async function fim(r, { ctx, S, erros }) {
    ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
    ok(!S.desconhecidos.length, `${r}: nenhuma chamada sem resposta gravada${S.desconhecidos.length ? ` — ${umaLinha(S.desconhecidos.join(' | '), 400)}` : ''}`);
    await ctx.close();
  }
  const guardar = async (page, w, nome) => {
    if (!nome || !FOTOS.includes(w)) return;
    await dormir(250); // a peça termina de entrar
    await page.screenshot({ path: foto(`${nome}-${w}.png`) }).catch(() => {});
  };
  /** Mede a tela, com a peça que prova que ela é a que se quer. */
  async function aTela(page, w, nome, peca, daFoto) {
    await conferir(page, `${w}px ${nome}`, peca, 'main');
    await guardar(page, w, daFoto);
  }
  /** Mede uma gaveta aberta. */
  async function aGaveta(page, w, nome, g, daFoto) {
    await conferir(page, `${w}px ${nome}`, g);
    await guardar(page, w, daFoto);
  }
  /** Abre o diálogo por um botão, mede e fecha com o Esc: a peça de baixo continua. */
  async function medirDialogo(page, w, onde, deBaixo, toque, titulo, { arrumar, nome, espera } = {}) {
    const d = await dialogo(page, onde, toque, titulo);
    if (espera) await aparece(d.locator(espera));
    await arrumar?.(d);
    await conferir(page, `${w}px "${titulo ?? toque}"`, d);
    await guardar(page, w, nome);
    await esc(page, d, deBaixo, `${w}px "${titulo ?? toque}"`);
  }
  const fechar = async (page, g) => {
    await page.keyboard.press('Escape');
    return sumiu(g);
  };
  /** A tabela vira cartões onde ela deixa de caber: em volta da mudança, 1 px por vez, nenhuma barra de rolagem (ERR-2031). */
  async function virada(caminho, espera) {
    const a = await abrir(1720, { caminho, espera });
    const { page } = a;
    await aparece(page.locator('main table'));
    const rolaram = [];
    const em = async (w) => {
      await page.setViewportSize({ width: w, height: 900 });
      let f = await formaDaLista(page);
      // A barra do instante antes da medida não conta: ela tem de sumir.
      for (let i = 0; i < 20 && f.rolam.length; i++) {
        await page.waitForTimeout(25);
        f = await formaDaLista(page);
      }
      if (f.rolam.length) rolaram.push(`${w}: ${f.rolam[0]}`);
      return f.tabela;
    };
    const viradas = [];
    let antes = await em(1720);
    for (let w = 1712; w >= 320; w -= 8) {
      const agora = await em(w);
      if (agora !== antes) viradas.push(w);
      antes = agora;
    }
    for (const v of viradas) for (let w = v + 10; w >= v - 2; w--) await em(w);
    ok(viradas.length > 0, `virada: a tabela vira cartões (em ${viradas.join(', ') || 'nenhuma largura'})`);
    ok(!rolaram.length, `virada: em volta da mudança, 1 px por vez, nenhuma barra ${rolaram.slice(0, 5).join(' | ')}`);
    await fim('virada', a);
  }
  return { abrir, fim, aTela, aGaveta, medirDialogo, fechar, conferir, esc, guardar, virada };
}
