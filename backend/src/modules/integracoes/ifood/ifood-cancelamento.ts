import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { gravarEnvio } from '../../delivery/pedido-envio';
import { abrirCaso, pedidoDoIfood } from './ifood-alterado';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CANCELAMENTO QUE O iFOOD NÃO FEZ — auditoria de Integrações d8e23ffe (09/12/2026), INT-R1-73 e INT-R1-82.
//
// O `requestCancellation` do iFood é ASSÍNCRONO (doc oficial, developer.ifood.com.br › Pedidos › Cancelamento): o 202
// `{"status":"ACCEPTED"}` diz só que o pedido de cancelar CHEGOU; o resultado vem depois, por evento — `CAN` (cancelado) ou
// `CARF`/`CANCELLATION_REQUEST_FAILED` ("Cancelamento rejeitado", na doc "Order events", com a ação "Tentar novamente" se o
// motivo for passageiro). Antes o CARF era "só informativo": confirmado e jogado fora, e o pedido ficava CANCELADO no Regem e
// ATIVO no iFood — o cliente esperando um pedido que a loja não fazia, sem ninguém saber.
//
// Agora cada cancelamento que não valeu no iFood vira um caso "Mudança no pedido" na central (o mesmo caminho do pedido
// alterado e do pedido de endereço — `ifood-alterado.ts`), gravado ANTES da confirmação de leitura, uma vez só por pedido de
// cancelamento. O caso sai da fila sozinho quando o `CAN` do mesmo pedido chega (a loja cancelou pelo Gestor de Pedidos, ou
// o iFood aceitou depois). O Regem NÃO reenvia sozinho: a doc não lista os motivos da recusa nem diz quais são passageiros —
// o do exemplo (`ACCOUNT_IS_NOT_LINKED_TO_THE_STORE`) não passa com outra tentativa.
//
// Os três jeitos de o cancelamento não valer, cada um com o seu caso:
//  · `recusado`   — o iFood mandou o CARF (INT-R1-73);
//  · `sem-motivo` — o iFood respondeu a consulta de motivos SEM nenhum motivo para este pedido: não há como pedir (INT-R1-82);
//  · `desistido`  — o envio falhou 20 vezes seguidas e a reconciliação parou de tentar (antes: só uma linha de log — V147).

type Emitir = (evento: string, dados: any) => unknown;
type Loja = { tenantId: string; unidadeId: string | null };
export type CancelamentoNaoFeito = 'recusado' | 'sem-motivo' | 'desistido';

/** O começo da chave do caso de um pedido — a mesma para os três jeitos (o CAN resolve todos). */
export const chaveDoCancelamentoNaoFeito = (orderId: string) => `cancelamento-ifood:${orderId}:`;

/** O que o CARF traz no `metadata` (o exemplo da doc "Order events"). Campo ausente = null (nunca inventado). */
export function lerCancelamentoRecusado(ev: any): {
  orderId: string;
  pedidoDoCancelamento: string | null;
  motivo: string | null;
  codigo: string | null;
  porTempo: boolean;
} {
  const m = ev?.metadata && typeof ev.metadata === 'object' ? ev.metadata : {};
  const texto = (v: unknown) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, 120));
  return {
    orderId: String(ev?.orderId ?? '').trim(),
    pedidoDoCancelamento: texto(m.CANCELLATION_REQUESTED_EVENT_ID),
    motivo: texto(m.CANCELLATION_REQUEST_FAILED_REASON),
    codigo: texto(m.CANCEL_CODE),
    porTempo: m.TIMEOUT_EVENT === true || String(m.TIMEOUT_EVENT).toLowerCase() === 'true',
  };
}

function numeroDoPedido(ped: any): string {
  return ped?.numero != null ? `#${ped.numero}` : 'do iFood';
}

