// Integração Mercado Pago — pagamento PIX. REST direto (sem SDK) para manter o
// deploy leve. O access token vem por tenant (tabela integracao canal
// 'mercadopago') ou do env MP_ACCESS_TOKEN. Falha de rede → lança para o chamador
// tratar (o checkout cai no fallback). Docs: https://www.mercadopago.com.br/developers
//
// Fluxo PIX: cria um "payment" method_id=pix → devolve QR Code (copia-e-cola +
// base64) e o id; o cliente paga; o MP chama o webhook; consultamos o status.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { classificarFalhaGateway, FIN_TIMEOUT_CRIAR_MS, FIN_TIMEOUT_CONSULTA_MS } from './gateway-erro';

const API = 'https://api.mercadopago.com';

// Verifica a ASSINATURA do webhook do Mercado Pago (defesa em profundidade sobre a
// re-consulta). Só bloqueia se `MP_WEBHOOK_SECRET` estiver configurado — sem ele,
// retorna true (comportamento atual mantido). Manifesto oficial:
// `id:<data.id>;request-id:<x-request-id>;ts:<ts>;` → HMAC-SHA256 hex = v1.
export function assinaturaWebhookMPOk(
  xSignature: string | undefined,
  xRequestId: string | undefined,
  dataId: string,
  secret: string,
): boolean {
  if (!secret) return true; // sem secret → não exige assinatura (opcional)
  if (!xSignature) return false;
  const parts: Record<string, string> = {};
  for (const p of String(xSignature).split(',')) {
    const [k, v] = p.split('=');
    if (k && v) parts[k.trim()] = v.trim();
  }
  const { ts, v1 } = parts;
  if (!ts || !v1) return false;
  const manifest = `id:${String(dataId).toLowerCase()};request-id:${xRequestId ?? ''};ts:${ts};`;
  const calc = createHmac('sha256', secret).update(manifest).digest('hex');
  const a = Buffer.from(calc);
  const b = Buffer.from(v1);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type PixCriado = {
  id: string;
  status: string; // pending | approved | rejected | ...
  qrCode: string | null; // copia-e-cola
  qrCodeBase64: string | null; // imagem base64 do QR
  ticketUrl: string | null; // link de pagamento (fallback)
};

// O Mercado Pago só garante o Pix com vencimento de 30 minutos a 30 dias depois de criado (doc oficial do Checkout API,
// "Integrar Pix"). Abaixo disso ele ACEITA a data, mas a cobrança deixa de receber antes do horário: o Pix de 5 min do
// adicional (pedido 77, 27/11/2026) foi recusado no Itaú e no Nubank com 1 minuto de vida — "o banco recebedor está com
// problema" (ERR-653). Por isso o MP recebe sempre o mínimo dele com 1 minuto de folga; o PRAZO do Regem (10 min do
// pedido e do adicional) vale pelas rotinas, que cancelam a cobrança no MP quando ele acaba (`cancelarPagamentoMP`).
export const MINIMO_DO_VENCIMENTO_NO_MP_MS = 31 * 60_000;

/** O vencimento que vai ao Mercado Pago: o pedido, ou o mínimo do MP (com folga) se o pedido for mais curto. */
export function vencimentoNoMP(expiraEm: Date, agora = Date.now()): Date {
  return new Date(Math.max(expiraEm.getTime(), agora + MINIMO_DO_VENCIMENTO_NO_MP_MS));
}

// Cria um pagamento PIX. `valor` em reais. `idempotencia` evita cobrança dupla.
export async function criarPixMP(
  token: string,
  dados: {
    valor: number;
    descricao: string;
    email?: string;
    nome?: string;
    referenciaExterna: string; // = pedidoId (correlação)
    notificationUrl?: string;
    idempotencia: string;
    expiraEm?: Date; // o prazo do Regem; o date_of_expiration sai pelo `vencimentoNoMP` (nunca abaixo do mínimo do MP)
  },
): Promise<PixCriado> {
  // O MP valida o formato do e-mail do pagador (rejeita TLD .local, vazio, etc.).
  // O cardápio coleta nome+telefone, não e-mail → usa o informado só se for válido,
  // senão um fallback com domínio real. Sem e-mail válido o PIX volta 400.
  const emailValido = (e?: string) => !!e && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
  // MP exige ISO 8601 COM offset (não aceita 'Z'). Usamos UTC como +00:00.
  const isoOffset = (d: Date) => d.toISOString().replace('Z', '+00:00');
  const body: Record<string, unknown> = {
    transaction_amount: Math.round(Number(dados.valor) * 100) / 100,
    description: dados.descricao,
    payment_method_id: 'pix',
    external_reference: dados.referenciaExterna,
    notification_url: dados.notificationUrl,
    payer: {
      email: emailValido(dados.email) ? dados.email : 'no-reply@dmsregem.com',
      first_name: dados.nome || 'Cliente',
    },
  };
  if (dados.expiraEm) body.date_of_expiration = isoOffset(vencimentoNoMP(dados.expiraEm));
  const postar = (b: Record<string, unknown>) =>
    fetch(`${API}/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': dados.idempotencia,
      },
      body: JSON.stringify(b),
      signal: AbortSignal.timeout(FIN_TIMEOUT_CRIAR_MS),
    });
  let res: Response;
  try {
    res = await postar(body);
    // Se o MP recusar E havia date_of_expiration, tenta SEM ela (vale 24 h) — não vale quebrar o
    // PIX por causa disso; as rotinas do Regem cancelam a cobrança no MP quando o prazo dele acaba.
    if (!res.ok && body.date_of_expiration) {
      const semExp = { ...body };
      delete semExp.date_of_expiration;
      res = await postar(semExp);
    }
  } catch (e) {
    // Rede/timeout/abort: estado DESCONHECIDO → ambíguo (a idempotency-key protege o retry no
    // MESMO provider; o orquestrador NÃO deve cair em outro gateway p/ não gerar 2ª PIX).
    throw classificarFalhaGateway(e);
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw classificarFalhaGateway(new Error(`Mercado Pago ${res.status}: ${txt.slice(0, 200)}`), res.status);
  }
  const j: any = await res.json();
  const tx = j?.point_of_interaction?.transaction_data ?? {};
  return {
    id: String(j.id),
    status: j.status ?? 'pending',
    qrCode: tx.qr_code ?? null,
    qrCodeBase64: tx.qr_code_base64 ?? null,
    ticketUrl: tx.ticket_url ?? null,
  };
}

// Valida o Access Token: /users/me responde 200 com a conta se o token for válido.
// Usado pelo botão "Testar conexão" das Integrações.
export async function validarTokenMP(token: string): Promise<{ ok: true; conta?: string }> {
  const res = await fetch(`${API}/users/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Mercado Pago ${res.status}: ${txt.slice(0, 160)}`);
  }
  const j: any = await res.json();
  return { ok: true, conta: j?.nickname || j?.email || (j?.id ? `conta ${j.id}` : undefined) };
}

// Cancela um pagamento PIX pendente (expirou sem pagar) — impede pagamento tardio
// depois de o pedido ter sido cancelado por falta de pagamento. Best-effort.
export async function cancelarPagamentoMP(token: string, paymentId: string): Promise<void> {
  await fetch(`${API}/v1/payments/${paymentId}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'cancelled' }),
    signal: AbortSignal.timeout(FIN_TIMEOUT_CONSULTA_MS),
  }).catch(() => {});
}

