// O servidor da conciliação, simulado para o roteiro de tela (`conciliacao.mjs`). As respostas são as que os serviços devolveram num banco
// de teste (`conciliacao-respostas.json`, gravado e conferido pela `conciliacao-pg.spec.ts`; gravar de novo: `GRAVAR_RESPOSTAS=1`): a tela
// só mostra o que chega (ERR-1919). Aqui se escolhe a resposta de cada pedido, se refaz o filtro da lista (o de `conciliacao.regras.ts` ›
// `filtrar`, que o roteiro prova igual ao gravado) e, depois de uma decisão, se devolve o recebível como o serviço o deixou.
// Nada é de verdade: loja, pessoa, conta, pedido e valor são de exemplo.
import { readFileSync } from 'node:fs';
import { responder, tokenFalso } from './comum.mjs';

export const R = JSON.parse(readFileSync(new URL('./conciliacao-respostas.json', import.meta.url), 'utf8'));
export const HOJE = R.hoje;
export const AGORA = new Date(`${HOJE}T14:30:00-03:00`);
export const PIN = '730951';
export const FRASE = 'maré alta de sábado';
export const DEZEMBRO = '2026-12';
export const NOVEMBRO = '2026-11';
export const LOJAS = R['mês'].lojas;
export const CENTRO = LOJAS.find((l) => l.nome === 'Loja Centro').id;
export const NORTE = LOJAS.find((l) => l.nome === 'Loja Norte').id;

export const PRESIDENTE = tokenFalso({
  cat: 'presidente', perfil: 'presidente', nome: 'Paula Exemplo',
  perm: { financeiro: { ver: true, criar: true, editar: true }, ver_financeiro: true, formas_pagamento: { ver: true, criar: true, editar: true, excluir: true }, desligamento: { ver: true, criar: true, editar: true, excluir: true } },
});
const gerente = (perm) => tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Gil Exemplo', uni: CENTRO, perm: { formas_pagamento: { ver: true, criar: true, editar: true }, desligamento: { ver: true, criar: true, editar: true }, ...perm } });
export const GERENTE = gerente({ ver_financeiro: true });
export const GERENTE_SEM_VALORES = gerente({});
/** O gerente sem a permissão de Formas de pagamento: não há taxa nenhuma para mostrar a ele. */
export const GERENTE_SEM_FORMAS = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Gil Exemplo', uni: CENTRO, perm: { ver_financeiro: true } });
export const SUPERVISAO = tokenFalso({ cat: 'supervisao', perfil: 'supervisao', nome: 'Sol Exemplo', uni: CENTRO, perm: { formas_pagamento: { ver: true } } });

// ── que resposta é de cada recebível ─────────────────────────────────────────────────────────────────────────────────
/** O recebível como o serviço o deixou depois de cada decisão gravada. */
const DEPOIS = { aceitar: 'recebível · diferença aceita', reconhecer: 'recebível · retido reconhecido', casar: 'recebível · casado à mão', desfazer: 'recebível · ajuste desfeito' };
const DE_CADA_UM = Object.fromEntries(
  Object.entries(R).flatMap(([nome, r]) => (nome.startsWith('recebível · ') && !Object.values(DEPOIS).includes(nome) ? [[`${r.mes}|${r.linha.chave}`, nome]] : [])),
);
/** A chave do recebível de uma resposta gravada: `CHAVE('golpe')`. */
export const CHAVE = (nome) => R[`recebível · ${nome}`].linha.chave;
/** Os recebíveis de dezembro, na ordem da lista, cada um com o nome da resposta gravada dele. */
export const OS_DE_DEZEMBRO = R['mês'].lista.itens.map((l) => ({ chave: l.chave, linha: l, nome: DE_CADA_UM[`${DEZEMBRO}|${l.chave}`]?.replace('recebível · ', '') }));

/** Uma recusa do serviço, com o código que a tela trata. */
export class Recusa extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.corpo = { statusCode: status, message, ...(code ? { code } : {}), ...(details ? { details } : {}) };
  }
}
const recusaGravada = (nome) => {
  const { status, code, message, details } = R[`recusa · ${nome}`];
  return new Recusa(status, code, message, details);
};
export const PIN_BLOQUEADO = { statusCode: 403, code: 'PIN_BLOQUEADO', message: 'O PIN foi errado 5 vezes na conciliação. Tente de novo amanhã.', details: { restam: 0 } };

