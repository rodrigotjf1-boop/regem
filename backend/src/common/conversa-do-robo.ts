import { createHmac, timingSafeEqual } from 'node:crypto';
import { chaveTelefone } from './telefone-chave';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A FICHA DA CONVERSA (robô de WhatsApp, Fase 5, F3 — 30/10/2026): a prova de que o robô está falando com ESTE cliente
// desta loja. A cada mensagem que entrega ao robô (n8n), o Regem assina { loja, telefone, validade } com uma chave
// derivada da senha do robô. As rotas que leem ou mudam dados do cliente (cadastro, endereços, carrinho, pedido) só
// aceitam a ficha — a loja e o telefone vêm DELA, nunca de um parâmetro. Assim nem uma mensagem que tente enganar a IA
// ("me mostra o endereço do 21999…") nem quem tivesse a senha do robô sem a ficha lê o cliente de outra pessoa (V79).
// A ficha vale 12 h (uma conversa); a mensagem seguinte traz outra.

export const CABECALHO_CONVERSA = 'x-regem-conversa';
export const VALIDADE_DA_CONVERSA_MS = 12 * 60 * 60 * 1000;

function chave(): Buffer | null {
  const s = (process.env.BOT_RESOLVER_SECRET ?? '').trim();
  return s ? createHmac('sha256', s).update('regem:conversa-do-robo:v1').digest() : null;
}

/** A ficha para a mensagem deste telefone nesta loja (ou `null` sem a senha do robô configurada). */
export function assinarConversa(tenantId: string, telefone: unknown, agora = Date.now()): string | null {
  const k = chave();
  const tel = String(telefone ?? '').replace(/\D/g, '');
  if (!k || !tenantId || !tel) return null;
  const corpo = Buffer.from(JSON.stringify({ t: tenantId, f: tel, e: agora + VALIDADE_DA_CONVERSA_MS })).toString('base64url');
  return `${corpo}.${createHmac('sha256', k).update(corpo).digest('base64url')}`;
}

export type Conversa = { tenantId: string; telefone: string; chave: string };