// Reembolsa (refund) um pagamento APROVADO — total (sem valor) ou parcial (`valor`
// em reais). Usado no cancelamento de encomenda com sinal dentro do prazo. Lança
// em falha para o chamador cair no fallback manual. Docs: /v1/payments/{id}/refunds
export async function reembolsarPagamentoMP(
  token: string,
  paymentId: string,
  valor?: number,
  /** Outra chave de idempotência para OUTRO pedido de estorno do mesmo pagamento (a 2ª forma do `estornarTudoMP`). */
  chave = `refund-${paymentId}`,
  /**
   * `X-Render-In-Process-Refunds: true` (a doc do "Criar reembolso"): o reembolso que o Mercado Pago ainda processa volta como
   * `in_process` com o id, em vez de erro — a devolução parcial do item (mig 557) confere o desfecho pelo id. Só quem pede.
   */
  emProcessamento = false,
): Promise<{ id: string; status: string; valor: number | null }> {
  const body = valor != null ? JSON.stringify({ amount: Math.round(Number(valor) * 100) / 100 }) : undefined;
  const res = await fetch(`${API}/v1/payments/${paymentId}/refunds`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Idempotency-Key': chave,
      ...(emProcessamento ? { 'X-Render-In-Process-Refunds': 'true' } : {}),
    },
    body,
    signal: AbortSignal.timeout(FIN_TIMEOUT_CRIAR_MS),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Mercado Pago refund ${res.status}: ${txt.slice(0, 200)}`);
  }
  const j: any = await res.json();
  return { id: String(j.id ?? ''), status: j.status ?? 'approved', valor: valorDoReembolso(j) };
}

/** O `amount` do reembolso ("Valor do reembolso" — a doc oficial do refund, GET e POST, conferida em 30/11/2026); sem ele, `null`. */
function valorDoReembolso(j: any): number | null {
  const v = Number(j?.amount);
  return j?.amount != null && Number.isFinite(v) ? v : null;
}

/**
 * O VALOR DEVOLVIDO conciliado com o reembolso CONFIRMADO (FIN-R4-04, rodada 6 do Financeiro): o reembolso aprovado de R$ 10 com o
 * pagamento ainda mostrando `transaction_amount_refunded` ZERO (o Mercado Pago atualiza o pagamento depois) virava "voltou R$ 0" e um
 * caso mandando a loja devolver os R$ 10. O pagamento é a fonte do quanto voltou (ERR-472) — mas só quando ele JÁ mostra o reembolso
 * que o protocolo confirmou: `devolvidoAntes` + o valor do reembolso. Divergiu → `null` ("ainda não se sabe"): quem chama repete SÓ a
 * leitura depois, nunca o estorno. Sem o valor do reembolso, vale o do pagamento (como antes).
 */
export function devolvidoConciliado(pagamento: number | null | undefined, reembolso: number | null | undefined, devolvidoAntes = 0): number | null {
  if (pagamento == null || !Number.isFinite(Number(pagamento))) return null;
  if (reembolso != null && Number(pagamento) + 0.005 < Number(devolvidoAntes) + Number(reembolso)) return null;
  return Number(pagamento);
}

/**
 * O estorno do Mercado Pago saiu de vez? Pela situação do reembolso (doc: `status` do refund — approved, in_process, rejected,
 * cancelled, authorized). FIN-R3-04 (rodada 3 do Financeiro, 29/11/2026): o reembolso "in_process" virava "feito".
 */
export function situacaoDoEstornoMP(status: string | null | undefined): 'feito' | 'processando' | 'negado' {
  const s = String(status ?? '').trim().toLowerCase();
  if (s === 'rejected' || s === 'cancelled') return 'negado';
  if (s === 'in_process' || s === 'pending' || s === 'authorized') return 'processando';
  return 'feito'; // approved, e o 'refunded' do pagamento já devolvido por inteiro
}

/** A situação de um reembolso pelo id (`GET /v1/payments/{id}/refunds/{refund_id}`). Lança em falha da consulta. */
export async function consultarEstornoMP(token: string, paymentId: string, refundId: string): Promise<'feito' | 'processando' | 'negado'> {
  return (await lerEstornoMP(token, paymentId, refundId)).situacao;
}

/** O reembolso pelo id: a situação e o VALOR dele (`amount`; FIN-R4-04, rodada 6 — para conciliar com o pagamento). Lança em falha. */
export async function lerEstornoMP(
  token: string,
  paymentId: string,
  refundId: string,
): Promise<{ situacao: 'feito' | 'processando' | 'negado'; valor: number | null }> {
  const res = await fetch(`${API}/v1/payments/${encodeURIComponent(paymentId)}/refunds/${encodeURIComponent(refundId)}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(FIN_TIMEOUT_CONSULTA_MS),
  });
  if (!res.ok) throw new Error(`Mercado Pago refund status ${res.status}`);
  const j: any = await res.json();
  return { situacao: situacaoDoEstornoMP(j?.status), valor: valorDoReembolso(j) };
}

