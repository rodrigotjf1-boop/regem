// O servidor da gorjeta do mês, simulado para o roteiro de tela (`gorjeta.mjs`). As respostas são as que a porta devolveu num banco de teste
// (`gorjeta-respostas.json`, gravado e conferido pela `gorjeta-pg.spec.ts`; gravar de novo: `GRAVAR_RESPOSTAS=1`). Aqui só se escolhe qual delas
// responde cada pedido: nenhuma conta é feita, e o que ninguém gravou fica em `desconhecidos`, e o roteiro reprova. O resto de Prazos e sindicato
// (o PIN, os ajustes, a convenção) e do app é o da `prazos-pessoas-simulada.mjs`, com as mesmas duas lojas no mesmo dia.
// Nada é de verdade: loja, pessoa e valor são de exemplo.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { tokenFalso } from './comum.mjs';
import * as prazos from './prazos-pessoas-simulada.mjs';
import { semPedido } from './pecas-da-tela.mjs';

export const R = JSON.parse(readFileSync(new URL('./gorjeta-respostas.json', import.meta.url), 'utf8'));
export const { AGORA, CENTRO, GERENTE, NORTE, PIN, PIN_BLOQUEADO, PRESIDENTE, SUPERVISAO } = prazos;
export const GARCONETE = tokenFalso({ cat: 'execucao', perfil: 'execucao', nome: 'Elisa Exemplo', uni: CENTRO, perm: { meu_dia: { ver: true } } });

/** A página de uma resposta gravada: a da leitura, a que uma gravação devolveu ou a que veio com a recusa. */
export const paginaDe = (nome) => {
  const r = R[nome];
  return r.corpo ? r.corpo.details.pagina : (r.pagina ?? r);
};
export const MES = paginaDe('mês').mes;
export const EM_CURSO = paginaDe('mês · em curso').mes;
export const SEM_TAXA = paginaDe('mês · sem taxa').mes;
/** Quem ficou sem a saída no ponto, na página em que falta a hora dele. */
export const IGOR = paginaDe('mês · falta o ponto').loja.conferir[0].pessoaId;
/** O único motivo que o banco de teste viu ao reabrir. */
export const MOTIVO = 'Faltou uma conta do dia 20';

// ── o estado ──────────────────────────────────────────────────────────────────────
/** `pagina`, `regra` e `minha`: o nome da resposta gravada que vale agora. As gravações passam a página para a que o serviço devolveu. */
export function servidor(campos = {}) {
  return prazos.servidor({ pagina: campos.nivel === 'gerente' ? 'mês · gerente' : 'mês', regra: 'regra', minha: 'minha', ...campos });
}
export const doGerente = (campos = {}) => servidor({ nivel: 'gerente', ...campos });

const recusa = (nome) => new prazos.Recusa(R[`recusa · ${nome}`]);
const conferirPin = (pin) => {
  if (pin !== PIN) throw recusa('PIN errado');
};

// ── o mês ────────────────────────────────────────────────────────────────────────
const NOS_OUTROS_MESES = { [EM_CURSO]: 'mês · em curso', [SEM_TAXA]: 'mês · sem taxa' };
function aPagina(S, { mes = MES, loja = CENTRO, fora }) {
  if (loja === NORTE) return mes === MES && !fora ? R['mês · Loja Norte'] : undefined;
  if (mes !== MES) return S.nivel === 'presidente' && !fora ? R[NOS_OUTROS_MESES[mes]] : undefined;
  if (fora) return S.pagina === 'mês · falta o ponto' && fora === IGOR ? R['mês · sem um'] : undefined;
  return paginaDe(S.pagina);
}

