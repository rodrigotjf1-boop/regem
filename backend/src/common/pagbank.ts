// Integração PagBank / PagSeguro — pagamento PIX pela API de Pedidos (Orders).
// REST direto (sem SDK). Modo distribuição: o token é BYO puro, SÓ por tenant
// (tabela integracao canal 'pagseguro'), colado na tela de integração — sem env
// nem cadastro na API. O ambiente é produção por padrão; PAGBANK_API_BASE só serve
// pra apontar sandbox (https://sandbox.api.pagseguro.com) no dev/homologação.
// Docs: https://developer.pagbank.com.br/reference/criar-pedido-pedido-com-qr-code
//
// Fluxo PIX: cria um "order" com qr_codes → devolve o EMV copia-e-cola (qr_codes[0].text)
// + link PNG do QR; o cliente paga; o PagBank chama o webhook; consultamos o pedido
// (charges[].status === 'PAID').

import { classificarFalhaGateway, FIN_TIMEOUT_CRIAR_MS, FIN_TIMEOUT_CONSULTA_MS } from './gateway-erro';

const API = process.env.PAGBANK_API_BASE || 'https://api.pagseguro.com';

export type PixCriado = {
  id: string;
  status: string;
  qrCode: string | null; // copia-e-cola (EMV)
  qrCodeBase64: string | null; // PagBank não devolve base64 — usa o link PNG (ticketUrl)
  ticketUrl: string | null; // link do PNG do QR
};

const centavos = (reais: number) => Math.round(Number(reais) * 100);
const emailValido = (e?: string) => !!e && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

// Cria um pedido PIX com QR Code. `valor` em reais.
export async function criarPixPagBank(
  token: string,
  dados: {
    valor: number;
    descricao: string;
    email?: string;
    nome?: string;
    referenciaExterna: string; // = pedidoId (correlação)
    notificationUrl?: string;
    idempotencia: string;
    expiraEm?: Date;
  },
): Promise<PixCriado> {
  const valorCent = centavos(dados.valor);
  const body: Record<string, unknown> = {
    reference_id: dados.referenciaExterna,
    customer: {
      name: dados.nome || 'Cliente',
      email: emailValido(dados.email) ? dados.email : 'no-reply@dmsregem.com',
    },
    items: [{ name: String(dados.descricao).slice(0, 100) || 'Pedido', quantity: 1, unit_amount: valorCent }],
    qr_codes: [
      {
        amount: { value: valorCent },
        ...(dados.expiraEm ? { expiration_date: dados.expiraEm.toISOString() } : {}),
      },
    ],
    ...(dados.notificationUrl ? { notification_urls: [dados.notificationUrl] } : {}),
  };
  let res: Response;
  try {
    res = await fetch(`${API}/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'x-idempotency-key': dados.idempotencia,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(FIN_TIMEOUT_CRIAR_MS),
    });
  } catch (e) {
    // Rede/timeout/abort: estado DESCONHECIDO → ambíguo (idempotency-key protege o retry no
    // MESMO provider; o orquestrador NÃO deve cair em outro gateway p/ não gerar 2ª PIX).
    throw classificarFalhaGateway(e);
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw classificarFalhaGateway(new Error(`PagBank ${res.status}: ${txt.slice(0, 200)}`), res.status);
  }
  const j: any = await res.json();
  const qr = (j?.qr_codes ?? [])[0] ?? {};
  const pngLink = (qr.links ?? []).find((l: any) => l?.media === 'image/png')?.href ?? null;
  return {
    // Correlação pelo id do PEDIDO (o webhook e a consulta usam GET /orders/{id}).
    id: String(j.id),
    status: 'pending',
    qrCode: qr.text ?? null,
    qrCodeBase64: null,
    ticketUrl: pngLink,
  };
}

// Valida o token do vendedor (Bearer). Heurística read-only: um GET a um pedido
// inexistente responde 401 se o token for inválido, e 400/404 se for válido.
export async function validarTokenPagBank(token: string): Promise<{ ok: true; conta?: string }> {
  const res = await fetch(`${API}/orders/ORDE_00000000-0000-0000-0000-000000000000`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401 || res.status === 403) {
    const txt = await res.text().catch(() => '');
    throw new Error(`PagBank ${res.status}: token inválido. ${txt.slice(0, 120)}`);
  }
  return { ok: true };
}

// Consulta o status do pedido (usado no polling e no webhook). 'paid' quando alguma
// charge está PAID.
export async function consultarPagamentoPagBank(
  token: string,
  orderId: string,
): Promise<{ id: string; status: string; referenciaExterna: string | null }> {
  const res = await fetch(`${API}/orders/${orderId}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(FIN_TIMEOUT_CONSULTA_MS),
  });
  if (!res.ok) throw new Error(`PagBank status ${res.status}`);
  const j: any = await res.json();
  const pago = (j?.charges ?? []).some((c: any) => String(c?.status).toUpperCase() === 'PAID');
  return { id: String(j.id), status: pago ? 'paid' : 'pending', referenciaExterna: j?.reference_id ?? null };
}

