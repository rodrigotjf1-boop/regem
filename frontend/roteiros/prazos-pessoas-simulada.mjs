// O servidor dos prazos das pessoas e do sindicato, simulado para o roteiro de tela (`prazos-pessoas.mjs`). As respostas são as que a porta
// devolveu num banco de teste (`prazos-pessoas-respostas.json`, gravado e conferido pela `prazos-pessoas-pg.spec.ts`; gravar de novo:
// `GRAVAR_RESPOSTAS=1`): a tela só mostra o que chega (ERR-1919). Aqui se escolhe a resposta de cada pedido, se refaz o filtro da lista (o
// `recortar` de `linhas-dos-prazos.ts`, que o roteiro prova igual ao gravado) e, depois de uma gravação, a linha e a gaveta passam a ser as
// que o serviço devolveu. O que ninguém gravou não é inventado: fica em `desconhecidos`, e o roteiro reprova.
// Nada é de verdade: loja, pessoa, convenção e valor são de exemplo.
import { readFileSync } from 'node:fs';
import { responder, tokenFalso } from './comum.mjs';
import { partes } from './conciliacao-simulada.mjs';
import { semAcento } from './medidas.mjs';

const ler = (arquivo) => JSON.parse(readFileSync(new URL(arquivo, import.meta.url), 'utf8'));
export const R = ler('./prazos-pessoas-respostas.json');
export const HOJE = R.lista.hoje;
export const AGORA = new Date(`${HOJE}T14:30:00-03:00`);
export const PIN = '730951';
export const LOJAS = R.lista.lojas;
export const [CENTRO, NORTE] = LOJAS.map((l) => l.id);

const PERM = { ponto_gerencial: { ver: true, criar: true, editar: true } };
export const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Paula Exemplo', perm: PERM });
export const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Gil Exemplo', uni: CENTRO, perm: PERM });
export const SUPERVISAO = tokenFalso({ cat: 'supervisao', perfil: 'supervisao', nome: 'Sol Exemplo', uni: CENTRO, perm: PERM });

// ── quem é quem ──────────────────────────────────────────────────────────────────────────
/** O prazo gravado, pelo apelido: `PRAZO('rescisao_igor')`. */
export const PRAZO = (apelido) => R.gavetas[apelido];
const APELIDO = Object.fromEntries(Object.entries(R.gavetas).map(([apelido, g]) => [g.id, apelido]));
/** O id da pessoa pelo primeiro nome, em minúscula e sem acento. Quem já saiu não está nos dados: vem do prazo dele. */
export const PESSOA = {
  ...Object.fromEntries(R.dados.pessoas.map((p) => [semAcento(p.nome).split(' ')[0], p.id])),
  igor: R.gavetas.rescisao_igor.colaboradorId,
};
const NOME = Object.fromEntries(Object.entries(PESSOA).map(([nome, id]) => [id, nome]));
const RIO = R.sindicato.convencoes[0].id;
/** Os papéis de Vencimentos que podem virar convenção: o que o leitor já leu, e o que ninguém leu ainda. */
export const [PAPEL_LIDO, PAPEL_SEM_LER] = [...R['sindicato · com papéis'].formulario.papeis].sort((a, b) => b.itens.length - a.itens.length);

// ── as recusas ───────────────────────────────────────────────────────────────────────────
export class Recusa extends Error {
  constructor({ status, corpo }, details) {
    super(corpo.message);
    this.status = status;
    this.corpo = { statusCode: status, ...corpo, ...(details === undefined ? {} : { details }) };
  }
}
const recusa = (nome, details) => new Recusa(R[`recusa · ${nome}`], details);
/** O que é só do presidente, pedido por outra pessoa: a tela não pode chegar a pedir. */
export function negar(S, rota) {
  S.doPresidente.push(rota);
  throw new Recusa({ status: 403, corpo: { code: 'SO_PRESIDENTE', message: 'Só o presidente.' } });
}
export const PIN_BLOQUEADO = { statusCode: 403, code: 'PIN_BLOQUEADO', message: 'O PIN foi errado 5 vezes nos prazos das pessoas. Tente de novo amanhã.', details: { restam: 0 } };