/** O que o serviço devolveu ao fechar cada mês gravado. */
const AO_FECHAR = {
  mês: 'fechou',
  'mês · conferido': 'fechou',
  'mês · sem um': 'fechou · a planilha não foi',
  'mês · com 20%': 'fechou · sem contador',
  'mês · por igual': 'fechou · por igual',
  'mês · no pacote': 'fechou · no pacote',
};
function fechar(S, { loja, mes, versao, fora, pin }) {
  if (loja !== CENTRO || mes !== MES) return undefined;
  const vista = fora.length ? (isDeepStrictEqual(fora, [IGOR]) ? 'mês · sem um' : '') : S.pagina;
  if (!vista) return undefined;
  const agora = paginaDe(vista).loja;
  if (agora.fechamento) throw recusa('já fechado');
  if (versao !== agora.versao) throw recusa('mês mudou');
  conferirPin(pin);
  return (S.pagina = AO_FECHAR[vista]) && R[S.pagina];
}

/** A gravação que deixa a página como o serviço a devolveu, ou nada, se o banco de teste não passou por ali. */
function passar(S, nome) {
  if (!nome) return undefined;
  S.pagina = nome;
  return R[nome];
}
const DA_FOLHA = { 'mês · perguntou da folha': { false: 'folha · ainda não' }, 'folha · ainda não': { true: 'folha · foi' }, 'mês · mandado de novo': { false: 'folha · corrigida' } };
const AO_MANDAR = { 'folha · foi': ['mandou de novo', 'mês · mandado de novo'], 'fechou · a planilha não foi': ['mandou', 'mês · mandado'] };
function noFechado(S, id, acao, corpo) {
  const { fechamento, envio } = paginaDe(S.pagina).loja;
  if (fechamento?.id !== id) return undefined;
  if (acao === 'folha') return passar(S, DA_FOLHA[S.pagina]?.[corpo.foi]);
  if (acao === 'reabrir') return S.pagina === 'mês · mudou depois' && corpo.motivo === MOTIVO ? passar(S, 'reabriu') : undefined;
  if (acao !== 'mandar' || corpo.versao !== envio.versao || !AO_MANDAR[S.pagina]) return undefined;
  conferirPin(corpo.pin);
  const [resposta, depois] = AO_MANDAR[S.pagina];
  S.pagina = depois;
  return R[resposta];
}
function conferi(S, { loja, mes, versao }) {
  const { conferencia } = paginaDe(S.pagina).loja;
  if (loja !== CENTRO || mes !== MES) return undefined;
  if (versao !== conferencia.versao) throw recusa('as horas mudaram');
  return S.pagina === 'mês · gerente' ? passar(S, 'conferiu') : undefined;
}

// ── a regra ───────────────────────────────────────────────────────────────────────
const regraDe = (nome) => R[nome].regra ?? R[nome];
/** O que a tela manda para a regra ficar como esta resposta diz. */
const corpoDaRegra = ({ forma, origem, retem, funcoes }) => ({ forma, origem, retem, funcoes: funcoes.map(({ id, entra, pontos }) => ({ id, entra, pontos })) });
const AO_CONFIRMAR = { 'regra · primeira vez': ['regra · confirmada', 'mês'], 'regra · com a cláusula': ['regra · com 20%', 'mês · com 20%'] };
/** O corpo que o roteiro espera ver: o mesmo que o banco de teste recebeu. */
export const oQueConfirma = (nome) => ({ loja: CENTRO, versao: regraDe(nome).versao, ...corpoDaRegra(regraDe(AO_CONFIRMAR[nome][0])) });
function confirmar(S, corpo) {
  if (corpo.versao !== regraDe(S.regra).versao) throw recusa('regra mudou');
  if (!AO_CONFIRMAR[S.regra] || !isDeepStrictEqual(semPedido(corpo), oQueConfirma(S.regra))) return undefined;
  const [resposta, depois] = AO_CONFIRMAR[S.regra];
  Object.assign(S, { regra: resposta, pagina: depois });
  return R[resposta];
}

// ── a pergunta à contabilidade ───────────────────────────────────────────────────────────
const oRecado = (S, { assunto, loja, mes }) =>
  loja !== CENTRO ? undefined : assunto === 'regra' ? `recado da regra${S.contador ? ` · ${S.contador}` : ''}` : assunto === 'folha' && mes === MES ? 'recado da folha' : undefined;