/** A frase do caso: o que aconteceu, a situação do pedido nos dois lados e o que a loja faz. */
export function mensagemDoCancelamentoNaoFeito(
  tipo: CancelamentoNaoFeito,
  ped: any,
  o: { motivo?: string | null; codigo?: string | null; porTempo?: boolean; tentativas?: number } = {},
): string {
  const n = numeroDoPedido(ped);
  const primeira =
    tipo === 'recusado'
      ? o.porTempo
        ? `O iFood não concluiu a tempo o cancelamento do pedido ${n}.`
        : `O iFood recusou o cancelamento do pedido ${n}.`
      : tipo === 'sem-motivo'
        ? `O iFood não ofereceu nenhum motivo de cancelamento para o pedido ${n}, e sem motivo o cancelamento não pode ser pedido.`
        : `O cancelamento do pedido ${n} não chegou ao iFood depois de ${o.tentativas ?? 20} tentativas.`;
  const linhas = [primeira];
  if (tipo === 'recusado' && (o.motivo || o.codigo))
    linhas.push(`Resposta do iFood: ${[o.motivo, o.codigo ? `motivo pedido ${o.codigo}` : null].filter(Boolean).join(' · ')}.`);
  linhas.push(
    String(ped?.status) === 'cancelado'
      ? 'No Regem o pedido está cancelado, mas no iFood ele continua ativo: o cliente pode estar esperando.'
      : 'O pedido continua ativo no iFood.',
  );
  linhas.push('Resolva no Gestor de Pedidos do iFood. Este caso sai da fila sozinho quando o iFood confirmar o cancelamento.');
  return linhas.join('\n');
}

/**
 * Abre o caso do cancelamento que não valeu no iFood. Uma vez só por `chave` (índice único por empresa, canal e `externo_id`,
 * mig 351). Lança se a gravação falhar — quem chama não confirma o evento / não tira o pendente.
 */
export async function abrirCasoDoCancelamento(
  db: any,
  emitir: Emitir,
  ig: Loja,
  orderId: string,
  ped: any,
  tipo: CancelamentoNaoFeito,
  chave: string,
  info: { motivo?: string | null; codigo?: string | null; porTempo?: boolean; tentativas?: number; pedidoDoCancelamento?: string | null } = {},
): Promise<{ aberto: boolean; id: string | null }> {
  return abrirCaso(db, emitir, ig, ped, {
    mensagem: mensagemDoCancelamentoNaoFeito(tipo, ped, info),
    prioridade: String(ped?.status) === 'cancelado' ? 'urgente' : 'normal',
    externoId: `${chaveDoCancelamentoNaoFeito(orderId)}${tipo}:${createHash('sha256').update(chave).digest('hex').slice(0, 16)}`,
    detalhe: {
      plataforma: 'ifood',
      cancelamentoNaoFeitoIfood: {
        pedidoExterno: orderId,
        tipo,
        motivo: info.motivo ?? null,
        codigo: info.codigo ?? null,
        porTempo: info.porTempo ?? false,
        tentativas: info.tentativas ?? null,
        pedidoDoCancelamento: info.pedidoDoCancelamento ?? null,
      },
    },
  });
}

/**
 * O CARF (INT-R1-73): o caso na central e a linha "falhou" no registro dos envios do pedido. `achou = false`: o pedido não está
 * no Regem (não há o que desfazer aqui — o cancelamento nem saiu daqui). Lança se o caso não gravou.
 */
export async function registrarCancelamentoRecusadoIfood(
  db: any,
  emitir: Emitir,
  ig: Loja,
  ev: any,
): Promise<{ achou: boolean; aberto: boolean; id: string | null }> {
  const c = lerCancelamentoRecusado(ev);
  const ped = await pedidoDoIfood(db, ig.tenantId, c.orderId);
  if (!ped) return { achou: false, aberto: false, id: null };
  // A chave é o pedido de cancelamento que o iFood recusou (o mesmo CARF repetido não abre outro; um novo pedido recusado, sim).
  const chave = c.pedidoDoCancelamento ?? String(ev?.id ?? ev?.createdAt ?? '');
  const r = await abrirCasoDoCancelamento(db, emitir, ig, c.orderId, ped, 'recusado', chave, c);
  // O registro do envio (a linha do tempo do pedido): o 202 tinha ficado "enviado" — agora a recusa aparece. Nunca lança.
  if (r.aberto)
    await gravarEnvio(db, {
      tenantId: ig.tenantId,
      pedidoId: ped.id,
      destino: 'ifood',
      acao: 'cancel',
      resultado: 'falhou',
      motivo: `o iFood recusou o cancelamento${c.motivo ? ` (${c.motivo})` : c.porTempo ? ' (não concluiu a tempo)' : ''}`,
    });
  return { achou: true, ...r };
}

