// O servidor simulado do roteiro da saúde e segurança do trabalho (mig 632). Cada resposta é a que a porta da API devolveu num banco de teste
// (`saude-trabalho-respostas.json`, gravada por `backend/src/modules/saude-trabalho/saude-trabalho-pg.spec.ts` com GRAVAR_RESPOSTAS=1;
// ERR-1919). Aqui só se escolhe qual delas vale, se guarda o que mudou para a leitura seguinte e se confere a versão que a tela mandou. O que
// ninguém gravou não é inventado: fica em `desconhecidos`, e o roteiro reprova. Nada é de verdade: nem as lojas, nem as pessoas, nem a clínica.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { responder, tokenFalso } from './comum.mjs';
import { partes } from './conciliacao-simulada.mjs';
import { semAcento } from './medidas.mjs';

export const R = JSON.parse(readFileSync(new URL('./saude-trabalho-respostas.json', import.meta.url), 'utf8'));
export const HOJE = R.lista.hoje;
export const AGORA = new Date(`${HOJE}T14:30:00-03:00`);
export const LOJAS = R.lista.lojas;
export const [CENTRO, NORTE] = LOJAS.map((l) => l.id);

const PERM = { ponto_gerencial: { ver: true, criar: true, editar: true } };
const pessoa = (cat, nome, uni, perm) => tokenFalso({ cat, perfil: cat, nome, uni, perm });
export const PRESIDENTE = pessoa('presidente', 'Paula Exemplo', null, PERM);
export const GERENTE = pessoa('gerente', 'Gil Exemplo', CENTRO, PERM);
export const SUPERVISAO = pessoa('supervisao', 'Sol Exemplo', CENTRO, PERM);
export const EXECUCAO = pessoa('execucao', 'Luana Exemplo', NORTE, {});

/** O id de cada pessoa do exemplo, pelo apelido. */
export const PESSOA = Object.fromEntries(Object.entries(R.gavetas).map(([apelido, g]) => [apelido, g.id]));
const APELIDO = Object.fromEntries(Object.entries(PESSOA).map(([apelido, id]) => [id, apelido]));
/** As duas pessoas do "Marcar" de "O que pede você", na ordem do servidor, e o outro dia que a mensagem delas tem gravado. */
export const DUPLA = R.lista.pede.find((p) => p.fazer === 'marcar').pessoas.join(',');
export const OUTRO_DIA = '2027-03-03';
/** O link que a pessoa recebeu no celular. */
export const CODIGO = 'CodigoDeExemploDoTrabalhador0001';

export class Recusa extends Error {
  constructor({ status, corpo }, details) {
    super(corpo.message);
    this.status = status;
    this.corpo = { statusCode: status, ...corpo, ...(details && { details }) };
  }
}
const recusa = (nome, details) => new Recusa(R[`recusa · ${nome}`], details);

/** O estado do servidor. Um texto em `lista`, `datas`, `funcoes`, `ajustes`, `minha` ou `pagina` é o nome da resposta gravada. */
export function servidor(campos = {}) {
  const nivel = campos.nivel ?? 'presidente';
  const daVista = (nome) => R[nivel === 'gerente' ? `${nome} · gerente` : nome];
  const S = structuredClone({
    nivel, ligada: true, lista: daVista('lista'), datas: daVista('datas'), funcoes: R.funcoes, ajustes: R.ajustes, marcar: R.marcar,
    /** O que espera quem entrou confirmar, em Tarefas, e a pessoa do link. */
    minha: { itens: [] }, pagina: { itens: [] },
    /** Outra mensagem sai entre a pessoa abrir a dela e mandar. */
    outraSaiu: false,
    /** O que "Salvar" dos ajustes devolve, e a confirmação da própria pessoa, quando não é a de sempre. */
    ajustesSalvos: R['ajustes · salvos'], confirmou: null,
    falhas: [], atrasos: {}, trocas: {}, pedidos: [], envios: [], desconhecidos: [], doPresidente: [], feitos: {}, ...campos,
  });
  for (const parte of ['lista', 'datas', 'funcoes', 'ajustes', 'minha', 'pagina']) if (typeof S[parte] === 'string') S[parte] = structuredClone(R[S[parte]]);
  // `gavetas`: a de cada pessoa, e por cima as que o bloco escolheu pelo nome da resposta ("gaveta · no papel").
  const dele = (campos.gavetas ?? []).map((nome) => R[nome].gaveta ?? R[nome]);
  S.gavetas = structuredClone(Object.fromEntries([...Object.values(daVista('gavetas')), ...dele].map((g) => [g.id, g])));
  return S;
}