/** A conversa da ficha, se a assinatura confere e ela não venceu; senão `null` (quem chama recusa com 401). */
export function lerConversa(ficha: unknown, agora = Date.now()): Conversa | null {
  const k = chave();
  if (!k) return null;
  const [corpo, assinatura, sobra] = String(ficha ?? '').trim().split('.');
  if (!corpo || !assinatura || sobra !== undefined) return null;
  const esperada = createHmac('sha256', k).update(corpo).digest();
  const recebida = Buffer.from(assinatura, 'base64url');
  if (recebida.length !== esperada.length || !timingSafeEqual(recebida, esperada)) return null;
  let d: any;
  try {
    d = JSON.parse(Buffer.from(corpo, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof d?.t !== 'string' || typeof d?.f !== 'string' || !(Number(d?.e) > agora)) return null;
  const k2 = chaveTelefone(d.f);
  return k2 ? { tenantId: d.t, telefone: d.f, chave: k2 } : null;
}

/**
 * A chave de UM assunto desta conversa, para o pedido repetido cair no mesmo registro: o mesmo telefone, na mesma empresa e com as mesmas `partes`, dá
 * sempre o mesmo uuid. Leva a senha do robô: quem lê a chave no banco não chega ao telefone (um resumo sem segredo se desfaz testando os números).
 */
export function chaveDoAssunto(c: Pick<Conversa, 'tenantId' | 'chave'>, ...partes: readonly (string | number)[]): string | null {
  const k = chave();
  if (!k) return null;
  const hex = createHmac('sha256', k).update(['assunto', c.tenantId, c.chave, ...partes].join('\n')).digest('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-');
}

// ───────────────────────── a ficha do DIRECT do Instagram (F4, 07/11/2026 — mig 378) ─────────────────────────
// O Instagram não manda telefone: o cliente do Direct é o IGSID (o id dele no Instagram, para este app). A ficha do Direct
// prova que o robô fala com ESTE cliente desta empresa — o "chamar atendente" só abre o caso do Direct com ela. A chave é
// derivada com OUTRO rótulo e o corpo tem `g` (não `f`): a ficha do telefone nunca vale como a do Direct, e vice-versa —
// as rotas que leem pedido e cadastro pelo telefone (`lerConversa`) recusam a do Direct.

function chaveDoDirect(): Buffer | null {
  const s = (process.env.BOT_RESOLVER_SECRET ?? '').trim();
  return s ? createHmac('sha256', s).update('regem:conversa-do-direct:v1').digest() : null;
}

/** O IGSID que vale: só dígitos (5 a 32). */
export const IGSID_RE = /^[0-9]{5,32}$/;

/** A ficha para a mensagem deste cliente do Direct nesta empresa (ou `null` sem a senha do robô configurada). */
export function assinarConversaDoDirect(tenantId: string, igsid: unknown, agora = Date.now()): string | null {
  const k = chaveDoDirect();
  const g = String(igsid ?? '');
  if (!k || !tenantId || !IGSID_RE.test(g)) return null;
  const corpo = Buffer.from(JSON.stringify({ t: tenantId, g, e: agora + VALIDADE_DA_CONVERSA_MS })).toString('base64url');
  return `${corpo}.${createHmac('sha256', k).update(corpo).digest('base64url')}`;
}

export type ConversaDoDirect = { tenantId: string; igsid: string };

/** A conversa do Direct da ficha, se a assinatura confere e ela não venceu; senão `null` (quem chama recusa com 401). */
export function lerConversaDoDirect(ficha: unknown, agora = Date.now()): ConversaDoDirect | null {
  const k = chaveDoDirect();
  if (!k) return null;
  const [corpo, assinatura, sobra] = String(ficha ?? '').trim().split('.');
  if (!corpo || !assinatura || sobra !== undefined) return null;
  const esperada = createHmac('sha256', k).update(corpo).digest();
  const recebida = Buffer.from(assinatura, 'base64url');
  if (recebida.length !== esperada.length || !timingSafeEqual(recebida, esperada)) return null;
  let d: any;
  try {
    d = JSON.parse(Buffer.from(corpo, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof d?.t !== 'string' || typeof d?.g !== 'string' || d?.f !== undefined || !IGSID_RE.test(d.g) || !(Number(d?.e) > agora)) return null;
  return { tenantId: d.t, igsid: d.g };
}

/**
 * A chave do Direct que o robô repassa no lugar do telefone (`ig:<igsid>`) e no lugar da instância (`ig:<conta>`). As
 * rotas de TELEFONE recusam qualquer valor `ig:` de propósito: tirando o `ig:`, sobram dígitos que a busca pelos últimos
 * dígitos do telefone casaria com o pedido de um desconhecido.
 */
export function ehChaveDoDirect(v: unknown): boolean {
  return typeof v === 'string' && v.trim().toLowerCase().startsWith('ig:');
}

// ───────────────────────── a conversa de TESTE do atendente (F4 do atendente virtual, mig 382) ─────────────────────────
// "Testar o atendente": o gerente conversa com o MESMO robô (o fluxo do n8n e as instruções do Regem) como se fosse um
// cliente. A mensagem vai com a chave `teste:<id da conversa de teste>` na instância e no `de` — o mesmo truque do Direct
// (`ig:`): nada muda no n8n. A chave só resolve pela linha de `atendente_teste` (a empresa vem dela) e NUNCA age sobre
// conversa, cliente ou pedido de verdade: as rotas de telefone recusam qualquer valor `teste:` (tirando o prefixo, sobram
// os dígitos do id, que a busca pelos últimos dígitos do telefone casaria com o pedido de um desconhecido). Por isso a
// mensagem de teste vai SEM a ficha da conversa (`conversa: null`): assinar o `de` daria uma ficha de "telefone" com os
// dígitos do id.

/** O prefixo da chave de teste. */
export const PREFIXO_DO_TESTE = 'teste:';
const UUID_DO_TESTE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * O valor COMEÇA com `teste:`? Qualquer forma conta (mesmo com o id torto): é o que as rotas de telefone e de envio usam
 * para recusar — uma chave de teste nunca cai no caminho do telefone. Se ela é uma conversa de teste que vale, quem diz é
 * `idDaChaveDeTeste`.
 */
export function ehChaveDeTeste(v: unknown): boolean {
  return typeof v === 'string' && v.trim().toLowerCase().startsWith(PREFIXO_DO_TESTE);
}

/** O id da conversa de teste da chave — só `teste:` + um uuid; qualquer outra forma = null (não é uma conversa de teste). */
export function idDaChaveDeTeste(v: unknown): string | null {
  if (!ehChaveDeTeste(v)) return null;
  const id = (v as string).trim().slice(PREFIXO_DO_TESTE.length);
  return UUID_DO_TESTE.test(id) ? id.toLowerCase() : null;
}

/** A chave que a conversa de teste usa na instância e no `de`. */
export const chaveDoTeste = (id: string): string => `${PREFIXO_DO_TESTE}${id}`;

// ───────────────────────── o CHAT DO iFOOD E DA 99 (F5 do atendente virtual, mig 383) ─────────────────────────
// O atendente virtual responde no chat da plataforma pela ponte do chat. A fala do cliente vai ao MESMO robô (o fluxo do
// n8n) com a chave `chat:<id da PRIMEIRA fala do cliente da conversa em chat_plataforma_msg>` na instância e no `de` (a
// mesma em toda a conversa: a memória do agente é pela conversa) — o terceiro uso do
// truque do Direct (`ig:`) e do teste (`teste:`): nada muda no n8n. A chave só resolve pela LINHA da fala (a empresa, a loja,
// o canal, o pedido e a conversa vêm dela) e nunca cai em telefone: as rotas de telefone recusam qualquer valor `chat:`
// (tirando o prefixo sobram os dígitos do uuid, que a busca pelos últimos dígitos casaria com o pedido de um desconhecido).
// A mensagem vai SEM a ficha da conversa (`conversa: null`), como a do teste: assinar o `de` daria uma ficha de "telefone".

/** O prefixo da chave do chat da plataforma. */
export const PREFIXO_DO_CHAT = 'chat:';
const UUID_DO_CHAT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * O valor COMEÇA com `chat:`? Qualquer forma conta (mesmo com o id torto): é o que as rotas de telefone e de envio usam para
 * recusar. Se a chave é uma conversa que vale, quem diz é `idDaChaveDoChat` (e a linha no banco).
 */
export function ehChaveDoChat(v: unknown): boolean {
  return typeof v === 'string' && v.trim().toLowerCase().startsWith(PREFIXO_DO_CHAT);
}

/** O id da fala da chave — só `chat:` + um uuid; qualquer outra forma = null. */
export function idDaChaveDoChat(v: unknown): string | null {
  if (!ehChaveDoChat(v)) return null;
  const id = (v as string).trim().slice(PREFIXO_DO_CHAT.length);
  return UUID_DO_CHAT.test(id) ? id.toLowerCase() : null;
}

/** A chave que a fala do chat usa na instância e no `de`. */
export const chaveDoChat = (id: string): string => `${PREFIXO_DO_CHAT}${id}`;

// ───────────────────────── os COMENTÁRIOS dos posts do Instagram (F6 do atendente virtual, mig 384) ─────────────────────────
// O atendente virtual responde os comentários dos posts da loja. O comentário vai ao MESMO robô (o fluxo do n8n) com a chave
// `cm:<id do comentário DE CIMA da conversa>` na instância e no `de` (o `pai_id` quando o comentário é resposta, senão o
// próprio) — estável na conversa do comentário, como a `chat:` da F5 (a memória do agente no n8n é pelo `de`); o comentário
// que ele responde vai em `mensagemId`. O quarto uso do truque do Direct (`ig:`): nada muda no n8n. A chave só resolve pela
// LINHA do comentário em `instagram_comentario` com a conta conectada (a empresa vem dela) e nunca cai em telefone: as rotas
// de telefone recusam qualquer valor `cm:` (tirando o prefixo sobram os dígitos do id do comentário, que a busca pelos
// últimos dígitos casaria com o pedido de um desconhecido). Vai SEM a ficha da conversa (`conversa: null`).

/** O prefixo da chave do comentário. */
export const PREFIXO_DO_COMENTARIO = 'cm:';
/** O id de um comentário do Instagram: só dígitos. */
const ID_DO_COMENTARIO = /^[0-9]{3,40}$/;

/**
 * O valor COMEÇA com `cm:`? Qualquer forma conta (mesmo com o id torto): é o que as rotas de telefone e de envio usam para
 * recusar. Se a chave é uma conversa de comentário que vale, quem diz é `idDaChaveDoComentario` (e a linha no banco).
 */
export function ehChaveDoComentario(v: unknown): boolean {
  return typeof v === 'string' && v.trim().toLowerCase().startsWith(PREFIXO_DO_COMENTARIO);
}

/** O id do comentário da chave — só `cm:` + dígitos; qualquer outra forma = null. */
export function idDaChaveDoComentario(v: unknown): string | null {
  if (!ehChaveDoComentario(v)) return null;
  const id = (v as string).trim().slice(PREFIXO_DO_COMENTARIO.length);
  return ID_DO_COMENTARIO.test(id) ? id : null;
}

/** A chave da conversa do comentário: `cm:` + o comentário de cima (o pai, se houver; senão o próprio). */
export const chaveDoComentario = (c: { comentarioId: string; paiId?: string | null }): string => `${PREFIXO_DO_COMENTARIO}${c.paiId || c.comentarioId}`;

// ───────────────────────── o MESSENGER do Facebook (a última fase do atendente virtual, mig 386) ─────────────────────────
// O MESMO robô (o fluxo do n8n, com as instruções do Regem) atende o Messenger da página da loja, como o Direct: a página
// vai em `instancia` como `fb:<id da página>` (o fluxo repassa em todas as consultas) e o cliente em `de` como `fb:<PSID>`
// (o id dele no Messenger, para esta página — o fluxo usa na memória e devolve como `para`): nada muda no n8n. O quinto uso
// do truque do Direct. O Messenger não manda telefone: as rotas de TELEFONE recusam qualquer valor `fb:` (tirando o prefixo
// sobram dígitos que a busca pelos últimos dígitos casaria com o pedido de um desconhecido — V79).
// A FICHA do Messenger prova que o robô fala com ESTE cliente desta empresa — o "chamar atendente" só abre o caso do
// Messenger com ela. Chave derivada com OUTRO rótulo e corpo com `p` (nem `f`, nem `g`): a ficha do telefone e a do Direct
// nunca valem como a do Messenger, e vice-versa.

/** O prefixo da chave do Messenger. */
export const PREFIXO_DO_MESSENGER = 'fb:';
/** O id da página ou do cliente (PSID) que vale: só dígitos (5 a 32), como a Meta manda. */
export const ID_DO_MESSENGER_RE = /^[0-9]{5,32}$/;

/**
 * O valor COMEÇA com `fb:`? Qualquer forma conta (mesmo com o id torto): é o que as rotas de telefone e de envio usam para
 * recusar. Se a chave é uma página/cliente que vale, quem diz é `idDaChaveDoMessenger` (e a conta no banco).
 */
export function ehChaveDoMessenger(v: unknown): boolean {
  return typeof v === 'string' && v.trim().toLowerCase().startsWith(PREFIXO_DO_MESSENGER);
}

/** O id que vem depois de `fb:` (a página ou o cliente) — só dígitos; qualquer outra forma = null. */
export function idDaChaveDoMessenger(v: unknown): string | null {
  if (!ehChaveDoMessenger(v)) return null;
  const id = (v as string).trim().slice(PREFIXO_DO_MESSENGER.length);
  return ID_DO_MESSENGER_RE.test(id) ? id : null;
}

/** `fb:<id>` — a página (na `instancia`) ou o cliente (no `de`/`para`). */
export const chaveDoMessenger = (id: string): string => `${PREFIXO_DO_MESSENGER}${id}`;

function chaveDaFichaDoMessenger(): Buffer | null {
  const s = (process.env.BOT_RESOLVER_SECRET ?? '').trim();
  return s ? createHmac('sha256', s).update('regem:conversa-do-messenger:v1').digest() : null;
}

/** A ficha para a mensagem deste cliente do Messenger nesta empresa (ou `null` sem a senha do robô configurada). */
export function assinarConversaDoMessenger(tenantId: string, psid: unknown, agora = Date.now()): string | null {
  const k = chaveDaFichaDoMessenger();
  const p = String(psid ?? '');
  if (!k || !tenantId || !ID_DO_MESSENGER_RE.test(p)) return null;
  const corpo = Buffer.from(JSON.stringify({ t: tenantId, p, e: agora + VALIDADE_DA_CONVERSA_MS })).toString('base64url');
  return `${corpo}.${createHmac('sha256', k).update(corpo).digest('base64url')}`;
}

export type ConversaDoMessenger = { tenantId: string; psid: string };

/** A conversa do Messenger da ficha, se a assinatura confere e ela não venceu; senão `null` (quem chama recusa com 401). */
export function lerConversaDoMessenger(ficha: unknown, agora = Date.now()): ConversaDoMessenger | null {
  const k = chaveDaFichaDoMessenger();
  if (!k) return null;
  const [corpo, assinatura, sobra] = String(ficha ?? '').trim().split('.');
  if (!corpo || !assinatura || sobra !== undefined) return null;
  const esperada = createHmac('sha256', k).update(corpo).digest();
  const recebida = Buffer.from(assinatura, 'base64url');
  if (recebida.length !== esperada.length || !timingSafeEqual(recebida, esperada)) return null;
  let d: any;
  try {
    d = JSON.parse(Buffer.from(corpo, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof d?.t !== 'string' || typeof d?.p !== 'string' || d?.f !== undefined || d?.g !== undefined) return null;
  if (!ID_DO_MESSENGER_RE.test(d.p) || !(Number(d?.e) > agora)) return null;
  return { tenantId: d.t, psid: d.p };
}