// PIX não pago EXPIRA sozinho (expiration_date). Não há o que cancelar na API —
// no-op para manter a mesma assinatura dos outros gateways (best-effort).
export async function cancelarPagamentoPagBank(_token: string, _orderId: string): Promise<void> {
  /* PIX não pago expira sozinho; nada a cancelar. */
}

// Reembolsa (estorna) um pedido PAGO — total ou parcial (`valor` em reais). Busca a
// charge PAID do pedido e chama POST /charges/{id}/cancel. Lança em falha para o
// chamador cair no fallback manual. Docs: /reference/reembolsar (charges cancel).
export async function reembolsarPagamentoPagBank(
  token: string,
  orderId: string,
  valor?: number,
): Promise<{ id: string; status: string; situacao: 'feito' | 'processando'; devolvido: number | null }> {
  const ord = await fetch(`${API}/orders/${orderId}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(FIN_TIMEOUT_CONSULTA_MS),
  });
  if (!ord.ok) throw new Error(`PagBank order ${ord.status}`);
  const oj: any = await ord.json();
  // A cobrança JÁ devolvida por inteiro (FIN-R5-04, rodada 5): a resposta do cancelamento anterior se perdeu no caminho, mas o
  // PagBank já devolveu — é SUCESSO, com o valor, nunca "charge paga não encontrada" (que virava "falhou" e um caso mandando a
  // loja devolver à mão o que já voltou). Só no estorno total; o parcial segue exigindo a cobrança paga.
  if (valor == null) {
    const jaDevolvida = (oj?.charges ?? []).find((c: any) => situacaoDaCobrancaDevolvida(c) === 'feito');
    if (jaDevolvida) return { id: String(jaDevolvida.id), status: String(jaDevolvida.status ?? 'CANCELED'), situacao: 'feito', devolvido: devolvidoDaCobranca(jaDevolvida) };
  }
  const charge = (oj?.charges ?? []).find((c: any) => String(c?.status).toUpperCase() === 'PAID');
  if (!charge?.id) throw new Error('PagBank: charge paga não encontrada para estorno.');
  // O estorno TOTAL de uma cobrança que já teve devolução PARCIAL (o item tirado do pedido pago — mig 557, EP-7): pede o RESTO
  // explícito (`amount.value` − `amount.summary.refunded`), nunca o corpo vazio — a doc ("Cancelar pagamento") só promete o
  // cancelamento do valor informado; sem ele, o total da cobrança.
  const jaVoltouCent = Number(charge?.amount?.summary?.refunded) || 0;
  const cobradoCent = Number(charge?.amount?.value) || 0;
  const restoCent = valor == null && jaVoltouCent > 0 && cobradoCent > jaVoltouCent ? cobradoCent - jaVoltouCent : 0;
  const body =
    valor != null ? JSON.stringify({ amount: { value: centavos(valor) } }) : restoCent > 0 ? JSON.stringify({ amount: { value: restoCent } }) : undefined;
  const res = await fetch(`${API}/charges/${charge.id}/cancel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body,
    signal: AbortSignal.timeout(FIN_TIMEOUT_CRIAR_MS),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`PagBank refund ${res.status}: ${txt.slice(0, 200)}`);
  }
  const j: any = await res.json();
  return { id: String(j.id ?? charge.id), status: String(j.status ?? 'CANCELED'), situacao: situacaoDaCobrancaDevolvida(j, valor == null), devolvido: devolvidoDaCobranca(j) };
}