function perguntar(S, corpo) {
  const nome = oRecado(S, corpo);
  const recado = R[nome];
  if (!recado || corpo.versao !== recado.versao || corpo.texto !== recado.texto) return undefined;
  conferirPin(corpo.pin);
  S.pagina = corpo.assunto === 'regra' ? 'mês · perguntou da regra' : 'mês · perguntou da folha';
  return R[`${nome} · mandado`];
}

// ── as rotas ───────────────────────────────────────────────────────────────────────
const SO_DO_PRESIDENTE = /^(GET|POST) \/(regra|fechar|planilha|recado|[^/]+\/(mandar|reabrir|folha))$/;
function daGorjeta(S, metodo, p, q, corpo) {
  const rota = `${metodo} ${p}`;
  if (S.nivel !== 'presidente' && SO_DO_PRESIDENTE.test(rota)) prazos.negar(S, rota);
  const [, id, acao] = p.split('/');
  switch (rota) {
    case 'GET /': return aPagina(S, q);
    case 'GET /regra': return q.loja === CENTRO ? regraDe(S.regra) : undefined;
    case 'POST /regra': return confirmar(S, corpo);
    case 'POST /fechar': return fechar(S, corpo);
    case 'POST /conferi': return conferi(S, corpo);
    case 'GET /recado': return R[oRecado(S, q)];
    case 'POST /recado': return perguntar(S, corpo);
    default: return metodo === 'POST' && acao ? noFechado(S, id, acao, corpo) : undefined;
  }
}
/** O ponto da pessoa, que a "Minha gorjeta" acompanha em Meu ponto: nenhuma marcação hoje, e a loja marca no Regem. */
const DO_PONTO = {
  'GET /ponto/dia': [],
  'GET /ponto/situacao': { pontoNaSecullum: false, pontoNaSecullumDesde: null, pontoDoRegemDesligado: false, codigo: null, frase: null, marcacoesNaoGravadas: [], marcacoesNaoGravadasLidas: true },
};
/** O mesmo toque de novo: o fechamento tem a frase própria, que o banco de teste também gravou. */
const deNovo = (r) => (r === R.fechou ? R['fechou · o mesmo toque'] : { ...r, repetido: true });
function rotas(S, metodo, caminho, q, corpo) {
  const responder = (fn) => prazos.gravado(S, { metodo, caminho, q, corpo }, fn, deNovo);
  if (caminho === '/minha-gorjeta') return responder(() => R[S.ligada ? S.minha : 'minha · nada']);
  if (/^\/ponto\//.test(caminho)) return responder(() => DO_PONTO[`${metodo} ${caminho}`]);
  const [, p] = /^\/prazos-pessoas\/gorjeta(\/.*)?$/.exec(caminho) ? [null, caminho.slice('/prazos-pessoas/gorjeta'.length) || '/'] : [];
  if (!p) return prazos.rotear(S, metodo, caminho, q, corpo);
  if (!S.ligada) throw new prazos.Recusa(prazos.R['recusa · desligada']);
  return responder(() => daGorjeta(S, metodo, p, q, corpo));
}

/** O nome que o serviço dá à planilha: a do mês fechado, ou a prévia do que ainda pode mudar. */
export const PLANILHA = 'gorjeta-novembro-2026-loja-centro.xlsx';
function arquivoDe(S, caminho, q) {
  if (caminho !== '/prazos-pessoas/gorjeta/planilha' || q.loja !== CENTRO || q.mes !== MES) return undefined;
  const nome = paginaDe(S.pagina).loja.fechamento ? PLANILHA : `previa-da-${PLANILHA}`;
  return { nome, tipo: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: Buffer.from('PK de exemplo') };
}

export const ligarServidor = (page, S) => prazos.ligarServidor(page, S, { rotas, arquivoDe });