// ── o estado ─────────────────────────────────────────────────────────────────────────────
/**
 * Um servidor novo, com a equipe de exemplo. `campos` muda o que o caso pede; as respostas podem vir pelo nome delas no arquivo gravado:
 * `servidor({ lista: 'lista · primeira vez', dados: 'dados · primeira vez' })`.
 */
export function servidor(campos = {}) {
  const nivel = campos.nivel ?? 'presidente';
  const daVista = (nome) => R[nivel === 'gerente' ? `${nome} · gerente` : nome];
  const S = {
    nivel,
    /** `PRAZOS_DAS_PESSOAS=1`. */
    ligada: true,
    lista: daVista('lista'),
    dados: daVista('dados'),
    licencas: daVista('licenças'),
    sindicato: daVista('sindicato'),
    ferias: daVista('férias'),
    ajustes: R.ajustes,
    pin: 'aprovacao',
    /** '' (com WhatsApp), 'sem contador' ou 'sem WhatsApp'. */
    contador: '',
    /** O leitor de documentos ligado na empresa. */
    leitor: false,
    /** O recado, ou o item da convenção, que o servidor recusa na próxima gravação. */
    recadoMudou: false,
    itemErrado: false,
    falhas: [], atrasos: {}, pedidos: [], envios: [], desconhecidos: [], doPresidente: [], feitos: {},
    ...campos,
  };
  for (const parte of ['lista', 'dados', 'licencas', 'sindicato', 'ajustes']) if (typeof S[parte] === 'string') S[parte] = R[S[parte]];
  const pronto = structuredClone(S);
  pronto.gavetas = structuredClone(Object.fromEntries(Object.values(daVista('gavetas')).map((g) => [g.id, g])));
  pronto.linhas = [...pronto.lista.linhas];
  pronto.protecao = R['saída'].carla.protecao;
  return pronto;
}
export const doGerente = (campos = {}) => servidor({ nivel: 'gerente', ...campos });

// ── a lista ──────────────────────────────────────────────────────────────────────────────
const GRUPO = { falta: 'falta', exper: 'exper', rescisao: 'rescisao', afasta: 'afasta', pai: 'afasta', piso: 'base', ferias: 'ferias', papel: 'ferias', pagar: 'ferias', base: 'base' };
const SITUACOES = ['passou', 'chegando', 'falta', 'emdia'];
const diaDa = (l) => (l.seguro ?? l.data)?.dia ?? '';
const naOrdem = (linhas) =>
  [...linhas].sort(
    (a, b) => SITUACOES.indexOf(a.situacao) - SITUACOES.indexOf(b.situacao) || diaDa(a).localeCompare(diaDa(b)) || a.quem.localeCompare(b.quem, 'pt-BR') || a.id.localeCompare(b.id),
  );
/** A linha sem loja (a convenção das duas lojas) vale em qualquer uma. */
const daLoja = (l, loja) => l.meta.endsWith(LOJAS.find((x) => x.id === loja).nome) || !LOJAS.some((x) => l.meta.endsWith(x.nome));

/** O filtro do servidor: tipo, loja e busca decidem a contagem; a situação, só as linhas. */
export function filtrar(linhas, { situacao, tipo, loja, busca } = {}) {
  const termo = semAcento(busca);
  const base = naOrdem(linhas.filter((l) => (!tipo || GRUPO[l.tipo] === tipo) && (!loja || daLoja(l, loja)) && (!termo || semAcento(`${l.quem} ${l.meta} ${l.titulo}`).includes(termo))));
  const contagem = { todos: base.length, passou: 0, chegando: 0, falta: 0, emdia: 0 };
  for (const l of base) contagem[l.situacao]++;
  return { contagem, linhas: situacao ? base.filter((l) => l.situacao === situacao) : base };
}

/** "pagar a rescisão e entregar os papéis, em 2 dias.": a mesma frase do servidor, com o que a linha já diz. */
function frasePedindo(l) {
  const titulo = l.titulo.charAt(0).toLowerCase() + l.titulo.slice(1);
  const quando = l.seguro.quando.split(', ').at(-1);
  return l.situacao === 'passou' ? `${titulo}. O dia seguro passou ${quando}.` : `${titulo}, ${quando}.`;
}

