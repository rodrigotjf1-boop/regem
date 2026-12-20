import { createHmac, timingSafeEqual } from 'node:crypto';

// Token assinado do cliente do cardápio ("link mágico"): identifica o cliente
// sem senha. HMAC-SHA256 sobre { cli, tenant } com o segredo do app. Guardado no
// navegador do cliente; os endpoints públicos validam a assinatura.

function segredo(): string {
  // Sem fallback: um segredo padrão conhecido permitiria forjar a sessão de
  // qualquer cliente (PII: histórico + endereços). Falha alto se não houver.
  const s = process.env.JWT_SECRET || process.env.CLIENTE_TOKEN_SECRET;
  if (!s || s.length < 16) {
    throw new Error(
      'JWT_SECRET/CLIENTE_TOKEN_SECRET ausente ou fraco — token do cliente não pode ser assinado.',
    );
  }
  return s;
}

const b64u = (s: string) => Buffer.from(s).toString('base64url');
const unb64u = (s: string) => Buffer.from(s, 'base64url').toString('utf8');

function assinatura(payload: string): string {
  return createHmac('sha256', segredo()).update(payload).digest('base64url');
}

export function assinarCliente(clienteId: string, tenantId: string): string {
  const payload = b64u(JSON.stringify({ cli: clienteId, tenant: tenantId, iat: Date.now() }));
  return `${payload}.${assinatura(payload)}`;
}

// Aceita só texto: na consulta da URL o mesmo parâmetro repetido chega como lista, e isso é "sem sessão", nunca erro 500.
export function verificarCliente(
  token?: unknown,
): { cli: string; tenant: string } | null {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const esperada = Buffer.from(assinatura(payload), 'utf8');
  const recebida = Buffer.from(sig, 'utf8');
  if (recebida.length !== esperada.length || !timingSafeEqual(recebida, esperada)) return null;
  try {
    const d = JSON.parse(unb64u(payload));
    if (!d?.cli || !d?.tenant) return null;
    return { cli: d.cli, tenant: d.tenant };
  } catch {
    return null;
  }
}
