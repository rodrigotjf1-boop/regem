// Pacote comum do Padrão DMS de integração (docs/padrao-dms-integracao.md).
//
// Fonte única: repositório hub-dms, arquivo pacote/integracao-dms.ts. Cada produto guarda uma CÓPIA deste arquivo
// (ADR-002). Não edite a cópia: mude aqui, rode os testes (`npm test` no hub) e copie de novo. `VERSAO_PACOTE` diz
// qual versão a cópia é.
//
// Sem dependência: só o Node (22 ou mais). Escrito para compilar como CommonJS (NestJS 10) e como ESM (Liame), e para
// rodar direto no Node sem compilar: nada de enum, namespace nem propriedade declarada no construtor.

import { createHash, createHmac, createPublicKey, randomBytes, randomUUID, timingSafeEqual, verify as conferirAssinatura, type JsonWebKey, type KeyObject } from 'node:crypto';
import { isIP } from 'node:net';

export const VERSAO_PACOTE = '0.17.0';

const DIA_MS = 86_400_000;

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 1. Produtos e classes (Padrão §1)
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const PRODUTOS = ['regem', 'regemcast', 'liame', 'farol', 'gogem', 'regemboard', 'orzuni', 'muraljob', 'graph', 'pulso'] as const;
export type Produto = (typeof PRODUTOS)[number];

export function ehProduto(v: unknown): v is Produto {
  return typeof v === 'string' && (PRODUTOS as readonly string[]).includes(v);
}

/** `dms` = produto DMS (lista no código do produto); `parceiro` = software de outra empresa; `proprio` = programa do cliente. */
export type Classe = 'dms' | 'parceiro' | 'proprio';

/**
 * As permissões que valem de fato: as gravadas no banco que o TETO da classe permite. O teto fica no código do
 * produto; permissão gravada que a classe não pode ter não vira permissão (herdado do RegemCast). A ordem é a do teto.
 */
export function permissoesEfetivas<P extends string>(
  classe: Classe,
  gravadas: readonly string[],
  teto: Readonly<Record<Classe, readonly P[]>>,
): P[] {
  const permitidas = teto[classe] ?? [];
  return permitidas.filter((p) => gravadas.includes(p));
}

/** De onde veio um texto que um agente vai ler. */
export type OrigemConteudo = Classe | 'pessoa_da_loja' | 'terceiro';

/**
 * O agente de um produto DMS, ao agir a partir de um TEXTO (Padrão §8): ação de risco tirada de texto de parceiro, do
 * programa do cliente ou de terceiro pede uma pessoa. Não é o portão entre produtos: R2 e R3 pedidos pela porta de
 * integração esperam a aprovação no destino em qualquer caso (`pedeAprovacaoNoDestino`, seção 11).
 */
export function riscoPedeAprovacao(origem: OrigemConteudo): boolean {
  return origem !== 'dms' && origem !== 'pessoa_da_loja';
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 2. Chaves e segredos (Padrão §2.3 e §2.4)
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `ap` = chave do acesso próprio; `lg` = segredo da ligação. */
export type TipoChave = 'ap' | 'lg';

const FORMATO_CHAVE = /^dms_(ap|lg)_([a-z]+)_([A-Za-z0-9_-]{43})_([A-Za-z0-9_-]{6})$/;
const TAMANHO_MAXIMO_CHAVE = 120;

function digitosDeConferencia(corpo: string): string {
  return createHash('sha256').update(corpo, 'utf8').digest('base64url').slice(0, 6);
}

/** SHA-256 (hex) da chave inteira: é só isto que o banco guarda. */
export function resumoChave(chave: string): string {
  return createHash('sha256').update(chave, 'utf8').digest('hex');
}

/** O tipo, o produto e 5 caracteres: o bastante para reconhecer a chave na tela, sem dar a chave. */
export function prefixoVisivel(chave: string): string {
  const m = /^dms_(?:ap|lg)_[a-z]+_/.exec(chave);
  return m ? chave.slice(0, m[0].length + 5) : '';
}

/** Gera uma chave nova. A chave em claro aparece uma vez; guarde só `resumo` e `prefixo`. */
export function gerarChave(tipo: TipoChave, produto: Produto): { chave: string; resumo: string; prefixo: string } {
  if (tipo !== 'ap' && tipo !== 'lg') throw new TypeError(`Tipo de chave desconhecido: ${String(tipo)}`);
  if (!ehProduto(produto)) throw new TypeError(`Produto desconhecido: ${String(produto)}`);
  const corpo = randomBytes(32).toString('base64url');
  const chave = `dms_${tipo}_${produto}_${corpo}_${digitosDeConferencia(corpo)}`;
  return { chave, resumo: resumoChave(chave), prefixo: prefixoVisivel(chave) };
}

/**
 * Lê uma chave SEM ir ao banco: formato, produto conhecido e dígitos de conferência. O que não passa aqui nem é
 * procurado (chave digitada errada, colada pela metade, inventada).
 */
export function lerChave(texto: unknown): { tipo: TipoChave; produto: Produto } | null {
  if (typeof texto !== 'string' || texto.length > TAMANHO_MAXIMO_CHAVE) return null;
  const m = FORMATO_CHAVE.exec(texto);
  if (!m) return null;
  const [, tipo, produto, corpo, conferencia] = m;
  if (!tipo || !corpo || !conferencia || !ehProduto(produto)) return null;
  if (digitosDeConferencia(corpo) !== conferencia) return null;
  return { tipo: tipo as TipoChave, produto };
}

/** Confere a chave apresentada contra o resumo guardado, em tempo constante. */
export function chaveConfere(chave: string, resumoGuardado: string): boolean {
  if (!/^[0-9a-f]{64}$/.test(resumoGuardado)) return false;
  return timingSafeEqual(Buffer.from(resumoChave(chave), 'hex'), Buffer.from(resumoGuardado, 'hex'));
}

/** As regras do acesso próprio aprovadas pelo dono em 14/10/2026 (Padrão §2.4). */
export const POLITICA_CHAVE_PROPRIA = Object.freeze({
  validadeMeses: 12,
  avisoAntesDias: 15,
  sobreposicaoNaTrocaDias: 7,
  suspensaoSemUsoDias: 90,
  maximoAtivasPorEmpresaEProduto: 10,
});

/** Ligação de software de parceiro parada há 90 dias é suspensa (Padrão §3). */
export const POLITICA_LIGACAO = Object.freeze({ suspensaoParadaDias: 90 });

/** Soma meses no calendário (31/01 + 1 mês = 28 ou 29/02), em UTC. */
export function somarMeses(data: Date, meses: number): Date {
  const ano = data.getUTCFullYear();
  const mes = data.getUTCMonth() + meses;
  const ultimoDia = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  const r = new Date(data.getTime());
  r.setUTCFullYear(ano, mes, Math.min(data.getUTCDate(), ultimoDia));
  return r;
}

/** Quando vence uma chave criada agora. */
export function vencimentoPadrao(criadaEm: Date): Date {
  return somarMeses(criadaEm, POLITICA_CHAVE_PROPRIA.validadeMeses);
}

/** Na troca (renovação), a chave antiga passa a vencer daqui a 7 dias, para dar tempo de trocar no programa. */
export function vencimentoDaAntigaNaTroca(agora: Date): Date {
  return new Date(agora.getTime() + POLITICA_CHAVE_PROPRIA.sobreposicaoNaTrocaDias * DIA_MS);
}

export type RegistroChave = {
  criadaEm: Date;
  venceEm: Date | null;
  revogadaEm: Date | null;
  ultimoUsoEm: Date | null;
  /** Reativar uma chave suspensa conta como uso. */
  reativadaEm?: Date | null;
};

export type SituacaoChave = 'valida' | 'revogada' | 'vencida' | 'suspensa';

function maisRecente(...datas: (Date | null | undefined)[]): Date {
  let r = 0;
  for (const d of datas) if (d && d.getTime() > r) r = d.getTime();
  return new Date(r);
}

/**
 * A situação de uma chave (ou de uma ligação de parceiro, com `suspensaoDias` = 90 da `POLITICA_LIGACAO`).
 * `avisarVencimento` = falta 15 dias ou menos para vencer.
 */
export function situacaoChave(
  r: RegistroChave,
  agora: Date,
  suspensaoDias: number = POLITICA_CHAVE_PROPRIA.suspensaoSemUsoDias,
): { situacao: SituacaoChave; avisarVencimento: boolean } {
  const t = agora.getTime();
  if (r.revogadaEm && r.revogadaEm.getTime() <= t) return { situacao: 'revogada', avisarVencimento: false };
  if (r.venceEm && r.venceEm.getTime() <= t) return { situacao: 'vencida', avisarVencimento: false };
  const ultimaAtividade = maisRecente(r.ultimoUsoEm, r.reativadaEm, r.criadaEm);
  if (t - ultimaAtividade.getTime() >= suspensaoDias * DIA_MS) return { situacao: 'suspensa', avisarVencimento: false };
  const avisar = !!r.venceEm && r.venceEm.getTime() - t <= POLITICA_CHAVE_PROPRIA.avisoAntesDias * DIA_MS;
  return { situacao: 'valida', avisarVencimento: avisar };
}

/** Até 10 chaves ativas por empresa em cada produto. */
export function podeCriarChave(ativasNaEmpresaEProduto: number): boolean {
  return ativasNaEmpresaEProduto < POLITICA_CHAVE_PROPRIA.maximoAtivasPorEmpresaEProduto;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 3. Erros RFC 9457 (Padrão §7)
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const BASE_ERROS = 'https://dev.dmstecnologias.com/erros/';
export const TIPO_CONTEUDO_PROBLEMA = 'application/problem+json';

/**
 * Nome do problema → [status padrão, título]. Os 16 primeiros vêm do Regem; os 6 seguintes são novos (o da parada, na
 * 0.3.0); os 9 do fim são os do pedido de ação (0.7.0, seção 11), com a mensagem comum em `problemaDoPedido`.
 */
export const PROBLEMAS = {
  'token-invalido': [401, 'Token inválido'],
  'escopo-insuficiente': [403, 'Escopo insuficiente'],
  'conta-bloqueada': [403, 'Conta bloqueada'],
  'limite-de-chamadas': [429, 'Limite de chamadas'],
  'parametro-invalido': [400, 'Parâmetro inválido'],
  'cursor-invalido': [400, 'Cursor inválido'],
  'nao-encontrado': [404, 'Não encontrado'],
  'codigo-em-uso': [409, 'Código em uso'],
  'chave-em-uso': [409, 'Chave de idempotência em uso'],
  'regra-invalida': [422, 'Regra inválida'],
  'chave-reutilizada': [422, 'Chave de idempotência reutilizada'],
  'cliente-invalido': [401, 'Cliente inválido'],
  'autorizacao-invalida': [400, 'Autorização inválida'],
  'endereco-nao-permitido': [422, 'Endereço não permitido'],
  'aviso-indisponivel': [503, 'Avisos indisponíveis'],
  'erro-interno': [500, 'Erro interno'],
  'ligacao-invalida': [401, 'Ligação inválida'],
  'ligacao-suspensa': [403, 'Ligação suspensa'],
  'chave-vencida': [401, 'Chave vencida'],
  'chave-suspensa': [403, 'Chave suspensa'],
  'fonte-inativa': [409, 'Fonte inativa'],
  'integracao-parada': [503, 'Integração parada'],
  'aprovacao-pendente': [409, 'Aprovação pendente'],
  'aprovacao-recusada': [409, 'Aprovação recusada'],
  'aprovacao-vencida': [409, 'Aprovação vencida'],
  'plano-mudou': [409, 'O plano mudou'],
  'aprovacao-usada': [409, 'Aprovação já usada'],
  'pedido-cancelado': [409, 'Pedido cancelado'],
  'aprovacao-propria': [403, 'Quem pediu não aprova'],
  'segundo-fator-invalido': [403, 'Segundo fator inválido'],
  'teto-de-gasto': [409, 'Teto de gasto'],
} as const satisfies Record<string, readonly [number, string]>;

export type TipoProblema = keyof typeof PROBLEMAS;

export function ehTipoProblema(v: unknown): v is TipoProblema {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(PROBLEMAS, v);
}

/** Erro com o nome do problema do Padrão. O adaptador de cada produto transforma em resposta. */
export class ErroProblema extends Error {
  readonly tipo: TipoProblema;
  readonly status: number;
  readonly detalhe: string;
  readonly retryAfterSeg: number | undefined;

  constructor(tipo: TipoProblema, detalhe: string, opcoes: { status?: number; retryAfterSeg?: number } = {}) {
    super(detalhe);
    this.name = 'ErroProblema';
    this.tipo = tipo;
    this.status = opcoes.status ?? PROBLEMAS[tipo][0];
    this.detalhe = detalhe;
    this.retryAfterSeg = opcoes.retryAfterSeg;
  }
}

export type CorpoProblema = { type: string; title: string; status: number; detail: string; request_id?: string };

/** O corpo `application/problem+json`. `detail` em pt-BR, dizendo como resolver. */
export function corpoProblema(
  tipo: TipoProblema,
  detalhe: string,
  opcoes: { status?: number; requestId?: string | null; base?: string } = {},
): CorpoProblema {
  const corpo: CorpoProblema = {
    type: (opcoes.base ?? BASE_ERROS) + tipo,
    title: PROBLEMAS[tipo][1],
    status: opcoes.status ?? PROBLEMAS[tipo][0],
    detail: detalhe,
  };
  if (opcoes.requestId) corpo.request_id = opcoes.requestId;
  return corpo;
}

/** O problema de uma chave que não está válida. Revogada responde igual a inexistente (Padrão §7). */
export function problemaDaSituacao(situacao: Exclude<SituacaoChave, 'valida'>): ErroProblema {
  if (situacao === 'vencida') return new ErroProblema('chave-vencida', 'A chave venceu. Gere outra na tela de integrações do produto.');
  if (situacao === 'suspensa') {
    return new ErroProblema('chave-suspensa', 'A chave foi suspensa por falta de uso. O dono da conta reativa na tela de integrações.');
  }
  return new ErroProblema('token-invalido', 'Credencial ausente, inválida ou revogada.');
}

/**
 * O cabeçalho `WWW-Authenticate` das respostas 401 e 403. Na porta MCP, `metadadosRecurso` é obrigatório e, no 403,
 * `escopos` leva TODAS as permissões que faltam de uma vez (especificação MCP 2026-07-28).
 */
export function cabecalhoWwwAuthenticate(
  o: { erro?: 'invalid_token' | 'insufficient_scope'; escopos?: readonly string[]; metadadosRecurso?: string } = {},
): string {
  const partes: string[] = [];
  if (o.metadadosRecurso) partes.push(`resource_metadata="${o.metadadosRecurso.replace(/["\\]/g, '')}"`);
  if (o.erro) partes.push(`error="${o.erro}"`);
  if (o.escopos && o.escopos.length) partes.push(`scope="${o.escopos.join(' ').replace(/["\\]/g, '')}"`);
  return partes.length ? `Bearer ${partes.join(', ')}` : 'Bearer';
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 4. Idempotência (Padrão §5 e §6)
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const VALIDADE_IDEMPOTENCIA_HORAS = 24;

/** REST: cabeçalho `Idempotency-Key`, de 1 a 255 caracteres visíveis (ASCII 33 a 126), sem espaço. */
export function chaveIdempotenciaRestValida(v: unknown): v is string {
  return typeof v === 'string' && /^[\x21-\x7E]{1,255}$/.test(v);
}

/** MCP: argumento `chaveIdempotencia`, de 8 a 100 caracteres visíveis (herdado do RegemCast). */
export function chaveIdempotenciaMcpValida(v: unknown): v is string {
  return typeof v === 'string' && /^[\x21-\x7E]{8,100}$/.test(v);
}

/** JSON com as chaves dos objetos em ordem: o mesmo pedido dá sempre o mesmo texto. */
export function jsonCanonico(v: unknown): string {
  if (v === null || typeof v !== 'object') {
    const t = JSON.stringify(v);
    return t === undefined ? 'null' : t;
  }
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : jsonCanonico(x))).join(',')}]`;
  const obj = v as Record<string, unknown>;
  const partes = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${jsonCanonico(obj[k])}`);
  return `{${partes.join(',')}}`;
}

/**
 * A impressão de um pedido: método, caminho e corpo. A mesma chave de idempotência com OUTRA impressão é recusada
 * (`chave-reutilizada`); com a mesma, devolve a resposta guardada inteira (LIC-042).
 */
