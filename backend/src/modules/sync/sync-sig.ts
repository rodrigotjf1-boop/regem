import { createHash, createHmac } from 'node:crypto';

// Assinatura do push de sync (edge → nuvem). A chave HMAC é DERIVADA do token do
// dispositivo (já é o segredo compartilhado edge↔nuvem) — sem novo provisionamento.
// O MESMO algoritmo é reimplementado em backend/edge/sync-daemon.mjs — qualquer
// mudança aqui tem que ser espelhada lá, senão a verificação falha.

// Serialização estável (chaves ordenadas) — a assinatura não pode depender da ordem
// de chaves do JSON.
export function stableSync(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stableSync).join(',') + ']';
  const o = v as Record<string, unknown>;
  return '{' + Object.keys(o).sort().map((k) => JSON.stringify(k) + ':' + stableSync(o[k])).join(',') + '}';
}

export function chaveSync(token: string): string {
  return createHash('sha256').update('regem-sync-v1|' + token).digest('hex');
}

// A SEQUÊNCIA DO ENVIO RÁPIDO (EDGE-R1-78, auditoria do Edge, 04/12/2026): o envio imediato do servidor da loja
// (`EdgeFlashSyncService`) vai assinado como o ciclo do daemon, mas com uma sequência própria, em texto (`rapido-<ms>`). Ela entra
// na assinatura como qualquer `seq` (não se forja sem o token) e diz à nuvem que é o envio rápido: fica fora da trava do ciclo
// (ERR-278) e fora da sequência numérica do daemon (`last_push_seq` — senão cada envio rápido parecia regressão ou reinstalação).
const SEQ_DO_ENVIO_RAPIDO = /^rapido-\d{1,16}$/;
export function seqDoEnvioRapido(agora = Date.now()): string {
  return `rapido-${Math.max(0, Math.trunc(agora))}`;
}
export function ehSeqDoEnvioRapido(seq: unknown): boolean {
  return typeof seq === 'string' && SEQ_DO_ENVIO_RAPIDO.test(seq);
}

// sig = HMAC-SHA256(chave, `${seq}.${ts}.${stable(lotes)}`)
export function assinarSync(token: string, seq: number | string, ts: string, lotes: unknown): string {
  return createHmac('sha256', chaveSync(token))
    .update(`${seq}.${ts}.${stableSync(lotes)}`)
    .digest('hex');
}