/** O filtro do serviço: a loja e a busca (nome, função e loja, sem acento) decidem a contagem; a situação, só as linhas. */
export function filtrar(linhas, { situacao, loja, busca } = {}) {
  const nomeDaLoja = LOJAS.find((l) => l.id === loja)?.nome;
  const texto = semAcento(busca);
  const ficam = linhas.filter((l) => (!nomeDaLoja || l.loja === nomeDaLoja) && (!texto || semAcento(`${l.nome} ${l.funcao} ${l.loja}`).includes(texto)));
  const contagem = { todos: ficam.length, antes: 0, vence: 0, falta: 0, ok: 0 };
  for (const l of ficam) contagem[l.situacao]++;
  return { contagem, linhas: ficam.filter((l) => !situacao || l.situacao === situacao) };
}

// ── o que se anota de uma pessoa ─────────────────────────────────────────────────────────
/** "quem ação detalhe" e a resposta gravada. O detalhe: o dia da mudança, o motivo da troca, e se é o papel que confirma. */
const DA_PESSOA = {
  'dora exame': 'feito · exame',
  'nilo exame': 'feito · exame que não pode',
  'fabio exame': 'feito · exame de saída',
  'rafael mudanca 2027-03-01': 'feito · mudança',
  'rafael mudanca 2027-03-08': 'feito · outro dia',
  'teo treino': 'feito · treino',
  'luana treino': 'feito · treino da Luana',
  'teo papel': 'feito · foto da lista',
  'bia entrega': 'feito · entrega',
  'bia trocar furou': 'feito · trocar',
  'bia trocar': 'feito · não trocar',
  'bia entrega no papel': 'feito · entrega no papel',
  'bia papel': 'feito · foto do recibo',
  'ana entrega': 'feito · entrega nova',
  'teo pedir': 'mandado · pedir',
  'luana extintor': 'mandado · sem telefone',
  'carla extintor': 'mandado · extintor',
};
const DESFEITO = {
  'feito · exame': 'desfeito · exame',
  'feito · exame que não pode': 'desfeito · exame que não pode',
  'feito · outro dia': 'desfeito · mudança',
  'feito · treino': 'desfeito · treino',
  'feito · entrega': 'desfeito · entrega',
  'feito · entrega nova': 'desfeito · entrega nova',
};
/** A lista que se leu depois de cada gravação. Nas outras, continua a de antes: quem confere a lista inteira é a prova no banco. */
const LISTA_DEPOIS = {
  'feito · exame': 'lista · depois do exame',
  'feito · exame que não pode': 'lista · depois do que não pode',
  'desfeito · exame': 'lista',
  'desfeito · exame que não pode': 'lista',
};
function naPessoa(S, id, acao, corpo) {
  const agora = S.gavetas[id];
  if (!agora) throw recusa('fora da lista');
  if ('versao' in corpo && corpo.versao !== agora.versao) throw recusa('pessoa mudou', { gaveta: agora });
  const detalhe = { mudanca: corpo.dia, trocar: corpo.motivo, entrega: agora.dialogos?.confirma === 'papel' ? 'no papel' : '' }[acao];
  const nome =
    acao === 'desfazer'
      ? DESFEITO[Object.keys(DESFEITO).find((n) => R[n].anotacao === `${corpo.que}/${corpo.anotacao}`)]
      : DA_PESSOA[[APELIDO[id], acao, detalhe].filter(Boolean).join(' ')];
  if (!nome) return undefined;
  if (R[nome].gaveta) S.gavetas[id] = structuredClone(R[nome].gaveta);
  if (LISTA_DEPOIS[nome]) S.lista = structuredClone(R[LISTA_DEPOIS[nome]]);
  return R[nome];
}