/**
 * O `CAN` do pedido chegou: os casos de cancelamento que não valeu deste pedido saem da fila (o iFood cancelou). Devolve
 * quantos resolveu. Lança se a gravação falhar — o CAN fica sem confirmação e volta.
 */
export async function resolverCancelamentoNaoFeito(db: any, emitir: Emitir, tenantId: string, orderId: string): Promise<number> {
  if (!orderId) return 0;
  const prefixo = chaveDoCancelamentoNaoFeito(orderId);
  const r: any = await db.execute(sql`
    update atendimento_chamado
       set detalhe = coalesce(detalhe, '{}'::jsonb) || jsonb_build_object('canceladoNoIfoodEm', now()),
           resolvido_em = now(),
           prazo_em = null,
           aguardando_desde = null,
           status = 'resolvido'
     where tenant_id = ${tenantId} and canal = 'ifood' and status <> 'resolvido'
       and left(externo_id, ${prefixo.length}) = ${prefixo}
     returning id`);
  const linhas = r.rows ?? r;
  for (const l of linhas) emitir('atendimento.mudou', { tenantId, id: l.id, motivo: 'ifood_cancelou' });
  return linhas.length;
}

// ── A escolha do motivo (INT-R1-82) ─────────────────────────────────────────────────────────────────────────────────────

const normal = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/**
 * O que a loja escreveu × as descrições que o iFood DEVOLVE para o pedido (doc "Cancelamento": "use a lista retornada, sem
 * validar contra lista fixa"). Cada linha: as palavras da loja → a descrição do iFood que elas querem dizer. Só escolhe entre
 * o que o iFood ofereceu; a ordem importa ("abre mais tarde" antes de "fora do horário").
 */
const SINONIMOS: [RegExp, RegExp][] = [
  [/indisponi|acabou|acabaram|esgot|sem estoque|em falta|faltou|falta de|nao tem mais/, /indisponi/],
  [/motoboy|entregador|sem entrega|ninguem para entregar/, /motoboy|entregador/],
  [/fora da area|fora do raio|nao entregamos|nao entrega (no|nesse|neste|ai)|muito longe/, /fora da area/],
  [/duplic|repetid|em dobro|pedido igual|mesmo pedido/, /duplic/],
  [/abre mais tarde|abrira mais tarde|vai abrir|ainda nao abriu|abrimos mais tarde/, /abrira mais tarde|mais tarde/],
  [/fora do horario|horario|fechad|fechou|fechando|encerramos/, /horario/],
  [/trote|golp|fraude/, /trote|golp/],
  [/cardapio|preco errado|desatualiz/, /cardapio|desatualiz/],
  [/area de risco|perigos|violen/, /risco/],
  [/sistema|internet|impressora|queda|sem luz|energia/, /sistema/],
  [/cozinha|dificuldade|interna|equipe|sobrecarg|movimento|demanda/, /dificuldade|interna/],
];

/** O texto da loja sem a assinatura de quem autorizou (o "(autorizado por …)" que o Regem põe no motivo) — não vai ao canal. */
export function motivoParaOCanal(texto: string | null | undefined): string {
  return String(texto ?? '')
    .replace(/\s*\(?autorizado por [^)]*\)?\s*$/i, '')
    .trim();
}

/**
 * O motivo do iFood para o que a loja escreveu, SÓ entre os que o iFood ofereceu para este pedido: a descrição dele escrita pela
 * loja, depois as palavras da tabela acima; sem nada que case, o 501 se o iFood o ofereceu, senão o primeiro da lista — o
 * mesmo de antes, agora sempre de dentro da lista. Lista vazia = null (quem chama decide: não há como pedir o cancelamento).
 */
export function escolherMotivoDoCancelamento(
  lista: { code: string; description: string }[],
  texto: string | null | undefined,
): { code: string; description: string; casou: boolean } | null {
  if (!lista.length) return null;
  const t = normal(motivoParaOCanal(texto));
  if (t) {
    const igual = lista.find((m) => normal(m.description) && (t.includes(normal(m.description)) || normal(m.description) === t));
    if (igual) return { ...igual, casou: true };
    for (const [daLoja, doIfood] of SINONIMOS) {
      if (!daLoja.test(t)) continue;
      const m = lista.find((x) => doIfood.test(normal(x.description)));
      if (m) return { ...m, casou: true };
    }
  }
  const reserva = lista.find((m) => m.code === '501') ?? lista[0];
  return { ...reserva, casou: false };
}