/** Um servidor novo, com o dezembro e o novembro de exemplo. `campos` muda o que o caso pede. */
export function servidor(campos = {}) {
  return {
    nivel: 'presidente', veValores: true,
    /** `CONCILIACAO=1`. */
    ligada: true,
    /** 'criar': quem ainda não tem o PIN de aprovação. */
    pin: 'aprovacao',
    atual: DEZEMBRO, meses: { [DEZEMBRO]: 'mês', [NOVEMBRO]: 'mês · dá para fechar' }, osMeses: 'meses', porPagina: 100,
    /** Como novembro fica depois de fechar. */
    aoFechar: 'mês · fechado',
    taxas: { [DEZEMBRO]: 'taxas', [NOVEMBRO]: 'taxas · novembro' }, versoes: {}, naTaxa: () => {},
    ajustes: structuredClone(R.ajustes), depois: {}, marcas: {}, tirados: [],
    contadores: [{ id: 'cc000000-0000-4000-8000-000000000001', nome: 'Escritório Modelo', whatsapp: '(11) 3333-0002', email: null, ativo: true }],
    falhas: [], atrasos: {}, pedidos: [], envios: [], comLoja: [], desconhecidos: [],
    ...campos,
  };
}
export const doGerente = (campos = {}) => servidor({ nivel: 'gerente', ...campos });

// ── a lista do mês ───────────────────────────────────────────────────────────────────────────────────────────────────
const ORDEM = ['retido', 'golpe', 'naocaiu', 'diferenca', 'acima', 'semvenda', 'faltadado', 'caminho', 'aceito', 'bateu'];
const ROTULOS = Object.fromEntries(Object.values(R).flatMap((r) => (r?.lista ? r.lista.contagem.map((c) => [c.situacao, c.rotulo]) : [])));
const semAcento = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** O que a busca olha numa linha (`textoDaBusca`): a linha da lista não leva os débitos nem o extrato, que só mudam a busca por pedido. */
const textoDe = (l) => semAcento([l.nome, l.detalhe, l.loja, l.canalRotulo, l.situacaoRotulo].join(' '));

export function filtrar(itens, { canal, busca, situacao, pagina = 1, porPagina = 100 }) {
  const procura = semAcento(busca ?? '').trim();
  const base = itens.filter((l) => (!canal || l.canal === canal) && (!procura || textoDe(l).includes(procura)));
  const n = (s) => base.filter((l) => l.situacao === s).length;
  const vistos = situacao ? base.filter((l) => l.situacao === situacao) : base;
  return {
    itens: vistos.slice((pagina - 1) * porPagina, pagina * porPagina),
    total: vistos.length,
    pagina,
    porPagina,
    contagem: [{ situacao: 'todas', n: base.length, rotulo: 'Todas' }, ...ORDEM.filter((s) => n(s) > 0 || s === situacao).map((s) => ({ situacao: s, n: n(s), rotulo: ROTULOS[s] }))],
  };
}

const PEDE = (l) => ['retido', 'golpe', 'naocaiu', 'diferenca', 'acima', 'semvenda'].includes(l.situacao) && l.pede;
function oMes(S, q) {
  const mes = q.get('mes') ?? S.atual;
  const loja = q.get('loja');
  const nome = loja ? (mes === DEZEMBRO && loja === NORTE ? 'mês · Loja Norte' : null) : S.meses[mes];
  if (!nome) return undefined;
  const m = structuredClone(R[nome]);
  // Depois de uma decisão, a linha é a que o serviço deixou; e a que saiu do mês não está mais.
  const agora = (l) => (S.depois[l.chave] ? R[S.depois[l.chave]].linha : l);
  const itens = m.lista.itens.map(agora).filter((l) => !S.tirados.includes(l.chave));
  const pede = m.pedeVoce.itens.map(agora).filter((l) => !S.tirados.includes(l.chave) && PEDE(l) && !(S.marcas[l.chave] ?? []).includes('ciente_prazo'));
  m.pedeVoce = { total: pede.length, itens: pede };
  m.lista = filtrar(itens, { canal: q.get('canal'), busca: q.get('busca'), situacao: q.get('situacao'), pagina: Number(q.get('pagina') ?? 1), porPagina: S.porPagina });
  return m;
}