// ── a mensagem à clínica ─────────────────────────────────────────────────────────────────
const oPedido = (S, pessoas, dia) => (dia && S.marcar[pessoas]?.dia !== dia ? S.marcar[`${pessoas} ${dia}`] : S.marcar[pessoas]);
function mandar(S, { pessoas, dia, versao, confirmacao }) {
  const quem = pessoas.join(',');
  if (S.outraSaiu) {
    S.outraSaiu = false;
    S.marcar[DUPLA] = structuredClone(R['recusa · pedido mudou'].corpo.details.pedido);
  }
  const agora = oPedido(S, quem, dia);
  if (!agora) return undefined;
  if (versao !== agora.versao) throw recusa('pedido mudou', { pedido: agora });
  if (confirmacao.trim().toLowerCase().replace(/\s+/g, ' ') !== agora.confirma || dia !== S.marcar[quem].dia) return undefined;
  if (quem === PESSOA.caique) return R['marcado · por e-mail'];
  if (quem !== DUPLA) return undefined;
  S.lista = structuredClone(R['lista · depois do pedido']);
  S.gavetas[PESSOA.dora] = structuredClone(R['gaveta · com o pedido']);
  return R[agora.numero === 1 ? 'marcado' : 'marcado · com outro número'];
}

// ── as datas, as funções, o grupo, os ajustes e a clínica ────────────────────────────────
function gravarDatas(S, { pessoas }) {
  const esperam = S.datas.pessoas.map((p) => p.id);
  if (pessoas.some((p) => !esperam.includes(p.id))) throw recusa('datas mudaram', { datas: S.datas });
  const primeiraVez = isDeepStrictEqual(esperam, R['datas · primeira vez'].pessoas.map((p) => p.id));
  const todas = pessoas.length === esperam.length;
  if (primeiraVez && !todas) return undefined;
  const feito = structuredClone(R[primeiraVez ? 'datas · primeira vez, gravadas' : todas ? 'datas · completas' : 'datas · gravadas']);
  S.datas = { pessoas: feito.pessoas, prontas: feito.prontas, comOPresidente: feito.comOPresidente };
  S.lista = structuredClone(R[primeiraVez ? 'lista · depois da primeira vez' : 'lista · depois das datas']);
  return feito;
}
function dizerOGrupo(S, { funcoes }) {
  const faltavam = R.funcoes.funcoes.filter((f) => !f.grupo).map((f) => ({ id: f.id, grupo: 'salao' }));
  if (!isDeepStrictEqual(funcoes, faltavam)) return undefined;
  const feito = structuredClone(R['funcoes · gravadas']);
  S.funcoes = { funcoes: feito.funcoes, grupos: feito.grupos };
  S.lista = structuredClone(R['lista · depois das funções']);
  return feito;
}
function mudarGrupo(S, qual, { versao, ...pede }) {
  const agora = S.funcoes.grupos.find((g) => g.grupo === qual);
  if (versao !== agora.versao) throw recusa('grupo mudou', { grupo: agora });
  const { grupo } = R['grupo · mudado'];
  const { meses, origem, maquinas, equipamento } = grupo;
  if (qual !== grupo.grupo || !isDeepStrictEqual(pede, { meses, origem, maquinas, equipamento })) return undefined;
  S.funcoes.grupos = S.funcoes.grupos.map((g) => (g.grupo === qual ? structuredClone(grupo) : g));
  S.lista = structuredClone(R['lista · depois do grupo']);
  return R['grupo · mudado'];
}
function gravarAjustes(S, { versao }) {
  if (versao !== S.ajustes.versao) throw recusa('ajustes mudaram', { ajustes: S.ajustes });
  S.ajustes = structuredClone(S.ajustesSalvos.ajustes);
  return S.ajustesSalvos;
}
function guardarClinica(S, loja, { versao }) {
  const agora = S.ajustes.clinicas.find((c) => c.loja === loja);
  if (versao !== agora.versao) throw recusa('clínica mudou', { clinica: agora });
  if (loja !== NORTE) return undefined;
  const { clinica } = R['clínica · guardada'];
  S.ajustes.clinicas = S.ajustes.clinicas.map((c) => (c.loja === loja ? structuredClone(clinica) : c));
  S.marcar[PESSOA.caique] = structuredClone(R['marcar · por e-mail']);
  return R['clínica · guardada'];
}