/** A lista de agora. O que pede a pessoa não muda com o filtro. */
export function aLista(S, consulta = {}) {
  const pedem = naOrdem(S.linhas).filter((l) => l.situacao !== 'falta' && l.seguro && !l.adiadoAte && l.seguro.dia <= S.lista.pedem.ate);
  return {
    ...S.lista,
    ...filtrar(S.linhas, consulta),
    pedem: { ...S.lista.pedem, quantos: pedem.length, itens: pedem.map((l) => ({ id: l.id, quem: l.quem, frase: frasePedindo(l) })) },
    proximo: pedem.length ? null : S.lista.proximo,
  };
}

const DA_LINHA = Object.keys(R.lista.linhas[0]);
/** Depois de uma gravação: a gaveta e a linha viram as que o serviço devolveu, ou saem da lista. */
function trocar(S, id, gaveta) {
  delete S.gavetas[id];
  S.linhas = S.linhas.filter((l) => l.id !== id && l.id !== gaveta?.id);
  if (!gaveta) return;
  S.gavetas[gaveta.id] = gaveta;
  S.linhas.push(Object.fromEntries(DA_LINHA.map((campo) => [campo, gaveta[campo]])));
}

// ── as gravações ─────────────────────────────────────────────────────────────────────────
function conferirPin(pin) {
  if (pin !== PIN) throw recusa('PIN errado');
}
/** O prazo que a pessoa viu ainda é este, e o botão ainda está na gaveta. Senão, a recusa leva a gaveta de agora. */
function doPrazo(S, id, versao, acao) {
  const g = S.gavetas[id];
  if (!g || g.versao !== versao || !g.acoes.some((a) => a.chave === acao)) throw recusa('prazo mudou', { gaveta: g ?? null });
  return APELIDO[id];
}

/** O que cada botão de cada prazo gravou no banco de teste. */
const DO_PRAZO = {
  'rescisao_igor exame_feito': 'feito · exame_feito',
  'rescisao_igor paguei': 'feito · paguei',
  'exper_ana adiar': 'feito · adiar',
  'exper_ana renovar': 'feito · renovar',
  'exper_gustavo encerrar': 'feito · encerrar',
  'afasta_fabio ja_avisei': 'feito · ja_avisei',
  'pai_otavio nasceu': 'feito · nasceu',
  'piso_elisa salario_certo': 'feito · salario_certo',
};
function noPrazo(S, id, rota, corpo) {
  if (rota === 'desfazer-ferias') {
    doPrazo(S, id, corpo.versao, 'desfazer_ferias');
    trocar(S, id, PRAZO('ferias_bruno'));
    return R['feito · desfazer_ferias'];
  }
  const acao = { anotar: corpo.acao, adiar: 'adiar', decidir: corpo.decisao, nasceu: 'nasceu', pagamento: 'paguei' }[rota];
  const apelido = doPrazo(S, id, corpo.versao, acao);
  if (rota === 'decidir') conferirPin(corpo.pin);
  const gravada = R[DO_PRAZO[`${apelido} ${acao}`]];
  if (gravada) trocar(S, id, gravada.gaveta);
  return gravada;
}
/** Desfazer pelo aviso ou pelo histórico: o prazo volta como estava. */
function desfazer(S, evento) {
  const nome = ['exame_feito', 'salario_certo'].find((x) => R[`feito · ${x}`].evento.id === evento);
  if (!nome) return undefined;
  const volta = R[`desfeito · ${nome}`];
  trocar(S, volta.gaveta.id, volta.gaveta);
  return volta;
}

function gravarDados(S, corpo) {
  const atual = (id) => S.dados.pessoas.find((x) => x.id === id);
  const outra = corpo.pessoas.filter((p) => atual(p.id)?.versao !== p.versao);
  if (outra.length) throw recusa('dados mudaram', { pessoas: outra.map((p) => atual(p.id)).filter(Boolean) });
  const daPrimeiraVez = S.nivel === 'gerente' ? ['dados · completou o gerente', 'lista · depois do gerente'] : ['dados · pela metade', 'lista · depois da metade'];
  const [nome, lista] = corpo.origem === 'planilha' ? ['dados · da planilha'] : corpo.pessoas.some((p) => p.id === PESSOA.helena) ? ['dados · completou'] : daPrimeiraVez;
  const { gravados, ...dados } = R[nome];
  S.dados = structuredClone(dados);
  if (lista) Object.assign(S, { lista: R[lista], linhas: [...R[lista].linhas] });
  else {
    const prontas = new Set(dados.pessoas.filter((p) => !p.falta.length).map((p) => `falta_${p.id}`));
    S.linhas = S.linhas.filter((l) => !prontas.has(l.id));
    S.lista = { ...S.lista, dados: { todos: dados.contagem.todos, faltam: dados.contagem.faltam } };
  }
  return { gravados, ...dados };
}