// ── a gaveta do recebível ────────────────────────────────────────────────────────────────────────────────────────────
const ACAO_DA_MARCA = { nao_reconheco: 'naoReconheco', perguntei: 'perguntei', contestei: 'contestei', ciente_prazo: 'cienteDoPrazo' };
/** O que `conciliacao.historico.ts` escreve de cada anotação. */
const CONTOU = { nao_reconheco: 'anotou "não reconheço" o contrato.', perguntei: 'anotou que perguntou a quem paga.', contestei: 'anotou que contestou a devolução.', ciente_prazo: 'anotou "ciente do prazo".' };
/** O pedido 1190, marcado pela tela: a mesma forma do 1187, que o serviço gravou. */
const DO_1190 = () => {
  const r = structuredClone(R['recebível · golpe']);
  r.linha = { ...r.linha, chave: R['marcar golpe'].chave, nome: 'Pix do pedido 1190', detalhe: 'devolvido em 18/12', versao: '1190119011901190' };
  return r;
};
function oRecebivel(S, mes, chave) {
  const nome = S.depois[chave] ?? DE_CADA_UM[`${mes}|${chave}`];
  const r = S.tirados.includes(chave) ? null : chave === R['marcar golpe'].chave ? DO_1190() : nome && structuredClone(R[nome]);
  if (!r) throw new Recusa(404, 'RECEBIVEL_NAO_ENCONTRADO', 'Este recebível não está mais neste mês. Atualize a lista.');
  for (const tipo of S.marcas[chave] ?? []) {
    r.acoes[ACAO_DA_MARCA[tipo]] = false;
    r.linha.marcas.push({ tipo, em: AGORA.toISOString(), por: 'Paula' });
    r.aconteceu.push({ dia: HOJE, em: AGORA.toISOString(), texto: `Você ${CONTOU[tipo]}` });
  }
  return r;
}

// ── as decisões ──────────────────────────────────────────────────────────────────────────────────────────────────────
function conferirPin(S, pin) {
  if (S.pin === 'criar') throw new Recusa(403, 'SEM_PIN', 'Crie antes o seu PIN de aprovação.');
  if (pin !== PIN) throw recusaGravada('PIN errado');
}
/** Aceitar, reconhecer, casar e desfazer: a versão que a pessoa viu, o PIN, e o recebível como o serviço o deixou. */
function decidir(S, qual, corpo) {
  const antes = oRecebivel(S, corpo.mes, corpo.chave);
  if (corpo.versao !== undefined && corpo.versao !== antes.linha.versao) throw recusaGravada('mudou');
  const credito = qual === 'casar' && antes.creditos.find((c) => c.id === corpo.lancamentoId);
  if (credito && credito.diferencaCentavos && !corpo.motivo) throw recusaGravada('motivo obrigatório');
  conferirPin(S, corpo.pin);
  const gravada = R[qual];
  if (gravada.chave === corpo.chave) {
    S.depois[corpo.chave] = DEPOIS[qual];
    return gravada;
  }
  return { ...gravada, mes: corpo.mes, chave: corpo.chave };
}
function anotar(S, { chave, mes, tipo, tirar }) {
  const ja = S.marcas[chave] ?? [];
  S.marcas[chave] = tirar ? ja.filter((x) => x !== tipo) : [...new Set([...ja, tipo])];
  return { mes, chave, feito: tirar ? 'Anotação tirada.' : R.anotar.feito };
}

// ── os ajustes ───────────────────────────────────────────────────────────────────────────────────────────────────────
function salvarAjustes(S, { resumoPara, pin, ...mudou }) {
  const novos = structuredClone(S.ajustes);
  const confirma = mudou.resumoContadora === true || (resumoPara !== undefined && resumoPara !== novos.contador.resumoVaiPara);
  if (confirma) {
    if (resumoPara !== novos.contador.email) throw new Recusa(409, 'MUDOU', 'O e-mail da contabilidade mudou desde que você abriu. Confira o endereço de novo.');
    conferirPin(S, pin);
    novos.contador.resumoVaiPara = resumoPara;
  }
  Object.assign(novos.ajustes, mudou);
  if (mudou.resumoContadora === false) novos.contador.resumoVaiPara = null;
  S.ajustes = novos;
  return { ...novos, feito: confirma ? 'Salvo com o PIN.' : 'Salvo.' };
}