export function impressaoPedido(metodo: string, caminho: string, corpo: unknown): string {
  return createHash('sha256')
    .update(`${metodo.toUpperCase()}\n${caminho}\n${jsonCanonico(corpo ?? null)}`, 'utf8')
    .digest('hex');
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 5. Limite de chamadas (Padrão §5)
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Janela fixa em memória, por chave (ligação, chave própria ou empresa). Vale por processo: com mais de uma cópia do
 * serviço, cada uma conta a sua, e o produto que precisar de conta única troca por um armazenamento compartilhado.
 */
export class JanelaFixa {
  private readonly limite: number;
  private readonly janelaMs: number;
  private readonly relogio: () => number;
  private readonly contagens = new Map<string, { inicio: number; usadas: number }>();

  constructor(limitePorJanela: number, janelaMs: number = 60_000, relogio: () => number = Date.now) {
    if (!Number.isInteger(limitePorJanela) || limitePorJanela < 1) throw new RangeError('O limite precisa ser um inteiro positivo.');
    this.limite = limitePorJanela;
    this.janelaMs = janelaMs;
    this.relogio = relogio;
  }

  /** Conta uma chamada. `ok:false` → responder 429 com `Retry-After: retryAfterSeg`. */
  contar(chave: string): { ok: boolean; restante: number; retryAfterSeg: number } {
    const agora = this.relogio();
    let c = this.contagens.get(chave);
    if (!c || agora - c.inicio >= this.janelaMs) {
      c = { inicio: agora, usadas: 0 };
      this.contagens.set(chave, c);
      if (this.contagens.size > 10_000) this.limpar(agora);
    }
    const retryAfterSeg = Math.max(1, Math.ceil((c.inicio + this.janelaMs - agora) / 1000));
    if (c.usadas >= this.limite) return { ok: false, restante: 0, retryAfterSeg };
    c.usadas += 1;
    return { ok: true, restante: this.limite - c.usadas, retryAfterSeg };
  }

  private limpar(agora: number): void {
    for (const [k, c] of this.contagens) if (agora - c.inicio >= this.janelaMs) this.contagens.delete(k);
  }
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 6. Cursor opaco (Padrão §5; generalizado de cursor-integracao.ts do Regem)
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type PosicaoCursor = { t: string; i: string } | null;

const INSTANTE_US = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAMANHO_MAXIMO_CURSOR = 1000;

/** O vínculo do cursor com a empresa e a loja (resumo curto: não revela os ids). */
export function vinculoCursor(empresaId: string, lojaId: string | null): string {
  return createHash('sha256').update(`${empresaId}:${lojaId ?? 'empresa'}`, 'utf8').digest('base64url').slice(0, 16);
}

/**
 * Cursor preso à rota e ao vínculo, com a posição (carimbo com microssegundos e id). `extra` guarda valores curtos
 * da carga inicial (como o `desde`). Nada disso é segredo: o filtro de empresa e loja vem SEMPRE da credencial.
 */
export function codificarCursor(
  rota: string,
  vinculo: string,
  posicao: PosicaoCursor,
  extra: Readonly<Record<string, string | null>> = {},
): string {
  const corpo = { k: rota, l: vinculo, t: posicao ? posicao.t : null, i: posicao ? posicao.i : null, x: extra };
  return Buffer.from(JSON.stringify(corpo), 'utf8').toString('base64url');
}

function cursorInvalido(): never {
  throw new ErroProblema('cursor-invalido', 'Cursor inválido para esta rota e esta loja. Recomece sem cursor.');
}

/** Lê o cursor devolvido pelo cliente. Qualquer coisa fora do formato → 400 `cursor-invalido`. */
export function lerCursor(
  texto: unknown,
  rota: string,
  vinculo: string,
): { posicao: PosicaoCursor; extra: Record<string, string | null> } {
  // A regex é ancorada e de uma classe de caracteres só, sem repetição aninhada: tempo linear, sem retrocesso
  // catastrófico; e o tamanho já passou pelo teto (TAMANHO_MAXIMO_CURSOR) antes dela.
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos
  if (typeof texto !== 'string' || !texto || texto.length > TAMANHO_MAXIMO_CURSOR || !/^[A-Za-z0-9_-]+$/.test(texto)) cursorInvalido();
  let corpo: unknown;
  try {
    corpo = JSON.parse(Buffer.from(texto, 'base64url').toString('utf8'));
  } catch {
    cursorInvalido();
  }
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) cursorInvalido();
  const c = corpo as Record<string, unknown>;
  if (c.k !== rota || c.l !== vinculo) cursorInvalido();
  const temT = c.t !== null && c.t !== undefined;
  const temI = c.i !== null && c.i !== undefined;
  if (temT !== temI) cursorInvalido();
  if (temT && (typeof c.t !== 'string' || !INSTANTE_US.test(c.t))) cursorInvalido();
  if (temI && (typeof c.i !== 'string' || !UUID.test(c.i))) cursorInvalido();
  const x = c.x ?? {};
  if (!x || typeof x !== 'object' || Array.isArray(x)) cursorInvalido();
  const extra: Record<string, string | null> = {};
  const entradas = Object.entries(x as Record<string, unknown>);
  if (entradas.length > 5) cursorInvalido();
  for (const [k, v] of entradas) {
    if (!/^[a-z_]{1,20}$/.test(k) || (v !== null && (typeof v !== 'string' || v.length > 100))) cursorInvalido();
    extra[k] = v as string | null;
  }
  const posicao = temT ? { t: c.t as string, i: (c.i as string).toLowerCase() } : null;
  return { posicao, extra };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 7. Avisos — Standard Webhooks (Padrão §9; assinatura herdada de webhook-integracao.ts do Regem)
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const PREFIXO_SEGREDO_AVISO = 'whsec_';

/** Segredo novo de aviso: `whsec_` + 32 bytes em base64. Um por ligação. */
export function gerarSegredoAviso(): string {
  return PREFIXO_SEGREDO_AVISO + randomBytes(32).toString('base64');
}

/** Os bytes do segredo `whsec_<base64>` (24 a 64 bytes), ou `null` se o formato não serve. */
export function chaveDoSegredoAviso(segredo: unknown): Buffer | null {
  if (typeof segredo !== 'string' || !segredo.startsWith(PREFIXO_SEGREDO_AVISO)) return null;
  const b64 = segredo.slice(PREFIXO_SEGREDO_AVISO.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  const chave = Buffer.from(b64, 'base64');
  return chave.length >= 24 && chave.length <= 64 ? chave : null;
}

/** `v1,` + HMAC-SHA256 (base64) de `id.timestamp.corpo`. */
export function assinarAviso(chave: Buffer, id: string, timestampSeg: number, corpo: string): string {
  return `v1,${createHmac('sha256', chave).update(`${id}.${timestampSeg}.${corpo}`, 'utf8').digest('base64')}`;
}

export type CabecalhosAviso = { 'webhook-id': string; 'webhook-timestamp': string; 'webhook-signature': string };

/** Os três cabeçalhos de um aviso. O corpo vai como está (o mesmo texto que foi assinado). */
export function cabecalhosAviso(segredo: string, id: string, corpo: string, agora: Date = new Date()): CabecalhosAviso {
  const chave = chaveDoSegredoAviso(segredo);
  if (!chave) throw new TypeError('Segredo de aviso fora do formato whsec_.');
  const ts = Math.floor(agora.getTime() / 1000);
  return { 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': assinarAviso(chave, id, ts, corpo) };
}

/**
 * Confere um aviso recebido: assinatura certa (aceita várias, separadas por espaço, para a troca de segredo) e
 * horário dentro da tolerância (5 minutos), contra repetição de aviso antigo.
 */
export function conferirAviso(
  segredo: string,
  cabecalhos: Partial<Record<keyof CabecalhosAviso, string | undefined>>,
  corpo: string,
  agora: Date = new Date(),
  toleranciaSeg: number = 300,
): boolean {
  const chave = chaveDoSegredoAviso(segredo);
  const id = cabecalhos['webhook-id'];
  const tsTexto = cabecalhos['webhook-timestamp'];
  const assinaturas = cabecalhos['webhook-signature'];
  if (!chave || !id || !tsTexto || !assinaturas || !/^\d{1,12}$/.test(tsTexto)) return false;
  const ts = Number(tsTexto);
  if (Math.abs(Math.floor(agora.getTime() / 1000) - ts) > toleranciaSeg) return false;
  const esperada = Buffer.from(assinarAviso(chave, id, ts, corpo), 'utf8');
  return assinaturas.split(' ').some((a) => {
    const recebida = Buffer.from(a, 'utf8');
    return recebida.length === esperada.length && timingSafeEqual(recebida, esperada);
  });
}

/**
 * O destino de um aviso está dentro da lista aprovada do aplicativo? Só HTTPS, na porta padrão, sem usuário e senha,
 * sem pergunta (`?`) nem fragmento, mesma origem de uma base da lista e o caminho = o caminho da base + UM trecho
 * (o id da ligação no aplicativo), de até 64 caracteres, e o endereço inteiro até 500 (os tetos do Regem, que guarda o
 * endereço numa coluna de 500; 0.9.0). Comparado com `new URL()`, nunca pelo começo do texto (LIC-119).
 */
export function destinoAvisoPermitido(endereco: unknown, bases: readonly string[]): boolean {
  if (typeof endereco !== 'string' || endereco.length > TETO_DO_ENDERECO_DE_AVISO) return false;
  let u: URL;
  try {
    u = new URL(endereco);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.port !== '' || u.username || u.password || u.search || u.hash) return false;
  for (const textoBase of bases) {
    let b: URL;
    try {
      b = new URL(textoBase);
    } catch {
      continue;
    }
    if (b.protocol !== 'https:' || b.origin !== u.origin) continue;
    const caminhoBase = b.pathname.endsWith('/') ? b.pathname : b.pathname + '/';
    if (!u.pathname.startsWith(caminhoBase)) continue;
    const resto = u.pathname.slice(caminhoBase.length);
    if (/^[A-Za-z0-9_-]{1,64}$/.test(resto)) return true;
  }
  return false;
}

/** O endereço inteiro do aviso, no máximo (o do Regem). */
export const TETO_DO_ENDERECO_DE_AVISO = 500;

/**
 * A base de aviso que se aprova para um aplicativo de parceiro (F4-11, 24/10/2026): https na porta padrão, um nome (não
 * um IP), sem usuário e senha, sem pergunta nem fragmento, com o caminho terminado em barra (o aviso vai para a base +
 * UM trecho), até 300 caracteres. Nulo = serve. `producao`: recusa também `localhost`.
 */
export function problemaDaBaseDeAviso(base: unknown, o: { producao: boolean }): string | null {
  if (typeof base !== 'string' || !base.length || base.length > 300) return 'precisa ser um endereço de até 300 caracteres';
  let u: URL;
  try {
    u = new URL(base);
  } catch {
    return 'não é um endereço';
  }
  if (u.protocol !== 'https:') return 'precisa ser https';
  if (u.port !== '') return 'precisa usar a porta padrão do https (443)';
  if (u.username || u.password) return 'não pode ter usuário e senha';
  if (u.search || u.hash) return 'não pode ter ? nem #';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return 'precisa ser um nome, não um IP';
  if (o.producao && (host === 'localhost' || host.endsWith('.localhost'))) return 'não pode ser localhost';
  if (!u.pathname.endsWith('/')) return 'o caminho termina em barra (o aviso vai para a base + o id da ligação)';
  return null;
}

function ipv4ParaNumero(ip: string): number {
  return ip.split('.').reduce((acc, p) => acc * 256 + Number(p), 0);
}

const FAIXAS_IPV4_INTERNAS: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];

function ipv4Interno(ip: string): boolean {
  const n = ipv4ParaNumero(ip);
  return FAIXAS_IPV4_INTERNAS.some(([base, bits]) => {
    const mascara = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return ((n & mascara) >>> 0) === ((ipv4ParaNumero(base) & mascara) >>> 0);
  });
}

type GruposIpv6 = [number, number, number, number, number, number, number, number];

/** Os 8 grupos de 16 bits de um IPv6 (aceita `::` e o final em IPv4, como `::ffff:10.0.0.1`). */
function gruposIpv6(ip: string): GruposIpv6 | null {
  let texto = ip.toLowerCase().split('%')[0] ?? '';
  let finalV4: [number, number] | null = null;
  const ultimoDoisPontos = texto.lastIndexOf(':');
  const cauda = texto.slice(ultimoDoisPontos + 1);
  if (cauda.includes('.')) {
    if (isIP(cauda) !== 4) return null;
    const n = ipv4ParaNumero(cauda);
    finalV4 = [(n >>> 16) & 0xffff, n & 0xffff];
    texto = texto.slice(0, ultimoDoisPontos + 1) + '0:0';
  }
  const [esq, dir, ...demais] = texto.split('::');
  if (demais.length) return null;
  const a = esq ? esq.split(':') : [];
  const b = dir !== undefined ? (dir ? dir.split(':') : []) : null;
  if (b !== null && a.length + b.length > 7) return null; // com `::`, ao menos um grupo é zero
  const total = b === null ? a : [...a, ...Array(8 - a.length - b.length).fill('0'), ...b];
  if (total.length !== 8) return null;
  const grupos = total.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN)) as GruposIpv6;
  if (grupos.some((g) => Number.isNaN(g))) return null;
  if (finalV4) {
    grupos[6] = finalV4[0];
    grupos[7] = finalV4[1];
  }
  return grupos;
}

/**
 * O endereço IP é interno, reservado ou de rede local? Quem envia o aviso resolve o nome do destino, recusa se
 * QUALQUER endereço resolvido for interno e conecta no endereço que conferiu (Padrão §9). Texto que não é IP → true.
 */
export function enderecoInterno(ip: string): boolean {
  const versao = isIP(ip.split('%')[0] ?? '');
  if (versao === 4) return ipv4Interno(ip);
  if (versao !== 6) return true;
  const g = gruposIpv6(ip);
  if (!g) return true;
  const zerosAte = (n: number) => g.slice(0, n).every((x) => x === 0);
  if (zerosAte(8)) return true; // ::
  if (zerosAte(7) && g[7] === 1) return true; // ::1
  const v4Embutido = () => `${g[6] >>> 8}.${g[6] & 0xff}.${g[7] >>> 8}.${g[7] & 0xff}`;
  if (zerosAte(5) && g[5] === 0xffff) return ipv4Interno(v4Embutido()); // ::ffff:a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return ipv4Interno(v4Embutido()); // 64:ff9b::/96
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // 2001:db8::/32
  if (g[0] === 0x0100 && g.slice(1, 4).every((x) => x === 0)) return true; // 100::/64
  return false;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 8. O token do DMS ID, a ligação e o cliente pronto (Padrão §2.1; decisões F2-1 e F2-4 de 15/10/2026)
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
//
// O token do DMS ID diz QUAL APLICATIVO chama; o segredo da ligação (`DMS-Ligacao: dms_lg_…`) diz qual conta autorizou.
// O produto confere os dois e que a ligação é daquele aplicativo: vazar um só não abre nada. O token é conferido NO
// produto, com as chaves públicas do DMS ID guardadas — o produto não chama o DMS ID a cada pedido.
//
// Forma conferida no Logto 1.44 (15/10/2026): assinatura ES384 (chave EC P-384), cabeçalho `typ: at+jwt` com `kid`;
// campos `iss` (`<endereço>/oidc`), `aud` (texto: o produto), `sub` = `client_id`, `scope` (separado por espaço),
// `exp`, `iat`, `jti`. O Logto emite token para QUALQUER destino, mesmo sem permissão lá (`scope` vazio): por isso o
// produto exige a permissão, nunca só o destino (prova, P1).

/** O cabeçalho do segredo da ligação, na REST e na MCP entre produtos DMS. Nome de cabeçalho é só ASCII: sem cedilha. */
export const CABECALHO_LIGACAO = 'DMS-Ligacao';

/**
 * Assinaturas aceitas: as duas que o Logto usa — ES384 (a chave EC P-384 de fábrica) e RS256 (se a chave for trocada
 * para RSA). `none`, as de segredo (HS*) e qualquer outra, nunca.
 */
const ASSINATURAS = {
  ES384: { hash: 'sha384', tipo: 'ec' },
  RS256: { hash: 'sha256', tipo: 'rsa' },
} as const;
type Assinatura = keyof typeof ASSINATURAS;

/** Lê um pedaço base64url de JSON. Nulo = não é JSON de objeto. */
function jsonDoPedaco(pedaco: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(Buffer.from(pedaco, 'base64url').toString('utf8'));
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export type OpcoesChavesDmsId = {
  /** O endereço das chaves públicas do DMS ID (`<emissor>/jwks`). */
  jwks: string;
  buscar?: typeof fetch;
  /** Depois disso, as chaves guardadas são buscadas de novo (padrão: 10 minutos). */
  validadeMs?: number;
  /** Intervalo mínimo entre duas buscas, para um `kid` inventado não virar enxurrada no DMS ID (padrão: 30 s). */
  intervaloMinimoMs?: number;
  tempoLimiteMs?: number;
  relogio?: () => number;
};

/**
 * As chaves públicas do DMS ID, guardadas. Busca de novo quando ficam velhas ou quando chega um `kid` que não conhece
 * (a troca de chave). Se o DMS ID não responde, segue com as que tem: o token já emitido continua conferível. A chave
 * que saiu do DMS ID sai daqui na busca seguinte que der certo.
 */
export class ChavesDmsId {
  private readonly jwks: string;
  private readonly buscar: typeof fetch;
  private readonly validadeMs: number;
  private readonly intervaloMinimoMs: number;
  private readonly tempoLimiteMs: number;
  private readonly relogio: () => number;
  private chaves = new Map<string, KeyObject>();
  private buscadoEm = Number.NEGATIVE_INFINITY;
  private tentadoEm = Number.NEGATIVE_INFINITY;
  private emCurso: Promise<void> | null = null;

  constructor(o: OpcoesChavesDmsId) {
    this.jwks = o.jwks;
    this.buscar = o.buscar ?? fetch;
    this.validadeMs = o.validadeMs ?? 600_000;
    this.intervaloMinimoMs = o.intervaloMinimoMs ?? 30_000;
    this.tempoLimiteMs = o.tempoLimiteMs ?? 3_000;
    this.relogio = o.relogio ?? Date.now;
  }

  /** A chave de um `kid`, ou nulo se o DMS ID não a publica (nem publicou da última vez que respondeu). */
  async chave(kid: string): Promise<KeyObject | null> {
    // Uma busca em andamento (a primeira, na subida, ou a de um kid novo): espera por ela antes de decidir.
    if (this.emCurso) await this.emCurso;
    const agora = this.relogio();
    const velha = agora - this.buscadoEm >= this.validadeMs;
    if (this.chaves.has(kid) && !velha) return this.chaves.get(kid) ?? null;
    if (agora - this.tentadoEm >= this.intervaloMinimoMs) await this.atualizar();
    return this.chaves.get(kid) ?? null;
  }

  private atualizar(): Promise<void> {
    this.tentadoEm = this.relogio();
    this.emCurso = this.buscarChaves().finally(() => {
      this.emCurso = null;
    });
    return this.emCurso;
  }

  private async buscarChaves(): Promise<void> {
    try {
      const r = await this.buscar(this.jwks, { signal: AbortSignal.timeout(this.tempoLimiteMs) });
      if (!r.ok) return;
      const corpo = (await r.json()) as { keys?: unknown };
      if (!Array.isArray(corpo.keys)) return;
      const novas = new Map<string, KeyObject>();
      for (const k of corpo.keys as Array<Record<string, unknown>>) {
        if (typeof k.kid !== 'string' || (k.use !== undefined && k.use !== 'sig')) continue;
        // chave simétrica (`oct`) ou quebrada não se lê como pública e fica de fora; a de outro tipo (Ed25519) é lida, mas
        // a conferência do token exige o tipo da assinatura (`asymmetricKeyType`)
        try {
          novas.set(k.kid, createPublicKey({ key: k as JsonWebKey, format: 'jwk' }));
        } catch {
          // chave que não se lê fica de fora; as outras valem
        }
      }
      if (novas.size === 0) return;
      this.chaves = novas;
      this.buscadoEm = this.relogio();
    } catch {
      // DMS ID fora do ar ou lento: seguem as chaves guardadas
    }
  }
}

/** O token que não vale. A resposta é a mesma para todo motivo (Padrão §7); o `motivo` é só para o registro local. */
export class ErroTokenDmsId extends ErroProblema {
  readonly motivo: string;

  constructor(motivo: string) {
    super('token-invalido', 'Token do DMS ID ausente, inválido ou vencido. Peça outro ao DMS ID.');
    this.name = 'ErroTokenDmsId';
    this.motivo = motivo;
  }
}

/** Falta permissão no token. `faltando` traz TODAS de uma vez, para o `WWW-Authenticate` da porta MCP. */
export class ErroPermissaoFaltando extends ErroProblema {
  readonly faltando: string[];

  constructor(faltando: readonly string[]) {
    super('escopo-insuficiente', `Falta a permissão: ${faltando.join(', ')}.`);
    this.name = 'ErroPermissaoFaltando';
    this.faltando = [...faltando];
  }
}

export type TokenDmsId = {
  /** O aplicativo que chama (`client_id`). */
  aplicativo: string;
  permissoes: string[];
  expiraEm: Date;
};

export type OpcoesTokenDmsId = {
  chaves: ChavesDmsId;
  /** O `iss` esperado: o endereço do DMS ID com `/oidc` (ex.: `https://id.dmstecnologias.com/oidc`). */
  emissor: string;
  /** O `aud` esperado: o identificador do produto que confere (o recurso cadastrado no DMS ID). */
  destino: string;
  /** As permissões que a chamada exige. Falta uma: 403 com todas as que faltam. */
  exigidas?: readonly string[];
  agora?: Date;
  /** Folga para relógios desencontrados (padrão: 30 s). */
  folgaSeg?: number;
};

/**
 * Confere o token do DMS ID: a forma, a assinatura (com a chave do `kid`), o emissor, o destino, a validade e as
 * permissões exigidas. Token que não vale → `ErroTokenDmsId` (401); falta permissão → `ErroPermissaoFaltando` (403).
 * Não confere a ligação: isso é do produto, com o segredo da ligação (`lerChave`, `resumoChave`) e
 * `permissoesDaChamada`.
 */
export async function conferirTokenDmsId(token: unknown, o: OpcoesTokenDmsId): Promise<TokenDmsId> {
  if (typeof token !== 'string' || token.length === 0 || token.length > 8192) throw new ErroTokenDmsId('ausente ou grande demais');
  const partes = token.split('.');
  if (partes.length !== 3) throw new ErroTokenDmsId('não é JWS compacto');
  const [cabecaTexto, corpoTexto, assinaturaTexto] = partes as [string, string, string];
  const cabeca = jsonDoPedaco(cabecaTexto);
  const corpo = jsonDoPedaco(corpoTexto);
  if (!cabeca || !corpo) throw new ErroTokenDmsId('cabeçalho ou corpo ilegível');
  if (typeof cabeca.alg !== 'string' || !Object.prototype.hasOwnProperty.call(ASSINATURAS, cabeca.alg)) throw new ErroTokenDmsId('assinatura não aceita');
  if (typeof cabeca.typ !== 'string' || cabeca.typ.toLowerCase() !== 'at+jwt') throw new ErroTokenDmsId('não é token de acesso');
  if (typeof cabeca.kid !== 'string' || cabeca.kid.length === 0) throw new ErroTokenDmsId('sem kid');

  const assinatura = ASSINATURAS[cabeca.alg as Assinatura];
  const chave = await o.chaves.chave(cabeca.kid);
  if (!chave) throw new ErroTokenDmsId('kid desconhecido');
  if (chave.asymmetricKeyType !== assinatura.tipo) throw new ErroTokenDmsId('chave de outro tipo');
  const dados = Buffer.from(`${cabecaTexto}.${corpoTexto}`, 'ascii');
  const valida = conferirAssinatura(
    assinatura.hash,
    dados,
    assinatura.tipo === 'ec' ? { key: chave, dsaEncoding: 'ieee-p1363' } : chave,
    Buffer.from(assinaturaTexto, 'base64url'),
  );
  if (!valida) throw new ErroTokenDmsId('assinatura não confere');

  const agoraSeg = Math.floor((o.agora ?? new Date()).getTime() / 1000);
  const folga = o.folgaSeg ?? 30;
  if (corpo.iss !== o.emissor) throw new ErroTokenDmsId('outro emissor');
  const destinos = Array.isArray(corpo.aud) ? corpo.aud : [corpo.aud];
  if (!destinos.includes(o.destino)) throw new ErroTokenDmsId('outro destino');
  if (typeof corpo.exp !== 'number' || corpo.exp <= agoraSeg - folga) throw new ErroTokenDmsId('vencido');
  if (typeof corpo.nbf === 'number' && corpo.nbf > agoraSeg + folga) throw new ErroTokenDmsId('ainda não vale');
  if (typeof corpo.iat === 'number' && corpo.iat > agoraSeg + folga) throw new ErroTokenDmsId('emitido no futuro');
  const aplicativo = typeof corpo.client_id === 'string' ? corpo.client_id : typeof corpo.sub === 'string' ? corpo.sub : null;
  if (!aplicativo) throw new ErroTokenDmsId('sem aplicativo');

  const permissoes = typeof corpo.scope === 'string' ? corpo.scope.split(' ').filter((p) => p.length > 0) : [];
  const faltando = (o.exigidas ?? []).filter((p) => !permissoes.includes(p));
  if (faltando.length > 0) throw new ErroPermissaoFaltando(faltando);
  return { aplicativo, permissoes, expiraEm: new Date(corpo.exp * 1000) };
}

/**
 * As permissões que valem numa chamada: as do token E as que a conta autorizou na ligação. Vale a menor das duas — o
 * DMS ID diz o que o aplicativo pode no produto; a ligação diz o que aquela conta deixou.
 */
export function permissoesDaChamada(doToken: readonly string[], daLigacao: readonly string[]): string[] {
  return doToken.filter((p) => daLigacao.includes(p));
}

/** O DMS ID recusou ou não respondeu o pedido de token. A mensagem nunca leva o segredo do aplicativo. */
export class ErroDmsId extends Error {
  readonly status: number;
  readonly codigo: string;

  constructor(status: number, codigo: string) {
    super(`O DMS ID não deu o token (${status}${codigo ? ` ${codigo}` : ''}).`);
    this.name = 'ErroDmsId';
    this.status = status;
    this.codigo = codigo;
  }
}

export type OpcoesClienteDmsId = {
  /** O endereço do DMS ID com `/oidc` (o mesmo `iss` dos tokens). O pedido vai a `<emissor>/token`. */
  emissor: string;
  /** O `client_id` do aplicativo no DMS ID. */
  aplicativo: string;
  /** O segredo do aplicativo. Fica na configuração do servidor, nunca em registro. */
  segredo: string;
  buscar?: typeof fetch;
  /** Renova este tanto antes de vencer (padrão: 60 s). */
  margemSeg?: number;
  tempoLimiteMs?: number;
  relogio?: () => number;
};

/**
 * O cliente pronto: pede o token do DMS ID para um produto, guarda até perto de vencer e renova sozinho. Pedidos ao
 * mesmo tempo para o mesmo destino viram UM pedido ao DMS ID. Recebeu 401 do produto? `esquecer` e pedir de novo, uma
 * vez.
 */
export class ClienteDmsId {
  private readonly emissor: string;
  private readonly aplicativo: string;
  private readonly segredo: string;
  private readonly buscar: typeof fetch;
  private readonly margemMs: number;
  private readonly tempoLimiteMs: number;
  private readonly relogio: () => number;
  private readonly guardados = new Map<string, { token: string; venceEm: number }>();
  private readonly emCurso = new Map<string, Promise<string>>();

  constructor(o: OpcoesClienteDmsId) {
    this.emissor = o.emissor.replace(/\/+$/, '');
    this.aplicativo = o.aplicativo;
    this.segredo = o.segredo;
    this.buscar = o.buscar ?? fetch;
    this.margemMs = (o.margemSeg ?? 60) * 1000;
    this.tempoLimiteMs = o.tempoLimiteMs ?? 5_000;
    this.relogio = o.relogio ?? Date.now;
  }

  private static chave(destino: string, permissoes: readonly string[]): string {
    return `${destino} ${[...permissoes].sort().join(' ')}`;
  }

  /** O token para chamar `destino` com estas permissões. */
  async token(destino: string, permissoes: readonly string[]): Promise<string> {
    const chave = ClienteDmsId.chave(destino, permissoes);
    const guardado = this.guardados.get(chave);
    if (guardado && guardado.venceEm - this.margemMs > this.relogio()) return guardado.token;
    const andando = this.emCurso.get(chave);
    if (andando) return andando;
    const pedido = this.pedir(destino, permissoes, chave).finally(() => this.emCurso.delete(chave));
    this.emCurso.set(chave, pedido);
    return pedido;
  }

  /** Joga fora o token guardado (o produto respondeu 401: o próximo `token` pede outro). */
  esquecer(destino: string, permissoes: readonly string[]): void {
    this.guardados.delete(ClienteDmsId.chave(destino, permissoes));
  }

  private async pedir(destino: string, permissoes: readonly string[], chave: string): Promise<string> {
    // RFC 6749 §2.3.1: o id e o segredo vão codificados antes do Basic.
    const credencial = Buffer.from(`${encodeURIComponent(this.aplicativo)}:${encodeURIComponent(this.segredo)}`).toString('base64');
    let r: Response;
    try {
      r = await this.buscar(`${this.emissor}/token`, {
        method: 'POST',
        headers: { authorization: `Basic ${credencial}`, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'client_credentials', resource: destino, scope: [...permissoes].join(' ') }).toString(),
        signal: AbortSignal.timeout(this.tempoLimiteMs),
      });
    } catch {
      throw new ErroDmsId(0, 'sem_resposta');
    }
    const corpo = (await r.json().catch(() => ({}))) as { access_token?: unknown; expires_in?: unknown; error?: unknown };
    if (!r.ok || typeof corpo.access_token !== 'string') throw new ErroDmsId(r.status, typeof corpo.error === 'string' ? corpo.error.slice(0, 60) : '');
    const segundos = typeof corpo.expires_in === 'number' && corpo.expires_in > 0 ? corpo.expires_in : 300;
    this.guardados.set(chave, { token: corpo.access_token, venceEm: this.relogio() + segundos * 1000 });
    return corpo.access_token;
  }
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 8b. O cliente pronto de uma porta do Padrão: o token, a ligação, repetir com recuo e ler por cursor (Padrão §14;
//     F4, parte J, 22/10/2026)
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Repetir sem risco: o que só lê, `PUT` e `DELETE` (idempotentes no HTTP) e qualquer escrita com `Idempotency-Key` (Padrão §6). */
export function podeRepetir(metodo: string, comChaveDeIdempotencia: boolean): boolean {
  return comChaveDeIdempotencia || ['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'].includes(metodo.toUpperCase());
}

/** O que se repete: sem resposta (0), o limite (429) e o produto ou o caminho fora (502, 503, 504). O 401 é outro caso. */
export function respostaParaRepetir(status: number): boolean {
  return status === 0 || status === 429 || status === 502 || status === 503 || status === 504;
}

export type RecuoDaRepeticao = { baseMs: number; tetoMs: number };

/**
 * Quanto esperar antes da repetição `n` (1 = a primeira): o `Retry-After` quando vem (em segundos ou como data, até o
 * teto); senão, o recuo exponencial com a metade sorteada, para muitos clientes não voltarem juntos.
 */
export function esperaDaRepeticao(n: number, retryAfter: string | null, recuo: RecuoDaRepeticao, sorteio: number, agoraMs: number): number {
  const pedido = (retryAfter ?? '').trim();
  if (/^\d{1,9}$/.test(pedido)) return Math.min(Number(pedido) * 1000, recuo.tetoMs);
  if (pedido !== '') {
    const data = Date.parse(pedido);
    if (Number.isFinite(data)) return Math.min(Math.max(0, data - agoraMs), recuo.tetoMs);
  }
  const exponencial = Math.min(recuo.baseMs * 2 ** Math.max(0, n - 1), recuo.tetoMs);
  const s = Math.min(Math.max(sorteio, 0), 1);
  return Math.round(exponencial / 2 + s * (exponencial / 2));
}

/** O nome do problema numa resposta `problem+json` do Padrão (o fim do `type`), ou vazio. */
export function problemaDaResposta(corpo: unknown): string {
  if (!corpo || typeof corpo !== 'object') return '';
  const tipo = (corpo as { type?: unknown }).type;
  if (typeof tipo !== 'string') return '';
  const nome = tipo.slice(tipo.lastIndexOf('/') + 1);
  return /^[a-z][a-z0-9-]{1,63}$/.test(nome) ? nome : '';
}

/** A porta não respondeu, ou a leitura por cursor recebeu algo fora de 2xx: o status e o nome do problema. Nunca a credencial. */
export class ErroPorta extends Error {
  readonly status: number;
  readonly problema: string;

  constructor(status: number, problema: string) {
    super(`A porta respondeu ${status || 'nada'}${problema ? ` (${problema})` : ''}.`);
    this.name = 'ErroPorta';
    this.status = status;
    this.problema = problema;
  }
}

export type OpcoesClienteIntegracao = {
  /** O endereço da porta, até a versão (`https://api.dmsregem.com/api/v1`). */
  base: string;
  /** O destino do token: o identificador do recurso do produto no DMS ID. */
  recurso: string;
  /** As permissões que o token pede (o produto ainda confere a da ligação: vale a menor das duas). */
  permissoes: readonly string[];
  dmsId: ClienteDmsId;
  /** O segredo da ligação da loja, no cabeçalho `DMS-Ligacao`. Sem ele, a chamada vai só com o token. */
  ligacao?: string;
  buscar?: typeof fetch;
  /** Quantas tentativas ao todo, a primeira inclusive (padrão 4). */
  tentativas?: number;
  recuo?: Partial<RecuoDaRepeticao>;
  tempoLimiteMs?: number;
  esperar?: (ms: number) => Promise<void>;
  sorteio?: () => number;
  relogio?: () => number;
};

export type PedidoPorta = {
  corpo?: unknown;
  /** A chave de idempotência (obrigatória em toda escrita, Padrão §6). Com ela, a escrita também se repete. */
  idempotencia?: string;
  consulta?: Readonly<Record<string, string | number | undefined>>;
  /** Quem pediu de verdade e o rastro (seção 12): vão nos cabeçalhos `DMS-Ator` e `traceparent`. */
  quemPediu?: QuemPediu;
};

export type RespostaPorta = {
  status: number;
  corpo: unknown;
  /** O nome do problema do Padrão, quando a resposta é `problem+json`. */
  problema: string;
  retryAfter: string | null;
  /** Quantas tentativas a chamada levou (o pedido de outro token depois de um 401 não conta). */
  tentativas: number;
};

const RECUO_PADRAO: RecuoDaRepeticao = { baseMs: 500, tetoMs: 30_000 };

async function corpoDaResposta(r: Response): Promise<unknown> {
  const texto = await r.text().catch(() => '');
  if (texto === '') return null;
  try {
    return JSON.parse(texto) as unknown;
  } catch {
    return texto.slice(0, 2_000);
  }
}

/**
 * O cliente pronto de uma porta do Padrão (§14). Cada chamada leva o token do DMS ID e o segredo da ligação. O limite
 * (429) e o produto fora (502, 503, inclusive `integracao-parada`, 504 e sem resposta) repetem com recuo, só no que
 * pode repetir. O 401 pede outro token uma vez, menos `ligacao-invalida`: a ligação foi revogada, outro token não
 * ajuda, e quem chama decide (só ela desconecta a loja). `lerPorCursor` percorre uma lista (`itens` e
 * `proximo_cursor`). Não segue redirecionamento: o token não vai a outro lugar.
 */
export class ClienteIntegracao {
  private readonly base: string;
  private readonly recurso: string;
  private readonly permissoes: readonly string[];
  private readonly dmsId: ClienteDmsId;
  private readonly ligacao: string | undefined;
  private readonly buscar: typeof fetch;
  private readonly tentativas: number;
  private readonly recuo: RecuoDaRepeticao;
  private readonly tempoLimiteMs: number;
  private readonly esperar: (ms: number) => Promise<void>;
  private readonly sorteio: () => number;
  private readonly relogio: () => number;

  constructor(o: OpcoesClienteIntegracao) {
    this.base = o.base.replace(/\/+$/, '');
    this.recurso = o.recurso;
    this.permissoes = [...o.permissoes];
    this.dmsId = o.dmsId;
    this.ligacao = o.ligacao;
    this.buscar = o.buscar ?? fetch;
    this.tentativas = Math.max(1, Math.floor(o.tentativas ?? 4));
    this.recuo = { ...RECUO_PADRAO, ...o.recuo };
    this.tempoLimiteMs = o.tempoLimiteMs ?? 15_000;
    this.esperar = o.esperar ?? ((ms) => new Promise((resolver) => setTimeout(resolver, ms)));
    this.sorteio = o.sorteio ?? Math.random;
    this.relogio = o.relogio ?? Date.now;
  }

  /** Uma chamada à porta. Devolve a resposta final (qualquer status); só a falta de resposta, esgotadas as tentativas, vira `ErroPorta`. */
  async pedir(metodo: string, caminho: string, p: PedidoPorta = {}): Promise<RespostaPorta> {
    const url = new URL(this.base + (caminho.startsWith('/') ? caminho : `/${caminho}`));
    for (const [nome, valor] of Object.entries(p.consulta ?? {})) if (valor !== undefined) url.searchParams.set(nome, String(valor));
    const verbo = metodo.toUpperCase();
    const repete = podeRepetir(verbo, typeof p.idempotencia === 'string' && p.idempotencia !== '');
    let renovou = false;
    let tentativa = 0;
    for (;;) {
      tentativa += 1;
      const token = await this.dmsId.token(this.recurso, this.permissoes);
      const cabecalhos: Record<string, string> = { ...cabecalhosDeQuemPediu(p.quemPediu ?? {}), authorization: `Bearer ${token}`, accept: 'application/json' };
      if (this.ligacao) cabecalhos[CABECALHO_LIGACAO] = this.ligacao;
      if (p.idempotencia) cabecalhos['idempotency-key'] = p.idempotencia;
      if (p.corpo !== undefined) cabecalhos['content-type'] = 'application/json';
      let r: Response | null = null;
      try {
        r = await this.buscar(url, {
          method: verbo,
          headers: cabecalhos,
          body: p.corpo === undefined ? undefined : JSON.stringify(p.corpo),
          redirect: 'error',
          signal: AbortSignal.timeout(this.tempoLimiteMs),
        });
      } catch {
        r = null;
      }
      const status = r ? r.status : 0;
      const corpo = r ? await corpoDaResposta(r) : null;
      const problema = problemaDaResposta(corpo);
      const retryAfter = r ? r.headers.get('retry-after') : null;
      if (status === 401 && !renovou && problema !== 'ligacao-invalida') {
        renovou = true;
        tentativa -= 1;
        this.dmsId.esquecer(this.recurso, this.permissoes);
        continue;
      }
      if (repete && respostaParaRepetir(status) && tentativa < this.tentativas) {
        await this.esperar(esperaDaRepeticao(tentativa, retryAfter, this.recuo, this.sorteio(), this.relogio()));
        continue;
      }
      if (!r) throw new ErroPorta(0, 'sem-resposta');
      return { status, corpo, problema, retryAfter, tentativas: tentativa };
    }
  }

  /**
   * Percorre uma lista do Padrão: pede a primeira página, depois cada `proximo_cursor`, até ele vir vazio. Status fora
   * de 2xx, resposta sem `itens` ou o mesmo cursor de novo viram `ErroPorta` (nunca uma lista cortada calada).
   */
  async *lerPorCursor<T = unknown>(caminho: string, o: { consulta?: Readonly<Record<string, string | number | undefined>>; limite?: number; maxPaginas?: number } = {}): AsyncGenerator<T, void, undefined> {
    const vistos = new Set<string>();
    let cursor: string | undefined;
    for (let pagina = 1; pagina <= (o.maxPaginas ?? 10_000); pagina += 1) {
      const consulta = { ...o.consulta, ...(o.limite === undefined ? {} : { limite: o.limite }), ...(cursor === undefined ? {} : { cursor }) };
      const r = await this.pedir('GET', caminho, { consulta });
      if (r.status < 200 || r.status >= 300) throw new ErroPorta(r.status, r.problema);
      const corpo = r.corpo as { itens?: unknown; proximo_cursor?: unknown } | null;
      if (!corpo || typeof corpo !== 'object' || !Array.isArray(corpo.itens)) throw new ErroPorta(r.status, 'resposta-sem-itens');
      for (const item of corpo.itens as unknown[]) yield item as T;
      const proximo = corpo.proximo_cursor;
      if (typeof proximo !== 'string' || proximo === '') return;
      if (vistos.has(proximo)) throw new ErroPorta(r.status, 'cursor-repetido');
      vistos.add(proximo);
      cursor = proximo;
    }
    throw new ErroPorta(200, 'paginas-demais');
  }
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 8c. O cliente pronto de uma porta MCP do Padrão: a ferramenta, o token, a ligação e cada erro no seu tipo (Padrão §6
//     e §14; 0.10.0, 05/11/2026 — primeiro uso: o Regem chamando a porta do Orzuni)
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A geração da especificação MCP do Padrão (§6): sem estado, cada chamada é um POST com um pedido JSON-RPC. */
export const VERSAO_MCP = '2026-07-28';

/**
 * Monta a `chaveIdempotencia` de uma ferramenta que grava (8 a 100 caracteres, Padrão §6). Sem partes: uma chave nova
 * — guarde-a e use a MESMA ao repetir a operação. Com partes: a mesma operação de negócio dá sempre a mesma chave, até
 * depois de reiniciar o processo; ponha nas partes tudo o que distingue a operação (o produto, o valor, a versão),
 * porque a mesma chave com outro pedido é recusada pela porta (`chave-reutilizada`).
 */
export function montarChaveIdempotencia(...partes: readonly (string | number)[]): string {
  if (partes.length === 0) return randomUUID();
  return `dms_${createHash('sha256').update(jsonCanonico(partes), 'utf8').digest('hex').slice(0, 48)}`;
}

/**
 * As permissões que faltam, lidas do `WWW-Authenticate` de um 403 da porta MCP (`error="insufficient_scope"`,
 * `scope="a b"`: TODAS de uma vez, Padrão §6). Vazio quando o cabeçalho não diz.
 */
export function permissoesQueFaltam(cabecalho: string | null): string[] {
  if (!cabecalho || !cabecalho.includes('error="insufficient_scope"')) return [];
  const inicio = cabecalho.indexOf('scope="');
  if (inicio < 0) return [];
  const fim = cabecalho.indexOf('"', inicio + 7);
  if (fim < 0) return [];
  return cabecalho
    .slice(inicio + 7, fim)
    .split(' ')
    .filter((p) => p !== '');
}

/**
 * O tipo de cada falha, para quem chama decidir sem ler mensagem:
 * - `ferramenta`: a ferramenta recusou (`isError`); `frase` é o texto em pt-BR que a tela mostraria;
 * - `protocolo`: erro JSON-RPC, ou outro 4xx (cabeçalho que não bate com o corpo, versão que a porta não fala);
 * - `token`: 401 mesmo depois de pedir outro token ao DMS ID;
 * - `ligacao`: 401 `ligacao-invalida` — a loja desfez a ligação, outro token não ajuda (só ela liga de novo);
 * - `permissao`: 403 sem a permissão (`faltando` traz todas), ou a ferramenta não existe para esta credencial (a porta
 *   nem lista o que a credencial não pode usar, Padrão §6);
 * - `recusada`: outro 403 (`conta-bloqueada`, `ligacao-suspensa`, `chave-suspensa`, em `problema`);
 * - `limite`: 429 depois das tentativas (`retryAfter`);
 * - `indisponivel`: 502, 503 (inclusive `integracao-parada`) ou 504 depois das tentativas;
 * - `sem-resposta`: queda ou tempo esgotado depois das tentativas;
 * - `resposta-invalida`: 2xx que não é a resposta JSON-RPC desta chamada.
 */
export type TipoErroMcp =
  | 'ferramenta'
  | 'protocolo'
  | 'token'
  | 'ligacao'
  | 'permissao'
  | 'recusada'
  | 'limite'
  | 'indisponivel'
  | 'sem-resposta'
  | 'resposta-invalida';

/** Uma chamada MCP que não deu certo. Nunca leva o token, o segredo da ligação nem os argumentos. */
export class ErroMcp extends Error {
  readonly tipo: TipoErroMcp;
  /** A ferramenta chamada (`tools/list` no `listar`). */
  readonly ferramenta: string;
  readonly status: number;
  /** O nome do problema do Padrão (`problem+json`) ou o motivo local (`cursor-repetido`, `chave-idempotencia-invalida`). */
  readonly problema: string;
  /** O código do erro JSON-RPC, quando veio um. */
  readonly codigo: number | null;
  /** No 403 de permissão: todas as que faltam (do `WWW-Authenticate`). */
  readonly faltando: string[];
  readonly retryAfter: string | null;
  readonly wwwAuthenticate: string | null;
  /** No `ferramenta`: o texto da recusa (até 300 caracteres). */
  readonly frase: string;
  /**
   * No `ferramenta` (0.10.1): o que a recusa trouxe de estruturado — o `structuredContent` (ou, sem ele, o texto que é
   * JSON), onde o produto põe o código da regra e se pode repetir (o Orzuni: `codigo`, `pode_repetir`, `situacao`).
   * `null` quando não veio. Nunca entra na mensagem do erro (pode ter dado da loja).
   */
  readonly dados: unknown;
  /** Repetir mais tarde com os MESMOS argumentos (a mesma `chaveIdempotencia`) não faz mal. */
  readonly podeRepetir: boolean;
  readonly tentativas: number;

  constructor(o: {
    tipo: TipoErroMcp;
    ferramenta: string;
    status?: number;
    problema?: string;
    codigo?: number | null;
    faltando?: readonly string[];
    retryAfter?: string | null;
    wwwAuthenticate?: string | null;
    frase?: string;
    dados?: unknown;
    podeRepetir?: boolean;
    tentativas?: number;
  }) {
    const detalhe = o.frase ? `: ${o.frase}` : o.problema ? ` (${o.problema})` : o.codigo !== undefined && o.codigo !== null ? ` (código ${o.codigo})` : '';
    super(`${o.ferramenta}: ${o.tipo}${o.status ? ` ${o.status}` : ''}${detalhe}`);
    this.name = 'ErroMcp';
    this.tipo = o.tipo;
    this.ferramenta = o.ferramenta;
    this.status = o.status ?? 0;
    this.problema = o.problema ?? '';
    this.codigo = o.codigo ?? null;
    this.faltando = [...(o.faltando ?? [])];
    this.retryAfter = o.retryAfter ?? null;
    this.wwwAuthenticate = o.wwwAuthenticate ?? null;
    this.frase = o.frase ?? '';
    this.dados = o.dados === undefined ? null : o.dados;
    this.podeRepetir = o.podeRepetir ?? false;
    this.tentativas = o.tentativas ?? 0;
  }
}

export type OpcoesClienteMcp = {
  /** O endereço da porta MCP (`https://api.orzuni.com/v1/mcp`). */
  endereco: string;
  /** O destino do token: o recurso do produto no DMS ID (na porta MCP, o mesmo endereço da porta). */
  recurso: string;
  /** As permissões que o token pede (a porta ainda confere a da ligação: vale a menor das duas). */
  permissoes: readonly string[];
  dmsId: ClienteDmsId;
  /** O segredo da ligação da loja, no cabeçalho `DMS-Ligacao`. Sem ele, a chamada vai só com o token. */
  ligacao?: string;
  /** Quem chama, no `clientInfo` do pedido (padrão: `dms` e a versão do pacote). */
  cliente?: { nome: string; versao: string };
  buscar?: typeof fetch;
  /** Quantas tentativas ao todo, a primeira inclusive (padrão 4). */
  tentativas?: number;
  recuo?: Partial<RecuoDaRepeticao>;
  tempoLimiteMs?: number;
  /** Teto de páginas do `listar` (padrão 50). */
  maxPaginas?: number;
  esperar?: (ms: number) => Promise<void>;
  sorteio?: () => number;
  relogio?: () => number;
};

/** Uma ferramenta da porta, como o `tools/list` devolve. */
export type FerramentaMcp = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  outputSchema?: unknown;
  annotations?: unknown;
};

export type OpcoesChamadaMcp = {
  /**
   * A ferramenta só lê: repete sozinha na queda, no limite e no produto fora. A que grava repete só com uma
   * `chaveIdempotencia` válida nos argumentos (Padrão §6), e a repetição leva a MESMA chave.
   */
  leitura?: boolean;
  /** Quem pediu de verdade e o rastro (seção 12): vão no `_meta` da chamada. */
  quemPediu?: QuemPediu;
};

/** As mensagens JSON-RPC de uma resposta em fluxo (`text/event-stream`): uma por evento com `data:`. */
function mensagensDoFluxo(texto: string): unknown[] {
  const saida: unknown[] = [];
  let dados: string[] = [];
  const fecharEvento = () => {
    if (dados.length === 0) return;
    try {
      saida.push(JSON.parse(dados.join('\n')) as unknown);
    } catch {
      // Evento que não é JSON (comentário, ping): não é a resposta.
    }
    dados = [];
  };
  for (const cru of texto.split('\n')) {
    const linha = cru.endsWith('\r') ? cru.slice(0, -1) : cru;
    if (linha === '') fecharEvento();
    else if (linha.startsWith('data:')) dados.push(linha.slice(linha.startsWith('data: ') ? 6 : 5));
  }
  fecharEvento();
  return saida;
}

/**
 * O resultado lido de uma ferramenta: o `structuredContent` quando vem (Padrão §6: esquema de saída declarado); senão,
 * o único conteúdo de texto, quando ele é um objeto ou uma lista em JSON (a porta que ainda manda o resultado só como
 * texto, como o Orzuni de 04/11/2026); senão, `null` (a ferramenta não devolveu dado).
 */
function dadosDoResultado(result: Record<string, unknown>): unknown {
  if (result.structuredContent !== undefined) return result.structuredContent;
  const conteudo = result.content;
  if (!Array.isArray(conteudo) || conteudo.length !== 1) return null;
  const unico = conteudo[0] as { type?: unknown; text?: unknown } | null;
  if (!unico || unico.type !== 'text' || typeof unico.text !== 'string') return null;
  const texto = unico.text.trim();
  // Só objeto ou lista: começando por `{` ou `[`, o que o JSON lê é sempre um dos dois.
  if (!texto.startsWith('{') && !texto.startsWith('[')) return null;
  try {
    return JSON.parse(texto) as unknown;
  } catch {
    return null;
  }
}

/** O texto da recusa de uma ferramenta (`isError`): o primeiro conteúdo de texto, com os espaços juntos, até 300. */
function fraseDoConteudo(conteudo: unknown): string {
  if (!Array.isArray(conteudo)) return '';
  for (const c of conteudo as unknown[]) {
    if (c && typeof c === 'object' && (c as { type?: unknown }).type === 'text') {
      const texto = (c as { text?: unknown }).text;
      if (typeof texto === 'string') return texto.split(/\s+/).filter((p) => p !== '').join(' ').slice(0, 300);
    }
  }
  return '';
}

/**
 * O cliente pronto de uma porta MCP do Padrão (§6 e §14), geração 2026-07-28 sem estado. Cada chamada é um POST com
 * o pedido JSON-RPC, a versão no `_meta` e nos cabeçalhos que a especificação manda a porta conferir contra o corpo
 * (`MCP-Method`, `MCP-Name`, `MCP-Protocol-Version`), o token do DMS ID (destino = o recurso) e o segredo da ligação.
 * Lê a resposta em JSON ou em fluxo. O limite (429) e o produto fora (502, 503, 504, sem resposta) repetem com recuo,
 * só em leitura ou com `chaveIdempotencia`; o 401 pede outro token uma vez, menos `ligacao-invalida`. Não segue
 * redirecionamento: o token não vai a outro lugar. Cada falha sai como `ErroMcp`, com o tipo separado.
 */
export class ClienteMcp {
  private readonly endereco: string;
  private readonly recurso: string;
  private readonly permissoes: readonly string[];
  private readonly dmsId: ClienteDmsId;
  private readonly ligacao: string | undefined;
  private readonly cliente: { name: string; version: string };
  private readonly buscar: typeof fetch;
  private readonly tentativas: number;
  private readonly recuo: RecuoDaRepeticao;
  private readonly tempoLimiteMs: number;
  private readonly maxPaginas: number;
  private readonly esperar: (ms: number) => Promise<void>;
  private readonly sorteio: () => number;
  private readonly relogio: () => number;
  private ultimoId = 0;

  constructor(o: OpcoesClienteMcp) {
    this.endereco = new URL(o.endereco).href;
    this.recurso = o.recurso;
    this.permissoes = [...o.permissoes];
    this.dmsId = o.dmsId;
    this.ligacao = o.ligacao;
    this.cliente = { name: o.cliente?.nome ?? 'dms', version: o.cliente?.versao ?? VERSAO_PACOTE };
    this.buscar = o.buscar ?? fetch;
    this.tentativas = Math.max(1, Math.floor(o.tentativas ?? 4));
    this.recuo = { ...RECUO_PADRAO, ...o.recuo };
    this.tempoLimiteMs = o.tempoLimiteMs ?? 15_000;
    this.maxPaginas = Math.max(1, Math.floor(o.maxPaginas ?? 50));
    this.esperar = o.esperar ?? ((ms) => new Promise((resolver) => setTimeout(resolver, ms)));
    this.sorteio = o.sorteio ?? Math.random;
    this.relogio = o.relogio ?? Date.now;
  }

  /**
   * Chama uma ferramenta e devolve o resultado já lido: o `structuredContent`; na porta que ainda manda só texto, o
   * JSON desse texto; `null` se a ferramenta não devolveu dado. A recusa da ferramenta (`isError`) e toda outra falha
   * saem como `ErroMcp`.
   */
  async chamar<T = unknown>(ferramenta: string, argumentos: Readonly<Record<string, unknown>> = {}, o: OpcoesChamadaMcp = {}): Promise<T> {
    const chave = argumentos.chaveIdempotencia;
    if (chave !== undefined && !chaveIdempotenciaMcpValida(chave)) {
      throw new ErroMcp({ tipo: 'protocolo', ferramenta, problema: 'chave-idempotencia-invalida' });
    }
    const repete = o.leitura === true || chave !== undefined;
    const { result, tentativas } = await this.enviar('tools/call', { name: ferramenta, arguments: argumentos }, ferramenta, repete, metaDeQuemPediu(o.quemPediu ?? {}));
    if (result.isError === true) {
      const frase = fraseDoConteudo(result.content);
      const dados = dadosDoResultado(result);
      throw new ErroMcp({ tipo: 'ferramenta', ferramenta, status: 200, frase, dados, podeRepetir: frase.toLowerCase().startsWith('erro interno'), tentativas });
    }
    return dadosDoResultado(result) as T;
  }

  /** As ferramentas que a credencial pode usar (`tools/list`, todas as páginas). Repete como uma leitura. */
  async listar(): Promise<FerramentaMcp[]> {
    const ferramentas: FerramentaMcp[] = [];
    const vistos = new Set<string>();
    let cursor: string | undefined;
    for (let pagina = 1; pagina <= this.maxPaginas; pagina += 1) {
      const { result, tentativas } = await this.enviar('tools/list', cursor === undefined ? {} : { cursor }, undefined, true);
      const lista = result.tools;
      if (!Array.isArray(lista)) throw new ErroMcp({ tipo: 'resposta-invalida', ferramenta: 'tools/list', status: 200, problema: 'sem-ferramentas', tentativas });
      for (const f of lista as unknown[]) {
        if (f && typeof f === 'object' && typeof (f as { name?: unknown }).name === 'string') ferramentas.push(f as FerramentaMcp);
      }
      const proximo = result.nextCursor;
      if (typeof proximo !== 'string' || proximo === '') return ferramentas;
      if (vistos.has(proximo)) throw new ErroMcp({ tipo: 'resposta-invalida', ferramenta: 'tools/list', status: 200, problema: 'cursor-repetido', tentativas });
      vistos.add(proximo);
      cursor = proximo;
    }
    throw new ErroMcp({ tipo: 'resposta-invalida', ferramenta: 'tools/list', status: 200, problema: 'paginas-demais' });
  }

  private async enviar(
    metodo: 'tools/call' | 'tools/list',
    params: Record<string, unknown>,
    nome: string | undefined,
    repete: boolean,
    quemPediu: Record<string, unknown> = {},
  ): Promise<{ result: Record<string, unknown>; tentativas: number }> {
    const rotulo = nome ?? metodo;
    let renovou = false;
    let tentativa = 0;
    for (;;) {
      tentativa += 1;
      this.ultimoId = (this.ultimoId % 1_000_000_000) + 1;
      const id = this.ultimoId;
      const token = await this.dmsId.token(this.recurso, this.permissoes);
      const cabecalhos: Record<string, string> = {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-method': metodo,
        'mcp-protocol-version': VERSAO_MCP,
      };
      if (nome !== undefined) cabecalhos['mcp-name'] = nome;
      if (this.ligacao) cabecalhos[CABECALHO_LIGACAO] = this.ligacao;
      const corpo = {
        jsonrpc: '2.0',
        id,
        method: metodo,
        params: {
          ...params,
          _meta: {
            ...quemPediu,
            'io.modelcontextprotocol/protocolVersion': VERSAO_MCP,
            'io.modelcontextprotocol/clientInfo': this.cliente,
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      };
      let r: Response | null = null;
      let texto = '';
      try {
        r = await this.buscar(this.endereco, {
          method: 'POST',
          headers: cabecalhos,
          body: JSON.stringify(corpo),
          redirect: 'error',
          signal: AbortSignal.timeout(this.tempoLimiteMs),
        });
        texto = await r.text();
      } catch {
        r = null;
      }
      const status = r ? r.status : 0;
      const retryAfter = r ? r.headers.get('retry-after') : null;
      const tipoConteudo = r ? (r.headers.get('content-type') ?? '') : '';
      const emFluxo = tipoConteudo.toLowerCase().startsWith('text/event-stream');
      let lido: unknown = null;
      if (!emFluxo && texto !== '') {
        try {
          lido = JSON.parse(texto) as unknown;
        } catch {
          lido = null;
        }
      }
      const problema = problemaDaResposta(lido);

      if (status === 401 && !renovou && problema !== 'ligacao-invalida') {
        renovou = true;
        tentativa -= 1;
        this.dmsId.esquecer(this.recurso, this.permissoes);
        continue;
      }
      if (repete && respostaParaRepetir(status) && tentativa < this.tentativas) {
        await this.esperar(esperaDaRepeticao(tentativa, retryAfter, this.recuo, this.sorteio(), this.relogio()));
        continue;
      }
      const base = { ferramenta: rotulo, status, problema, retryAfter, tentativas: tentativa };
      if (!r) throw new ErroMcp({ ...base, tipo: 'sem-resposta', problema: 'sem-resposta', podeRepetir: true });
      const www = r.headers.get('www-authenticate');
      if (status === 401) throw new ErroMcp({ ...base, tipo: problema === 'ligacao-invalida' ? 'ligacao' : 'token', wwwAuthenticate: www });
      if (status === 403) {
        const faltando = permissoesQueFaltam(www);
        const semPermissao = faltando.length > 0 || problema === 'escopo-insuficiente';
        throw new ErroMcp({ ...base, tipo: semPermissao ? 'permissao' : 'recusada', faltando, wwwAuthenticate: www });
      }
      if (status === 429) throw new ErroMcp({ ...base, tipo: 'limite', podeRepetir: true });
      if (respostaParaRepetir(status)) throw new ErroMcp({ ...base, tipo: 'indisponivel', podeRepetir: true });

      const mensagens = emFluxo ? mensagensDoFluxo(texto) : [lido];
      const resposta = mensagens.find(
        (m): m is { jsonrpc?: unknown; id?: unknown; result?: unknown; error?: unknown } =>
          !!m && typeof m === 'object' && (m as { id?: unknown }).id === id && ('result' in m || 'error' in m),
      );
      // No 4xx, a porta pode devolver o erro JSON-RPC com o id nulo (corpo que nem chegou a ser lido como pedido).
      const comErro =
        resposta ??
        (status >= 400 ? (mensagens.find((m) => !!m && typeof m === 'object' && 'error' in m) as { error?: unknown } | undefined) : undefined);
      if (comErro && comErro.error && typeof comErro.error === 'object') {
        const erro = comErro.error as { code?: unknown; message?: unknown };
        const codigo = typeof erro.code === 'number' ? erro.code : null;
        const mensagem = typeof erro.message === 'string' ? erro.message : '';
        // A porta não lista o que a credencial não pode usar: chamar mesmo assim responde "não encontrada" (§6).
        const ausente = codigo === -32602 && nome !== undefined && mensagem === `Tool ${nome} not found`;
        throw new ErroMcp({ ...base, tipo: ausente ? 'permissao' : 'protocolo', codigo, problema: ausente ? 'ferramenta-ausente' : problema });
      }
      if (status < 200 || status >= 300) throw new ErroMcp({ ...base, tipo: 'protocolo' });
      if (!resposta || !resposta.result || typeof resposta.result !== 'object') {
        throw new ErroMcp({ ...base, tipo: 'resposta-invalida', problema: 'sem-resultado' });
      }
      return { result: resposta.result as Record<string, unknown>, tentativas: tentativa };
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 9. O cliente do hub: registro central, erros, lista de parada e batida (Padrão §10 e §11; A4 da F2, 17/10/2026)
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** As permissões que o aplicativo de cada produto tem no recurso do hub (contrato em docs/console-hub.md do hub). */
export const PERMISSOES_HUB: readonly string[] = ['registro.enviar', 'parada.ler'];

export type ResultadoChamada = 'aceita' | 'recusada' | 'erro';
export type CredencialChamada = 'dms_id' | 'token_integracao' | 'acesso_proprio';

/** Uma chamada recebida por uma porta do produto: quem chamou, o quê, quando, o resultado e a duração. Nunca o conteúdo. */
export type ChamadaRegistrada = {
  /** O código do pedido no produto (o `request_id`, 6 a 100 caracteres): o mesmo código de novo não duplica no hub. */
  codigo: string;
  /** Instante ISO 8601 com fuso. */
  ocorrido_em: string;
  aplicativo?: string;
  credencial: CredencialChamada;
  /** O prefixo visível da ligação ou da chave (`prefixoVisivel`), nunca o segredo. */
  ligacao_prefixo?: string;
  conta?: string;
  /** O nome comercial da empresa ou da loja, nunca o de uma pessoa. */
  conta_nome?: string;
  ferramenta: string;
  resultado: ResultadoChamada;
  /** O nome do problema do Padrão, quando recusada. */
  problema?: string;
  status_http?: number;
  duracao_ms?: number;
};

/**
 * O resultado de um aviso mandado (0.4.0): `entregue` (2xx), `recusado` (o destino respondeu 4xx, menos 408 e 429),
 * `falhou` (sem resposta, 5xx, 408, 429 ou redirecionamento, que não se segue) e `pausado` (o produto parou de mandar
 * para aquele destino depois de falhas seguidas).
 */
export type ResultadoAviso = 'entregue' | 'recusado' | 'falhou' | 'pausado';

/** Um aviso que o produto mandou a um aplicativo (Padrão §9 e §10; F3, parte D): para quem, qual, quando e o resultado. Nunca o conteúdo. */
export type AvisoRegistrado = {
  /** O id do envio (o `webhook-id`, 6 a 100 caracteres): o mesmo código de novo não duplica no hub. */
  codigo: string;
  /** Instante ISO 8601 com fuso. */
  ocorrido_em: string;
  /** Quem recebe. */
  aplicativo: string;
  /** O prefixo visível da ligação ou da chave do acesso a que o aviso pertence, nunca o segredo. */
  ligacao_prefixo?: string;
  conta?: string;
  /** O nome comercial da empresa ou da loja, nunca o de uma pessoa. */
  conta_nome?: string;
  /** O tipo do aviso, em minúsculas com ponto (`pedido.alterado`). */
  tipo: string;
  /** Só a origem do destino (`origemDoDestino`): sem caminho, sem parâmetro. */
  destino?: string;
  resultado: ResultadoAviso;
  status_http?: number;
  duracao_ms?: number;
  /** 1 = a primeira tentativa. */
  tentativa?: number;
};

/** O nome com que o aviso aparece na lista de parada (nível ferramenta) e no console: `aviso pedido.alterado`. */
export function ferramentaDoAviso(tipo: string): string {
  return `aviso ${tipo}`;
}

/** Só a origem de um endereço http(s) (`https://host[:porta]`), para o registro do aviso; outro formato: nada. */
export function origemDoDestino(endereco: unknown): string | undefined {
  try {
    const u = new URL(String(endereco));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
    const origem = u.origin;
    return /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(origem) && origem.length <= 200 ? origem : undefined;
  } catch {
    return undefined;
  }
}

/** O resultado do aviso pelo status do destino (nulo = sem resposta) e por o produto ter pausado aquele destino. */
export function resultadoDoAviso(status: number | null, pausado = false): ResultadoAviso {
  if (pausado) return 'pausado';
  if (status !== null && status >= 200 && status < 300) return 'entregue';
  if (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429) return 'recusado';
  return 'falhou';
}

export type OrigemErro = 'backend' | 'rotina' | 'tela' | 'servidor_loja' | 'app';
/** Um erro do produto. A mensagem passa por `limparMensagem` antes de sair; o mesmo erro junto vira uma quantidade. */
export type ErroDoProduto = { origem: OrigemErro; tipo: string; mensagem: string; lugar: string; codigo?: string; quando?: Date };

/** O nível `agente` (0.16.0) só chega a quem lê a lista com os agentes (`ClienteHub` com a opção `agentes`). */
export type NivelParada = 'geral' | 'aplicativo' | 'ligacao' | 'ferramenta' | 'agente';
/** Por que um agente está parado (0.16.0): `dms` = parado no console; `suspeita` = o produto parou e mandou ao hub. */
export type CausaDaParada = 'dms' | 'suspeita';
/**
 * Um item da lista. No nível `agente` (0.16.0), `alvo` é o agente, `loja` é a loja em que ele está parado (nula = em
 * todas) e `causa` diz por quê; os outros níveis não têm loja nem causa.
 */
export type ItemDeParada = { nivel: NivelParada; produto: string | null; alvo: string | null; loja?: string | null; causa?: CausaDaParada | null };
/** O limite de gasto do dia de um agente, como o hub manda junto da lista (0.16.0): o teto da DMS e o extra de um dia. */
export type LimiteDoAgente = { agente: string; teto_centavos: number; extra: { dia: string; centavos: number } | null };
/** `agentes` e `limites` (0.16.0): a lista lida com os agentes; o hub de antes não manda nenhum dos dois. */
export type ListaDeParada = { versao: number; itens: ItemDeParada[]; agentes?: boolean; limites?: LimiteDoAgente[] };
/** O que o produto confere antes de atender: quem chama, por qual ligação e qual ferramenta. */
export type ChamadaAtendida = { aplicativo?: string | null; ligacaoPrefixo?: string | null; ferramenta?: string | null };

/**
 * A parada que vale para uma chamada (a primeira da lista que bate), ou nula. A geral e a de aplicativo valem em todo
 * produto; a de ligação e a de ferramenta, só no produto delas. A de agente não vale para chamada nenhuma: quem a
 * confere é o agente, antes de agir (`agenteParado`).
 */
export function paradaQueVale(lista: ListaDeParada | null, produto: Produto, c: ChamadaAtendida): ItemDeParada | null {
  if (!lista) return null;
  for (const i of lista.itens) {
    if (i.nivel === 'agente') continue;
    if (i.nivel === 'geral') return i;
    if (i.nivel === 'aplicativo' && c.aplicativo && i.alvo === c.aplicativo) return i;
    if (i.produto !== produto) continue;
    if (i.nivel === 'ligacao' && c.ligacaoPrefixo && i.alvo === c.ligacaoPrefixo) return i;
    if (i.nivel === 'ferramenta' && c.ferramenta && i.alvo === c.ferramenta) return i;
  }
  return null;
}

/** A chamada recusada pela parada (a lista do hub ou a chave própria "aceitar integrações: não" do produto). */
export function problemaDaParada(): ErroProblema {
  return new ErroProblema('integracao-parada', 'Esta integração está parada pela DMS no momento. Tente de novo mais tarde.', { retryAfterSeg: 60 });
}

// Os agentes (0.16.0; a tela "Agentes" do hub, aprovada em 21/12/2026, AU-1 a AU-8). Quem conta e para é o próprio
// produto, com código, nunca a IA: `ContasDosAgentes` soma o gasto de IA do dia de cada agente (todas as lojas juntas),
// a chamada repetida sem resultado novo e as recusas de outra porta (por loja, numa janela de 10 minutos), e diz antes
// de cada ação se o agente pode agir e com qual modelo. A parada vem de três lugares: a lista de parada do hub (nível
// `agente`: a DMS parou no console, ou a suspeita que o produto mandou, que só a Diretoria religa); a suspeita que o
// próprio produto acabou de achar (vale na hora, sem esperar o hub, só na loja em que aconteceu); e o limite de gasto
// do dia (volta sozinho à meia-noite de Brasília, ou quando a Diretoria libera mais). Nada aqui guarda o texto de uma
// conversa: a assinatura e o resultado da chamada viram um resumo, e ao hub só vão números.

/** Os números de partida das travas (aba "Quando ele para" do hub; AU-3 e AU-4). Revistos depois de 30 dias de medida. */
export const LIMITES_DOS_AGENTES = {
  /** O gasto de IA do dia, somando as lojas: avisa a DMS em 70%; em 80%, o modelo mais barato (só o agente cuja prova passou com ele, AU-5); para em 100%. */
  gasto: { avisaEm: 0.7, baratoEm: 0.8, paraEm: 1 },
  /** A janela da chamada repetida e das recusas. */
  janelaMs: 10 * 60_000,
  /** A mesma chamada, sem resultado novo, na mesma loja: avisa na 10ª vez, para na 20ª (só naquela loja). */
  repetida: { avisa: 10, para: 20 },
  /** As recusas de outra porta, na mesma loja: avisa com 10, para com 30 (só naquela loja). */
  recusas: { avisa: 10, para: 30 },
  /** Os clientes lidos por uma ligação no dia: avisa em 70% do teto; no teto, para só a leitura de cliente. */
  clientes: { avisaEm: 0.7 },
  /** As mensagens para a mesma pessoa (a trava que já existe no Mister). */
  mensagens: { porHora: 12, porDia: 40 },
  /** As propostas de um produto no dia: acima disto, ficam juntas num assunto só. */
  propostas: { juntaAcima: 10 },
  /** Os dias de medida antes de rever cada número com o uso real. */
  revisaoDias: 30,
} as const;

/** Milionésimos de dólar num centavo: o gasto se conta em milionésimos, o limite em centavos. */
export const MICRO_POR_CENTAVO = 10_000;
/** O hub que ainda não recebe os números dos agentes (404, antes da 0.16.0): o cliente espera este tempo e manda de novo. */
export const PAUSA_AGENTES_SEM_ROTA_MS = 30 * 60_000;

const FORMA_DO_AGENTE = /^[a-z][a-z0-9-]{1,63}$/;
const FORMA_DA_LOJA = /^[A-Za-z0-9_.:-]{1,64}$/;
const FORMA_DO_DIA = /^\d{4}-\d{2}-\d{2}$/;

/** Um agente do produto, como o código dele declara. */
export type AgenteDoProduto = {
  /** O nome técnico (`mister`, `mister-fotos`): minúsculas, números e hífen. */
  agente: string;
  /** O nome que a tela do hub mostra. */
  nome: string;
  /** O que ele faz, numa frase (até 200 letras). */
  faz: string;
  /** O limite de gasto do dia em centavos de dólar, somando as lojas: vale até o hub mandar o dele. */
  tetoCentavos: number;
  /** A prova do agente passou com o modelo mais barato (AU-5): só assim ele troca de modelo em 80%. */
  baratoProvado: boolean;
};

export type TipoDeEventoDoAgente = 'gasto_70' | 'gasto_80' | 'parou_gasto' | 'repetida_aviso' | 'parou_repetida' | 'recusas_aviso' | 'parou_recusas';
/** O que aconteceu com um agente: o tipo, o número e a hora. `codigo` não se repete (o hub não grava duas vezes). */
export type EventoDoAgente = { codigo: string; agente: string; loja?: string; tipo: TipoDeEventoDoAgente; numero?: number; ocorrido_em: string };
/** Os números de um dia de um agente numa loja (`loja` vazia: o produto não separa por loja). */
export type NumerosDoAgente = {
  dia: string;
  agente: string;
  loja: string;
  gasto_micro: number;
  chamadas: number;
  erros: number;
  recusas: number;
  repetidas: number;
  barato: boolean;
  parado_gasto: boolean;
  /** O nome da loja que a tela do hub mostra (opção `nomeDaLoja`); sem ele, a tela mostra o código. */
  loja_nome?: string;
};
/**
 * O que o cliente manda ao hub (`POST /api/v1/agentes`). `processo` diz de qual processo do produto são os números: o
 * hub soma os processos (o produto com mais de uma instância, e o que reiniciou no meio do dia).
 */
export type RelatorioDosAgentes = {
  processo: string;
  agentes: Array<{ agente: string; nome: string; faz: string; teto_centavos: number; barato_provado: boolean }>;
  numeros: NumerosDoAgente[];
  eventos: EventoDoAgente[];
};
/** A resposta do hub ao relatório: a versão da lista de parada e o gasto do dia de cada agente, somando os processos. */
export type RespostaDosAgentes = { parada_versao: number; dia: string; gasto: Array<{ agente: string; gasto_micro: number }> };
/** A resposta de `ContasDosAgentes.podeAgir`: pode, com o modelo; ou não, com o motivo e a loja (nula = todas). */
export type PodeAgir = { pode: true; modelo: 'normal' | 'barato' } | { pode: false; motivo: CausaDaParada | 'gasto'; loja: string | null };

/** O dia de Brasília de um instante (UTC−3, sem horário de verão desde 2019): o dia do limite de gasto. */
export function diaDeBrasilia(ms: number): string {
  return new Date(ms - 3 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * A parada de um agente pela lista (nula: ninguém parou). A de todas as lojas vale em cada loja; a de uma loja, só
 * nela. Só o nível `agente`: a parada geral é das integrações, e não para o agente.
 */
export function agenteParado(lista: ListaDeParada | null, produto: Produto, agente: string, loja?: string | null): ItemDeParada | null {
  if (!lista) return null;
  let daLoja: ItemDeParada | null = null;
  for (const i of lista.itens) {
    if (i.nivel !== 'agente' || i.produto !== produto || i.alvo !== agente) continue;
    if (!i.loja) return i;
    if (loja && i.loja === loja && !daLoja) daLoja = i;
  }
  return daLoja;
}

/** O limite de gasto de um dia em milionésimos de dólar: o do hub (o teto e o extra, se for deste dia) ou o declarado. */
export function limiteDoDia(limite: LimiteDoAgente | undefined, tetoDeclaradoCentavos: number, dia: string): number {
  const teto = limite ? limite.teto_centavos : tetoDeclaradoCentavos;
  const extra = limite && limite.extra && limite.extra.dia === dia ? limite.extra.centavos : 0;
  return (teto + extra) * MICRO_POR_CENTAVO;
}

const resumoCurto = (texto: string): string => createHash('sha256').update(texto, 'utf8').digest('hex').slice(0, 32);

type ContaDaLoja = { dia: string; agente: string; loja: string; gasto_micro: number; chamadas: number; erros: number; recusas: number; repetidas: number };
type TravaDaLoja = { tipo: 'parou_repetida' | 'parou_recusas'; codigo: string; versaoHub: number | null };

/**
 * As contas dos agentes de um processo do produto (0.16.0). Antes de cada ação de um agente, `podeAgir(agente, loja)`;
 * parado, a ação não sai. Depois: `gasto` (o custo da chamada à IA, em milionésimos de dólar), `chamada` (a assinatura
 * do que ele pediu e um resumo do resultado: a mesma assinatura com o mesmo resultado conta como repetida), `erro` e
 * `recusa` (outra porta recusou o pedido dele). O `ClienteHub` com a opção `agentes` passa a lista de parada
 * (`aoLerLista`) e manda os números ao hub; sem ele, o produto chama `aoLerLista` com a cópia que tiver.
 */
export class ContasDosAgentes {
  private readonly produto: Produto;
  private readonly agentes: Map<string, AgenteDoProduto>;
  private readonly relogio: () => number;
  private readonly tetoDeEventos: number;
  private readonly nomeDaLoja: ((loja: string) => string | null | undefined) | undefined;
  private lista: ListaDeParada | null = null;
  private dia: string;
  private contas = new Map<string, ContaDaLoja>();
  private fechadas: NumerosDoAgente[] = [];
  private gastoDoDia = new Map<string, number>();
  /** O gasto de hoje que outros processos do produto contaram (o hub soma e responde): entra no limite. */
  private gastoDeFora = new Map<string, number>();
  private readonly processo = `pr_${randomUUID().replace(/-/g, '')}`;
  private avisados = new Set<string>();
  private repeticoes = new Map<string, { resultado: string; vezes: number[] }>();
  private recusasRecentes = new Map<string, number[]>();
  private travas = new Map<string, TravaDaLoja>();
  private eventos: EventoDoAgente[] = [];
  private hubConfirmou = false;
  /** Eventos que saíram pelo teto da fila ou que o hub recusou pelo formato. */
  descartados = 0;

  constructor(o: {
    produto: Produto;
    agentes: readonly AgenteDoProduto[];
    relogio?: () => number;
    tetoDeEventos?: number;
    /** O nome da loja para a tela do hub (até 120 letras); sem ele, a tela mostra o código da loja. */
    nomeDaLoja?: (loja: string) => string | null | undefined;
  }) {
    this.produto = o.produto;
    this.relogio = o.relogio ?? Date.now;
    this.tetoDeEventos = o.tetoDeEventos ?? 500;
    this.nomeDaLoja = o.nomeDaLoja;
    if (o.agentes.length < 1 || o.agentes.length > 50) throw new Error('as contas levam de 1 a 50 agentes (o que o hub aceita num relatório)');
    this.agentes = new Map();
    for (const a of o.agentes) {
      if (!FORMA_DO_AGENTE.test(a.agente)) throw new Error(`agente fora da forma (minúsculas, números e hífen): ${a.agente}`);
      if (!a.nome || a.nome.length > 80 || !a.faz || a.faz.length > 200) throw new Error(`o nome (até 80) e o que faz (até 200) do agente ${a.agente}`);
      if (!Number.isInteger(a.tetoCentavos) || a.tetoCentavos < 1 || a.tetoCentavos > 10_000) throw new Error(`o teto do agente ${a.agente} vai de 1 a 10.000 centavos`);
      if (this.agentes.has(a.agente)) throw new Error(`agente repetido: ${a.agente}`);
      this.agentes.set(a.agente, { ...a });
    }
    this.dia = diaDeBrasilia(this.relogio());
  }

  /** A lista de parada de agora (o `ClienteHub` passa a cada leitura). A suspeita que o hub já tem passa a valer pela lista. */
  aoLerLista(lista: ListaDeParada | null): void {
    this.lista = lista;
    if (!lista) return;
    for (const [chave, t] of this.travas) if (t.versaoHub !== null && lista.versao >= t.versaoHub) this.travas.delete(chave);
  }

  /** O agente pode agir agora, nesta loja? E com qual modelo. Agente que o produto não declarou: erro. */
  podeAgir(agente: string, loja?: string | null): PodeAgir {
    const a = this.agente(agente);
    this.virarODia();
    const item = agenteParado(this.lista, this.produto, agente, loja);
    if (item) return { pode: false, motivo: item.causa === 'suspeita' ? 'suspeita' : 'dms', loja: item.loja ?? null };
    const lojaDaTrava = this.travaAtiva(agente, loja ?? '');
    if (lojaDaTrava !== null) return { pode: false, motivo: 'suspeita', loja: lojaDaTrava || null };
    const gasto = this.gastoTotal(agente);
    const limite = this.limite(a);
    if (gasto >= limite * LIMITES_DOS_AGENTES.gasto.paraEm) return { pode: false, motivo: 'gasto', loja: null };
    return { pode: true, modelo: a.baratoProvado && gasto >= limite * LIMITES_DOS_AGENTES.gasto.baratoEm ? 'barato' : 'normal' };
  }

  /** O gasto de uma chamada à IA, em milionésimos de dólar (inteiro, zero ou mais). */
  gasto(agente: string, loja: string | null | undefined, micro: number): void {
    const a = this.agente(agente);
    if (!Number.isSafeInteger(micro) || micro < 0) throw new Error('o gasto é um inteiro de milionésimos de dólar, zero ou mais');
    this.virarODia();
    this.conta(agente, loja).gasto_micro += micro;
    this.gastoDoDia.set(agente, (this.gastoDoDia.get(agente) ?? 0) + micro);
    this.conferirGasto(a);
  }

  /** O gasto de hoje do agente: o deste processo e o dos outros (pela última resposta do hub). */
  private gastoTotal(agente: string): number {
    return (this.gastoDoDia.get(agente) ?? 0) + (this.gastoDeFora.get(agente) ?? 0);
  }

  /** Os avisos de gasto (70%, 80% e o limite), uma vez no dia cada um. */
  private conferirGasto(a: AgenteDoProduto): void {
    const total = this.gastoTotal(a.agente);
    const limite = this.limite(a);
    const g = LIMITES_DOS_AGENTES.gasto;
    if (total >= limite * g.avisaEm) this.umaVezNoDia(a.agente, 'gasto_70', total);
    if (a.baratoProvado && total >= limite * g.baratoEm) this.umaVezNoDia(a.agente, 'gasto_80', total);
    if (total >= limite * g.paraEm) this.umaVezNoDia(a.agente, 'parou_gasto', total);
  }

  /** Uma chamada do agente: a assinatura do que ele pediu e um resumo do resultado (os dois viram resumo, nunca ficam). */
  chamada(agente: string, loja: string | null | undefined, assinatura: string, resultado: string): void {
    this.agente(agente);
    this.virarODia();
    const l = this.lojaDe(loja);
    const conta = this.conta(agente, loja);
    conta.chamadas += 1;
    const agora = this.relogio();
    const chave = `${agente}\u0000${l}\u0000${resumoCurto(assinatura)}`;
    const res = resumoCurto(resultado);
    const antes = this.repeticoes.get(chave);
    const vezes = antes && antes.resultado === res ? antes.vezes.filter((t) => agora - t < LIMITES_DOS_AGENTES.janelaMs) : [];
    vezes.push(agora);
    this.repeticoes.set(chave, { resultado: res, vezes });
    if (this.repeticoes.size > 2_000) this.limparJanelas(agora);
    const n = vezes.length;
    if (n >= 2) conta.repetidas += 1;
    const r = LIMITES_DOS_AGENTES.repetida;
    if (n === r.avisa) this.anotar(agente, l, 'repetida_aviso', n);
    if (n >= r.para) this.travar(agente, l, 'parou_repetida', n);
  }

  /** Um erro do agente (a IA falhou, a ferramenta deu erro). */
  erro(agente: string, loja?: string | null): void {
    this.agente(agente);
    this.virarODia();
    this.conta(agente, loja).erros += 1;
  }

  /** Outra porta recusou o pedido do agente (403, 409, 422 de outro produto). */
  recusa(agente: string, loja?: string | null): void {
    this.agente(agente);
    this.virarODia();
    const l = this.lojaDe(loja);
    this.conta(agente, loja).recusas += 1;
    const agora = this.relogio();
    const chave = `${agente}\u0000${l}`;
    const vezes = (this.recusasRecentes.get(chave) ?? []).filter((t) => agora - t < LIMITES_DOS_AGENTES.janelaMs);
    vezes.push(agora);
    this.recusasRecentes.set(chave, vezes);
    const r = LIMITES_DOS_AGENTES.recusas;
    if (vezes.length === r.avisa) this.anotar(agente, l, 'recusas_aviso', vezes.length);
    if (vezes.length >= r.para) this.travar(agente, l, 'parou_recusas', vezes.length);
  }

  /** O que vai ao hub agora: os agentes, os números de hoje (e os do dia que acabou, uma vez) e os eventos da fila. */
  relatorio(): RelatorioDosAgentes {
    this.virarODia();
    const agentes = [...this.agentes.values()].map((a) => ({ agente: a.agente, nome: a.nome, faz: a.faz, teto_centavos: a.tetoCentavos, barato_provado: a.baratoProvado }));
    // até 2.000 números por relatório (o que o hub aceita): os do dia que acabou primeiro; o resto vai no seguinte
    const numeros = [...this.fechadas, ...[...this.contas.values()].map((c) => this.numeros(c))].slice(0, 2_000);
    return { processo: this.processo, agentes, numeros, eventos: this.eventos.slice(0, 200) };
  }

  /** Há evento esperando o hub? (O cliente manda na hora; sem evento, a cada minuto.) */
  get temEvento(): boolean {
    return this.eventos.length > 0;
  }

  /**
   * O hub gravou o relatório: os eventos e os números do dia que acabou saem da fila; a suspeita que foi junto passa a
   * valer pela lista quando ela chegar à versão que o hub respondeu (`versaoDaParada`).
   */
  confirmar(r: RelatorioDosAgentes, versaoDaParada: number | null, gastoDoHub?: { dia: string; gasto: ReadonlyArray<{ agente: string; gasto_micro: number }> } | null): void {
    const codigos = new Set(r.eventos.map((e) => e.codigo));
    this.eventos = this.eventos.filter((e) => !codigos.has(e.codigo));
    const fechadasEnviadas = new Set(r.numeros);
    this.fechadas = this.fechadas.filter((n) => !fechadasEnviadas.has(n));
    this.hubConfirmou = true;
    this.virarODia();
    // o gasto dos outros processos = o total do hub menos o que este processo mandou neste relatório (o hub já somou)
    if (gastoDoHub && gastoDoHub.dia === this.dia) {
      for (const g of gastoDoHub.gasto) {
        const a = this.agentes.get(g.agente);
        if (!a || !Number.isSafeInteger(g.gasto_micro) || g.gasto_micro < 0) continue;
        const enviado = r.numeros.reduce((s, n) => (n.agente === g.agente && n.dia === this.dia ? s + n.gasto_micro : s), 0);
        this.gastoDeFora.set(g.agente, Math.max(0, g.gasto_micro - enviado));
        this.conferirGasto(a);
      }
    }
    if (versaoDaParada === null) return;
    for (const t of this.travas.values()) if (t.versaoHub === null && codigos.has(t.codigo)) t.versaoHub = versaoDaParada;
    this.aoLerLista(this.lista);
  }

  /** O hub recusou o formato (400): os eventos daquele relatório saem, contados; a suspeita segue valendo aqui. */
  descartar(r: RelatorioDosAgentes): void {
    const codigos = new Set(r.eventos.map((e) => e.codigo));
    const antes = this.eventos.length;
    this.eventos = this.eventos.filter((e) => !codigos.has(e.codigo));
    this.descartados += antes - this.eventos.length;
  }

  private agente(agente: string): AgenteDoProduto {
    const a = this.agentes.get(agente);
    if (!a) throw new Error(`agente não declarado: ${agente}`);
    return a;
  }

  private lojaDe(loja: string | null | undefined): string {
    if (loja === null || loja === undefined || loja === '') return '';
    if (!FORMA_DA_LOJA.test(loja)) throw new Error('a loja é o código dela no produto (letras, números e _ . : -, até 64)');
    return loja;
  }

  private limite(a: AgenteDoProduto): number {
    return limiteDoDia(this.lista?.limites?.find((l) => l.agente === a.agente), a.tetoCentavos, this.dia);
  }

  private conta(agente: string, loja: string | null | undefined): ContaDaLoja {
    const l = this.lojaDe(loja);
    const chave = `${agente}\u0000${l}`;
    let c = this.contas.get(chave);
    if (!c) {
      c = { dia: this.dia, agente, loja: l, gasto_micro: 0, chamadas: 0, erros: 0, recusas: 0, repetidas: 0 };
      this.contas.set(chave, c);
    }
    return c;
  }

  private numeros(c: ContaDaLoja): NumerosDoAgente {
    const a = this.agente(c.agente);
    const gasto = this.gastoTotal(c.agente);
    const limite = this.limite(a);
    const n: NumerosDoAgente = {
      ...c,
      barato: a.baratoProvado && gasto >= limite * LIMITES_DOS_AGENTES.gasto.baratoEm && gasto < limite,
      parado_gasto: gasto >= limite * LIMITES_DOS_AGENTES.gasto.paraEm,
    };
    if (c.loja && this.nomeDaLoja) {
      let nome: string | null | undefined;
      try {
        nome = this.nomeDaLoja(c.loja);
      } catch {
        nome = null; // o nome é só para a tela: sem ele, vai o código
      }
      if (typeof nome === 'string' && nome.trim()) n.loja_nome = nome.trim().slice(0, 120);
    }
    return n;
  }

  /** A trava por suspeita que ainda vale aqui (nula: nenhuma): a da loja ou a do agente inteiro. */
  private travaAtiva(agente: string, loja: string): string | null {
    for (const l of loja ? [loja, ''] : ['']) {
      const t = this.travas.get(`${agente}\u0000${l}`);
      if (t && (t.versaoHub === null || !this.lista || this.lista.versao < t.versaoHub)) return l;
    }
    return null;
  }

  private travar(agente: string, loja: string, tipo: TravaDaLoja['tipo'], n: number): void {
    const chave = `${agente}\u0000${loja}`;
    if (this.travas.has(chave)) return;
    const codigo = this.anotar(agente, loja, tipo, n);
    this.travas.set(chave, { tipo, codigo, versaoHub: null });
  }

  private umaVezNoDia(agente: string, tipo: TipoDeEventoDoAgente, numero: number): void {
    const chave = `${agente}:${tipo}`;
    if (this.avisados.has(chave)) return;
    this.avisados.add(chave);
    this.anotar(agente, '', tipo, numero);
  }

  private anotar(agente: string, loja: string, tipo: TipoDeEventoDoAgente, numero: number): string {
    const codigo = `ag_${randomUUID().replace(/-/g, '')}`;
    const e: EventoDoAgente = { codigo, agente, tipo, numero, ocorrido_em: new Date(this.relogio()).toISOString() };
    if (loja) e.loja = loja;
    this.eventos.push(e);
    if (this.eventos.length > this.tetoDeEventos) {
      const sobra = this.eventos.length - this.tetoDeEventos;
      this.eventos.splice(0, sobra);
      this.descartados += sobra;
    }
    return codigo;
  }

  private limparJanelas(agora: number): void {
    for (const [chave, r] of this.repeticoes) {
      const ultima = r.vezes[r.vezes.length - 1] ?? 0;
      if (agora - ultima >= LIMITES_DOS_AGENTES.janelaMs) this.repeticoes.delete(chave);
    }
  }

  /** A meia-noite de Brasília: os números do dia vão uma vez ao hub, e as contas, o gasto e as janelas recomeçam. */
  private virarODia(): void {
    const hoje = diaDeBrasilia(this.relogio());
    if (hoje === this.dia) return;
    for (const c of this.contas.values()) this.fechadas.push(this.numeros(c));
    if (this.fechadas.length > 2_000) this.fechadas.splice(0, this.fechadas.length - 2_000);
    this.dia = hoje;
    this.contas = new Map();
    this.gastoDoDia = new Map();
    this.gastoDeFora = new Map();
    this.avisados = new Set();
    this.repeticoes = new Map();
    this.recusasRecentes = new Map();
    // a suspeita que o hub nunca recebeu (o hub de antes, sem a rota) não segura o agente para sempre: vale até a
    // meia-noite; a que o hub recebeu segue pela lista, e só a Diretoria religa
    if (!this.hubConfirmou) for (const [chave, t] of this.travas) if (t.versaoHub === null) this.travas.delete(chave);
  }
}

const ehDiaValido = (v: unknown): v is string => typeof v === 'string' && FORMA_DO_DIA.test(v);
function limitesValidos(v: unknown): v is LimiteDoAgente[] {
  return (
    Array.isArray(v) &&
    v.every((x: unknown) => {
      const l = x as { agente?: unknown; teto_centavos?: unknown; extra?: unknown } | null;
      if (!l || typeof l.agente !== 'string' || typeof l.teto_centavos !== 'number' || !Number.isInteger(l.teto_centavos) || l.teto_centavos < 1) return false;
      if (l.extra === null || l.extra === undefined) return true;
      const e = l.extra as { dia?: unknown; centavos?: unknown };
      return ehDiaValido(e.dia) && typeof e.centavos === 'number' && Number.isInteger(e.centavos) && e.centavos >= 0;
    })
  );
}

// A lista de aplicativos de PARCEIRO aprovados pela DMS (F4, parte B; decisões F4-2, F4-5 e F4-6). Só acrescenta
// parceiro: os produtos DMS seguem na lista do código de cada produto, que vence (um client_id que o código conhece é
// `dms`, mesmo se aparecer aqui). A lista diz o que a DMS aprovou; o teto da classe `parceiro` continua no código do
// produto (`permissoesEfetivas`, Padrão §1), e quem para um aplicativo é a lista de parada (nível `aplicativo`, alvo =
// o client_id), não a saída desta lista.

/** A permissão do recurso do hub para ler a lista de aprovados. Vai num token À PARTE: o registro, a parada e a batida não dependem dela. */
export const PERMISSAO_APLICATIVOS_HUB = 'aplicativos.ler';

/** A etapa do aplicativo de parceiro (F4-6): teste com até 3 lojas, só leitura e sem dado pessoal; depois, produção. */
export type EtapaDoParceiro = 'teste' | 'producao';

export type AplicativoAprovado = {
  /** O client_id do aplicativo de produção no DMS ID (o `client_id` do token), criado pelo console na aprovação (F4-5). */
  aplicativo: string;
  nome: string;
  /** O que o dono da loja lê na tela do clique (Padrão §3). */
  para_que_serve: string;
  /** A empresa conferida pela DMS: o selo "verificado pela DMS" é a própria aprovação. */
  empresa: { razao_social: string; cnpj: string };
  etapa: EtapaDoParceiro;
  /**
   * Só as permissões APROVADAS, com o motivo que o parceiro declarou (o dono da loja lê) e se ela é NECESSÁRIA para o
   * aplicativo funcionar; as opcionais aparecem desligadas na tela do clique (F4-14, 0.9.0).
   */
  permissoes: Array<{ nome: string; motivo: string; necessaria: boolean }>;
  /** Os endereços de volta da autorização por clique (https). */
  enderecos_de_volta: string[];
  /**
   * As BASES de onde o aplicativo pode receber avisos (Padrão §9; F4-11, 0.9.0): https, caminho terminado em barra; o
   * endereço do aviso é a base + UM trecho (o id da ligação no aplicativo), pela regra de `destinoAvisoPermitido`.
   */
  bases_dos_avisos: string[];
  /** Na etapa de teste, 3 lojas por APLICATIVO, somando todas as empresas (F4-12); na produção, nulo (sem teto do hub). */
  lojas_max: number | null;
  so_leitura: boolean;
  dado_pessoal: boolean;
  aprovado_em: string;
};
export type ListaDeAprovados = { versao: number; itens: AplicativoAprovado[] };

const ehListaDeTextos = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** A lista veio no formato do hub (o produto não usa uma lista torta: fica com a anterior). */
export function listaDeAprovadosValida(v: unknown): v is ListaDeAprovados {
  if (!v || typeof v !== 'object') return false;
  const l = v as { versao?: unknown; itens?: unknown };
  if (typeof l.versao !== 'number' || !Number.isInteger(l.versao) || !Array.isArray(l.itens)) return false;
  return l.itens.every((i: unknown) => {
    const a = i as Record<string, unknown> | null;
    if (!a || typeof a !== 'object') return false;
    const empresa = a.empresa as { razao_social?: unknown; cnpj?: unknown } | null;
    const permissoes = a.permissoes;
    return (
      typeof a.aplicativo === 'string' &&
      a.aplicativo.length > 0 &&
      typeof a.nome === 'string' &&
      typeof a.para_que_serve === 'string' &&
      !!empresa &&
      typeof empresa.razao_social === 'string' &&
      typeof empresa.cnpj === 'string' &&
      (a.etapa === 'teste' || a.etapa === 'producao') &&
      Array.isArray(permissoes) &&
      permissoes.every((p: unknown) => {
        const x = p as { nome?: unknown; motivo?: unknown; necessaria?: unknown } | null;
        return !!x && typeof x.nome === 'string' && typeof x.motivo === 'string' && typeof x.necessaria === 'boolean';
      }) &&
      ehListaDeTextos(a.enderecos_de_volta) &&
      ehListaDeTextos(a.bases_dos_avisos) &&
      (a.lojas_max === null || (typeof a.lojas_max === 'number' && Number.isInteger(a.lojas_max) && a.lojas_max > 0)) &&
      typeof a.so_leitura === 'boolean' &&
      typeof a.dado_pessoal === 'boolean' &&
      typeof a.aprovado_em === 'string'
    );
  });
}

/** O aplicativo de parceiro aprovado para este client_id, ou nulo (desconhecido para o hub: o produto recusa parceiro). */
export function aprovadoQueVale(lista: ListaDeAprovados | null, aplicativo: string | null | undefined): AplicativoAprovado | null {
  if (!lista || !aplicativo) return null;
  return lista.itens.find((i) => i.aplicativo === aplicativo) ?? null;
}

/**
 * O que sai da mensagem de erro antes de ir ao hub (Padrão §11): segredo e token, e-mail, endereço com parâmetros,
 * identificador, documento, telefone e número longo. Toda expressão é linear (sem repetição aninhada) e o texto é
 * cortado antes, então o custo é limitado.
 */
const LIMPEZAS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer <token>'],
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '<token>'],
  [/\b(?:rct_it|dms_lg|dms_ap|whsec)_[A-Za-z0-9_-]+/g, '<segredo>'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, '<e-mail>'],
  [/(\bhttps?:\/\/[^\s?#]+)[?#]\S*/gi, '$1?…'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>'],
  [/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, '<documento>'],
  // CNPJ com pontuação, também o com letras (12 letras ou números e 2 dígitos: "12.ABC.345/01DE-35", a partir de 07/2026)
  [/\b[0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-\d{2}\b/gi, '<documento>'],
  // CNPJ com letras sem pontuação: 12 maiúsculas ou números, com pelo menos uma letra e um número, e 2 dígitos; o só de
  // números fica para a linha do "número longo"
  [/\b(?=[0-9A-Z]{0,11}[A-Z])(?=[0-9A-Z]{0,11}\d)[0-9A-Z]{12}\d{2}\b/g, '<documento>'],
  // telefone com o DDD separado ("(21) 3456-7890", "+55 21 9…"), celular sem separador (DDD + 9 + 8 dígitos) e número
  // local com hífen; sequência de dígitos sem forma de telefone vira "número" na linha seguinte
  [/(?<!\d)(?:\+?55[\s-]?)?(?:\(\d{2}\)[\s-]?|\d{2}[\s-])9?\d{4}[\s-]?\d{4}(?!\d)/g, '<telefone>'],
  [/(?<!\d)(?:\+?55)?\d{2}9\d{8}(?!\d)/g, '<telefone>'],
  [/(?<!\d)9?\d{4}-\d{4}(?!\d)/g, '<telefone>'],
  [/\d{6,}/g, '<número>'],
];

export function limparMensagem(texto: unknown, maximo = 300): string {
  let t = String(texto ?? '').slice(0, 2000);
  for (const [expressao, troca] of LIMPEZAS) t = t.replace(expressao, troca);
  t = t.replace(/\s+/g, ' ').trim();
  if (!t) return '(sem mensagem)';
  return t.length > maximo ? `${t.slice(0, maximo - 1)}…` : t;
}

type EventoErroHub = {
  evento_id: string;
  ocorrido_em: string;
  origem: OrigemErro;
  tipo: string;
  mensagem: string;
  lugar: string;
  versao: string;
  codigo?: string;
  quantidade: number;
};

export type OpcoesClienteHub = {
  /** O endereço do hub (`https://hub.dmstecnologias.com`). */
  url: string;
  /** O identificador do recurso do hub no DMS ID: o destino do token. */
  recurso: string;
  /** O cliente do DMS ID do produto (o aplicativo dele, com o segredo na configuração do servidor). */
  dmsId: ClienteDmsId;
  produto: Produto;
  /** A versão no ar (o commit), na batida e em cada erro. */
  versao: string;
  iniciadoEm?: Date;
  /** A chave própria "aceitar integrações" do produto: vai na batida. */
  aceitaIntegracoes?: () => boolean;
  /** A última lista de parada que o produto guardou: vale até o hub responder. */
  listaInicial?: ListaDeParada | null;
  /** Quando a lista muda (para o produto guardar a cópia). */
  aoMudarLista?: (lista: ListaDeParada) => void;
  /** Cada falha de envio ou de leitura, com o motivo (sem dado). */
  aoFalhar?: (motivo: string) => void;
  /**
   * Ler a lista de aplicativos de parceiro aprovados (0.8.0; F4, parte B). Só com esta opção o cliente pede o token com
   * `aplicativos.ler` (um token à parte) e lê a lista: ao iniciar e quando a batida mostra versão mais nova. `inicial`
   * é a cópia que o produto guardou (vale até o hub responder); `aoMudar`, para ele guardar a nova.
   */
  aprovados?: { inicial?: ListaDeAprovados | null; aoMudar?: (lista: ListaDeAprovados) => void };
  buscar?: typeof fetch;
  relogio?: () => number;
  tempoLimiteMs?: number;
  /** Quantas chamadas e quantos erros diferentes esperam no máximo; acima disso, sai o mais velho (e conta). */
  tetoDaFila?: number;
  intervalos?: { paradaMs?: number; envioMs?: number; batidaMs?: number };
  /**
   * As contas dos agentes do produto (0.16.0). Com elas, o cliente lê a lista de parada com os agentes e os limites de
   * gasto (`/api/v1/parada?agentes=1`), passa cada lista às contas e manda os números ao hub (`POST /api/v1/agentes`):
   * na hora, quando há evento; senão, a cada minuto. O hub de antes responde 404: espera `PAUSA_AGENTES_SEM_ROTA_MS`.
   */
  agentes?: ContasDosAgentes;
};

const LOTE_REGISTRO = 500;
const LOTE_ERROS = 200;
const LOTE_AVISOS = 500;
const LOTE_ACOES = 100;
/** O hub que ainda não tem a rota dos avisos (404): o cliente para de mandar avisos por este tempo, e as chamadas seguem. */
export const PAUSA_AVISOS_SEM_ROTA_MS = 30 * 60_000;
/**
 * O hub que ainda não tem a rota das mudanças de pedido (404, antes da 0.7.0): o cliente espera este tempo e tenta de
 * novo. As mudanças ficam na fila (são eventos de segurança), até o teto dela.
 */
export const PAUSA_ACOES_SEM_ROTA_MS = 30 * 60_000;
/** O hub que ainda não tem a rota da lista de aprovados (404, antes da 0.8.0): o cliente espera este tempo e lê de novo. */
export const PAUSA_APROVADOS_SEM_ROTA_MS = 30 * 60_000;
/**
 * O hub que ainda não recebe "quem pediu a quem" (404, antes da 0.17.0 ou sem a migration 0018): como os avisos, o que
 * estava na fila sai (contado) e o cliente para de anotar pedidos por este tempo. O resto segue.
 */
export const PAUSA_PEDIDOS_SEM_ROTA_MS = 30 * 60_000;

const motivoDe = (erro: unknown) => (erro instanceof ErroDmsId ? erro.message : erro instanceof Error ? `${erro.name}: ${erro.message}`.slice(0, 200) : String(erro).slice(0, 200));

function listaValida(v: unknown): v is ListaDeParada {
  if (!v || typeof v !== 'object') return false;
  const l = v as { versao?: unknown; itens?: unknown; limites?: unknown };
  if (typeof l.versao !== 'number' || !Array.isArray(l.itens)) return false;
  if (l.limites !== undefined && !limitesValidos(l.limites)) return false;
  return l.itens.every((i: unknown) => {
    const x = i as { nivel?: unknown; produto?: unknown; alvo?: unknown; loja?: unknown; causa?: unknown } | null;
    if (!x || (x.produto !== null && typeof x.produto !== 'string') || (x.alvo !== null && typeof x.alvo !== 'string')) return false;
    // o agente (0.16.0): produto, alvo, a causa e a loja (nula = todas)
    if (x.nivel === 'agente') return typeof x.produto === 'string' && typeof x.alvo === 'string' && (x.causa === 'dms' || x.causa === 'suspeita') && (x.loja === null || x.loja === undefined || typeof x.loja === 'string');
    return ['geral', 'aplicativo', 'ligacao', 'ferramenta'].includes(String(x.nivel));
  });
}

/**
 * O cliente do hub, um por processo do produto. `registrar`, `registrarAviso`, `registrarAcao` e `erro` só anotam (nunca
 * esperam o hub nem falham a chamada do produto); o envio sai em lote a cada 5 s. `parado` e `avisoParado` decidem pela
 * última lista recebida (lida a cada 15 s, só quando muda): se o hub cair, vale a cópia. `iniciar` liga os relógios;
 * `parar` os desliga e manda o que falta.
 */
/** O que um vigia do produto viu (a fila de achados do hub; 0.14.0). Sem `evidencia`, só como `suspeita`. */
export interface AchadoDoVigia {
  /** Em minúsculas, com _: `segredo_no_codigo`. */
  regra: string;
  /** O problema, sempre o mesmo texto para o mesmo problema (até 120). */
  chave: string;
  /** A versão ou o código do lugar: mudou, o "não se aplica" de antes deixa de valer. */
  alvo?: string;
  assunto: 'codigo' | 'peca' | 'servidor' | 'chave' | 'contrato' | 'agente';
  gravidade: 'critica' | 'alta' | 'media' | 'baixa' | 'suspeita';
  titulo: string;
  consequencia: string;
  /** O resumo da prova. Nunca o passo a passo de uma falha aberta: esse fica no repositório privado, e aqui vai o caminho. */
  evidencia?: string;
  prova_em?: string;
  conserto?: string;
}
/** A volta inteira, ou a que falhou (aí nenhum achado muda). `regras_conferidas`: só as que a volta olhou por INTEIRO. */
export type VoltaDoVigia = { vigia: string; regras_conferidas?: string[]; achados: AchadoDoVigia[] } | { vigia: string; erro: string };
/** O achado que já existia na lista do produto, com o que uma pessoa decidiu lá. */
export interface AchadoComHistoria extends AchadoDoVigia {
  aberto_em: string;
  visto_em: string;
  vezes: number;
  decisao?: { em: string; tarefa: string } | { em: string; desfecho: 'corrigido' | 'nao_se_aplica'; motivo: string };
}
/** O que o hub diz de um achado que este produto entregou. */
export interface AchadoNoHub {
  chave: string;
  codigo: string;
  situacao: 'decidir' | 'tarefa' | 'prova' | 'fechado';
  desfecho: 'corrigido' | 'nao_se_aplica' | 'alarme_falso' | null;
  motivo: string | null;
  tarefa: string | null;
  vale_ate: string | null;
  visto_em: string;
  fechado_em: string | null;
}
/** `sem_fila`: o hub de antes da fila (404). `recusado`: o formato não serve, repetir não adianta. `depois`: tentar de novo. */
export type ResultadoDaEntrega = 'ok' | 'sem_fila' | 'recusado' | 'depois';

const SITUACOES_NO_HUB: readonly string[] = ['decidir', 'tarefa', 'prova', 'fechado'];
function achadoNoHubValido(a: unknown): a is AchadoNoHub {
  if (!a || typeof a !== 'object') return false;
  const x = a as Record<string, unknown>;
  return typeof x.chave === 'string' && typeof x.codigo === 'string' && typeof x.situacao === 'string' && SITUACOES_NO_HUB.includes(x.situacao) && (x.situacao !== 'fechado' || typeof x.desfecho === 'string');
}

export class ClienteHub {
  private readonly url: string;
  private readonly recurso: string;
  private readonly dmsId: ClienteDmsId;
  private readonly produto: Produto;
  private readonly versao: string;
  private readonly iniciadoEm: Date;
  private readonly aceitaIntegracoes: (() => boolean) | undefined;
  private readonly aoMudarLista: ((lista: ListaDeParada) => void) | undefined;
  private readonly aoFalhar: ((motivo: string) => void) | undefined;
  private readonly lerAprovadosLigado: boolean;
  private readonly aoMudarAprovados: ((lista: ListaDeAprovados) => void) | undefined;
  private aprovadosLista: ListaDeAprovados | null;
  private aprovadosLidaEm: number | null = null;
  private aprovadosParadosAte = 0;
  private readonly buscar: typeof fetch;
  private readonly relogio: () => number;
  private readonly tempoLimiteMs: number;
  private readonly teto: number;
  private readonly intervalos: { paradaMs: number; envioMs: number; batidaMs: number };
  private chamadas: ChamadaRegistrada[] = [];
  private avisos: AvisoRegistrado[] = [];
  private avisosParadosAte = 0;
  private acoes: AcaoRegistrada[] = [];
  private acoesParadasAte = 0;
  private pedidos: PedidoRegistrado[] = [];
  private pedidosParadosAte = 0;
  private readonly errosNovos = new Map<string, EventoErroHub>();
  private errosEmEspera: EventoErroHub[] = [];
  private lista: ListaDeParada | null;
  private listaLidaEm: number | null = null;
  private descartadas = 0;
  private esperarAte = 0;
  private ultimaFalha: string | null = null;
  private emEnvio: Promise<{ chamadas: number; erros: number; avisos: number; acoes: number; agentes?: number; pedidos?: number }> | null = null;
  private readonly relogios: Array<ReturnType<typeof setInterval>> = [];
  private readonly contas: ContasDosAgentes | undefined;
  private agentesParadosAte = 0;
  private agentesEnviadosEm: number | null = null;

  constructor(o: OpcoesClienteHub) {
    this.url = o.url.replace(/\/+$/, '');
    this.recurso = o.recurso;
    this.dmsId = o.dmsId;
    this.produto = o.produto;
    this.versao = o.versao;
    this.iniciadoEm = o.iniciadoEm ?? new Date();
    this.aceitaIntegracoes = o.aceitaIntegracoes;
    this.aoMudarLista = o.aoMudarLista;
    this.aoFalhar = o.aoFalhar;
    this.buscar = o.buscar ?? fetch;
    this.relogio = o.relogio ?? Date.now;
    this.tempoLimiteMs = o.tempoLimiteMs ?? 5_000;
    this.teto = o.tetoDaFila ?? 5_000;
    this.intervalos = { paradaMs: o.intervalos?.paradaMs ?? 15_000, envioMs: o.intervalos?.envioMs ?? 5_000, batidaMs: o.intervalos?.batidaMs ?? 60_000 };
    this.lista = o.listaInicial ?? null;
    this.lerAprovadosLigado = !!o.aprovados;
    this.aoMudarAprovados = o.aprovados?.aoMudar;
    this.aprovadosLista = o.aprovados?.inicial ?? null;
    this.contas = o.agentes;
    if (this.contas) this.contas.aoLerLista(this.lista);
  }

  /**
   * O agente pode agir agora, nesta loja? (0.16.0; só com a opção `agentes`.) Pela última lista de parada (a parada de
   * todas as lojas ou da loja dele), pela suspeita que o produto acabou de achar e pelo gasto do dia.
   */
  agente(agente: string, loja?: string | null): PodeAgir {
    if (!this.contas) throw new Error('o cliente do hub foi criado sem a opção agentes');
    return this.contas.podeAgir(agente, loja);
  }

  /** Anota uma chamada para o registro central. */
  registrar(c: ChamadaRegistrada): void {
    this.chamadas.push(c);
    if (this.chamadas.length > this.teto) {
      const sobra = this.chamadas.length - this.teto;
      this.chamadas.splice(0, sobra);
      this.descartadas += sobra;
    }
  }

  /**
   * Anota um aviso mandado, para o registro do hub (0.4.0). Com o hub que ainda não recebe avisos (respondeu 404 na
   * rota), o aviso é descartado, contando, até a pausa acabar: as chamadas e os erros seguem como sempre.
   */
  registrarAviso(a: AvisoRegistrado): void {
    if (this.relogio() < this.avisosParadosAte) {
      this.descartadas += 1;
      return;
    }
    this.avisos.push(a);
    if (this.avisos.length > this.teto) {
      const sobra = this.avisos.length - this.teto;
      this.avisos.splice(0, sobra);
      this.descartadas += sobra;
    }
  }

  /**
   * Anota uma mudança de situação de um pedido de ação, para a cadeia de eventos do hub (0.7.0; `acaoParaRegistro` monta).
   * Com o hub que ainda não tem a rota (404), a mudança fica na fila e espera: é evento de segurança.
   */
  registrarAcao(a: AcaoRegistrada): void {
    this.acoes.push(a);
    if (this.acoes.length > this.teto) {
      const sobra = this.acoes.length - this.teto;
      this.acoes.splice(0, sobra);
      this.descartadas += sobra;
    }
  }

  /**
   * Anota um pedido entre produtos de que este produto fez parte, para "Quem pediu a quem" (0.17.0; `pedidoDeUmaIda`
   * monta o caso comum). O registro fora do formato sai aqui, contado, para não fazer o hub recusar o lote inteiro. Com o
   * hub que ainda não recebe pedidos (404), o pedido é descartado, contando, até a pausa acabar — como os avisos.
   */
  registrarPedido(p: PedidoRegistrado): void {
    const problema = problemaDoPedidoRegistrado(p, this.produto);
    if (problema !== null) {
      this.descartadas += 1;
      this.falhou(`o pedido entre produtos ficou fora do registro: ${problema}`);
      return;
    }
    if (this.relogio() < this.pedidosParadosAte) {
      this.descartadas += 1;
      return;
    }
    this.pedidos.push(p);
    if (this.pedidos.length > this.teto) {
      const sobra = this.pedidos.length - this.teto;
      this.pedidos.splice(0, sobra);
      this.descartadas += sobra;
    }
  }

  /**
   * A parada que vale para um aviso, pela última lista recebida (nula: pode mandar). Confere o aplicativo que recebe,
   * cada prefixo do acesso (a chave e a ligação, quando as duas existem) e a ferramenta `aviso <tipo>`.
   */
  avisoParado(a: { aplicativo: string; ligacaoPrefixos?: readonly (string | null | undefined)[]; tipo: string }): ItemDeParada | null {
    const ferramenta = ferramentaDoAviso(a.tipo);
    const prefixos = (a.ligacaoPrefixos ?? []).filter((p): p is string => typeof p === 'string' && p.length > 0);
    if (!prefixos.length) return paradaQueVale(this.lista, this.produto, { aplicativo: a.aplicativo, ferramenta });
    for (const ligacaoPrefixo of prefixos) {
      const p = paradaQueVale(this.lista, this.produto, { aplicativo: a.aplicativo, ligacaoPrefixo, ferramenta });
      if (p) return p;
    }
    return null;
  }

  /** Anota um erro. A mensagem, o tipo e o lugar saem limpos; o mesmo erro antes do envio só soma a quantidade. */
  erro(e: ErroDoProduto): void {
    const tipo = limparMensagem(e.tipo, 80);
    const mensagem = limparMensagem(e.mensagem, 300);
    const lugar = limparMensagem(e.lugar, 200);
    const chave = `${e.origem}\n${tipo}\n${lugar}\n${mensagem}`;
    const ja = this.errosNovos.get(chave);
    if (ja) {
      ja.quantidade += 1;
      return;
    }
    if (this.errosNovos.size >= this.teto) {
      this.descartadas += 1;
      return;
    }
    const codigo = e.codigo && /^[A-Za-z0-9_.:-]{6,100}$/.test(e.codigo) ? e.codigo : undefined;
    this.errosNovos.set(chave, {
      evento_id: randomUUID(),
      ocorrido_em: new Date(e.quando ? e.quando.getTime() : this.relogio()).toISOString(),
      origem: e.origem,
      tipo,
      mensagem,
      lugar,
      versao: this.versao.slice(0, 80),
      ...(codigo ? { codigo } : {}),
      quantidade: 1,
    });
  }

  /** A parada que vale para esta chamada, pela última lista recebida (nula: pode atender). */
  parado(c: ChamadaAtendida): ItemDeParada | null {
    return paradaQueVale(this.lista, this.produto, c);
  }

  /** O aplicativo de parceiro aprovado para este client_id, pela última lista recebida (só com a opção `aprovados`). */
  aprovado(aplicativo: string | null | undefined): AplicativoAprovado | null {
    return aprovadoQueVale(this.aprovadosLista, aplicativo);
  }

  get estado(): {
    fila: number;
    avisos: number;
    acoes: number;
    erros: number;
    descartadas: number;
    paradaVersao: number | null;
    paradaLidaEm: number | null;
    aprovadosVersao: number | null;
    aprovadosLidaEm: number | null;
    ultimaFalha: string | null;
  } {
    return {
      fila: this.chamadas.length,
      avisos: this.avisos.length,
      acoes: this.acoes.length,
      erros: this.errosNovos.size + this.errosEmEspera.length,
      descartadas: this.descartadas,
      paradaVersao: this.lista ? this.lista.versao : null,
      paradaLidaEm: this.listaLidaEm,
      aprovadosVersao: this.aprovadosLista ? this.aprovadosLista.versao : null,
      aprovadosLidaEm: this.aprovadosLidaEm,
      ultimaFalha: this.ultimaFalha,
    };
  }

  private falhou(motivo: string): void {
    this.ultimaFalha = motivo;
    if (this.aoFalhar) this.aoFalhar(motivo);
  }

  /**
   * Um pedido ao hub com o token do DMS ID; o 401 joga o token fora e tenta uma vez de novo. A lista de aprovados vai com
   * outro conjunto de permissões (outro token, guardado à parte pelo cliente do DMS ID).
   */
  private async pedir(metodo: string, caminho: string, corpo?: unknown, cabecalhos: Record<string, string> = {}, permissoes: readonly string[] = PERMISSOES_HUB): Promise<Response> {
    let ultima: Response | null = null;
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      const token = await this.dmsId.token(this.recurso, permissoes);
      ultima = await this.buscar(`${this.url}${caminho}`, {
        method: metodo,
        headers: { authorization: `Bearer ${token}`, ...(corpo === undefined ? {} : { 'content-type': 'application/json' }), ...cabecalhos },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
        signal: AbortSignal.timeout(this.tempoLimiteMs),
      });
      if (ultima.status !== 401 || tentativa === 1) return ultima;
      await ultima.arrayBuffer().catch(() => null);
      this.dmsId.esquecer(this.recurso, permissoes);
    }
    return ultima as Response;
  }

  /**
   * Manda um lote. 'ok' tira da fila; 'descartar' (o hub recusou o formato) também tira, contando; 'sem_rota' (404) e
   * o resto ficam. Os avisos e as mudanças de pedido tratam o 404 de outro jeito (o hub de antes não tem a rota deles).
   */
  private async mandar(caminho: string, corpo: unknown): Promise<'ok' | 'descartar' | 'depois' | 'sem_rota'> {
    let r: Response;
    try {
      r = await this.pedir('POST', caminho, corpo);
    } catch (erro) {
      this.falhou(`sem resposta do hub em ${caminho} (${motivoDe(erro)})`);
      return 'depois';
    }
    if (r.ok) {
      await r.arrayBuffer().catch(() => null);
      return 'ok';
    }
    const j = (await r.json().catch(() => null)) as { detail?: unknown } | null;
    const detalhe = j && typeof j.detail === 'string' ? `: ${j.detail.slice(0, 160)}` : '';
    this.falhou(`o hub respondeu ${r.status} em ${caminho}${detalhe}`);
    if (r.status === 429) {
      const seg = Number(r.headers.get('retry-after'));
      this.esperarAte = this.relogio() + (Number.isFinite(seg) && seg > 0 ? seg : 60) * 1000;
    }
    if (r.status === 404) return 'sem_rota';
    return r.status === 400 || r.status === 413 ? 'descartar' : 'depois';
  }

  /** Manda o que está na fila (registro, avisos, mudanças de pedido e erros, em lotes). Dois envios ao mesmo tempo viram um. */
  enviar(): Promise<{ chamadas: number; erros: number; avisos: number; acoes: number; agentes?: number; pedidos?: number }> {
    if (this.emEnvio) return this.emEnvio;
    this.emEnvio = this.enviarAgora().finally(() => {
      this.emEnvio = null;
    });
    return this.emEnvio;
  }

  private async enviarAgora(): Promise<{ chamadas: number; erros: number; avisos: number; acoes: number; agentes?: number; pedidos?: number }> {
    const feito: { chamadas: number; erros: number; avisos: number; acoes: number; agentes?: number; pedidos?: number } = { chamadas: 0, erros: 0, avisos: 0, acoes: 0 };
    if (this.contas) feito.agentes = 0;
    if (this.relogio() < this.esperarAte) return feito;
    while (this.chamadas.length) {
      const lote = this.chamadas.slice(0, LOTE_REGISTRO);
      const r = await this.mandar('/api/v1/registro', { chamadas: lote });
      if (r === 'depois' || r === 'sem_rota') break;
      // tira pelo próprio item: o que chegou durante o envio (ou saiu pelo teto) não se confunde com o lote
      const enviadas = new Set(lote);
      this.chamadas = this.chamadas.filter((c) => !enviadas.has(c));
      if (r === 'ok') feito.chamadas += lote.length;
      else this.descartadas += lote.length;
    }
    // Os avisos vão por rota própria: o hub de antes responde 404 a ela, e o que estava na fila sai (contado) até a
    // pausa acabar. As chamadas acima e os erros abaixo não dependem disso.
    while (this.avisos.length && this.relogio() >= this.esperarAte && this.relogio() >= this.avisosParadosAte) {
      const lote = this.avisos.slice(0, LOTE_AVISOS);
      const r = await this.mandar('/api/v1/avisos', { avisos: lote });
      if (r === 'depois') break;
      if (r === 'sem_rota') {
        this.avisosParadosAte = this.relogio() + PAUSA_AVISOS_SEM_ROTA_MS;
        this.descartadas += this.avisos.length;
        this.avisos = [];
        break;
      }
      const enviados = new Set(lote);
      this.avisos = this.avisos.filter((a) => !enviados.has(a));
      if (r === 'ok') feito.avisos += lote.length;
      else this.descartadas += lote.length;
    }
    // As mudanças dos pedidos de ação (0.7.0) também vão por rota própria, mas são eventos de segurança: com o hub de
    // antes (404), ficam na fila e esperam a pausa, em vez de sair como os avisos.
    while (this.acoes.length && this.relogio() >= this.esperarAte && this.relogio() >= this.acoesParadasAte) {
      const lote = this.acoes.slice(0, LOTE_ACOES);
      const r = await this.mandar('/api/v1/acoes', { acoes: lote });
      if (r === 'depois') break;
      if (r === 'sem_rota') {
        this.acoesParadasAte = this.relogio() + PAUSA_ACOES_SEM_ROTA_MS;
        break;
      }
      const enviadas = new Set(lote);
      this.acoes = this.acoes.filter((x) => !enviadas.has(x));
      if (r === 'ok') feito.acoes += lote.length;
      else this.descartadas += lote.length;
    }
    // Os números dos agentes (0.16.0): na hora, quando há evento (a suspeita tem pressa de virar parada no hub); senão,
    // a cada minuto, que é o "deu notícia" da tela. O hub de antes (404) faz esperar a pausa; as contas seguem aqui.
    const contas = this.contas;
    if (contas && this.relogio() >= this.esperarAte && this.relogio() >= this.agentesParadosAte) {
      const minuto = this.agentesEnviadosEm === null || this.relogio() - this.agentesEnviadosEm >= 60_000;
      if (contas.temEvento || minuto) feito.agentes = await this.mandarAgentes(contas);
    }
    // Quem pediu a quem (0.17.0), por rota própria. O hub de antes (404) faz o que estava na fila sair, contado, e o
    // cliente para de anotar pedidos até a pausa acabar — como os avisos. O resto do envio não depende disso.
    if (this.pedidos.length) feito.pedidos = 0;
    while (this.pedidos.length && this.relogio() >= this.esperarAte && this.relogio() >= this.pedidosParadosAte) {
      const lote = this.pedidos.slice(0, LOTE_PEDIDOS);
      const r = await this.mandar('/api/v1/pedidos', { pedidos: lote });
      if (r === 'depois') break;
      if (r === 'sem_rota') {
        this.pedidosParadosAte = this.relogio() + PAUSA_PEDIDOS_SEM_ROTA_MS;
        this.descartadas += this.pedidos.length;
        this.pedidos = [];
        break;
      }
      const enviados = new Set(lote);
      this.pedidos = this.pedidos.filter((p) => !enviados.has(p));
      if (r === 'ok') feito.pedidos = (feito.pedidos ?? 0) + lote.length;
      else this.descartadas += lote.length;
    }
    // o erro que sai num lote não soma mais: a repetição do envio leva o mesmo evento_id (o hub não conta duas vezes)
    if (this.errosNovos.size) {
      this.errosEmEspera.push(...this.errosNovos.values());
      this.errosNovos.clear();
    }
    while (this.errosEmEspera.length && this.relogio() >= this.esperarAte) {
      const lote = this.errosEmEspera.slice(0, LOTE_ERROS);
      const r = await this.mandar('/api/v1/erros', { erros: lote });
      if (r === 'depois' || r === 'sem_rota') break;
      const enviados = new Set(lote);
      this.errosEmEspera = this.errosEmEspera.filter((e) => !enviados.has(e));
      if (r === 'ok') feito.erros += lote.length;
      else this.descartadas += lote.length;
    }
    return feito;
  }

  /**
   * Lê a lista de parada (só quando muda: ETag). Falhou: fica a última. Com as contas dos agentes (0.16.0), pede a lista
   * com os agentes e os limites; a etiqueta dela é outra (`"v<versão>-a"`), para a cópia guardada sem os agentes nunca
   * valer como a de agora.
   */
  async lerParada(): Promise<ListaDeParada | null> {
    let r: Response;
    try {
      const etiqueta: Record<string, string> = this.lista ? { 'if-none-match': `"v${this.lista.versao}${this.lista.agentes ? '-a' : ''}"` } : {};
      r = await this.pedir('GET', this.contas ? '/api/v1/parada?agentes=1' : '/api/v1/parada', undefined, etiqueta);
    } catch (erro) {
      this.falhou(`sem resposta do hub na lista de parada (${motivoDe(erro)})`);
      return this.lista;
    }
    if (r.status === 304) {
      await r.arrayBuffer().catch(() => null);
      this.listaLidaEm = this.relogio();
      return this.lista;
    }
    if (!r.ok) {
      await r.arrayBuffer().catch(() => null);
      this.falhou(`o hub respondeu ${r.status} na lista de parada`);
      return this.lista;
    }
    const j: unknown = await r.json().catch(() => null);
    if (!listaValida(j)) {
      this.falhou('a lista de parada veio fora do formato');
      return this.lista;
    }
    const comAgentes = !!this.contas && j.agentes === true;
    const mudou = !this.lista || this.lista.versao !== j.versao || !!this.lista.agentes !== comAgentes;
    const itens = j.itens
      .filter((i) => comAgentes || i.nivel !== 'agente')
      .map((i): ItemDeParada => (i.nivel === 'agente' ? { nivel: i.nivel, produto: i.produto, alvo: i.alvo, loja: i.loja ?? null, causa: i.causa ?? null } : { nivel: i.nivel, produto: i.produto, alvo: i.alvo }));
    this.lista = comAgentes ? { versao: j.versao, itens, agentes: true, limites: (j.limites ?? []).map((l) => ({ agente: l.agente, teto_centavos: l.teto_centavos, extra: l.extra ? { dia: l.extra.dia, centavos: l.extra.centavos } : null })) } : { versao: j.versao, itens };
    this.listaLidaEm = this.relogio();
    if (this.contas) this.contas.aoLerLista(this.lista);
    if (mudou && this.aoMudarLista) this.aoMudarLista(this.lista);
    return this.lista;
  }

  /**
   * Manda os números dos agentes (0.16.0). O hub responde a versão da lista de parada depois de gravar: a suspeita que foi
   * junto passa a valer pela lista quando ela chegar lá (e a lista é lida na hora, se o hub já está à frente).
   */
  private async mandarAgentes(contas: ContasDosAgentes): Promise<number> {
    const rel = contas.relatorio();
    let r: Response;
    try {
      r = await this.pedir('POST', '/api/v1/agentes', rel);
    } catch (erro) {
      this.falhou(`sem resposta do hub em /api/v1/agentes (${motivoDe(erro)})`);
      return 0;
    }
    if (r.ok) {
      const j = (await r.json().catch(() => null)) as { parada_versao?: unknown; dia?: unknown; gasto?: unknown } | null;
      const versao = j && typeof j.parada_versao === 'number' && Number.isInteger(j.parada_versao) ? j.parada_versao : null;
      const gasto =
        j && ehDiaValido(j.dia) && Array.isArray(j.gasto)
          ? {
              dia: j.dia,
              gasto: (j.gasto as unknown[]).filter(
                (g): g is { agente: string; gasto_micro: number } =>
                  !!g && typeof (g as { agente?: unknown }).agente === 'string' && typeof (g as { gasto_micro?: unknown }).gasto_micro === 'number',
              ),
            }
          : null;
      contas.confirmar(rel, versao, gasto);
      this.agentesEnviadosEm = this.relogio();
      if (versao !== null && (!this.lista || versao > this.lista.versao)) await this.lerParada();
      return rel.eventos.length;
    }
    const j = (await r.json().catch(() => null)) as { detail?: unknown } | null;
    this.falhou(`o hub respondeu ${r.status} em /api/v1/agentes${j && typeof j.detail === 'string' ? `: ${j.detail.slice(0, 160)}` : ''}`);
    if (r.status === 404) this.agentesParadosAte = this.relogio() + PAUSA_AGENTES_SEM_ROTA_MS;
    else if (r.status === 429) {
      const seg = Number(r.headers.get('retry-after'));
      this.esperarAte = this.relogio() + (Number.isFinite(seg) && seg > 0 ? seg : 60) * 1000;
    } else if (r.status === 400 || r.status === 413) contas.descartar(rel);
    return 0;
  }

  /**
   * Lê a lista de aplicativos de parceiro aprovados (0.8.0; só com a opção `aprovados`), com ETag. Falhou, recusou (403:
   * a permissão `aplicativos.ler` ainda não está no papel do produto) ou veio torta: fica a última, nunca uma vazia. O
   * hub de antes (404) faz esperar `PAUSA_APROVADOS_SEM_ROTA_MS`.
   */
  async lerAprovados(): Promise<ListaDeAprovados | null> {
    if (!this.lerAprovadosLigado || this.relogio() < this.aprovadosParadosAte) return this.aprovadosLista;
    let r: Response;
    try {
      const cabecalhos: Record<string, string> = this.aprovadosLista ? { 'if-none-match': `"v${this.aprovadosLista.versao}"` } : {};
      r = await this.pedir('GET', '/api/v1/aplicativos', undefined, cabecalhos, [PERMISSAO_APLICATIVOS_HUB]);
    } catch (erro) {
      this.falhou(`sem resposta do hub na lista de aprovados (${motivoDe(erro)})`);
      return this.aprovadosLista;
    }
    if (r.status === 304) {
      await r.arrayBuffer().catch(() => null);
      this.aprovadosLidaEm = this.relogio();
      return this.aprovadosLista;
    }
    if (!r.ok) {
      await r.arrayBuffer().catch(() => null);
      if (r.status === 404) this.aprovadosParadosAte = this.relogio() + PAUSA_APROVADOS_SEM_ROTA_MS;
      this.falhou(`o hub respondeu ${r.status} na lista de aprovados`);
      return this.aprovadosLista;
    }
    const j: unknown = await r.json().catch(() => null);
    if (!listaDeAprovadosValida(j)) {
      this.falhou('a lista de aprovados veio fora do formato');
      return this.aprovadosLista;
    }
    const mudou = !this.aprovadosLista || this.aprovadosLista.versao !== j.versao;
    this.aprovadosLista = j;
    this.aprovadosLidaEm = this.relogio();
    if (mudou && this.aoMudarAprovados) this.aoMudarAprovados(j);
    return this.aprovadosLista;
  }

  /**
   * Entrega a volta de um vigia à fila de achados (0.14.0). Não passa pela fila da memória: quem chama guarda a volta no
   * banco dele até o 'ok' — um achado perdido num reinício é um achado que ninguém vê.
   */
  async entregarVolta(v: VoltaDoVigia): Promise<ResultadoDaEntrega> {
    return this.entregar('/api/v1/achados', v);
  }

  /** A lista que o vigia já tinha no produto, uma vez só, antes da primeira volta. O que a fila já conhece não muda. */
  async trazerHistoria(h: { vigia: string; achados: AchadoComHistoria[] }): Promise<ResultadoDaEntrega> {
    return this.entregar('/api/v1/achados/historia', h);
  }

  private async entregar(caminho: string, corpo: unknown): Promise<ResultadoDaEntrega> {
    if (this.relogio() < this.esperarAte) return 'depois';
    const r = await this.mandar(caminho, corpo);
    return r === 'sem_rota' ? 'sem_fila' : r === 'descartar' ? 'recusado' : r;
  }

  /**
   * O que os achados deste produto viraram no hub, e o endereço da fila. Nulo: não deu para ler (nunca "não há nenhum").
   * `avisa` (0.15.0): o hub já avisa a DMS do que chega na fila; o vigia que manda o próprio aviso para de mandar. O hub
   * antigo, ou sem canal, não diz: fica `false`, e o vigia segue avisando.
   */
  async lerAchados(vigia: string): Promise<{ endereco: string | null; avisa: boolean; achados: AchadoNoHub[] } | null> {
    let r: Response;
    try {
      r = await this.pedir('GET', `/api/v1/achados?vigia=${encodeURIComponent(vigia)}`);
    } catch (erro) {
      this.falhou(`sem resposta do hub nos achados (${motivoDe(erro)})`);
      return null;
    }
    if (!r.ok) {
      await r.arrayBuffer().catch(() => null);
      this.falhou(`o hub respondeu ${r.status} nos achados`);
      return null;
    }
    const j = (await r.json().catch(() => null)) as { endereco?: unknown; avisa?: unknown; achados?: unknown } | null;
    if (!j || !Array.isArray(j.achados) || !j.achados.every(achadoNoHubValido)) {
      this.falhou('os achados vieram fora do formato');
      return null;
    }
    return { endereco: typeof j.endereco === 'string' && /^https:\/\//.test(j.endereco) ? j.endereco : null, avisa: j.avisa === true, achados: j.achados };
  }

  /** A batida: a versão, desde quando, a chave própria e a lista lida. A lista mais nova no hub faz ler na hora. */
  async bater(): Promise<boolean> {
    const corpo: Record<string, unknown> = { versao: this.versao.slice(0, 80), iniciado_em: this.iniciadoEm.toISOString() };
    if (this.aceitaIntegracoes) corpo.aceita_integracoes = this.aceitaIntegracoes();
    if (this.lista) corpo.parada_versao_lida = this.lista.versao;
    let r: Response;
    try {
      r = await this.pedir('POST', '/api/v1/batida', corpo);
    } catch (erro) {
      this.falhou(`sem resposta do hub na batida (${motivoDe(erro)})`);
      return false;
    }
    if (!r.ok) {
      await r.arrayBuffer().catch(() => null);
      this.falhou(`o hub respondeu ${r.status} na batida`);
      return false;
    }
    const j = (await r.json().catch(() => null)) as { parada_versao?: unknown; aplicativos_versao?: unknown } | null;
    if (j && typeof j.parada_versao === 'number' && (!this.lista || j.parada_versao > this.lista.versao)) await this.lerParada();
    // a lista de aprovados também vem pela batida (o hub de antes não manda o campo: nada muda)
    if (this.lerAprovadosLigado && j && typeof j.aplicativos_versao === 'number' && (!this.aprovadosLista || j.aplicativos_versao > this.aprovadosLista.versao)) {
      await this.lerAprovados();
    }
    return true;
  }

  /** Liga os relógios (lista, envio e batida) e lê a lista e bate na hora. Nada aqui segura o processo aberto. */
  iniciar(): void {
    if (this.relogios.length) return;
    const cada = (ms: number, fn: () => Promise<unknown>) => {
      const t = setInterval(() => {
        fn().catch((erro: unknown) => this.falhou(motivoDe(erro)));
      }, ms);
      t.unref();
      this.relogios.push(t);
    };
    cada(this.intervalos.paradaMs, () => this.lerParada());
    cada(this.intervalos.envioMs, () => this.enviar());
    cada(this.intervalos.batidaMs, () => this.bater());
    this.bater().catch((erro: unknown) => this.falhou(motivoDe(erro)));
    if (this.lerAprovadosLigado) this.lerAprovados().catch((erro: unknown) => this.falhou(motivoDe(erro)));
  }

  /** Desliga os relógios e manda o que falta (uma vez). */
  async parar(): Promise<void> {
    for (const t of this.relogios) clearInterval(t);
    this.relogios.length = 0;
    await this.enviar().catch((erro: unknown) => this.falhou(motivoDe(erro)));
  }
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 10. O manifesto do produto (Padrão §13; decisões F4-1 e F4-2 de 23/10/2026)
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
//
// OpenAPI 3.1 com campos `x-dms`. Cada produto monta o seu a partir do próprio código (`montarManifesto`: as permissões
// com a frase e o teto, as rotas, as ferramentas MCP e os avisos), serve em `GET /.well-known/dms-manifesto`, sem
// credencial (é a documentação pública da porta de integração, e só dela), e confere com `conferirManifesto` no próprio
// CI; o kit, no modo `manifesto`, confere o mesmo. O portal desenha a documentação a partir dele, e o simulador também.

/** Onde o produto serve o manifesto, sem credencial. */
export const CAMINHO_MANIFESTO = '/.well-known/dms-manifesto';
export const CLASSES_DO_PADRAO: readonly Classe[] = ['dms', 'parceiro', 'proprio'];

export type PermissaoNoManifesto = {
  /** A frase que o dono da loja lê na tela de autorização (Padrão §3 e §4). */
  frase: string;
  /** As classes que podem ter a permissão: o teto, que mora no código do produto (Padrão §1). */
  classes: readonly Classe[];
  /** Dado pessoal ou dinheiro: vai num bloco próprio da tela, desligado (Padrão §4). */
  sensivel: boolean;
};
/**
 * Um limite de chamadas (Padrão §5): por minuto OU por hora (0.7.2; um só), por ligação, chave ou empresa. Onde cabe um
 * limite, cabe uma lista (o mesmo caminho limitado por chave e por empresa, como no Farol).
 */
export type LimiteNoManifesto = { por: 'ligacao' | 'chave' | 'empresa'; porMinuto?: number; porHora?: number };
export type MetodoRest = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type RotaNoManifesto = {
  metodo: MetodoRest;
  /** O caminho com os parâmetros entre chaves, como no OpenAPI: `/integracao/v1/fichas/{id}`. */
  caminho: string;
  resumo: string;
  /** A permissão que a rota exige; nula = qualquer credencial válida da empresa. */
  permissao: string | null;
  /**
   * As classes que alcançam ESTA rota (0.10.2), quando são menos que as da permissão: a rota só de produto da DMS que
   * usa uma permissão que o parceiro também tem (`['dms']`). Sem isto, vale o teto da permissão. Quem recusa de
   * verdade é o produto (403); aqui é o contrato: o portal não mostra ao parceiro a rota que ele não alcança.
   */
  classes?: readonly Classe[];
  /** Só na escrita: `chave` = `Idempotency-Key` obrigatória; `substituicao` = o envio troca o conjunto inteiro (§5). */
  escrita?: 'chave' | 'substituicao';
  /** Sem isto, vale o limite do manifesto. */
  limite?: LimiteNoManifesto | readonly LimiteNoManifesto[];
  /** O status do sucesso (padrão 200). O 204 é sem corpo. */
  status?: number;
  exemploPedido?: unknown;
  /** O exemplo do sucesso: obrigatório, menos no 204. */
  exemploResposta?: unknown;
};
export type FerramentaNoManifesto = {
  nome: string;
  descricao: string;
  permissao: string | null;
  esquemaEntrada: Record<string, unknown>;
  /**
   * Só na ferramenta que grava (0.7.2): `chave` = o argumento `chaveIdempotencia` obrigatório (Padrão §6);
   * `substituicao` = idempotente por natureza (repetir deixa o mesmo estado).
   */
  escrita?: 'chave' | 'substituicao';
};
export type AvisoNoManifesto = {
  /** Em minúsculas com ponto (`pedido.alterado`). */
  tipo: string;
  permissao: string | null;
  descricao: string;
  /** Só o gatilho: o tipo e os ids, nunca dado pessoal (Padrão §9). */
  exemplo: Record<string, unknown>;
};
export type EntradaManifesto = {
  produto: Produto;
  /** A versão do contrato (Padrão §12), como `1.0.0`. */
  versao: string;
  titulo: string;
  descricao?: string;
  /** O endereço da porta, até a versão. */
  base: string;
  permissoes: Readonly<Record<string, PermissaoNoManifesto>>;
  limite: LimiteNoManifesto | readonly LimiteNoManifesto[];
  rotas: readonly RotaNoManifesto[];
  ferramentas?: readonly FerramentaNoManifesto[];
  avisos?: readonly AvisoNoManifesto[];
  /** As credenciais que a porta aceita (0.7.1). Sem isto, as duas do Padrão (§2.1 e §2.2). */
  credenciais?: readonly CredencialDoManifesto[];
  /**
   * A porta MCP (0.7.2): o endereço (https) e a versão da especificação, como `2026-07-28`. Obrigatória com ferramentas:
   * o OpenAPI não tem onde dizer onde elas moram.
   */
  mcp?: { endereco: string; versao: string };
};
/** `dms_id` = o token do DMS ID com o segredo da ligação (§2.1); `acesso_proprio` = a chave `dms_ap_` (§2.2). */
export type CredencialDoManifesto = 'dms_id' | 'acesso_proprio';
export type ManifestoDms = Record<string, unknown>;

const METODOS_REST: readonly string[] = ['get', 'post', 'put', 'patch', 'delete'];
/**
 * `recurso.acao` (duas partes ou mais), em minúsculas, só com letras, números e _: a primeira parte começa por letra; as
 * outras podem começar por número (`vendas.99food.ler`, no ar no Regem), como o tipo de aviso no contrato do hub.
 */
const nomeComPonto = (v: string): boolean => {
  const partes = v.split('.');
  // As regex são ancoradas, de uma classe de caracteres só e sem repetição aninhada (tempo linear, sem retrocesso
  // catastrófico), e o tamanho (até 100) é conferido antes delas.
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos
  return v.length <= 100 && partes.length >= 2 && partes.every((parte, i) => (i === 0 ? /^[a-z][a-z0-9_]*$/.test(parte) : /^[a-z0-9_][a-z0-9_]*$/.test(parte)));
};
const NOME_DE_FERRAMENTA = /^[a-z][a-z0-9_]{1,63}$/;
const VERSAO_DO_CONTRATO = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const CAMPO_PESSOAL_NO_AVISO = /^(nome|name|e_?mail|telefone|fone|phone|celular|whatsapp|cpf|documento|endereco|address|nascimento)$/i;
/** E-mail, CPF com pontuação e telefone com +55. */
const TEXTO_PESSOAL_NO_AVISO: readonly RegExp[] = [/[^\s@"]{1,64}@[^\s@"]{1,255}\.[A-Za-z]{2,24}/, /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/, /\+55\s?\(?\d{2}\)?\s?\d{4,5}/];
const TETO_DO_MANIFESTO = 1024 * 1024;
const TETO_DO_GATILHO = 4 * 1024;

const ehObjetoSimples = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const parametrosDoCaminho = (caminho: string): string[] => [...caminho.matchAll(/\{([A-Za-z0-9_]{1,64})\}/g)].map((m) => m[1] ?? '');
const idDaOperacao = (metodo: string, caminho: string): string =>
  `${metodo.toLowerCase()}_${caminho.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`;

const ehListaDeLimites = (v: LimiteNoManifesto | readonly LimiteNoManifesto[]): v is readonly LimiteNoManifesto[] => Array.isArray(v);
/** A cópia de um limite só com os campos do Padrão, nesta ordem: porMinuto ou porHora, e por. */
const copiaDoLimite = (l: LimiteNoManifesto): Record<string, unknown> => ({
  ...(l.porMinuto !== undefined ? { porMinuto: l.porMinuto } : {}),
  ...(l.porHora !== undefined ? { porHora: l.porHora } : {}),
  por: l.por,
});
const copiaDosLimites = (v: LimiteNoManifesto | readonly LimiteNoManifesto[]): unknown => (ehListaDeLimites(v) ? v.map(copiaDoLimite) : copiaDoLimite(v));

/** Monta o manifesto (OpenAPI 3.1 com os campos `x-dms`) a partir do que o produto declara no próprio código. */
export function montarManifesto(e: EntradaManifesto): ManifestoDms {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of e.rotas) {
    const operacao: Record<string, unknown> = { operationId: idDaOperacao(r.metodo, r.caminho), summary: r.resumo, 'x-dms-permissao': r.permissao };
    // só quando a rota alcança menos classes que a permissão (0.10.2); sem o campo, vale o teto da permissão
    if (r.classes) operacao['x-dms-classes'] = [...r.classes];
    if (r.escrita) operacao['x-dms-escrita'] = r.escrita;
    if (r.limite) operacao['x-dms-limite'] = copiaDosLimites(r.limite);
    const parametros: Record<string, unknown>[] = parametrosDoCaminho(r.caminho).map((nome) => ({ name: nome, in: 'path', required: true, schema: { type: 'string' } }));
    // a chave da REST tem de 1 a 255 caracteres visíveis (§5; `chaveIdempotenciaRestValida`)
    if (r.escrita === 'chave') parametros.push({ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 1, maxLength: 255 } });
    if (parametros.length) operacao.parameters = parametros;
    if (r.exemploPedido !== undefined) operacao.requestBody = { required: true, content: { 'application/json': { example: r.exemploPedido } } };
    const status = r.status ?? 200;
    operacao.responses = {
      [String(status)]: status === 204 ? { description: 'Sucesso, sem corpo' } : { description: 'Sucesso', content: { 'application/json': { example: r.exemploResposta } } },
      default: { description: 'Erro no formato do Padrão (§7)', content: { [TIPO_CONTEUDO_PROBLEMA]: { schema: { $ref: '#/components/schemas/Problema' } } } },
    };
    const item = paths[r.caminho] ?? {};
    item[r.metodo.toLowerCase()] = operacao;
    paths[r.caminho] = item;
  }
  const credenciais: readonly CredencialDoManifesto[] = e.credenciais && e.credenciais.length ? e.credenciais : ['dms_id', 'acesso_proprio'];
  const esquemas: Record<string, unknown> = {};
  if (credenciais.includes('dms_id')) {
    esquemas.dmsId = { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: `Token do DMS ID, com o segredo da ligação no cabeçalho ${CABECALHO_LIGACAO} (Padrão §2.1)` };
  }
  if (credenciais.includes('acesso_proprio')) esquemas.acessoProprio = { type: 'http', scheme: 'bearer', description: 'A chave dms_ap_ do acesso próprio (Padrão §2.2)' };
  return {
    openapi: '3.1.0',
    info: { title: e.titulo, version: e.versao, ...(e.descricao ? { description: e.descricao } : {}), 'x-dms-produto': e.produto, 'x-dms-pacote': VERSAO_PACOTE },
    servers: [{ url: e.base }],
    security: Object.keys(esquemas).map((nome) => ({ [nome]: [] })),
    paths,
    components: {
      securitySchemes: esquemas,
      schemas: {
        Problema: {
          type: 'object',
          required: ['type', 'title', 'status', 'detail'],
          properties: { type: { type: 'string', format: 'uri' }, title: { type: 'string' }, status: { type: 'integer' }, detail: { type: 'string' }, request_id: { type: 'string' } },
        },
      },
    },
    // cópias só com os campos do Padrão: mexer no manifesto não mexe nas tabelas do produto
    'x-dms-permissoes': Object.fromEntries(Object.entries(e.permissoes).map(([nome, p]) => [nome, { frase: p.frase, classes: [...p.classes], sensivel: p.sensivel }])),
    'x-dms-limite': copiaDosLimites(e.limite),
    'x-dms-ferramentas': (e.ferramentas ?? []).map((f) => ({
      nome: f.nome,
      descricao: f.descricao,
      permissao: f.permissao,
      esquemaEntrada: f.esquemaEntrada,
      ...(f.escrita ? { escrita: f.escrita } : {}),
    })),
    'x-dms-avisos': (e.avisos ?? []).map((a) => ({ tipo: a.tipo, permissao: a.permissao, descricao: a.descricao, exemplo: a.exemplo })),
    ...(e.mcp ? { 'x-dms-mcp': { endereco: e.mcp.endereco, versao: e.mcp.versao } } : {}),
  };
}

/** O que há de errado no exemplo de um aviso para "só gatilho" (Padrão §9). Nunca repete um valor: só o nome do campo. */
export function problemasDoGatilho(exemplo: unknown, tipo?: string): string[] {
  if (!ehObjetoSimples(exemplo)) return ['o exemplo não é um objeto JSON'];
  const problemas: string[] = [];
  if (typeof exemplo.tipo !== 'string' || !nomeComPonto(exemplo.tipo)) problemas.push('falta o "tipo" em minúsculas com ponto');
  else if (tipo !== undefined && exemplo.tipo !== tipo) problemas.push(`o "tipo" do exemplo não é "${tipo}"`);
  for (const [campo, valor] of Object.entries(exemplo)) {
    if (CAMPO_PESSOAL_NO_AVISO.test(campo)) problemas.push(`o campo "${campo}" é dado pessoal`);
    else if (valor !== null && typeof valor === 'object') problemas.push(`o campo "${campo}" traz um objeto, e o aviso leva só o tipo e os ids`);
    else if (typeof valor === 'string' && TEXTO_PESSOAL_NO_AVISO.some((r) => r.test(valor))) problemas.push(`o campo "${campo}" parece dado pessoal (e-mail, CPF ou telefone)`);
  }
  if (JSON.stringify(exemplo).length > TETO_DO_GATILHO) problemas.push(`o exemplo passa de ${TETO_DO_GATILHO} bytes`);
  return problemas;
}

/** O limite (um, ou uma lista não vazia, 0.7.2): cada um por minuto OU por hora, por ligação, chave ou empresa. */
function problemasDoLimite(v: unknown, onde: string): string[] {
  if (Array.isArray(v)) {
    if (!v.length) return [`${onde}: a lista de limites está vazia`];
    return v.flatMap((um, i) => problemasDeUmLimite(um, `${onde} (o limite ${i + 1})`));
  }
  return problemasDeUmLimite(v, onde);
}

function problemasDeUmLimite(v: unknown, onde: string): string[] {
  if (!ehObjetoSimples(v)) return [`${onde}: o limite precisa ser um objeto { porMinuto ou porHora, por } (ou uma lista deles)`];
  const problemas: string[] = [];
  const porMinuto = v.porMinuto !== undefined;
  const porHora = v.porHora !== undefined;
  if (porMinuto === porHora) problemas.push(`${onde}: o limite leva porMinuto ou porHora, um só`);
  for (const campo of ['porMinuto', 'porHora'] as const) {
    const n = v[campo];
    if (n !== undefined && (typeof n !== 'number' || !Number.isInteger(n) || n < 1)) problemas.push(`${onde}: ${campo} precisa ser um inteiro de 1 para cima`);
  }
  if (v.por !== 'ligacao' && v.por !== 'chave' && v.por !== 'empresa') problemas.push(`${onde}: "por" precisa ser ligacao, chave ou empresa`);
  return problemas;
}

/** O sucesso (2xx) tem exemplo em `application/json`? */
function temExemploDeSucesso(respostas: unknown): boolean {
  if (!ehObjetoSimples(respostas)) return false;
  return Object.entries(respostas).some(([status, r]) => {
    // o 204 é o sucesso sem corpo: vale sem exemplo, e só sem conteúdo
    if (status === '204') return ehObjetoSimples(r) && r.content === undefined;
    if (!/^2\d\d$/.test(status) || !ehObjetoSimples(r) || !ehObjetoSimples(r.content)) return false;
    const json = r.content['application/json'];
    return ehObjetoSimples(json) && (json.example !== undefined || (ehObjetoSimples(json.examples) && Object.keys(json.examples).length > 0));
  });
}

/**
 * Confere um manifesto (Padrão §13). Devolve o que está errado, vazio se nada: o formato (OpenAPI 3.1 e os campos
 * `x-dms`); que toda rota, ferramenta e aviso usa uma permissão declarada; que toda permissão tem a frase, as classes do
 * Padrão e diz se é sensível; que toda escrita diz como é idempotente; que todo sucesso tem exemplo; e que o exemplo de
 * cada aviso é só o gatilho.
 */
export function conferirManifesto(doc: unknown): string[] {
  if (!ehObjetoSimples(doc)) return ['o manifesto não é um objeto JSON'];
  const problemas: string[] = [];
  if (typeof doc.openapi !== 'string' || !doc.openapi.startsWith('3.1.')) problemas.push('openapi precisa ser 3.1.x');
  const info = doc.info;
  if (!ehObjetoSimples(info)) problemas.push('falta info');
  else {
    if (typeof info.title !== 'string' || !info.title.trim()) problemas.push('falta info.title');
    if (typeof info.version !== 'string' || !VERSAO_DO_CONTRATO.test(info.version)) problemas.push('info.version precisa ser a versão do contrato (como 1.0.0)');
    if (!ehProduto(info['x-dms-produto'])) problemas.push('info.x-dms-produto precisa ser um produto do Padrão (§2.3)');
  }
  // as credenciais que a porta aceita: cada item de security, um esquema do Padrão declarado em components (0.7.1)
  const componentes = doc.components;
  const esquemas = ehObjetoSimples(componentes) && ehObjetoSimples(componentes.securitySchemes) ? Object.keys(componentes.securitySchemes) : [];
  const seguranca = doc.security;
  const credenciaisBoas =
    Array.isArray(seguranca) &&
    seguranca.length > 0 &&
    seguranca.every((s) => ehObjetoSimples(s) && Object.keys(s).length === 1 && Object.keys(s).every((k) => (k === 'dmsId' || k === 'acessoProprio') && esquemas.includes(k)));
  if (!credenciaisBoas) problemas.push('falta dizer as credenciais que a porta aceita (security com dmsId ou acessoProprio, declarados em components.securitySchemes)');

  const declaradas = new Set<string>();
  // o teto de cada permissão bem declarada, para a rota com `x-dms-classes` só poder reduzir (0.10.2)
  const tetoDe = new Map<string, readonly unknown[]>();
  const permissoes = doc['x-dms-permissoes'];
  if (!ehObjetoSimples(permissoes)) problemas.push('falta x-dms-permissoes');
  else {
    for (const [nome, v] of Object.entries(permissoes)) {
      declaradas.add(nome);
      if (!nomeComPonto(nome)) problemas.push(`a permissão "${nome}" está fora do formato recurso.acao`);
      if (!ehObjetoSimples(v)) {
        problemas.push(`a permissão "${nome}" precisa ser um objeto`);
        continue;
      }
      if (typeof v.frase !== 'string' || !v.frase.trim() || v.frase.length > 200) problemas.push(`a permissão "${nome}" precisa da frase que o dono lê (até 200 caracteres)`);
      const classes = v.classes;
      const classesBoas = Array.isArray(classes) && classes.length > 0 && new Set(classes).size === classes.length && classes.every((c) => CLASSES_DO_PADRAO.includes(c as Classe));
      if (!classesBoas) problemas.push(`a permissão "${nome}" precisa das classes que podem tê-la, sem repetir (dms, parceiro, proprio)`);
      else tetoDe.set(nome, classes as readonly unknown[]);
      if (typeof v.sensivel !== 'boolean') problemas.push(`a permissão "${nome}" precisa dizer se é sensível`);
    }
  }
  const usa = (onde: string, permissao: unknown): void => {
    if (permissao === null) return;
    if (typeof permissao !== 'string') problemas.push(`${onde}: a permissão precisa ser um nome ou null`);
    else if (!declaradas.has(permissao)) problemas.push(`${onde}: a permissão "${permissao}" não está em x-dms-permissoes`);
  };
  problemas.push(...problemasDoLimite(doc['x-dms-limite'], 'x-dms-limite'));

  const paths = doc.paths;
  if (!ehObjetoSimples(paths)) problemas.push('falta paths');
  else {
    for (const [caminho, item] of Object.entries(paths)) {
      if (!caminho.startsWith('/')) problemas.push(`o caminho "${caminho}" precisa começar por /`);
      if (!ehObjetoSimples(item)) {
        problemas.push(`${caminho}: precisa ser um objeto`);
        continue;
      }
      const nomes = parametrosDoCaminho(caminho);
      for (const [metodo, op] of Object.entries(item)) {
        if (!METODOS_REST.includes(metodo)) continue;
        const onde = `${metodo.toUpperCase()} ${caminho}`;
        if (!ehObjetoSimples(op)) {
          problemas.push(`${onde}: precisa ser um objeto`);
          continue;
        }
        if (typeof op.summary !== 'string' || !op.summary.trim()) problemas.push(`${onde}: falta o resumo (summary)`);
        if (!('x-dms-permissao' in op)) problemas.push(`${onde}: falta x-dms-permissao (o nome, ou null para qualquer credencial)`);
        else usa(onde, op['x-dms-permissao']);
        // as classes da rota (0.10.2): uma lista do Padrão, sem repetir, que só REDUZ o teto da permissão dela
        const classesDaRota = op['x-dms-classes'];
        if (classesDaRota !== undefined) {
          const boas =
            Array.isArray(classesDaRota) &&
            classesDaRota.length > 0 &&
            new Set(classesDaRota).size === classesDaRota.length &&
            classesDaRota.every((c) => CLASSES_DO_PADRAO.includes(c as Classe));
          if (!boas) problemas.push(`${onde}: x-dms-classes precisa ser uma lista de classes do Padrão, sem repetir (dms, parceiro, proprio)`);
          else {
            const teto = typeof op['x-dms-permissao'] === 'string' ? tetoDe.get(op['x-dms-permissao']) : undefined;
            if (teto && !(classesDaRota as unknown[]).every((c) => teto.includes(c))) {
              problemas.push(`${onde}: x-dms-classes só pode reduzir as classes da permissão "${String(op['x-dms-permissao'])}"`);
            }
          }
        }
        if (op['x-dms-limite'] !== undefined) problemas.push(...problemasDoLimite(op['x-dms-limite'], onde));
        if (metodo !== 'get' && op['x-dms-escrita'] !== 'chave' && op['x-dms-escrita'] !== 'substituicao') {
          problemas.push(`${onde}: a escrita precisa de x-dms-escrita (chave ou substituicao, Padrão §5)`);
        }
        const params = Array.isArray(op.parameters) ? op.parameters : [];
        for (const nome of nomes) {
          if (!params.some((x) => ehObjetoSimples(x) && x.in === 'path' && x.name === nome && x.required === true)) problemas.push(`${onde}: falta o parâmetro de caminho "${nome}"`);
        }
        const temChave = params.some((x) => ehObjetoSimples(x) && x.in === 'header' && typeof x.name === 'string' && x.name.toLowerCase() === 'idempotency-key' && x.required === true);
        if (op['x-dms-escrita'] === 'chave' && !temChave) problemas.push(`${onde}: a escrita por chave precisa do cabeçalho Idempotency-Key obrigatório`);
        if (!temExemploDeSucesso(op.responses)) problemas.push(`${onde}: o sucesso (2xx) precisa de um exemplo em application/json (ou 204, sem corpo)`);
      }
    }
  }

  const ferramentas = doc['x-dms-ferramentas'];
  if (ferramentas !== undefined && !Array.isArray(ferramentas)) problemas.push('x-dms-ferramentas precisa ser uma lista');
  else {
    for (const f of ferramentas ?? []) {
      if (!ehObjetoSimples(f)) {
        problemas.push('uma ferramenta não é um objeto');
        continue;
      }
      const onde = `a ferramenta "${String(f.nome)}"`;
      if (typeof f.nome !== 'string' || !NOME_DE_FERRAMENTA.test(f.nome)) problemas.push(`${onde}: o nome precisa ter de 2 a 64 letras minúsculas, números e _`);
      if (typeof f.descricao !== 'string' || !f.descricao.trim()) problemas.push(`${onde}: falta a descrição`);
      usa(onde, f.permissao);
      if (!ehObjetoSimples(f.esquemaEntrada) || f.esquemaEntrada.type !== 'object') problemas.push(`${onde}: o esquema de entrada precisa ser um objeto JSON Schema (type: object)`);
      if (f.escrita !== undefined && f.escrita !== 'chave' && f.escrita !== 'substituicao') problemas.push(`${onde}: a escrita é chave ou substituicao (Padrão §6)`);
      if (f.escrita === 'chave') {
        const esquema = ehObjetoSimples(f.esquemaEntrada) ? f.esquemaEntrada : {};
        const temArgumento = ehObjetoSimples(esquema.properties) && ehObjetoSimples(esquema.properties.chaveIdempotencia);
        const obrigatorio = Array.isArray(esquema.required) && esquema.required.includes('chaveIdempotencia');
        if (!temArgumento || !obrigatorio) problemas.push(`${onde}: a escrita por chave precisa do argumento chaveIdempotencia obrigatório (Padrão §6)`);
      }
    }
    // as ferramentas moram numa porta MCP: o manifesto diz onde e em que versão da especificação (0.7.2)
    const mcp = doc['x-dms-mcp'];
    if ((ferramentas ?? []).length > 0 || mcp !== undefined) {
      const mcpBom = ehObjetoSimples(mcp) && enderecoHttps(mcp.endereco) !== undefined && typeof mcp.versao === 'string' && mcp.versao.trim().length > 0 && mcp.versao.length <= 40;
      if (!mcpBom) problemas.push('a porta MCP precisa de x-dms-mcp com o endereço (https) e a versão da especificação');
    }
  }

  const avisos = doc['x-dms-avisos'];
  if (avisos !== undefined && !Array.isArray(avisos)) problemas.push('x-dms-avisos precisa ser uma lista');
  else {
    for (const a of avisos ?? []) {
      if (!ehObjetoSimples(a)) {
        problemas.push('um aviso não é um objeto');
        continue;
      }
      const onde = `o aviso "${String(a.tipo)}"`;
      if (typeof a.tipo !== 'string' || !nomeComPonto(a.tipo)) problemas.push(`${onde}: o tipo precisa ser em minúsculas com ponto (pedido.alterado)`);
      if (typeof a.descricao !== 'string' || !a.descricao.trim()) problemas.push(`${onde}: falta a descrição`);
      usa(onde, a.permissao);
      for (const p of problemasDoGatilho(a.exemplo, typeof a.tipo === 'string' ? a.tipo : undefined)) problemas.push(`${onde}: ${p}`);
    }
  }

  if (JSON.stringify(doc).length > TETO_DO_MANIFESTO) problemas.push('o manifesto passa de 1 MB');
  return problemas;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 11. O pedido de ação: R2 e R3 esperam uma pessoa no destino (Padrão §8; F5, decisões de 23/10/2026)
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
//
// Quem pede pela porta de integração uma ação R2 (mensagem a cliente) ou R3 (dinheiro ou orçamento) não a executa: o
// produto de destino guarda um pedido preso ao plano, uma pessoa aprova na tela dele, com o segundo fator, e só então
// ele executa, uma vez. As regras ficam aqui para todo produto decidir igual; a tela, o segundo fator, a guarda e a
// execução são de cada um. `casosDoPedidoDeAcao` são os testes comuns, que cada produto roda contra o próprio serviço.

export type NivelDeRisco = 'R0' | 'R1' | 'R2' | 'R3';

/** R2 e R3 esperam a aprovação de uma pessoa no produto de destino, também quando quem pede é produto DMS (§8). */
export function pedeAprovacaoNoDestino(risco: NivelDeRisco): boolean {
  return risco === 'R2' || risco === 'R3';
}

/**
 * As situações do pedido. `executando` é gravado de forma condicional (`… where situacao = 'aprovado'`) quando a
 * execução começa: a aprovação vale uma vez só, e quem tentar depois encontra o pedido tomado (`aprovacao-usada`).
 */
export const SITUACOES_DO_PEDIDO = ['aguardando', 'aprovado', 'executando', 'executado', 'recusado', 'vencido', 'cancelado', 'falhou'] as const;
export type SituacaoDoPedido = (typeof SITUACOES_DO_PEDIDO)[number];

/** As situações de onde o pedido não sai. */
export const SITUACOES_FINAIS: readonly SituacaoDoPedido[] = ['executado', 'recusado', 'vencido', 'cancelado', 'falhou'];

const TRANSICOES_DO_PEDIDO: Readonly<Record<SituacaoDoPedido, readonly SituacaoDoPedido[]>> = {
  aguardando: ['aprovado', 'recusado', 'vencido', 'cancelado'],
  aprovado: ['executando', 'vencido', 'cancelado'],
  executando: ['executado', 'falhou'],
  executado: [],
  recusado: [],
  vencido: [],
  cancelado: [],
  falhou: [],
};

export function ehSituacaoDoPedido(v: unknown): v is SituacaoDoPedido {
  return typeof v === 'string' && (SITUACOES_DO_PEDIDO as readonly string[]).includes(v);
}

/** O pedido pode ir de `de` para `para`? A gravação no produto é condicional a `de`, para duas mudanças não passarem juntas. */
export function transicaoDoPedido(de: SituacaoDoPedido, para: SituacaoDoPedido): boolean {
  return ehSituacaoDoPedido(de) && TRANSICOES_DO_PEDIDO[de].includes(para);
}

/** O prazo do pedido (decisão F5-4): 24 horas desde que nasceu, com o lembrete a quem aprova na metade. */
export const PRAZO_DO_PEDIDO_HORAS = 24;
const HORA_MS = 3_600_000;

export function vencimentoDoPedido(criadoEm: Date): Date {
  return new Date(criadoEm.getTime() + PRAZO_DO_PEDIDO_HORAS * HORA_MS);
}

export function lembreteDoPedido(criadoEm: Date): Date {
  return new Date(criadoEm.getTime() + (PRAZO_DO_PEDIDO_HORAS * HORA_MS) / 2);
}

/**
 * A situação de agora: o pedido aguardando ou aprovado que passou do prazo está vencido, antes mesmo de a rotina do
 * produto gravar. A leitura, a consulta e as conferências usam esta.
 */
export function situacaoAgora(p: { situacao: SituacaoDoPedido; venceEm: Date }, agora: Date): SituacaoDoPedido {
  return (p.situacao === 'aguardando' || p.situacao === 'aprovado') && agora.getTime() >= p.venceEm.getTime() ? 'vencido' : p.situacao;
}

/**
 * O resumo do plano: SHA-256, em hexadecimal, do plano em JSON com as chaves em ordem (`jsonCanonico`). O plano leva
 * tudo o que a pessoa vê para aprovar (o texto, o público, quantos recebem, o custo estimado, o cupom, o recurso e a
 * versão dele): mudou qualquer coisa, muda o resumo, e a aprovação antiga não vale. É a conta do `planHashOf` do Liame;
 * os campos, cada produto escolhe.
 */
export function resumoDoPlano(plano: unknown): string {
  return createHash('sha256').update(jsonCanonico(plano ?? null), 'utf8').digest('hex');
}

/**
 * O resumo de uma pessoa, para "quem pede não aprova" entre produtos (decisão F5-3): SHA-256 do e-mail sem espaços nas
 * pontas e em minúsculas. Quem pede manda o resumo, nunca o e-mail, e o destino compara com o de quem aprova. A mesma
 * pessoa com dois e-mails não é pega por aqui; o registro dos dois lados mostra quem pediu e quem aprovou.
 */
export function resumoDaPessoa(email: string): string {
  return createHash('sha256').update(String(email).trim().toLowerCase(), 'utf8').digest('hex');
}

const RESUMO_SHA256 = /^[0-9a-f]{64}$/;

/** Quem fez o pedido no produto de origem: o agente, sem pessoa, ou uma pessoa, pelo `resumoDaPessoa` do e-mail. */
export type QuemPede = { tipo: 'agente' } | { tipo: 'pessoa'; pessoa: string };

/** `{ "tipo": "agente" }` ou `{ "tipo": "pessoa", "pessoa": "<resumo>" }`, sem outro campo: é o que vai no pedido. */
export function quemPedeValido(v: unknown): v is QuemPede {
  if (!ehObjetoSimples(v)) return false;
  const chaves = Object.keys(v).sort().join(',');
  if (v.tipo === 'agente') return chaves === 'tipo';
  return v.tipo === 'pessoa' && chaves === 'pessoa,tipo' && typeof v.pessoa === 'string' && RESUMO_SHA256.test(v.pessoa);
}

/** O pedido como o produto de destino o guarda (as colunas são de cada um). */
export type PedidoDeAcao = {
  id: string;
  /** A ferramenta ou a rota da ação (`campanhas_disparar`). */
  acao: string;
  risco: 'R2' | 'R3';
  situacao: SituacaoDoPedido;
  resumoDoPlano: string;
  /** O aplicativo que pediu (`liame`). */
  aplicativo: string;
  pedidoPor: QuemPede;
  criadoEm: Date;
  venceEm: Date;
  /** Quando foi aprovado, recusado, cancelado ou venceu. */
  decididoEm?: Date | null;
  /** O teto de gasto que quem aprovou fixou para esta execução, em centavos (decisão F5-6). */
  tetoDeGastoCentavos?: number | null;
  /** Por que acabou sem executar, ou parou: o nome do problema (`plano-mudou`, `teto-de-gasto`). */
  motivo?: TipoProblema | null;
  /** O que quem recusou escreveu (sai limpo na consulta). */
  motivoDaRecusa?: string | null;
};

/** Quem aprova, na tela do destino, e o que a tela conferiu. */
export type Aprovacao = {
  /** O `resumoDaPessoa` do e-mail de quem aprova. */
  pessoa: string;
  /** É o dono da conta, ou tem a permissão de aprovar que ele deu (decisão F5-2). */
  podeAprovar: boolean;
  /** O código do aplicativo autenticador foi conferido agora, para esta aprovação (decisão F5-1). */
  segundoFator: boolean;
  /** O resumo do plano que a tela mostrou. */
  resumoVisto: string;
  /** O teto de gasto desta execução, em centavos (decisão F5-6). */
  tetoDeGastoCentavos?: number | null;
};

/** As mensagens de erro do pedido, iguais em todos os produtos: em pt-BR, dizendo o que fazer. */
const MENSAGENS_DO_PEDIDO = {
  'aprovacao-pendente': 'A ação espera a aprovação de uma pessoa no produto de destino. O resultado chega por aviso, e o pedido pode ser consultado.',
  'aprovacao-recusada': 'A pessoa que aprova recusou o pedido. Para tentar de novo, faça um pedido novo.',
  'aprovacao-vencida': 'O pedido venceu sem ser executado (o prazo é de 24 horas). Faça um pedido novo.',
  'plano-mudou': 'O plano mudou depois do pedido, e a aprovação vale só para o plano que a pessoa viu. Faça um pedido novo.',
  'aprovacao-usada': 'Este pedido já foi aprovado, e a aprovação vale uma vez só. Para repetir a ação, faça um pedido novo.',
  'pedido-cancelado': 'O pedido foi cancelado antes de executar. Para tentar de novo, faça um pedido novo.',
  'aprovacao-propria': 'Quem pediu não aprova o próprio pedido de mensagem ou de gasto. Outra pessoa, com a permissão de aprovar, aprova.',
  'segundo-fator-invalido': 'Aprovar pede o código de agora do aplicativo autenticador. Confira o código e tente de novo.',
  'teto-de-gasto': 'A execução chegou ao teto de gasto aprovado e parou. Para seguir, faça um pedido novo, com outro teto.',
} as const satisfies Partial<Record<TipoProblema, string>>;

export type ProblemaDoPedido = keyof typeof MENSAGENS_DO_PEDIDO;

/** O erro do pedido com a mensagem comum a todos os produtos (o título e o status vêm de `PROBLEMAS`). */
export function problemaDoPedido(tipo: ProblemaDoPedido): ErroProblema {
  return new ErroProblema(tipo, MENSAGENS_DO_PEDIDO[tipo]);
}

/** O erro de quem tenta aprovar, recusar ou executar um pedido que não está onde devia. */
function problemaDoPedidoFora(situacao: SituacaoDoPedido, motivo: TipoProblema | null | undefined): ErroProblema {
  if (situacao === 'aguardando') return problemaDoPedido('aprovacao-pendente');
  if (situacao === 'recusado') return problemaDoPedido('aprovacao-recusada');
  if (situacao === 'vencido') return problemaDoPedido('aprovacao-vencida');
  if (situacao === 'cancelado') return problemaDoPedido(motivo === 'plano-mudou' ? 'plano-mudou' : 'pedido-cancelado');
  return problemaDoPedido('aprovacao-usada');
}

/** Centavos de um valor que existe: inteiro e maior que zero. */
const centavosPositivos = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
/** Centavos que podem ser zero: inteiro e sem sinal. */
const centavosSemSinal = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/**
 * A aprovação vale? Nulo = vale, e o produto grava `aprovado` (condicional a `aguardando`) com o teto. Senão, o erro com
 * a mensagem comum. A ordem é a do que a pessoa resolve primeiro: a permissão, o segundo fator, a situação (com o
 * prazo), quem pediu, o plano que ela viu e o teto. `exigeTeto` (padrão: R3) pede o teto de gasto desta execução.
 */
export function conferirAprovacao(p: PedidoDeAcao, a: Aprovacao, agora: Date, opcoes: { exigeTeto?: boolean } = {}): ErroProblema | null {
  if (a.podeAprovar !== true) return new ErroProblema('escopo-insuficiente', 'Só o dono da conta, ou quem ele autorizou, aprova este pedido.');
  if (a.segundoFator !== true) return problemaDoPedido('segundo-fator-invalido');
  const situacao = situacaoAgora(p, agora);
  if (situacao !== 'aguardando') return problemaDoPedidoFora(situacao, p.motivo);
  if (typeof a.pessoa !== 'string' || !RESUMO_SHA256.test(a.pessoa)) return new ErroProblema('parametro-invalido', 'Quem aprova vai pelo resumo do e-mail (resumoDaPessoa).');
  if (p.pedidoPor.tipo === 'pessoa' && p.pedidoPor.pessoa === a.pessoa) return problemaDoPedido('aprovacao-propria');
  if (a.resumoVisto !== p.resumoDoPlano) return problemaDoPedido('plano-mudou');
  const teto = a.tetoDeGastoCentavos;
  if (teto != null && !centavosPositivos(teto)) return new ErroProblema('parametro-invalido', 'O teto de gasto vai em centavos, inteiro e maior que zero.');
  if ((opcoes.exigeTeto ?? p.risco === 'R3') && teto == null) return new ErroProblema('parametro-invalido', 'Fixe o teto de gasto desta execução para aprovar.');
  return null;
}

/** A recusa vale? Recusar não executa nada: pede a permissão de aprovar, sem o segundo fator. */
export function conferirRecusa(p: PedidoDeAcao, a: { podeAprovar: boolean }, agora: Date): ErroProblema | null {
  if (a.podeAprovar !== true) return new ErroProblema('escopo-insuficiente', 'Só o dono da conta, ou quem ele autorizou, recusa este pedido.');
  const situacao = situacaoAgora(p, agora);
  return situacao === 'aguardando' ? null : problemaDoPedidoFora(situacao, p.motivo);
}

/**
 * O executor confere antes de executar, com o resumo do plano refeito agora (o público, o custo e o recurso de agora).
 * Nulo = pode tomar o pedido (`aprovado` → `executando`, gravação condicional) e executar uma vez.
 */
export function conferirExecucao(p: PedidoDeAcao, resumoAgora: string, agora: Date): ErroProblema | null {
  const situacao = situacaoAgora(p, agora);
  if (situacao !== 'aprovado') return problemaDoPedidoFora(situacao, p.motivo);
  if (resumoAgora !== p.resumoDoPlano) return problemaDoPedido('plano-mudou');
  return null;
}

/**
 * O teto de gasto, antes de cada lote (decisão F5-6): o já gasto mais o custo do próximo lote não passa do teto. Passou:
 * o lote não sai, a execução para com o motivo `teto-de-gasto`, e seguir pede um pedido novo. Sem teto: nulo.
 */
export function conferirTetoDeGasto(tetoCentavos: number | null | undefined, gastoCentavos: number, loteCentavos: number): ErroProblema | null {
  if (tetoCentavos == null) return null;
  if (!centavosPositivos(tetoCentavos) || !centavosSemSinal(gastoCentavos) || !centavosSemSinal(loteCentavos)) {
    return new ErroProblema('parametro-invalido', 'O teto e os gastos vão em centavos, inteiros e sem sinal.');
  }
  return gastoCentavos + loteCentavos > tetoCentavos ? problemaDoPedido('teto-de-gasto') : null;
}

/**
 * O pedido repetido, numa regra só (F5, parte A): a chave de repetição fica presa ao pedido enquanto ele existir. A
 * mesma chave com a mesma impressão (`impressaoPedido`) devolve o mesmo pedido como está agora, aprovado ou não, com
 * 202; com outra impressão, `chave-reutilizada`. Nulo = devolver o pedido guardado.
 */
export function conferirPedidoRepetido(impressaoGuardada: string, impressaoNova: string): ErroProblema | null {
  if (impressaoGuardada === impressaoNova) return null;
  return new ErroProblema('chave-reutilizada', 'Esta chave de repetição já foi usada num pedido com outro conteúdo. Para um pedido novo, use uma chave nova.');
}

/**
 * O pedido novo pode nascer? Só da classe `dms` (§1), só para R2 e R3, com o resumo do plano e com quem pede na forma
 * do pacote. Nulo = o produto grava `aguardando` com `vencimentoDoPedido` e responde 202 com `pedidoPublico`.
 */
export function conferirPedidoNovo(n: { classe: Classe; risco: NivelDeRisco; resumoDoPlano: string; pedidoPor: unknown }): ErroProblema | null {
  if (n.classe !== 'dms') return new ErroProblema('escopo-insuficiente', 'Mensagem a cliente e gasto só se pedem por produto da DMS.');
  if (!pedeAprovacaoNoDestino(n.risco)) return new ErroProblema('regra-invalida', 'Só ação R2 ou R3 vira pedido de aprovação; R0 e R1 seguem pela permissão.');
  if (typeof n.resumoDoPlano !== 'string' || !RESUMO_SHA256.test(n.resumoDoPlano)) {
    return new ErroProblema('parametro-invalido', 'O resumo do plano é o SHA-256 em hexadecimal (resumoDoPlano).');
  }
  if (!quemPedeValido(n.pedidoPor)) {
    return new ErroProblema('parametro-invalido', 'Quem pede vai como {"tipo":"agente"} ou {"tipo":"pessoa","pessoa":"<resumo do e-mail>"}.');
  }
  return null;
}

/** O pedido como quem pediu o vê, na resposta do pedido e na consulta: sem dado pessoal, nem quem aprovou. */
export type PedidoPublico = {
  id: string;
  acao: string;
  risco: 'R2' | 'R3';
  situacao: SituacaoDoPedido;
  resumo_do_plano: string;
  criado_em: string;
  vence_em: string;
  decidido_em?: string;
  teto_de_gasto_centavos?: number;
  motivo?: string;
  motivo_da_recusa?: string;
  /** A tela de aprovação no destino, para quem pediu mostrar "esperando o destino" com o link (decisão F5-9). */
  tela?: string;
};

/** Só um endereço https, sem usuário nem senha, de até 500 caracteres. */
function enderecoHttps(endereco: unknown): string | undefined {
  if (typeof endereco !== 'string' || endereco.length > 500) return undefined;
  try {
    const u = new URL(endereco);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** O pedido para a resposta e a consulta: com a situação de agora (o que passou do prazo aparece vencido) e a tela só em https. */
export function pedidoPublico(p: PedidoDeAcao, agora: Date, tela?: string): PedidoPublico {
  const situacao = situacaoAgora(p, agora);
  const v: PedidoPublico = {
    id: p.id,
    acao: p.acao,
    risco: p.risco,
    situacao,
    resumo_do_plano: p.resumoDoPlano,
    criado_em: p.criadoEm.toISOString(),
    vence_em: p.venceEm.toISOString(),
  };
  if (p.decididoEm) v.decidido_em = p.decididoEm.toISOString();
  else if (situacao === 'vencido') v.decidido_em = p.venceEm.toISOString();
  if (centavosPositivos(p.tetoDeGastoCentavos)) v.teto_de_gasto_centavos = p.tetoDeGastoCentavos;
  if (p.motivo) v.motivo = p.motivo;
  if (situacao === 'recusado' && typeof p.motivoDaRecusa === 'string' && p.motivoDaRecusa.trim()) v.motivo_da_recusa = limparMensagem(p.motivoDaRecusa, 300);
  const endereco = enderecoHttps(tela);
  if (endereco) v.tela = endereco;
  return v;
}

/** O aviso a quem pediu, a cada mudança do pedido (decisão F5-7): só o gatilho, e quem recebe lê o pedido pela consulta. */
export const TIPO_AVISO_DO_PEDIDO = 'acao.alterada';

export function gatilhoDoPedido(id: string): { tipo: string; id: string } {
  return { tipo: TIPO_AVISO_DO_PEDIDO, id };
}

/** Quem mudou a situação, para o registro do hub: o papel, nunca o nome de uma pessoa. */
export type DecididoPor = 'dono' | 'autorizado' | 'prazo' | 'quem_pediu' | 'produto';

/**
 * Uma mudança de situação de um pedido, para a cadeia de eventos do hub (Padrão §10; `POST /api/v1/acoes`, pelo
 * `ClienteHub.registrarAcao`). Nada pessoal: quem decidiu vai pelo papel.
 */
export type AcaoRegistrada = {
  /** O código da mudança (6 a 100 caracteres): o mesmo código de novo não duplica no hub. */
  codigo: string;
  /** Instante ISO 8601 com fuso. */
  ocorrido_em: string;
  /** O id do pedido no produto. */
  pedido: string;
  acao: string;
  risco: 'R2' | 'R3';
  situacao: SituacaoDoPedido;
  /** O aplicativo que pediu. */
  aplicativo: string;
  pedido_por: 'agente' | 'pessoa';
  decidido_por?: DecididoPor;
  resumo_do_plano: string;
  /** O prefixo visível da ligação por onde veio o pedido, nunca o segredo. */
  ligacao_prefixo?: string;
  conta?: string;
  /** O nome comercial da empresa ou da loja, nunca o de uma pessoa. */
  conta_nome?: string;
  teto_de_gasto_centavos?: number;
  motivo?: string;
};

const pelaImpressao = (texto: string) => `h_${createHash('sha256').update(texto, 'utf8').digest('hex').slice(0, 40)}`;

/**
 * A mudança do pedido na forma do registro. O código sai do pedido e da situação (o pedido passa por cada situação uma
 * vez só), então a mesma mudança mandada de novo não duplica; o id fora da forma do hub vai pelo resumo.
 */
export function acaoParaRegistro(
  p: PedidoDeAcao,
  o: { ocorridoEm: Date; decididoPor?: DecididoPor; ligacaoPrefixo?: string; conta?: string; contaNome?: string },
): AcaoRegistrada {
  // A forma do hub (docs/console-hub.md): o pedido com 1 a 100 caracteres de letras, números e _ . : -. A regex é
  // ancorada, de uma classe de caracteres só e com tamanho limitado: tempo linear, sem retrocesso catastrófico.
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos
  const pedido = /^[A-Za-z0-9_.:-]{1,100}$/.test(p.id) ? p.id : pelaImpressao(p.id);
  // O código (de 6 a 100) já tem só caracteres da forma (o pedido, ":" e a situação) e pelo menos 8: falta o teto.
  const direto = `${pedido}:${p.situacao}`;
  const a: AcaoRegistrada = {
    codigo: direto.length <= 100 ? direto : pelaImpressao(direto),
    ocorrido_em: o.ocorridoEm.toISOString(),
    pedido,
    acao: p.acao.slice(0, 120),
    risco: p.risco,
    situacao: p.situacao,
    aplicativo: p.aplicativo.slice(0, 80),
    pedido_por: p.pedidoPor.tipo,
    resumo_do_plano: p.resumoDoPlano,
  };
  if (o.decididoPor) a.decidido_por = o.decididoPor;
  if (o.ligacaoPrefixo) a.ligacao_prefixo = o.ligacaoPrefixo;
  if (o.conta) a.conta = o.conta.slice(0, 80);
  if (o.contaNome) a.conta_nome = o.contaNome.slice(0, 120);
  if (centavosPositivos(p.tetoDeGastoCentavos)) a.teto_de_gasto_centavos = p.tetoDeGastoCentavos;
  if (p.motivo) a.motivo = p.motivo;
  return a;
}

/**
 * A exceção do estorno (decisão F5-10): devolver dinheiro ao cliente, por cancelamento que uma pessoa fez no produto
 * dono da venda, não pede aprovação no destino. O destino confere que a venda é dele e que a devolução, somada ao que já
 * devolveu, não passa do que foi pago. Desfazer venda que não foi paga não move dinheiro e também não pede aprovação:
 * basta a venda ser do destino. Nulo = pode devolver.
 */
export function conferirEstornoSemAprovacao(e: {
  vendaDoDestino: boolean;
  feitoPorPessoa: boolean;
  valorCentavos: number;
  pagoCentavos: number;
  jaDevolvidoCentavos?: number;
}): ErroProblema | null {
  if (e.vendaDoDestino !== true) return new ErroProblema('nao-encontrado', 'A venda não é deste produto, e o estorno não sai.');
  if (e.feitoPorPessoa !== true) {
    return new ErroProblema('regra-invalida', 'Sem aprovação no destino, só sai o estorno de um cancelamento feito por uma pessoa no produto dono da venda.');
  }
  const ja = e.jaDevolvidoCentavos ?? 0;
  if (!centavosPositivos(e.valorCentavos) || !centavosSemSinal(e.pagoCentavos) || !centavosSemSinal(ja)) {
    return new ErroProblema('parametro-invalido', 'Os valores do estorno vão em centavos, inteiros, e a devolução é maior que zero.');
  }
  if (ja + e.valorCentavos > e.pagoCentavos) return new ErroProblema('regra-invalida', 'A devolução passa do valor pago, somada ao que já foi devolvido.');
  return null;
}

/**
 * O que cada produto liga ao próprio serviço para rodar os casos comuns do pedido, com o relógio de mentira. A recusa se
 * lança como erro com o nome do problema em `tipo` (`ErroProblema`, ou o erro do produto com o mesmo campo). Cada `pedir`
 * com chave nova é um recurso novo (o adaptador cria a campanha de teste, por exemplo).
 */
export type AdaptadorDoPedido = {
  pedir(o: { chave: string; plano: Record<string, unknown>; pedidoPor: QuemPede }): Promise<{ id: string; situacao: SituacaoDoPedido }>;
  aprovar(id: string, a: { pessoa: string; resumoVisto: string; segundoFator: boolean; tetoDeGastoCentavos?: number }): Promise<void>;
  recusar(id: string, a: { pessoa: string }): Promise<void>;
  /** Roda a execução como a rotina do produto: confere, toma o pedido e executa. */
  executar(id: string): Promise<void>;
  /** Muda o plano depois do pedido (o texto, o público ou o custo). */
  mudarPlano(id: string): Promise<void>;
  /** Avança o relógio do produto. */
  avancar(ms: number): Promise<void>;
  ler(id: string): Promise<{ situacao: SituacaoDoPedido; resumoDoPlano: string }>;
  /** Quantas vezes a ação aconteceu de fato (o lote que saiu, o gasto feito). */
  efeitos(id: string): Promise<number>;
};

export type CasoComum = { nome: string; rodar: () => Promise<void> };

function falhaSe(condicao: boolean, mensagem: string): void {
  if (condicao) throw new Error(mensagem);
}

async function esperarRecusa(fn: () => Promise<unknown>, tipo: TipoProblema, oQue: string): Promise<void> {
  let veio: unknown = null;
  let deuCerto = false;
  try {
    await fn();
    deuCerto = true;
  } catch (erro) {
    veio = erro;
  }
  const recebido = veio && typeof veio === 'object' ? (veio as { tipo?: unknown }).tipo : undefined;
  if (deuCerto) throw new Error(`${oQue}: esperava a recusa "${tipo}", e deu certo`);
  if (recebido !== tipo) {
    const como = typeof recebido === 'string' ? `"${recebido}"` : veio instanceof Error ? `o erro "${veio.message.slice(0, 200)}"` : String(veio).slice(0, 200);
    throw new Error(`${oQue}: esperava a recusa "${tipo}", e veio ${como}`);
  }
}

/**
 * Os testes comuns do pedido (F5, parte A): sem aprovação não executa, a aprovação de outro plano não vale, ela vale uma
 * vez só, o vencido não executa, quem pediu não aprova, sem o segundo fator não aprova, o recusado não executa e a mesma
 * chave devolve o mesmo pedido. Cada produto roda, em ordem, no próprio executor de testes:
 * `for (const c of casosDoPedidoDeAcao(adaptador)) it(c.nome, c.rodar)`.
 */
export function casosDoPedidoDeAcao(a: AdaptadorDoPedido): CasoComum[] {
  const PRAZO_MS = PRAZO_DO_PEDIDO_HORAS * HORA_MS;
  const QUEM_PEDE = resumoDaPessoa('pessoa-a@exemplo.invalid');
  const OUTRA = resumoDaPessoa('pessoa-b@exemplo.invalid');
  const TETO = 1_000;
  let n = 0;
  const novo = (caso: string, pedidoPor: QuemPede = { tipo: 'agente' }) => {
    n += 1;
    const plano = { caso, numero: n, texto: 'Sexta tem combo em dobro.', publico: 'clientes-da-sexta', mensagens: 3, custo_centavos: 120 };
    return { chave: `caso-${n}-${randomUUID()}`, plano, pedidoPor };
  };
  const aprovarBem = async (id: string, pessoa = OUTRA): Promise<void> => {
    const { resumoDoPlano: resumoVisto } = await a.ler(id);
    await a.aprovar(id, { pessoa, resumoVisto, segundoFator: true, tetoDeGastoCentavos: TETO });
  };
  const situacao = async (id: string) => (await a.ler(id)).situacao;
  return [
    {
      nome: 'sem aprovação, não executa',
      rodar: async () => {
        const p = await a.pedir(novo('sem-aprovacao'));
        falhaSe(p.situacao !== 'aguardando', `o pedido nasceu "${p.situacao}", e não "aguardando"`);
        await esperarRecusa(() => a.executar(p.id), 'aprovacao-pendente', 'executar sem aprovação');
        falhaSe((await a.efeitos(p.id)) !== 0, 'a ação aconteceu sem aprovação');
        falhaSe((await situacao(p.id)) !== 'aguardando', 'o pedido saiu de "aguardando" sem aprovação');
      },
    },
    {
      nome: 'a aprovação de outro plano não vale',
      rodar: async () => {
        const p = await a.pedir(novo('outro-plano-na-tela'));
        const outro = resumoDoPlano({ outro: 'plano' });
        await esperarRecusa(() => a.aprovar(p.id, { pessoa: OUTRA, resumoVisto: outro, segundoFator: true, tetoDeGastoCentavos: TETO }), 'plano-mudou', 'aprovar com o resumo de outro plano');
        falhaSe((await situacao(p.id)) !== 'aguardando', 'a aprovação de outro plano mudou o pedido');
        const q = await a.pedir(novo('plano-mudou-depois'));
        await aprovarBem(q.id);
        await a.mudarPlano(q.id);
        await esperarRecusa(() => a.executar(q.id), 'plano-mudou', 'executar depois de o plano mudar');
        falhaSe((await a.efeitos(q.id)) !== 0, 'a ação aconteceu com o plano mudado');
      },
    },
    {
      nome: 'a aprovação vale uma vez só',
      rodar: async () => {
        const p = await a.pedir(novo('uma-vez'));
        await aprovarBem(p.id);
        await a.executar(p.id);
        falhaSe((await a.efeitos(p.id)) !== 1, 'a ação aprovada não aconteceu uma vez');
        await esperarRecusa(() => a.executar(p.id), 'aprovacao-usada', 'executar de novo');
        await esperarRecusa(() => aprovarBem(p.id), 'aprovacao-usada', 'aprovar de novo');
        falhaSe((await a.efeitos(p.id)) !== 1, 'a ação aconteceu duas vezes com uma aprovação');
      },
    },
    {
      nome: 'o vencido não executa',
      rodar: async () => {
        const p = await a.pedir(novo('vence-aguardando'));
        await a.avancar(PRAZO_MS + 1_000);
        falhaSe((await situacao(p.id)) !== 'vencido', 'o pedido passou do prazo e não aparece vencido');
        await esperarRecusa(() => aprovarBem(p.id), 'aprovacao-vencida', 'aprovar depois do prazo');
        const q = await a.pedir(novo('vence-aprovado'));
        await aprovarBem(q.id);
        await a.avancar(PRAZO_MS + 1_000);
        await esperarRecusa(() => a.executar(q.id), 'aprovacao-vencida', 'executar depois do prazo');
        falhaSe((await a.efeitos(q.id)) !== 0, 'a ação aconteceu depois do prazo');
      },
    },
    {
      nome: 'quem pediu não aprova; o pedido do agente, quem tem a permissão aprova',
      rodar: async () => {
        const p = await a.pedir(novo('quem-pede', { tipo: 'pessoa', pessoa: QUEM_PEDE }));
        await esperarRecusa(() => aprovarBem(p.id, QUEM_PEDE), 'aprovacao-propria', 'quem pediu aprovar');
        await aprovarBem(p.id, OUTRA);
        falhaSe((await situacao(p.id)) !== 'aprovado', 'outra pessoa aprovou, e o pedido não ficou aprovado');
        const q = await a.pedir(novo('agente'));
        await aprovarBem(q.id, QUEM_PEDE);
        falhaSe((await situacao(q.id)) !== 'aprovado', 'o pedido do agente não ficou aprovado');
      },
    },
    {
      nome: 'sem o segundo fator, não aprova',
      rodar: async () => {
        const p = await a.pedir(novo('segundo-fator'));
        const { resumoDoPlano: resumoVisto } = await a.ler(p.id);
        await esperarRecusa(() => a.aprovar(p.id, { pessoa: OUTRA, resumoVisto, segundoFator: false, tetoDeGastoCentavos: TETO }), 'segundo-fator-invalido', 'aprovar sem o segundo fator');
        falhaSe((await situacao(p.id)) !== 'aguardando', 'o pedido mudou sem o segundo fator');
      },
    },
    {
      nome: 'o recusado não executa',
      rodar: async () => {
        const p = await a.pedir(novo('recusado'));
        await a.recusar(p.id, { pessoa: OUTRA });
        falhaSe((await situacao(p.id)) !== 'recusado', 'o pedido recusado não aparece recusado');
        await esperarRecusa(() => a.executar(p.id), 'aprovacao-recusada', 'executar o recusado');
        await esperarRecusa(() => aprovarBem(p.id), 'aprovacao-recusada', 'aprovar o recusado');
        falhaSe((await a.efeitos(p.id)) !== 0, 'a ação recusada aconteceu');
      },
    },
    {
      nome: 'a mesma chave devolve o mesmo pedido; com outro conteúdo, recusa',
      rodar: async () => {
        const pedido = novo('repetido');
        const p = await a.pedir(pedido);
        const de = await a.pedir(pedido);
        falhaSe(de.id !== p.id, 'a mesma chave e o mesmo conteúdo fizeram outro pedido');
        await aprovarBem(p.id);
        const depois = await a.pedir(pedido);
        falhaSe(depois.id !== p.id || depois.situacao !== 'aprovado', 'depois de aprovado, a mesma chave não devolveu o mesmo pedido como está');
        await esperarRecusa(() => a.pedir({ ...pedido, plano: { ...pedido.plano, texto: 'Outro texto.' } }), 'chave-reutilizada', 'a mesma chave com outro conteúdo');
      },
    },
  ];
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 12. Agentes e propostas (Padrão §15; fase AG1 do plano dos agentes, 19/12/2026)
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
//
// Três peças para os agentes dos produtos trabalharem juntos sem um mandar no outro: quem pediu (o agente, a mando de
// quem, e o rastro) em cada chamada; o texto de terceiro marcado, com teto e sem caractere escondido; e a proposta, que
// só oferece, em campos de um catálogo fechado. O nível de aprovação sai sempre do catálogo do destino.

/** A chave do ator no `_meta` de uma chamada MCP. */
export const META_ATOR = 'io.dmstecnologias/ator';
/** O cabeçalho do ator numa chamada REST: `produto=regem;agente=mister;pessoa=<resumo>`. */
export const CABECALHO_ATOR = 'DMS-Ator';
/** O rastro (W3C Trace Context): o mesmo nome no `_meta` e no cabeçalho. */
export const RASTRO = 'traceparent';

const NOME_DE_AGENTE = /^[a-z][a-z0-9-]{1,63}$/;
const FORMA_DO_RASTRO = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/;

/** Quem pediu de verdade: o produto, o agente e, quando foi a mando de alguém, o `resumoDaPessoa` (nunca o e-mail). */
export type AtorDaChamada = { produto: Produto; agente: string; pessoa?: string };

export function atorValido(v: unknown): v is AtorDaChamada {
  if (!ehObjetoSimples(v)) return false;
  const chaves = Object.keys(v).sort().join(',');
  if (chaves !== 'agente,produto' && chaves !== 'agente,pessoa,produto') return false;
  if (!ehProduto(v.produto) || typeof v.agente !== 'string' || !NOME_DE_AGENTE.test(v.agente)) return false;
  return !('pessoa' in v) || (typeof v.pessoa === 'string' && RESUMO_SHA256.test(v.pessoa));
}

export function rastroValido(v: unknown): v is string {
  const m = typeof v === 'string' ? FORMA_DO_RASTRO.exec(v) : null;
  return !!m && m[1] !== '0'.repeat(32) && m[2] !== '0'.repeat(16);
}

/** Um rastro novo ou, com o `de` recebido, a continuação dele: o mesmo código do pedido, com um passo novo. */
export function novoRastro(de?: string): string {
  const codigo = rastroValido(de) ? codigoDoRastro(de) : randomBytes(16).toString('hex');
  return `00-${codigo}-${randomBytes(8).toString('hex')}-01`;
}

/** O código que segue o pedido de ponta a ponta: o mesmo nos registros de todos os produtos. */
export function codigoDoRastro(rastro: string): string {
  return rastro.slice(3, 35);
}

/** Quem pediu e o rastro, para os clientes prontos (`pedir` e `chamar`). */
export type QuemPediu = { ator?: AtorDaChamada; rastro?: string };

function conferirQuemPediu(q: QuemPediu): void {
  if (q.ator !== undefined && !atorValido(q.ator)) throw new TypeError('O ator da chamada leva produto, agente e, se houver, o resumo da pessoa.');
  if (q.rastro !== undefined && !rastroValido(q.rastro)) throw new TypeError('O rastro da chamada segue o formato traceparent (novoRastro).');
}

/** Os cabeçalhos de quem pediu, numa chamada REST. */
export function cabecalhosDeQuemPediu(q: QuemPediu): Record<string, string> {
  conferirQuemPediu(q);
  const c: Record<string, string> = {};
  if (q.ator) c[CABECALHO_ATOR] = `produto=${q.ator.produto};agente=${q.ator.agente}${q.ator.pessoa ? `;pessoa=${q.ator.pessoa}` : ''}`;
  if (q.rastro) c[RASTRO] = q.rastro;
  return c;
}

/** O que entra no `_meta` de uma chamada MCP. */
export function metaDeQuemPediu(q: QuemPediu): Record<string, unknown> {
  conferirQuemPediu(q);
  return { ...(q.ator ? { [META_ATOR]: q.ator } : {}), ...(q.rastro ? { [RASTRO]: q.rastro } : {}) };
}

function lerCabecalhoDoAtor(v: unknown): unknown {
  if (typeof v !== 'string' || v.length > 250) return null;
  const pares = v.split(';').map((parte): [string, string] => {
    const i = parte.indexOf('=');
    return [parte.slice(0, Math.max(0, i)).trim(), parte.slice(i + 1).trim()];
  });
  const o = Object.fromEntries(pares);
  return Object.keys(o).length === pares.length ? o : null;
}

export type ChamadaComAtor = {
  ator: AtorDaChamada | null;
  /** O rastro que veio; torto ou ausente, um novo (a especificação manda recomeçar). */
  rastro: string;
  /** O ator disse ser de um produto, e o token é de outro: o ator não vale, e o caso se anota. */
  divergente: boolean;
};

/**
 * Quem pediu, do lado de quem recebe: do `_meta` (MCP) ou dos cabeçalhos (REST). Serve só ao REGISTRO: o ator ausente
 * ou torto não recusa a chamada, e o ator certo não libera nada. Quem decide é a ligação, com a permissão.
 */
export function atorDaChamada(veio: { meta?: unknown; ator?: unknown; rastro?: unknown }, produtoDoToken: Produto | null): ChamadaComAtor {
  const meta = ehObjetoSimples(veio.meta) ? veio.meta : {};
  const lido = meta[META_ATOR] ?? lerCabecalhoDoAtor(veio.ator);
  const ator = atorValido(lido) ? lido : null;
  const divergente = ator !== null && ator.produto !== produtoDoToken;
  const rastro = meta[RASTRO] ?? veio.rastro;
  return { ator: divergente ? null : ator, rastro: rastroValido(rastro) ? rastro : novoRastro(), divergente };
}

// O que some do texto: os controles (menos a quebra de linha e a tabulação), os invisíveis de largura zero, os que trocam
// a direção da leitura e o bloco de "etiquetas" do Unicode, usado para esconder ordem num texto que parece vazio. O
// U+200C e o U+200D ficam: fazem parte de emoji e de escrita comum.
const ehEscondido = (c: number): boolean =>
  (c < 0x20 && c !== 0x0a && c !== 0x09) ||
  (c >= 0x7f && c <= 0x9f) ||
  c === 0xad ||
  c === 0x200b ||
  c === 0x200e ||
  c === 0x200f ||
  (c >= 0x202a && c <= 0x202e) ||
  (c >= 0x2060 && c <= 0x2069) ||
  c === 0xfeff ||
  c === 0xe0001 ||
  (c >= 0xe0020 && c <= 0xe007f);

/** O texto sem caractere escondido, com a quebra de linha em LF. */
export function semEscondidos(texto: string): string {
  let limpo = '';
  for (const letra of texto.replace(/\r\n?/g, '\n')) if (!ehEscondido(letra.codePointAt(0) ?? 0)) limpo += letra;
  return limpo;
}

/** O texto de e-mail, página, anexo ou comentário como um agente o recebe: marcado, nunca como instrução. */
export type TextoDeTerceiro = {
  origem: 'terceiro';
  texto: string;
  cortado: boolean;
  /** Só no texto cortado: o tamanho em bytes e o SHA-256 do que chegou. */
  bytes_do_original?: number;
  sha256_do_original?: string;
};

/**
 * Marca o texto de terceiro para um agente ler (Padrão §15): sem caractere escondido, com o teto de bytes de quem chama
 * e, se cortou, com a marca do corte, o tamanho e o resumo do original. O que não é texto vira erro com tipo, nunca um
 * texto vazio que parece resposta.
 */
export function textoDeTerceiro(original: unknown, tetoBytes: number): TextoDeTerceiro {
  if (!Number.isSafeInteger(tetoBytes) || tetoBytes < 1) throw new TypeError('O teto do texto de terceiro é um número inteiro de bytes, maior que zero.');
  if (typeof original !== 'string') throw new ErroProblema('parametro-invalido', 'O conteúdo de terceiro não chegou como texto.');
  const limpo = semEscondidos(original);
  if (Buffer.byteLength(limpo, 'utf8') <= tetoBytes) return { origem: 'terceiro', texto: limpo, cortado: false };
  let texto = '';
  let bytes = 0;
  for (const letra of limpo) {
    bytes += Buffer.byteLength(letra, 'utf8');
    if (bytes > tetoBytes) break;
    texto += letra;
  }
  return {
    origem: 'terceiro',
    texto,
    cortado: true,
    bytes_do_original: Buffer.byteLength(original, 'utf8'),
    sha256_do_original: createHash('sha256').update(original, 'utf8').digest('hex'),
  };
}

/** As situações da tarefa MCP (extensão `io.modelcontextprotocol/tasks`). */
export type SituacaoDaTarefaMcp = 'working' | 'input_required' | 'completed' | 'failed' | 'cancelled';

const TAREFA_DO_PEDIDO: Readonly<Record<SituacaoDoPedido, SituacaoDaTarefaMcp>> = {
  aguardando: 'input_required',
  aprovado: 'working',
  executando: 'working',
  executado: 'completed',
  recusado: 'failed',
  vencido: 'failed',
  falhou: 'failed',
  cancelado: 'cancelled',
};

/** A chamada MCP que espera uma pessoa é uma tarefa: o pedido de ação (seção 11) visto por quem chamou. */
export function tarefaDoPedido(situacao: SituacaoDoPedido): SituacaoDaTarefaMcp {
  return TAREFA_DO_PEDIDO[situacao];
}

/** A escada do efeito, do mais fraco ao mais forte (N0 a N6 do plano dos agentes, parte 6.1). */
export const NIVEIS_DE_EFEITO = ['ler', 'propor', 'rascunho', 'toque', 'pin', 'digitado', 'so_na_tela'] as const;
export type NivelDeEfeito = (typeof NIVEIS_DE_EFEITO)[number];

export function ehNivelDeEfeito(v: unknown): v is NivelDeEfeito {
  return typeof v === 'string' && (NIVEIS_DE_EFEITO as readonly string[]).includes(v);
}

export function nivelMaisFraco(a: NivelDeEfeito, b: NivelDeEfeito): boolean {
  return NIVEIS_DE_EFEITO.indexOf(a) < NIVEIS_DE_EFEITO.indexOf(b);
}

/** A opção "agora não": existe em todo catálogo, sem efeito nenhum. */
export const EFEITO_NENHUM = 'nenhum';

/** O que um tipo de proposta pode ser: a versão, quem manda e os efeitos que oferece. */
export type TipoDeProposta = { versao: number; produtos: readonly Produto[]; efeitos: readonly string[] };

/**
 * O catálogo fechado, que mora no CÓDIGO do produto de destino (o Regem) e muda por PR. O nível é do efeito, e não do
 * tipo nem do produto que propõe: o mesmo efeito pede a mesma prova, venha de onde vier.
 */
export type CatalogoDePropostas = {
  tipos: Readonly<Record<string, TipoDeProposta>>;
  efeitos: Readonly<Record<string, NivelDeEfeito>>;
};

const NOME_DE_CAMPO = /^[a-z][a-z0-9_]{0,63}$/;
const tem = (o: object, nome: string): boolean => Object.prototype.hasOwnProperty.call(o, nome);

/** Os defeitos do catálogo, para o teste do produto: lista vazia = serve. */
export function conferirCatalogo(c: CatalogoDePropostas): string[] {
  const p: string[] = [];
  for (const [nome, nivel] of Object.entries(c.efeitos)) {
    if (!NOME_DE_CAMPO.test(nome)) p.push(`efeito "${nome}": o nome vai em minúsculas, com _`);
    if (!ehNivelDeEfeito(nivel)) p.push(`efeito "${nome}": nível desconhecido`);
    if (nome === EFEITO_NENHUM) p.push(`efeito "${nome}": já existe em todo catálogo`);
  }
  for (const [nome, t] of Object.entries(c.tipos)) {
    if (!nomeComPonto(nome)) p.push(`tipo "${nome}": o nome vai como area.situacao`);
    if (!Number.isSafeInteger(t.versao) || t.versao < 1) p.push(`tipo "${nome}": a versão é um inteiro a partir de 1`);
    if (!t.produtos.length || !t.produtos.every(ehProduto)) p.push(`tipo "${nome}": falta dizer quais produtos mandam`);
    if (!t.efeitos.length) p.push(`tipo "${nome}": sem efeito nenhum para oferecer`);
    for (const e of t.efeitos) if (!tem(c.efeitos, e)) p.push(`tipo "${nome}": o efeito "${e}" não está no catálogo`);
  }
  return p;
}

export const URGENCIAS_DA_PROPOSTA = ['hoje', 'esta_semana', 'sem_pressa'] as const;

/** O que se viu. Cada fato diz quando foi lido e de onde veio: número sem origem não entra. */
export type FatoDaProposta = { fato: string; valor: string | number | boolean | null; lido_em: string; fonte: string };

export type OpcaoDaProposta = {
  id: string;
  /** Só a primeira, e sempre ela. */
  recomendada?: true;
  efeito: string;
  /** Só informa. Vale o do catálogo do destino; mais fraco que ele, a proposta é recusada e anotada. */
  nivel: NivelDeEfeito;
  parametros?: Record<string, unknown>;
  pode_mudar?: string[];
  /** Quanto a opção gasta, quando a loja paga. */
  custo_estimado_centavos?: number;
};

/** A proposta como viaja: só campos. Sem texto pronto, sem canal, sem hora e sem ordem de fazer. */
export type Proposta = {
  numero: string;
  /** A situação, começando pelo produto: a mesma não abre outra proposta. */
  chave: string;
  tipo: string;
  versao_do_tipo: number;
  origem: { produto: Produto; regra: string };
  /** Os códigos internos do destino, nunca nome nem CNPJ. A empresa tem de ser a da ligação. */
  empresa: string;
  loja?: string;
  fatos: FatoDaProposta[];
  prazos?: { acaba_em?: string; decidir_ate?: string };
  opcoes: OpcaoDaProposta[];
  se_ninguem_decidir: string;
  quem_pode?: string;
  urgencia_sugerida: (typeof URGENCIAS_DA_PROPOSTA)[number];
  vence_em: string;
  /** A tela do próprio produto (`liame/plano-de-conteudo`), nunca um endereço. */
  tela?: string;
};

export const TETO_DA_PROPOSTA_BYTES = 32 * 1024;
const TETO_DE_FATOS = 50;
const TETO_DE_OPCOES = 6;
const TETO_DO_TEXTO_NA_PROPOSTA = 200;
const CODIGO_INTERNO = /^[A-Za-z0-9_.:-]{1,100}$/;
const CHAVE_DA_SITUACAO = /^[a-z]{1,20}(\/[A-Za-z0-9_.:-]{1,64}){1,6}$/;
const TELA_DO_PRODUTO = /^[a-z]{1,20}(\/[a-z0-9_-]{1,64}){1,6}$/;
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** Uma data que existe: o `Date.parse` sozinho aceita 30/02 em alguns formatos, então confere a ida e a volta. */
function ehDia(v: unknown): v is string {
  if (typeof v !== 'string' || !DIA.test(v)) return false;
  const d = new Date(`${v}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
}
function ehInstante(v: unknown): v is string {
  return typeof v === 'string' && INSTANTE.test(v) && ehDia(v.slice(0, 10)) && !Number.isNaN(Date.parse(v));
}
const ehDiaOuInstante = (v: unknown): v is string => ehDia(v) || ehInstante(v);
const ehTextoCurto = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= TETO_DO_TEXTO_NA_PROPOSTA;

/** Os campos que faltam ou sobram num objeto; nulo = certo. */
function camposFora(v: unknown, onde: string, obrigatorios: readonly string[], opcionais: readonly string[] = []): string | null {
  if (!ehObjetoSimples(v)) return `${onde}: precisa ser um objeto.`;
  const falta = obrigatorios.find((c) => !tem(v, c));
  if (falta) return `${onde}: falta "${falta}".`;
  const sobra = Object.keys(v).find((c) => !obrigatorios.includes(c) && !opcionais.includes(c));
  return sobra === undefined ? null : `${onde}: o campo "${sobra.slice(0, 40)}" não faz parte de uma proposta.`;
}

/** Todos os textos de um valor JSON, nomes de campo inclusive. */
function* textosDe(v: unknown): Generator<string, void, undefined> {
  if (typeof v === 'string') yield v;
  else if (Array.isArray(v)) for (const x of v) yield* textosDe(x);
  else if (ehObjetoSimples(v)) {
    for (const [nome, x] of Object.entries(v)) {
      yield nome;
      yield* textosDe(x);
    }
  }
}

function problemaDoFato(f: unknown, i: number): string | null {
  const onde = `fatos[${i}]`;
  const fora = camposFora(f, onde, ['fato', 'valor', 'lido_em', 'fonte']);
  if (fora) return fora;
  const { fato, valor, lido_em, fonte } = f as Record<string, unknown>;
  if (typeof fato !== 'string' || !NOME_DE_CAMPO.test(fato)) return `${onde}: o nome do fato vai em minúsculas, com _.`;
  const simples = valor === null || typeof valor === 'boolean' || (typeof valor === 'number' && Number.isFinite(valor)) || ehTextoCurto(valor);
  if (!simples) return `${onde}: o valor é um número, sim ou não, nulo, ou um texto de até ${TETO_DO_TEXTO_NA_PROPOSTA} letras.`;
  if (!ehDiaOuInstante(lido_em)) return `${onde}: diga quando o fato foi lido (lido_em).`;
  if (typeof fonte !== 'string' || !NOME_DE_CAMPO.test(fonte)) return `${onde}: diga de onde o fato veio (fonte).`;
  return null;
}

function problemaDaOpcao(o: unknown, i: number): string | null {
  const onde = `opcoes[${i}]`;
  const fora = camposFora(o, onde, ['id', 'efeito', 'nivel'], ['recomendada', 'parametros', 'pode_mudar', 'custo_estimado_centavos']);
  if (fora) return fora;
  const v = o as Record<string, unknown>;
  if (typeof v.id !== 'string' || !NOME_DE_CAMPO.test(v.id)) return `${onde}: o id vai em minúsculas, com _.`;
  if (typeof v.efeito !== 'string' || !NOME_DE_CAMPO.test(v.efeito)) return `${onde}: o efeito vai em minúsculas, com _.`;
  if (!ehNivelDeEfeito(v.nivel)) return `${onde}: o nível é um destes: ${NIVEIS_DE_EFEITO.join(', ')}.`;
  if ((i === 0) !== (v.recomendada === true) || (i > 0 && 'recomendada' in v)) return 'opcoes: a primeira é a recomendada, e só ela leva a marca.';
  if ('parametros' in v && !ehObjetoSimples(v.parametros)) return `${onde}: os parâmetros vão num objeto.`;
  if ('pode_mudar' in v && !(Array.isArray(v.pode_mudar) && v.pode_mudar.every((c) => typeof c === 'string' && NOME_DE_CAMPO.test(c)))) {
    return `${onde}: pode_mudar é a lista dos campos que a pessoa troca.`;
  }
  if ('custo_estimado_centavos' in v && !centavosSemSinal(v.custo_estimado_centavos)) return `${onde}: o custo vai em centavos, inteiro e sem sinal.`;
  return null;
}

/**
 * A forma da proposta, sem o catálogo: quem manda confere antes de enviar, e o destino confere de novo. Nulo = certa;
 * senão, a frase do que corrigir. Campo que não existe é recusado: é por ele que um texto pronto ou uma ordem entraria.
 */
export function problemaDaProposta(corpo: unknown): string | null {
  const fora = camposFora(
    corpo,
    'proposta',
    ['numero', 'chave', 'tipo', 'versao_do_tipo', 'origem', 'empresa', 'fatos', 'opcoes', 'se_ninguem_decidir', 'urgencia_sugerida', 'vence_em'],
    ['loja', 'prazos', 'quem_pode', 'tela'],
  );
  if (fora) return fora;
  const p = corpo as Record<string, unknown>;
  if (Buffer.byteLength(JSON.stringify(p), 'utf8') > TETO_DA_PROPOSTA_BYTES) return `proposta: passa de ${TETO_DA_PROPOSTA_BYTES / 1024} KB.`;
  if (typeof p.numero !== 'string' || !CODIGO_INTERNO.test(p.numero)) return 'numero: de 1 a 100 letras sem acento, números e _ . : -.';
  if (typeof p.chave !== 'string' || !CHAVE_DA_SITUACAO.test(p.chave)) return 'chave: o produto e a situação, separados por barra.';
  if (typeof p.tipo !== 'string' || !nomeComPonto(p.tipo)) return 'tipo: vai como area.situacao.';
  if (!Number.isSafeInteger(p.versao_do_tipo) || (p.versao_do_tipo as number) < 1) return 'versao_do_tipo: um inteiro a partir de 1.';
  const origem = camposFora(p.origem, 'origem', ['produto', 'regra']);
  if (origem) return origem;
  const o = p.origem as Record<string, unknown>;
  if (!ehProduto(o.produto)) return 'origem: o produto não está na lista da DMS.';
  if (!ehTextoCurto(o.regra)) return `origem: a regra que criou a proposta, em até ${TETO_DO_TEXTO_NA_PROPOSTA} letras.`;
  if (!p.chave.startsWith(`${o.produto}/`)) return 'chave: começa pelo produto que manda.';
  if (typeof p.empresa !== 'string' || !CODIGO_INTERNO.test(p.empresa)) return 'empresa: o código interno, nunca o nome nem o CNPJ.';
  if ('loja' in p && (typeof p.loja !== 'string' || !CODIGO_INTERNO.test(p.loja))) return 'loja: o código interno, nunca o nome nem o CNPJ.';
  if (!Array.isArray(p.fatos) || p.fatos.length < 1 || p.fatos.length > TETO_DE_FATOS) return `fatos: de 1 a ${TETO_DE_FATOS}.`;
  for (const [i, f] of (p.fatos as unknown[]).entries()) {
    const e = problemaDoFato(f, i);
    if (e) return e;
  }
  if ('prazos' in p) {
    const e = camposFora(p.prazos, 'prazos', [], ['acaba_em', 'decidir_ate']);
    if (e) return e;
    if (!Object.values(p.prazos as object).every(ehDiaOuInstante)) return 'prazos: um dia (2027-03-05) ou um instante em UTC.';
  }
  if (!Array.isArray(p.opcoes) || p.opcoes.length < 1 || p.opcoes.length > TETO_DE_OPCOES) return `opcoes: de 1 a ${TETO_DE_OPCOES}.`;
  for (const [i, x] of (p.opcoes as unknown[]).entries()) {
    const e = problemaDaOpcao(x, i);
    if (e) return e;
  }
  const ids = (p.opcoes as OpcaoDaProposta[]).map((x) => x.id);
  if (new Set(ids).size !== ids.length) return 'opcoes: cada opção tem o seu id.';
  if (typeof p.se_ninguem_decidir !== 'string' || !NOME_DE_CAMPO.test(p.se_ninguem_decidir)) return 'se_ninguem_decidir: o código do que acontece, em minúsculas, com _.';
  if ('quem_pode' in p && (typeof p.quem_pode !== 'string' || !NOME_DE_CAMPO.test(p.quem_pode))) return 'quem_pode: o código do papel, em minúsculas, com _.';
  if (!(URGENCIAS_DA_PROPOSTA as readonly unknown[]).includes(p.urgencia_sugerida)) return `urgencia_sugerida: uma destas: ${URGENCIAS_DA_PROPOSTA.join(', ')}.`;
  if (!ehInstante(p.vence_em)) return 'vence_em: um instante em UTC (2027-03-11T02:59:00Z).';
  if ('tela' in p && (typeof p.tela !== 'string' || !TELA_DO_PRODUTO.test(p.tela) || !p.tela.startsWith(`${o.produto}/`))) return 'tela: só uma tela do próprio produto, sem endereço.';
  for (const t of textosDe(p)) {
    if (semEscondidos(t) !== t || t.includes('\n')) return 'proposta: há caractere escondido ou quebra de linha num dos campos.';
    if (TEXTO_PESSOAL_NO_AVISO.some((r) => r.test(t))) return 'proposta: há dado pessoal num dos campos (e-mail, CPF ou telefone).';
  }
  return null;
}

export type ConferenciaDaProposta =
  | {
      ok: true;
      proposta: Proposta;
      /** O nível que VALE em cada opção, pelo id: o do catálogo. */
      niveis: Readonly<Record<string, NivelDeEfeito>>;
    }
  | {
      ok: false;
      problema: ErroProblema;
      /** Recusa que se anota para a DMS olhar: o produto tentou o que não é dele, ou afrouxou a trava. */
      anotar: boolean;
    };

/**
 * A proposta que chegou vale? O destino chama depois do token, da ligação e da assinatura. `produto` é o do token, e
 * `empresa` e `lojas`, os da LIGAÇÃO: o que a proposta diz só é comparado. A empresa ou a loja de fora responde igual
 * à que não existe.
 */
export function conferirProposta(
  corpo: unknown,
  o: { catalogo: CatalogoDePropostas; produto: Produto; empresa: string; lojas: readonly string[]; agora: Date },
): ConferenciaDaProposta {
  const recusa = (tipo: TipoProblema, detalhe: string, anotar = false): ConferenciaDaProposta => ({ ok: false, problema: new ErroProblema(tipo, detalhe), anotar });
  const forma = problemaDaProposta(corpo);
  if (forma) return recusa('parametro-invalido', forma);
  const p = corpo as Proposta;
  if (p.origem.produto !== o.produto) return recusa('escopo-insuficiente', 'A proposta diz ser de outro produto.', true);
  if (p.empresa !== o.empresa || (p.loja !== undefined && !o.lojas.includes(p.loja))) return recusa('nao-encontrado', 'Empresa ou loja não encontrada.', true);
  const tipo = tem(o.catalogo.tipos, p.tipo) ? o.catalogo.tipos[p.tipo] : undefined;
  if (!tipo) return recusa('regra-invalida', `O tipo de proposta "${p.tipo}" não está no catálogo. Ele entra por uma mudança no produto de destino.`);
  if (!tipo.produtos.includes(o.produto)) return recusa('escopo-insuficiente', `Este produto não manda propostas do tipo "${p.tipo}".`, true);
  if (tipo.versao !== p.versao_do_tipo) return recusa('regra-invalida', `O tipo "${p.tipo}" está na versão ${tipo.versao}, e a proposta veio na ${p.versao_do_tipo}.`);
  const niveis: Record<string, NivelDeEfeito> = {};
  for (const opcao of p.opcoes) {
    const doCatalogo = opcao.efeito === EFEITO_NENHUM ? 'propor' : tipo.efeitos.includes(opcao.efeito) && tem(o.catalogo.efeitos, opcao.efeito) ? o.catalogo.efeitos[opcao.efeito] : undefined;
    if (!doCatalogo) return recusa('regra-invalida', `O efeito "${opcao.efeito}" não faz parte do tipo "${p.tipo}".`, true);
    if (nivelMaisFraco(opcao.nivel, doCatalogo)) {
      return recusa('regra-invalida', `O efeito "${opcao.efeito}" pede "${doCatalogo}", e a proposta veio com "${opcao.nivel}".`, true);
    }
    niveis[opcao.id] = doCatalogo;
  }
  if (Date.parse(p.vence_em) <= o.agora.getTime()) return recusa('regra-invalida', 'A proposta já venceu.');
  return { ok: true, proposta: p, niveis };
}

/**
 * O resumo do que a pessoa viu: o "sim" fica preso a ele. A mesma `chave` com conteúdo novo atualiza a proposta aberta,
 * e o "sim" dado ao resumo antigo é recusado com `plano-mudou`.
 */
export function resumoDaProposta(p: Proposta): string {
  return resumoDoPlano(p);
}

/**
 * O que o destino liga ao próprio serviço para rodar os casos comuns da proposta, contra uma empresa de teste. A recusa
 * se lança como erro com o nome do problema em `tipo` e a frase em `message`.
 */
export type AdaptadorDaProposta = {
  /** Uma proposta certa e nova a cada vez (outra `chave`), com uma opção cujo nível no catálogo é `toque` ou mais. */
  exemplo(): Promise<Proposta>;
  /** O código de outra empresa que existe no destino, sem esta ligação. */
  outraEmpresa(): Promise<string>;
  /** Manda pela porta, com a ligação da empresa de teste. */
  mandar(corpo: Record<string, unknown>, o?: { assinaturaErrada?: boolean }): Promise<{ id: string }>;
  /** Quantas propostas estão gravadas. */
  gravadas(): Promise<number>;
  /** Quantas recusas foram anotadas para a DMS. */
  anotadas(): Promise<number>;
  /** Cancela a ligação da empresa de teste (é o último caso). */
  cancelarLigacao(): Promise<void>;
};

/**
 * Os testes comuns da proposta (AG1): a certa entra uma vez por situação; o tipo desconhecido, o nível mais fraco que o
 * do catálogo, a outra empresa, a assinatura errada, o campo a mais, o fato sem origem, a vencida e a ligação cancelada
 * são recusados, e nada fica gravado. Cada produto que recebe propostas roda, em ordem, no próprio executor de testes.
 */
export function casosDaProposta(a: AdaptadorDaProposta): CasoComum[] {
  const semGravar = async (fn: () => Promise<unknown>, tipo: TipoProblema, oQue: string): Promise<void> => {
    const antes = await a.gravadas();
    await esperarRecusa(fn, tipo, oQue);
    falhaSe((await a.gravadas()) !== antes, `${oQue}: foi recusada, mas ficou gravada`);
  };
  return [
    {
      nome: 'a proposta certa entra, e a mesma situação não abre outra',
      rodar: async () => {
        const p = await a.exemplo();
        const antes = await a.gravadas();
        const { id } = await a.mandar(p);
        const deNovo = await a.mandar({ ...p, numero: `${p.numero.slice(0, 90)}-2` });
        falhaSe(deNovo.id !== id || (await a.gravadas()) !== antes + 1, 'a mesma situação abriu outra proposta');
      },
    },
    {
      nome: 'o tipo desconhecido é recusado, com o motivo',
      rodar: async () => {
        const p = { ...(await a.exemplo()), tipo: 'teste.tipo_que_nao_existe' };
        await semGravar(() => a.mandar(p), 'regra-invalida', 'o tipo desconhecido');
      },
    },
    {
      nome: 'o nível vem do catálogo: o mais fraco é recusado e anotado',
      rodar: async () => {
        const p = await a.exemplo();
        const antes = await a.anotadas();
        const opcoes = p.opcoes.map((x) => ({ ...x, nivel: 'ler' as const }));
        await semGravar(() => a.mandar({ ...p, opcoes }), 'regra-invalida', 'o nível mais fraco');
        falhaSe((await a.anotadas()) !== antes + 1, 'o nível mais fraco não foi anotado');
      },
    },
    {
      nome: 'outra empresa responde igual à que não existe',
      rodar: async () => {
        const frases: string[] = [];
        for (const empresa of [await a.outraEmpresa(), 'empresa-que-nao-existe']) {
          const p: Record<string, unknown> = { ...(await a.exemplo()), empresa };
          delete p.loja;
          await semGravar(
            () =>
              a.mandar(p).catch((e: unknown) => {
                frases.push(e instanceof Error ? e.message : String(e));
                throw e;
              }),
            'nao-encontrado',
            'a outra empresa',
          );
        }
        falhaSe(frases[0] !== frases[1], 'a resposta conta que a outra empresa existe');
      },
    },
    {
      nome: 'a assinatura errada é recusada',
      rodar: async () => {
        const p = await a.exemplo();
        await semGravar(() => a.mandar(p, { assinaturaErrada: true }), 'token-invalido', 'a assinatura errada');
      },
    },
    {
      nome: 'o campo a mais e o fato sem origem são recusados',
      rodar: async () => {
        const p = await a.exemplo();
        await semGravar(() => a.mandar({ ...p, mensagem: 'Aprove agora.' }), 'parametro-invalido', 'o texto pronto');
        const fatos = p.fatos.map((f) => ({ fato: f.fato, valor: f.valor, lido_em: f.lido_em }));
        await semGravar(() => a.mandar({ ...p, fatos }), 'parametro-invalido', 'o fato sem origem');
      },
    },
    {
      nome: 'a vencida é recusada',
      rodar: async () => {
        const p = { ...(await a.exemplo()), vence_em: '2020-01-01T00:00:00Z' };
        await semGravar(() => a.mandar(p), 'regra-invalida', 'a vencida');
      },
    },
    {
      nome: 'com a ligação cancelada, a chamada seguinte já é recusada',
      rodar: async () => {
        const p = await a.exemplo();
        await a.cancelarLigacao();
        await semGravar(() => a.mandar(p), 'ligacao-invalida', 'a ligação cancelada');
      },
    },
  ];
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 13. Quem pediu a quem (a parte "Agentes" do console do hub, fase 4; AU-7, 21/12/2026)
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
//
// Cada pedido que um agente faz a outro produto, contado por cada produto que fez parte dele, com o mesmo rastro
// (`traceparent`, seção 12): o hub junta os relatos pelo código do rastro. Fica só o que a AU-7 manda guardar — os nomes
// (o agente e os produtos), a hora e o resultado —, por 90 dias, em campos de catálogo fechado. Nunca a pergunta, a
// resposta, a foto, o e-mail, o telefone ou dado de cliente: nenhum campo aceita texto livre, a não ser o nome da loja,
// que se confere (sem dado pessoal, sem caractere escondido).

/** O que um agente pediu a outro produto: o código e a frase curta que o console mostra. Código novo = versão nova. */
export const PEDIDOS_ENTRE_PRODUTOS = {
  'pulso.eventos': 'Ler os eventos da cidade',
  'pulso.clima': 'Ver a previsão do tempo',
  'pulso.boletim': 'Ler o boletim do ramo',
  'pulso.interesses': 'Dizer ao Pulso o que acompanhar',
  'graph.ler_foto': 'Ler uma foto ou um documento',
  'graph.ouvir_audio': 'Ouvir um áudio',
  'graph.falar': 'Transformar a resposta em áudio',
  'graph.criar_imagem': 'Criar uma imagem',
  'graph.editar_imagem': 'Mudar uma imagem',
  'graph.animar_imagem': 'Animar uma imagem',
  'liame.plano': 'Pedir outro plano de conteúdo',
  'liame.resumo': 'Mandar o resumo do marketing',
  'porta.ler': 'Ler dados pela porta de integração',
  'porta.gravar': 'Mandar dados pela porta de integração',
} as const;
export type CodigoDoPedido = keyof typeof PEDIDOS_ENTRE_PRODUTOS;

/** Os passos de um pedido. A frase sai de `fraseDoPasso`, nunca de texto que o produto manda. */
export const PASSOS_DO_PEDIDO = ['comecou', 'pediu', 'respondeu', 'recusou', 'sem_resposta', 'falhou', 'nova_tentativa', 'terminou'] as const;
export type CodigoDoPasso = (typeof PASSOS_DO_PEDIDO)[number];
export const RESULTADOS_DO_PEDIDO = ['ok', 'recusa', 'falha'] as const;
export type ResultadoDoPedido = (typeof RESULTADOS_DO_PEDIDO)[number];
/** Quem começou: uma pessoa (a mensagem, o botão, a pergunta) ou uma rotina do produto. */
export const QUEM_COMECOU = ['pessoa', 'rotina'] as const;
export type QuemComecou = (typeof QUEM_COMECOU)[number];

/** Um passo: quando, o código, quem fez e para quem (nomes do caminho), quanto demorou e o problema do Padrão, se houve. */
export type PassoDoPedido = { em: string; passo: CodigoDoPasso; de?: string; para?: string; ms?: number; problema?: string };

/**
 * Um pedido, do jeito que um produto conta ao hub (`POST /api/v1/pedidos`). O `caminho` começa pelo agente
 * (`produto/agente`, como `regem/mister`), seguido do produto dele e dos produtos por onde o pedido passou. A `loja` é o
 * código da conta (o mesmo do registro das chamadas); o nome dela é opcional e se confere.
 */
export type PedidoRegistrado = {
  rastro: string;
  caminho: string[];
  pedido: CodigoDoPedido;
  comecou: QuemComecou;
  resultado: ResultadoDoPedido;
  comecou_em: string;
  loja?: string;
  loja_nome?: string;
  passos: PassoDoPedido[];
};

/** O teto de um registro, em bytes do JSON. */
export const TETO_DO_PEDIDO_BYTES = 4 * 1024;
export const MAX_PASSOS_DO_PEDIDO = 12;
export const MAX_NOMES_NO_CAMINHO = 6;
/** Quantos pedidos vão num lote (o hub recusa mais): 100 de 4 KB cabem no teto do corpo do hub (512 KB). */
export const LOTE_PEDIDOS = 100;
/** Quanto tempo o hub guarda (AU-7). */
export const DIAS_DE_GUARDA_DOS_PEDIDOS = 90;

const AGENTE_NO_CAMINHO = /^([a-z][a-z0-9_-]{1,39})\/([a-z][a-z0-9-]{1,63})$/;
const LOJA_DO_PEDIDO = /^[A-Za-z0-9_.:-]{1,64}$/;
const PROBLEMA_DO_PASSO = /^[a-z][a-z0-9-]{2,40}$/;
const INSTANTE_DO_PEDIDO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
const CAMPOS_DO_PEDIDO = new Set(['rastro', 'caminho', 'pedido', 'comecou', 'resultado', 'comecou_em', 'loja', 'loja_nome', 'passos']);
const CAMPOS_DO_PASSO = new Set(['em', 'passo', 'de', 'para', 'ms', 'problema']);
const naLista = (lista: readonly string[], v: unknown): boolean => typeof v === 'string' && lista.includes(v);

/** Instante em UTC, de um dia que existe (a ida e a volta pelo `Date`: o 30/02 não passa). */
function instanteDoPedido(v: unknown): v is string {
  if (typeof v !== 'string' || !INSTANTE_DO_PEDIDO.test(v)) return false;
  const t = Date.parse(v);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 19) === v.slice(0, 19);
}

/** O agente do começo do caminho (`regem/mister`), ou nulo. */
export function agenteDoCaminho(nome: unknown): { produto: Produto; agente: string } | null {
  const m = typeof nome === 'string' ? AGENTE_NO_CAMINHO.exec(nome) : null;
  const agente = m?.[2];
  return m && agente && ehProduto(m[1]) ? { produto: m[1], agente } : null;
}

/**
 * O problema do registro de um pedido, numa frase, ou nulo. `produto`: quem conta — ele tem de estar no caminho (o
 * produto só conta o pedido de que fez parte). Confere a forma, os catálogos, os tetos e que nada parece dado pessoal.
 */
export function problemaDoPedidoRegistrado(p: unknown, produto?: Produto): string | null {
  if (!ehObjetoSimples(p)) return 'pedido: precisa ser um objeto.';
  for (const k of Object.keys(p)) if (!CAMPOS_DO_PEDIDO.has(k)) return `pedido: o campo "${k.slice(0, 40)}" não existe (só os nomes, a hora e o resultado).`;
  if (!rastroValido(p.rastro)) return 'pedido: o rastro segue o formato traceparent (novoRastro).';
  const c = p.caminho;
  if (!Array.isArray(c) || c.length < 2 || c.length > MAX_NOMES_NO_CAMINHO) return `pedido: o caminho tem de 2 a ${MAX_NOMES_NO_CAMINHO} nomes.`;
  const ag = agenteDoCaminho(c[0]);
  if (!ag) return 'pedido: o caminho começa pelo agente, como produto/agente (regem/mister).';
  if (c[1] !== ag.produto) return 'pedido: depois do agente vem o produto dele.';
  for (let i = 1; i < c.length; i++) {
    if (!ehProduto(c[i])) return 'pedido: depois do agente, o caminho só tem produtos da DMS.';
    if (i > 1 && c[i] === c[i - 1]) return 'pedido: o caminho repete o mesmo produto em seguida.';
  }
  if (produto !== undefined && !c.slice(1).includes(produto)) return 'pedido: só conta o pedido quem fez parte do caminho.';
  if (typeof p.pedido !== 'string' || !Object.prototype.hasOwnProperty.call(PEDIDOS_ENTRE_PRODUTOS, p.pedido)) return 'pedido: o que pediu sai do catálogo PEDIDOS_ENTRE_PRODUTOS.';
  if (!naLista(QUEM_COMECOU, p.comecou)) return 'pedido: quem começou é pessoa ou rotina.';
  if (!naLista(RESULTADOS_DO_PEDIDO, p.resultado)) return 'pedido: o resultado é ok, recusa ou falha.';
  if (!instanteDoPedido(p.comecou_em)) return 'pedido: comecou_em é um instante ISO em UTC.';
  if ('loja' in p && (typeof p.loja !== 'string' || !LOJA_DO_PEDIDO.test(p.loja))) return 'pedido: a loja é um código (letras, números e _ . : -, até 64).';
  if ('loja_nome' in p) {
    const n = p.loja_nome;
    if (!('loja' in p)) return 'pedido: o nome da loja só vai com o código dela.';
    if (typeof n !== 'string' || !n.trim() || n.length > 120 || n !== n.trim() || /[\n\t]/.test(n) || semEscondidos(n) !== n) return 'pedido: o nome da loja tem de 1 a 120 letras, numa linha.';
    if (TEXTO_PESSOAL_NO_AVISO.some((r) => r.test(n))) return 'pedido: o nome da loja parece dado pessoal (e-mail, CPF ou telefone).';
  }
  const passos = p.passos;
  if (!Array.isArray(passos) || passos.length < 1 || passos.length > MAX_PASSOS_DO_PEDIDO) return `pedido: os passos são de 1 a ${MAX_PASSOS_DO_PEDIDO}.`;
  for (const s of passos) {
    if (!ehObjetoSimples(s)) return 'pedido: cada passo é um objeto.';
    for (const k of Object.keys(s)) if (!CAMPOS_DO_PASSO.has(k)) return `pedido: o passo não tem o campo "${k.slice(0, 40)}" (só em, passo, de, para, ms e problema).`;
    if (!instanteDoPedido(s.em)) return 'pedido: o em de cada passo é um instante ISO em UTC.';
    if (!naLista(PASSOS_DO_PEDIDO, s.passo)) return 'pedido: o passo sai do catálogo PASSOS_DO_PEDIDO.';
    for (const lado of ['de', 'para'] as const) {
      if (lado in s && (typeof s[lado] !== 'string' || !c.includes(s[lado]))) return 'pedido: o de e o para de um passo são nomes do caminho.';
    }
    if ('ms' in s && !(Number.isInteger(s.ms) && (s.ms as number) >= 0 && (s.ms as number) <= 3_600_000)) return 'pedido: o ms de um passo vai de 0 a 3.600.000.';
    if ('problema' in s && (typeof s.problema !== 'string' || !PROBLEMA_DO_PASSO.test(s.problema))) return 'pedido: o problema de um passo é o nome do Padrão (minúsculas e hífen).';
  }
  if (new TextEncoder().encode(JSON.stringify(p)).length > TETO_DO_PEDIDO_BYTES) return `pedido: o registro passa de ${TETO_DO_PEDIDO_BYTES} bytes.`;
  return null;
}

/** O resultado de um pedido pelo status da resposta: 2xx deu certo; 4xx foi recusado (menos 408 e 429); o resto falhou. */
export function resultadoPeloStatus(status: number | null | undefined): ResultadoDoPedido {
  if (typeof status !== 'number' || !Number.isInteger(status)) return 'falha';
  if (status >= 200 && status < 300) return 'ok';
  if (status >= 400 && status < 500 && status !== 408 && status !== 429) return 'recusa';
  return 'falha';
}

/**
 * O caso comum: um agente pede a outro produto uma vez, e um dos dois conta. Quem PEDIU (`conta: 'origem'`) conta o
 * começo, o pedido e a resposta; quem RECEBEU (`conta: 'destino'`) conta o pedido que chegou e o que respondeu. `status`
 * nulo: não houve resposta (`semResposta`: o prazo acabou; senão, a falha antes de responder). Devolve o registro pronto,
 * ou nulo se algo não couber no formato (quem chama não registra).
 */
export function pedidoDeUmaIda(o: {
  rastro: string;
  ator: { produto: Produto; agente: string };
  destino: Produto;
  pedido: CodigoDoPedido;
  comecou: QuemComecou;
  inicio: number;
  fim: number;
  status: number | null;
  semResposta?: boolean;
  problema?: string | null;
  loja?: string | null;
  lojaNome?: string | null;
  conta: 'origem' | 'destino';
}): PedidoRegistrado | null {
  const agente = `${o.ator.produto}/${o.ator.agente}`;
  const caminho = [agente, o.ator.produto, o.destino];
  const iso = (t: number) => new Date(t).toISOString();
  const ms = Math.min(3_600_000, Math.max(0, Math.round(o.fim - o.inicio)));
  const resultado = o.status === null ? 'falha' : resultadoPeloStatus(o.status);
  const passos: PassoDoPedido[] = [];
  if (o.conta === 'origem') passos.push({ em: iso(o.inicio), passo: 'comecou', de: agente });
  passos.push({ em: iso(o.inicio), passo: 'pediu', de: o.ator.produto, para: o.destino });
  const fim: PassoDoPedido =
    o.status === null
      ? o.semResposta
        ? { em: iso(o.fim), passo: 'sem_resposta', de: o.destino, ms }
        : { em: iso(o.fim), passo: 'falhou', de: o.conta === 'origem' ? o.ator.produto : o.destino, ms }
      : { em: iso(o.fim), passo: resultado === 'ok' ? 'respondeu' : resultado === 'recusa' ? 'recusou' : 'falhou', de: o.destino, ms };
  if (o.problema && PROBLEMA_DO_PASSO.test(o.problema) && resultado !== 'ok') fim.problema = o.problema;
  passos.push(fim);
  const registro: PedidoRegistrado = { rastro: o.rastro, caminho, pedido: o.pedido, comecou: o.comecou, resultado, comecou_em: iso(o.inicio), passos };
  if (o.loja && LOJA_DO_PEDIDO.test(o.loja)) {
    registro.loja = o.loja;
    const nome = (o.lojaNome ?? '').replace(/\s+/g, ' ').trim().slice(0, 120).trim();
    if (nome) registro.loja_nome = nome;
  }
  if (problemaDoPedidoRegistrado(registro) === null) return registro;
  // o nome da loja que não passa na conferência sai; o resto do registro fica
  delete registro.loja_nome;
  return problemaDoPedidoRegistrado(registro) === null ? registro : null;
}

/** A duração para gente ler: "340 ms", "1,2 s". */
function duracaoDoPasso(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
}

/** A frase de um passo, com os nomes que o console usa (`nome` traduz o produto e o agente). Nunca texto do produto. */
export function fraseDoPasso(s: PassoDoPedido, nome: (n: string) => string = (n) => n): string {
  const de = s.de ? nome(s.de) : null;
  const para = s.para ? nome(s.para) : null;
  const tempo = typeof s.ms === 'number' ? ` em ${duracaoDoPasso(s.ms)}` : '';
  const porque = s.problema ? ` (${s.problema})` : '';
  switch (s.passo) {
    case 'comecou':
      return de ? `${de} começou o pedido` : 'O pedido começou';
    case 'pediu':
      return de && para ? `${de} pediu a ${para}` : de ? `${de} pediu` : 'Pediu';
    case 'respondeu':
      return `${de ?? 'O outro lado'} respondeu${tempo}`;
    case 'recusou':
      return `${de ?? 'O outro lado'} recusou${porque}`;
    case 'sem_resposta':
      return `${de ?? 'O outro lado'} não respondeu a tempo${tempo}`;
    case 'falhou':
      return `${de ? `${de} falhou` : 'Falhou'}${porque}`;
    case 'nova_tentativa':
      return de && para ? `${de} tentou de novo com ${para}` : 'Nova tentativa';
    default:
      return de ? `${de} terminou` : 'Terminou';
  }
}