// ── o que a própria pessoa confirma ──────────────────────────────────────────────────────
function confirmar(S, onde, que, id) {
  const resto = S[onde].itens.filter((i) => i.que !== que || i.id !== id);
  if (resto.length === S[onde].itens.length) throw recusa('não espera');
  S[onde] = { itens: resto };
  return { ...(S.confirmou ?? R[onde === 'minha' ? 'minha · confirmada' : 'página · confirmada']), itens: resto };
}

// ── as portas ────────────────────────────────────────────────────────────────────────────
const SO_DO_PRESIDENTE = /^\/(funcoes|grupos|ajustes|clinicas)(\/|$)/;
function daPeca(S, metodo, caminho, q, corpo) {
  if (caminho === '/disponivel') return { disponivel: S.ligada };
  if (!S.ligada) throw recusa('desligada');
  if (S.nivel !== 'presidente' && SO_DO_PRESIDENTE.test(caminho)) {
    S.doPresidente.push(`${metodo} ${caminho}`);
    throw new Recusa({ status: 403, corpo: { message: 'Você não tem acesso a este recurso.', code: 'SO_PRESIDENTE' } });
  }
  // As partes Loja e Acidentes, quando o roteiro é delas (`saude-loja-simulada.mjs`).
  const daParte = S.daParte?.(S, metodo, caminho, q, corpo);
  if (daParte !== undefined) return daParte;
  const [, parte, id, acao] = caminho.split('/');
  switch (`${metodo} ${parte}`) {
    case 'GET ': return { ...S.lista, ...filtrar(S.lista.linhas, q) };
    case 'GET pessoas': {
      // Quem está na lista e não tem a gaveta gravada fica em `desconhecidos`; quem não está, a porta diz que não está.
      if (acao || S.gavetas[id] || S.lista.linhas.some((l) => l.id === id)) return acao ? undefined : S.gavetas[id];
      throw recusa('fora da lista');
    }
    case 'POST pessoas': return naPessoa(S, id, acao, corpo);
    case 'GET marcar': return oPedido(S, q.pessoas, q.dia);
    case 'POST marcar': return mandar(S, corpo);
    case 'GET datas': return S.datas;
    case 'POST datas': return gravarDatas(S, corpo);
    case 'GET funcoes': return S.funcoes;
    case 'POST funcoes': return dizerOGrupo(S, corpo);
    case 'POST grupos': return mudarGrupo(S, id, corpo);
    case 'GET ajustes': return S.ajustes;
    case 'POST ajustes': return gravarAjustes(S, corpo);
    case 'POST clinicas': return guardarClinica(S, id, corpo);
    default: return undefined;
  }
}