/** O valor pago e o quanto já voltou ao cliente (`transaction_amount` e `transaction_amount_refunded` do pagamento). */
export async function valoresDoPagamentoMP(token: string, paymentId: string): Promise<{ total: number | null; devolvido: number }> {
  const res = await fetch(`${API}/v1/payments/${paymentId}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(FIN_TIMEOUT_CONSULTA_MS),
  });
  if (!res.ok) throw new Error(`Mercado Pago status ${res.status}`);
  const j: any = await res.json();
  const total = Number(j.transaction_amount);
  return { total: Number.isFinite(total) ? total : null, devolvido: Number(j.transaction_amount_refunded) || 0 };
}

/**
 * O ESTORNO TOTAL do Pix do pedido cancelado (15/11/2026 — ERR-472). O pedido #71 (R$ 65,00) foi estornado com o corpo
 * vazio (o "total" da doc) e o cliente recebeu R$ 64,54: a tarifa do Mercado Pago (R$ 0,46) ficou de fora. Agora:
 *  1. lê o pagamento — o que já voltou não pede de novo;
 *  2. pede o estorno com o VALOR CHEIO explícito (`amount` = o valor pago);
 *  3. se o Mercado Pago recusar o valor (4xx), pede da forma de antes (corpo vazio), com outra chave de idempotência;
 *  4. lê de novo e devolve QUANTO voltou (`devolvido`) — quem chama avisa a loja quando voltou menos que o pago.
 * Leitura que falha não impede o estorno: `devolvido` vem null (não se sabe).
 */
export async function estornarTudoMP(
  token: string,
  paymentId: string,
): Promise<{ id: string; status: string; total: number | null; devolvido: number | null }> {
  const antes = await valoresDoPagamentoMP(token, paymentId).catch(() => null);
  if (antes?.total != null && antes.devolvido >= antes.total - 0.005) {
    return { id: '', status: 'refunded', total: antes.total, devolvido: antes.devolvido };
  }
  let r: { id: string; status: string; valor?: number | null };
  if (antes?.total != null) {
    const falta = Math.round((antes.total - antes.devolvido) * 100) / 100;
    try {
      r = await reembolsarPagamentoMP(token, paymentId, falta, `refund-${paymentId}-cheio`);
    } catch (e: any) {
      if (!/refund 4\d\d/.test(String(e?.message ?? ''))) throw e;
      r = await reembolsarPagamentoMP(token, paymentId);
    }
  } else {
    r = await reembolsarPagamentoMP(token, paymentId);
  }
  const depois = await valoresDoPagamentoMP(token, paymentId).catch(() => null);
  // O pagamento que ainda não mostra o reembolso aprovado agora (FIN-R4-04, rodada 6): `null` — a conferência lê de novo depois,
  // pelo protocolo (`id`), em vez de gravar "voltou R$ 0".
  const devolvido = depois ? devolvidoConciliado(depois.devolvido, r.valor ?? null, antes?.devolvido ?? 0) : null;
  return { id: r.id, status: r.status, total: depois?.total ?? antes?.total ?? null, devolvido };
}

// Consulta o status de um pagamento (usado pelo webhook).
export async function consultarPagamentoMP(
  token: string,
  paymentId: string,
): Promise<{ id: string; status: string; referenciaExterna: string | null }> {
  const res = await fetch(`${API}/v1/payments/${paymentId}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(FIN_TIMEOUT_CONSULTA_MS),
  });
  if (!res.ok) throw new Error(`Mercado Pago status ${res.status}`);
  const j: any = await res.json();
  return { id: String(j.id), status: j.status ?? '', referenciaExterna: j.external_reference ?? null };
}