function combinarFerias(S, pessoa, corpo) {
  if (pessoa !== PESSOA.bruno || corpo.comeca !== '2027-01-27' || corpo.dias !== 30) return undefined;
  const linha = PRAZO('ferias_bruno').id;
  if (!S.gavetas[linha] || corpo.versao !== S.ferias['bruno 2027-01-27'].versao) throw recusa('férias mudaram');
  const feito = R['férias · combinadas'];
  trocar(S, linha, feito.gaveta);
  return feito;
}

function proteger(S, pessoa, corpo) {
  if (pessoa !== PESSOA.carla) return undefined;
  if (corpo.versao !== S.protecao.versao) throw recusa('proteção mudou', { protecao: S.protecao });
  const feito = R[corpo.ate ? 'proteção anotada' : 'proteção tirada'];
  S.protecao = feito.protecao;
  return feito;
}

/** A licença do Davi, como ficou depois de anotada: a recusa de quem tinha a tela velha traz o estado de agora. */
export const DAVI_COM_DATA = R['recusa · licença mudou'].corpo.details.pessoa;
function daLicenca(S, pessoa, corpo) {
  if (pessoa !== PESSOA.davi) return undefined;
  const i = S.licencas.pessoas.findIndex((p) => p.id === pessoa);
  if (corpo.versao !== S.licencas.pessoas[i].versao) throw recusa('licença mudou', { pessoa: S.licencas.pessoas[i] });
  const anotada = R['licença anotada'];
  S.licencas.pessoas[i] = corpo.dia ? DAVI_COM_DATA : R['licenças'].pessoas.find((p) => p.id === pessoa);
  trocar(S, anotada.linha, corpo.dia ? anotada.gaveta : null);
  return corpo.dia ? anotada : R['licença tirada'];
}

const chaveDoRecado = ({ assunto, de, dia }) => [assunto, de && (APELIDO[de] ?? (de === RIO ? 'rio' : NOME[de])), dia].filter(Boolean).join(' ');
const oRecado = (S, q) => (S.contador ? R[`recado · ${S.contador}`] : R.recados[chaveDoRecado(q)]);
function mandarRecado(S, corpo) {
  if (S.recadoMudou) {
    S.recadoMudou = false;
    throw recusa('recado mudou');
  }
  const atual = oRecado(S, corpo);
  if (corpo.versao !== atual?.versao) throw recusa('recado mudou', { recado: atual });
  conferirPin(corpo.pin);
  const feito = R[{ 'rescisao rescisao_igor': 'recado mandado', convencao: 'recado mandado · convenção' }[chaveDoRecado(corpo)]];
  if (feito?.gaveta) trocar(S, feito.gaveta.id, feito.gaveta);
  return feito;
}

const DA_CONVENCAO = { '': 'mudada', conferir: 'conferida', confirmada: 'confirmada', apagar: 'apagada' };
function noSindicato(S, id, acao, corpo) {
  if (S.itemErrado) {
    S.itemErrado = false;
    throw recusa('item da convenção');
  }
  if (id) {
    const dela = S.sindicato.convencoes.find((c) => c.id === id);
    if (dela?.versao !== corpo.versao) throw recusa('convenção mudou', { sindicato: S.sindicato });
  }
  const nome = !id ? (corpo.papelId ? 'do papel' : 'guardada') : id === R['convenção · guardada'].id ? DA_CONVENCAO[acao] : '';
  const feito = R[`convenção · ${nome}`];
  if (feito) S.sindicato = structuredClone(feito.sindicato);
  return feito;
}
/** O piso continua na Contratação. Gravado lá, a proposta da convenção para aquela função deixa de aparecer. */
function anotarPiso(S, corpo) {
  for (const c of S.sindicato.convencoes) for (const p of c.pisos ?? []) if (p.funcaoId === corpo.funcaoId) p.proposta = null;
  return { id: 'aa000000-0000-4000-8000-000000000001', repetido: false };
}