// ── as taxas ─────────────────────────────────────────────────────────────────────────────────────────────────────────
function asTaxas(S, q) {
  if (S.nivel === 'gerente') return R[S.veValores ? 'taxas · gerente' : 'taxas · gerente sem valores'];
  const mes = q.get('mes') ?? S.atual;
  const loja = q.get('loja');
  // Um mês sem venda gravada: a mesma forma, sem as linhas.
  const nome = S.taxas[mes];
  const t = structuredClone(nome ? R[mes === DEZEMBRO && loja === NORTE && nome === 'taxas' ? 'taxas · Loja Norte' : nome] : { ...R['taxas · novembro'], mes, itens: [] });
  if (loja) t.itens = t.itens.filter((i) => i.unidadeId === loja);
  for (const f of t.formas) for (const l of f.porLoja) l.versao = S.versoes[`${f.forma}:${l.unidadeId}`] ?? l.versao;
  S.naTaxa(t);
  return t;
}
/** O envio em partes (multipart): os campos na ordem em que a tela os pôs, e o arquivo com o nome. */
export function partes(req) {
  const fronteira = /boundary=(.+)$/.exec(req.headers()['content-type'] ?? '')?.[1];
  const cru = (req.postDataBuffer() ?? Buffer.alloc(0)).toString('latin1');
  const campos = {};
  let arquivo = null;
  for (const parte of fronteira ? cru.split(`--${fronteira}`) : []) {
    const m = /name="([^"]+)"(?:; filename="([^"]*)")?[^\r\n]*(?:\r\nContent-Type: ([^\r\n]+))?\r\n\r\n([\s\S]*)\r\n$/.exec(parte);
    if (!m) continue;
    const texto = Buffer.from(m[4], 'latin1').toString('utf8');
    if (m[2] === undefined) campos[m[1]] = texto;
    else arquivo = { campo: m[1], nome: Buffer.from(m[2], 'latin1').toString('utf8'), tipo: m[3], comeca: texto.slice(0, 5) };
  }
  return { campos, arquivo };
}
function salvarTaxa(S, campos) {
  const chave = `${campos.forma}:${campos.unidadeId}`;
  const agora = S.versoes[chave] ?? R.taxas.formas.find((f) => f.forma === campos.forma)?.porLoja.find((l) => l.unidadeId === campos.unidadeId)?.versao;
  if (campos.versao !== agora) throw new Recusa(409, 'MUDOU', 'O combinado desta forma mudou desde que você abriu. Confira de novo.');
  conferirPin(S, campos.pin);
  S.versoes[chave] = 'abcdefabcdefabcd';
  return { ...R['salvar taxa'], unidadeId: campos.unidadeId, forma: campos.forma };
}