const DA_GESTAO = ['presidente', 'gerente'];
const DO_LINK = { loja: 'Burger da Praça · Loja Centro', primeiroNome: 'Carla', convocacoes: [], ofertas: [], contas: [] };
/** "minha-saude/treino/<id>/confirmar", de quem entrou, e "publico/trabalhador/<código>/saude…", de quem abriu o link. */
function daPropriaPessoa(S, [onde, a, b, c, d, e]) {
  if (onde === 'minha-saude') return confirmar(S, 'minha', a, b);
  if (onde !== 'publico' || a !== 'trabalhador') return undefined;
  if (b !== CODIGO) throw recusa('link vencido');
  if (!c) return DO_LINK;
  return d ? confirmar(S, 'pagina', d, e) : S.pagina;
}
/** O que as telas em volta pedem. Em outra rota, uma lista vazia: nada aparece. */
function deFora(S, metodo, caminho) {
  switch (`${metodo} ${caminho}`) {
    // A peça ligada chega ao menu por aqui, só para quem vê a equipe.
    case 'GET /modulos/meus': return S.ligada && S.noMenu !== false && DA_GESTAO.includes(S.nivel) ? { saude_seguranca: true } : {};
    case 'GET /unidades': return LOJAS.map((l) => ({ ...l, cidade: null, endereco: null }));
    case 'GET /minha-saude': return S.minha;
    default: return daPropriaPessoa(S, caminho.split('/').slice(1));
  }
}

function rotear(S, metodo, caminho, q, corpo) {
  if (!/^\/saude-trabalho(\/|$)/.test(caminho)) return S.deOutraTela?.(S, metodo, caminho, corpo) ?? deFora(S, metodo, caminho);
  // A mesma tentativa de novo: o que já foi feito, sem fazer outra vez.
  if (corpo.pedido && S.feitos[corpo.pedido]) return { ...S.feitos[corpo.pedido], repetido: true };
  const r = daPeca(S, metodo, caminho.slice('/saude-trabalho'.length) || '/', q, corpo);
  if (r === undefined) {
    S.desconhecidos.push(`${metodo} ${caminho}${Object.keys(q).length ? `?${new URLSearchParams(q)}` : ''} ${JSON.stringify(corpo)}`);
    throw new Recusa({ status: 404, corpo: { message: 'O roteiro não tem esta resposta gravada.' } });
  }
  if (corpo.pedido) S.feitos[corpo.pedido] = r;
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
/** O papel de uma pessoa, a foto de uma ação ou do lugar de um acidente, e a de Tarefas. */
const DE_VER_O_PAPEL = /^\/(saude-trabalho\/(pessoas\/[^/]+\/papel|(loja|acidentes)\/[^/]+\/fotos)\/[^/]+|publico\/midia\/.+)$/;

export async function ligarServidor(page, S) {
  await page.route('**/socket.io/**', (r) => r.abort());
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
    const espera = S.atrasos[chave];
    if (espera) {
      delete S.atrasos[chave];
      await new Promise((r) => setTimeout(r, espera));
    }
    const i = S.falhas.findIndex((f) => f.rota === chave);
    const falha = i < 0 ? null : S.falhas[i];
    if (falha && !falha.sempre) S.falhas.splice(i, 1);
    try {
      const q = Object.fromEntries(u.searchParams);
      // `aplica`: gravou, e a resposta se perdeu no caminho.
      if (falha?.aplica) rotear(S, req.method(), p, q, corpo);
      if (falha?.semRede) return await route.abort('failed');
      if (falha) return await responder(route, falha.corpo ?? { statusCode: falha.status, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }, falha.status);
      if (req.method() === 'GET' && DE_VER_O_PAPEL.test(p))
        return await route.fulfill({
          status: 200,
          contentType: 'image/png',
          headers: { 'Content-Disposition': 'attachment; filename="papel-assinado.png"', 'Access-Control-Expose-Headers': 'Content-Disposition' },
          body: PNG,
        });
      const r = rotear(S, req.method(), p, q, corpo);
      return await responder(route, comNomesCompridos(S, r ?? (req.method() === 'GET' ? [] : {})));
    } catch (e) {
      if (e instanceof Recusa) return await responder(route, comNomesCompridos(S, e.corpo), e.status).catch(() => {});
      // A página fechou no meio da resposta: não é falha da tela.
      if (/closed|Target|has been/i.test(String(e?.message))) return undefined;
      throw e;
    }
  });
}