// ── as rotas ─────────────────────────────────────────────────────────────────────────────
const SO_DO_PRESIDENTE = /^(GET \/pin$|GET \/prazos\/[^/]+\/comprovante$|POST \/prazos\/[^/]+\/(decidir|pagamento)$|POST \/dados\/planilha\/|[A-Z]+ \/(antes-de-desligar|protecao|recado|ajustes)(\/|$)|POST \/sindicato)/;
const PAPEIS = { exper_ana: 'papel · renovação', exper_gustavo: 'papel · encerramento', ferias_bruno: 'papel · férias' };

function daFrente(S, metodo, p, q, corpo) {
  const rota = `${metodo} ${p}`;
  if (rota === 'GET /disponivel') return { disponivel: S.ligada };
  if (!S.ligada) throw recusa('desligada');
  if (S.nivel !== 'presidente' && SO_DO_PRESIDENTE.test(rota)) negar(S, rota);
  const [, parte, id = '', resto = ''] = p.split('/');
  switch (`${metodo} ${parte}`) {
    case 'GET ': return aLista(S, q);
    case 'GET pin': return R[S.pin === 'criar' ? 'pin · criar' : 'pin'];
    case 'GET prazos':
      if (resto === 'papel') return R[PAPEIS[APELIDO[id] ?? (id === R['férias · combinadas'].linha ? 'ferias_bruno' : '')]];
      if (resto) return undefined;
      if (!S.gavetas[id]) throw recusa('fora da lista');
      return S.gavetas[id];
    case 'POST prazos': return noPrazo(S, id, resto, corpo);
    case 'POST eventos': return desfazer(S, id);
    case 'GET dados': return S.dados;
    case 'POST dados':
      if (id !== 'planilha') return gravarDados(S, corpo);
      if (S.planilhaErrada) throw recusa('planilha');
      return R.planilha;
    case 'GET ferias':
      if (resto === 'meses') return { [PESSOA.bruno]: R['férias · meses'], [PESSOA.davi]: R['férias · meses sem dado'] }[id];
      return S.ferias[[NOME[id], q.comeca, q.dias].filter(Boolean).join(' ')];
    case 'POST ferias': return combinarFerias(S, id, corpo);
    case 'GET antes-de-desligar':
      if (id === 'pessoas') return R['saída · pessoas'];
      if (id === PESSOA.carla && S.protecao.ate) return q.dia === '2026-12-30' ? R['saída · carla protegida'] : undefined;
      return R['saída'][[NOME[id], q.dia].filter(Boolean).join(' ')];
    case 'POST protecao': return proteger(S, id, corpo);
    case 'GET licenca-pai': return S.licencas;
    case 'POST licenca-pai': return daLicenca(S, id, corpo);
    case 'GET recado': return oRecado(S, q);
    case 'POST recado': return mandarRecado(S, corpo);
    case 'GET ajustes': return S.contador ? R['ajustes · sem contador'] : S.ajustes;
    case 'POST ajustes': {
      if (corpo.versao !== S.ajustes.versao) throw recusa('ajustes mudaram', { ajustes: S.ajustes });
      const feito = R['ajustes · salvos'];
      S.ajustes = structuredClone(feito.ajustes);
      return feito;
    }
    case 'GET sindicato': return { ...S.sindicato, leitorLigado: S.leitor };
    case 'POST sindicato': {
      const feito = noSindicato(S, id, resto, corpo);
      return feito && { ...feito, sindicato: { ...feito.sindicato, leitorLigado: S.leitor } };
    }
    default: return undefined;
  }
}