// ── o que não é da conciliação ───────────────────────────────────────────────────────────────────────────────────────
/** O extrato de sempre (`GET /banco-repasses`), com duas linhas: a aba "Extrato" é a tela de antes, sem mudar nada nela. */
const EXTRATO = {
  periodo: { de: '2026-12-01', ate: '2026-12-31' },
  contas: [{ banco: '341', final: '4821', unidadeId: CENTRO, lidoAte: '2026-12-22', importadoEm: '2026-12-23T11:15:00.000Z' }],
  fontes: { banco: { situacao: 'em_dia', lidoAte: '2026-12-22' }, '99': { situacao: 'em_dia', lidoEm: '2026-12-23T09:00:00.000Z' }, comDado: ['banco', '99'] },
  total: 2, base: 2, filtrados: 2,
  contagem: { casado: 0, a_conferir: 1, so_no_banco: 1, esperado: 0, nao_e_da_loja: 0 },
  totais: { entrou: 97300, saiu: 8990, diferenca: 88310, esperado: 0 },
  lista: [
    { id: 'ee000000-0000-4000-8000-000000000001', data: '2026-12-16', valor: 97300, descricao: 'TED RECEBIDA 99 TECNOLOGIA', fonte: '99', situacao: 'a_conferir', tipo: null },
    { id: 'ee000000-0000-4000-8000-000000000002', data: '2026-12-10', valor: -8990, descricao: 'TARIFA PACOTE DE SERVICOS', fonte: 'banco', situacao: 'so_no_banco', tipo: 'outra_despesa' },
  ],
  tipos: [{ chave: 'pix_cliente', rotulo: 'Pix de cliente' }, { chave: 'outra_despesa', rotulo: 'Outra despesa da loja' }],
};
/** As formas de pagamento da loja, como em Financeiro › Formas de pagamento. */
const forma = (n, nome, tipo, bandeiras = []) => ({
  id: `f0000000-0000-4000-8000-00000000000${n}`, nome, tipo, ativo: true, cardapio: true, tiposPedido: ['delivery', 'retirada', 'balcao'], taxaExtra: null, obs: null, bandeiras, ordem: n, versao: `f${n}`,
});
const FORMAS = [forma(1, 'Cartão de crédito', 'credito', ['Visa', 'Mastercard']), forma(2, 'Vale refeição', 'vr'), forma(3, 'Dinheiro', 'dinheiro')];
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
/** O contrato guardado, com o cabeçalho que o servidor escreve (`disposicaoDoArquivo`): o nome sem acento, e o inteiro à parte. */
export const CONTRATO = { id: 'dc000000-0000-4000-8000-000000000001', nome: 'contrato da operação.pdf', baixado: 'contrato da opera__o.pdf' };
const DO_CONTRATO = `attachment; filename="${CONTRATO.baixado}"; filename*=UTF-8''${encodeURIComponent(CONTRATO.nome)}`;

/** Uma resposta da API: o corpo, ou `Recusa`. `undefined`: a rota não é desta simulação. */
function rotear(S, metodo, p, q, corpo) {
  const chave = `${metodo} ${p}`;
  const daConciliacao = /^\/conciliacao(\/|$)/.test(p);
  if (chave === 'GET /conciliacao/disponivel') return { disponivel: S.ligada };
  if (daConciliacao && !S.ligada) throw new Recusa(409, 'CONCILIACAO_INDISPONIVEL', 'A conciliação não está ligada neste ambiente.');
  if (daConciliacao && S.nivel !== 'presidente' && !/^\/conciliacao\/taxas/.test(p)) throw new Recusa(403, 'FORBIDDEN', 'Só o presidente vê a conciliação.');
  const id = p.split('/').pop();
  switch (chave) {
    case 'GET /conciliacao/': {
      const mes = oMes(S, q);
      if (!mes) S.desconhecidos.push(`${chave}?${q}`);
      return mes;
    }
    case 'GET /conciliacao/recebivel': return oRecebivel(S, q.get('mes'), q.get('chave'));
    case 'GET /conciliacao/meses': return R[S.osMeses];
    case 'GET /conciliacao/pin': return S.pin === 'criar' ? { tipo: 'criar', frase: null } : { tipo: 'aprovacao', frase: FRASE };
    case 'GET /conciliacao/pix': {
      const busca = q.get('busca');
      if (busca === '40,00') return { pedidos: [{ ...R.pix.pedidos[0], saidas: [] }] };
      return { 1190: R.pix, 1187: R['pix · marcado'] }[busca] ?? R['pix · nenhum'];
    }
    case 'GET /conciliacao/taxas': return asTaxas(S, q);
    case 'GET /conciliacao/ajustes': return S.ajustes;
    case 'PUT /conciliacao/ajustes': return salvarAjustes(S, corpo);
    case 'POST /conciliacao/aceitar': return decidir(S, 'aceitar', corpo);
    case 'POST /conciliacao/reconhecer': return decidir(S, 'reconhecer', corpo);
    case 'POST /conciliacao/casar': return decidir(S, 'casar', corpo);
    case 'POST /conciliacao/desfazer': return decidir(S, 'desfazer', corpo);
    case 'POST /conciliacao/anotar': return anotar(S, corpo);
    case 'POST /conciliacao/golpe':
      if (corpo.pedidoId !== R.pix.pedidos[0].id) throw recusaGravada('pedido de Pix já marcado');
      return R['marcar golpe'];
    case 'POST /conciliacao/golpe/desfazer':
      S.tirados.push(corpo.chave);
      return R['desmarcar golpe'];
    case 'POST /conciliacao/taxas': return salvarTaxa(S, corpo);
    case `POST /conciliacao/meses/${NOVEMBRO}/fechar`:
      if (corpo.versao !== R[S.meses[NOVEMBRO]].versao) throw recusaGravada('mudou');
      if (S.naoFecha) throw recusaGravada('ainda não fecha');
      conferirPin(S, corpo.pin);
      Object.assign(S, { osMeses: 'meses · fechado', meses: { ...S.meses, [NOVEMBRO]: S.aoFechar } });
      return R.fechar;
    case `POST /conciliacao/meses/${NOVEMBRO}/reabrir`:
      conferirPin(S, corpo.pin);
      Object.assign(S, { osMeses: 'meses · reaberto', meses: { ...S.meses, [NOVEMBRO]: 'mês · reaberto' } });
      return R.reabrir;
    case 'GET /banco-repasses': return EXTRATO;
    case 'GET /modulos/meus': return {};
    case 'GET /unidades': return LOJAS.map((l) => ({ ...l, cidade: null, endereco: null }));
    case 'GET /financeiro/formas-pagamento': return FORMAS;
    case 'GET /contadores': return S.contadores;
    case 'PUT /contadores': {
      // Como no servidor: o e-mail que não vem fica nulo, e o contador novo é o primeiro da lista.
      const campos = { nome: corpo.nome, whatsapp: corpo.whatsapp, email: corpo.email ?? null, ativo: true };
      const ja = S.contadores.find((c) => c.id === corpo.id);
      if (ja) return Object.assign(ja, campos);
      S.contadores.unshift({ id: `cc000000-0000-4000-8000-${String(S.contadores.length + 1).padStart(12, '0')}`, ...campos });
      return S.contadores[0];
    }
    case 'PATCH /mister/pin-de-aprovacao':
      S.pin = 'aprovacao';
      return { disponivel: true, criadoEm: AGORA.toISOString(), trocadoEm: AGORA.toISOString() };
    default:
  }
  if (metodo === 'PATCH' && p.startsWith('/banco-repasses/lancamentos/')) {
    // "Isso é o quê?": com a resposta, a linha deixa de ser "Sem venda" e sai do mês.
    S.tirados.push(`fora:${id}`);
    return { id, tipo: corpo.tipo, lembrado: !!corpo.lembrar };
  }
  if (daConciliacao) S.desconhecidos.push(chave);
  return undefined;
}