/**
 * A devolução TOTAL já saiu, pela cobrança que o PagBank devolve? Doc oficial (developer.pagbank.com.br › "Cancelar pagamento"
 * e "Passo-a-passo - Devolvendo uma cobrança paga", conferida em 29/11/2026): a devolução total responde a cobrança com
 * `status: "CANCELED"` e `amount.summary.refunded` cheio; a parcial fica `PAID` com o devolvido em `amount.summary.refunded`.
 * A doc NÃO mostra estado intermediário — mas a resposta que não traz nem o `CANCELED` nem o valor inteiro devolvido NÃO é
 * tratada como "feito" (rodada 3 do Financeiro, a família do FIN-R3-04): fica 'processando' e se confere pela consulta.
 */
export function situacaoDaCobrancaDevolvida(charge: any, total = true): 'feito' | 'processando' {
  if (!total) return 'feito'; // a parcial não muda a situação da cobrança (fica PAID) — quem chama confere o valor
  if (String(charge?.status ?? '').toUpperCase() === 'CANCELED') return 'feito';
  const valor = Number(charge?.amount?.value);
  const devolvido = Number(charge?.amount?.summary?.refunded);
  return Number.isFinite(valor) && valor > 0 && Number.isFinite(devolvido) && devolvido >= valor ? 'feito' : 'processando';
}

/** Quanto a cobrança diz que voltou ao cliente (`amount.summary.refunded`, em centavos) — em reais; sem o campo, `null`. */
export function devolvidoDaCobranca(charge: any): number | null {
  const c = Number(charge?.amount?.summary?.refunded);
  return Number.isFinite(c) && c > 0 ? c / 100 : null;
}

/**
 * O valor pago e o quanto JÁ voltou da cobrança do pedido (`amount.value` e `amount.summary.refunded`, em centavos — a doc
 * "Consultar pedido"), em reais. A devolução PARCIAL (mig 557) lê antes de pedir: o que já voltou além das devoluções conferidas
 * é uma resposta que se perdeu — não se pede de novo. Sem cobrança paga ou devolvida, `null`. Lança em falha da consulta.
 */
export async function valoresDaCobrancaPagBank(token: string, orderId: string): Promise<{ total: number | null; devolvido: number } | null> {
  const ord = await fetch(`${API}/orders/${orderId}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(FIN_TIMEOUT_CONSULTA_MS),
  });
  if (!ord.ok) throw new Error(`PagBank order ${ord.status}`);
  const oj: any = await ord.json();
  const c = (oj?.charges ?? []).find((x: any) => ['PAID', 'CANCELED'].includes(String(x?.status ?? '').toUpperCase()));
  if (!c) return null;
  const valor = Number(c?.amount?.value);
  return { total: Number.isFinite(valor) && valor > 0 ? valor / 100 : null, devolvido: devolvidoDaCobranca(c) ?? 0 };
}

/**
 * O desfecho da devolução TOTAL pelo pedido (`GET /orders/{id}`): alguma cobrança devolvida por inteiro = 'feito', com o que ela
 * diz que voltou (FIN-R4-04 — comparar com o pago).
 */
export async function situacaoDaDevolucaoPagBank(token: string, orderId: string): Promise<{ situacao: 'feito' | 'processando'; devolvido: number | null }> {
  const ord = await fetch(`${API}/orders/${orderId}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(FIN_TIMEOUT_CONSULTA_MS),
  });
  if (!ord.ok) throw new Error(`PagBank order ${ord.status}`);
  const oj: any = await ord.json();
  const devolvida = (oj?.charges ?? []).find((c: any) => situacaoDaCobrancaDevolvida(c) === 'feito');
  return devolvida ? { situacao: 'feito', devolvido: devolvidoDaCobranca(devolvida) } : { situacao: 'processando', devolvido: null };
}