const DO_LEITOR = ler('./leitor-de-documentos-respostas.json')['opções'];
function deFora(S, rota, corpo) {
  switch (rota) {
    // A frente ligada chega ao menu por aqui, só para quem vê os prazos.
    case 'GET /modulos/meus': return S.ligada && S.noMenu !== false && ['presidente', 'gerente'].includes(S.nivel) ? { prazos_pessoas: true } : {};
    case 'GET /unidades': return LOJAS.map((l) => ({ ...l, cidade: null, endereco: null }));
    case 'GET /vencimentos/opcoes': return { ...DO_LEITOR, leitor: S.leitorCaiu ? null : DO_LEITOR.leitor };
    case 'POST /contratacao/pisos': return anotarPiso(S, corpo);
    case 'PATCH /mister/pin-de-aprovacao':
      S.pin = 'aprovacao';
      return { disponivel: true, criadoEm: AGORA.toISOString(), trocadoEm: AGORA.toISOString() };
    default: return undefined;
  }
}

/**
 * O que `responder` achou nas respostas gravadas. A mesma tentativa de novo devolve o que já foi feito, sem fazer outra vez (`deNovo`), e o que
 * ninguém gravou fica em `desconhecidos`.
 */
export function gravado(S, { metodo, caminho, q, corpo }, responder, deNovo = (r) => ({ ...r, repetido: true })) {
  if (corpo.pedido && S.feitos[corpo.pedido]) return deNovo(S.feitos[corpo.pedido]);
  const r = responder();
  if (r === undefined) {
    S.desconhecidos.push(`${metodo} ${caminho}${Object.keys(q).length ? `?${new URLSearchParams(q)}` : ''}`);
    throw new Recusa({ status: 404, corpo: { message: 'O roteiro não tem esta resposta gravada.' } });
  }
  if (corpo.pedido) S.feitos[corpo.pedido] = r;
  return r;
}
export function rotear(S, metodo, caminho, q, corpo) {
  if (!/^\/prazos-pessoas(\/|$)/.test(caminho)) return deFora(S, `${metodo} ${caminho}`, corpo);
  const p = caminho.slice('/prazos-pessoas'.length) || '/';
  return gravado(S, { metodo, caminho, q, corpo }, () => daFrente(S, metodo, p, q, corpo));
}

/** Os arquivos que a tela abre: o comprovante da rescisão e o PDF da convenção. */
export const COMPROVANTE = 'Pix da rescisão.pdf';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const ARQUIVOS = [[/^\/prazos-pessoas\/prazos\/[^/]+\/comprovante$/, COMPROVANTE], [/^\/vencimentos\/[^/]+\/arquivo$/, 'convencao.pdf']];
function oArquivo(S, caminho) {
  const nome = ARQUIVOS.find(([rota]) => rota.test(caminho))?.[1];
  return nome && { nome, tipo: 'application/pdf', bytes: PDF };
}

/** `rotas`: quem responde os pedidos. `arquivoDe`: o arquivo que um pedido baixa, ou nada. Outra tela da mesma frente traz os dela. */
export async function ligarServidor(page, S, { rotas = rotear, arquivoDe = oArquivo } = {}) {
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
      if (falha?.aplica) rotas(S, req.method(), p, q, corpo);
      if (falha?.semRede) return await route.abort('failed');
      if (falha) return await responder(route, falha.corpo ?? { statusCode: falha.status, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }, falha.status);
      const arquivo = req.method() === 'GET' && arquivoDe(S, p, q);
      if (arquivo) {
        if (S.nivel !== 'presidente') S.doPresidente.push(chave);
        const nome = `attachment; filename="${semAcento(arquivo.nome)}"; filename*=UTF-8''${encodeURIComponent(arquivo.nome)}`;
        return await route.fulfill({ status: 200, contentType: arquivo.tipo, headers: { 'Content-Disposition': nome, 'Access-Control-Expose-Headers': 'Content-Disposition' }, body: arquivo.bytes });
      }
      const r = rotas(S, req.method(), p, q, corpo);
      return await responder(route, r ?? (req.method() === 'GET' ? [] : {}), chave === 'POST /contratacao/pisos' ? 201 : 200);
    } catch (e) {
      if (e instanceof Recusa) return await responder(route, e.corpo, e.status).catch(() => {});
      // A página fechou no meio da resposta: não é falha da tela.
      if (/closed|Target|has been/i.test(String(e?.message))) return undefined;
      throw e;
    }
  });
}