/** Liga a página ao servidor simulado. `S.pedidos` guarda cada chamada; `S.envios`, os corpos; `S.comLoja`, as que levaram a loja do alto. */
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
    if (req.headers()['x-unidade-id']) S.comLoja.push(chave);
    if (req.method() !== 'GET') S.envios.push({ rota: chave, corpo });
    const espera = S.atrasos[chave];
    if (espera) {
      delete S.atrasos[chave];
      await new Promise((r) => setTimeout(r, espera));
    }
    const i = S.falhas.findIndex((f) => f.rota === chave);
    const falha = i < 0 ? null : S.falhas[i];
    if (falha && !falha.sempre) S.falhas.splice(i, 1);
    try {
      // `aplica`: gravou, e a resposta se perdeu no caminho.
      if (falha?.aplica) rotear(S, req.method(), p, u.searchParams, corpo);
      if (falha?.semRede) return await route.abort('failed');
      if (falha) return await responder(route, falha.corpo ?? { statusCode: falha.status, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }, falha.status);
      if (/^\/conciliacao\/taxas\/[^/]+\/contrato$/.test(p))
        return await route.fulfill({ status: 200, contentType: 'application/pdf', headers: { 'Content-Disposition': DO_CONTRATO, 'Access-Control-Expose-Headers': 'Content-Disposition' }, body: PDF });
      const r = rotear(S, req.method(), p, u.searchParams, corpo);
      return await responder(route, r === undefined ? (req.method() === 'GET' ? [] : {}) : r, req.method() === 'POST' ? 201 : 200);
    } catch (e) {
      if (e instanceof Recusa) return await responder(route, e.corpo, e.status).catch(() => {});
      // A página fechou no meio da resposta: não é falha da tela.
      if (/closed|Target|has been/i.test(String(e?.message))) return undefined;
      throw e;
    }
  });
}
