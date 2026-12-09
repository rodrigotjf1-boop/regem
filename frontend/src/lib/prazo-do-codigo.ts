// O PRAZO DO CÓDIGO DE PAREAMENTO PELO RELÓGIO QUE NÃO PULA — EDGE-R1-113 (auditoria do Edge, PDF 345cb252, 07/12/2026; V144).
//
// "Gerar código" (Configurações › Equipamentos) contava o prazo pelo relógio DO PC: `expiraEm` (a hora do servidor) − `Date.now()`.
// Num PC 20 min adiantado o código acabado de sair aparecia "Este código venceu" (e ainda valia 15 min); num PC 20 min atrasado,
// "Vale por 35:00". Agora o servidor manda a DURAÇÃO junto do vencimento (`validoPorSeg`) e a tela mede o tempo passado num
// relógio monotônico — o acerto do relógio do PC não mexe na contagem. O código inicial da reativação vem pelo mesmo caminho.
// Servidor antigo (sem a duração): pelo relógio do PC, como antes.
//
// CONTADO DO PEDIDO, NÃO DA CHEGADA — EDGE-R2-30 (auditoria do Edge R2, PDF cdf7a7e3, 09/12/2026; V144): a contagem começava
// quando a resposta CHEGAVA e somava o tempo da viagem dela — com 20 s de atraso, a tela ainda mostrava 20 s quando o código já
// tinha vencido no servidor. O servidor começa os 15 min DEPOIS de o pedido sair; contar do instante do pedido (`pedirComPrazo`)
// nunca mostra mais tempo do que o código tem — no pior caso, a viagem de ida a menos. Vale para gerar e para reativar.

export type PrazoDoCodigo = { ateMono: number } | { ateRelogio: number } | null;

/** O relógio que não pula (o `performance.now()` do navegador; fora dele, o relógio de sempre). */
export const relogioMonotonico = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();

/**
 * De onde contar o prazo da resposta `r` cujo PEDIDO saiu em `desdeMono` (relógio monotônico): a duração que o servidor mandou, a
 * partir dali; sem ela (servidor antigo), o vencimento pelo relógio do PC; sem nada, `null`.
 */
export function prazoDoCodigo(
  r: { expiraEm?: string | Date | null; validoPorSeg?: unknown } | null | undefined,
  desdeMono: number,
): PrazoDoCodigo {
  const seg = Number(r?.validoPorSeg);
  if (r?.validoPorSeg != null && Number.isFinite(seg) && seg > 0) return { ateMono: desdeMono + seg * 1000 };
  const t = r?.expiraEm ? new Date(r.expiraEm).getTime() : NaN;
  return Number.isFinite(t) ? { ateRelogio: t } : null;
}

/**
 * Faz o pedido que devolve um código (gerar, reativar) e o prazo dele contado do PEDIDO (EDGE-R2-30): o instante monotônico é
 * tomado ANTES de enviar — a viagem da resposta não entra na conta. O erro sobe como veio.
 */
export async function pedirComPrazo<T extends { expiraEm?: string | Date | null; validoPorSeg?: unknown } | null | undefined>(
  pedir: () => Promise<T>,
  relogio: () => number = relogioMonotonico,
): Promise<{ resposta: T; prazo: PrazoDoCodigo }> {
  const pedido = relogio();
  const resposta = await pedir();
  return { resposta, prazo: prazoDoCodigo(resposta, pedido) };
}

/** Quantos segundos o código ainda vale (nunca negativo; sem prazo conhecido, 0 = vencido). */
export function segundosQueFaltam(p: PrazoDoCodigo, agoraMono: number, agoraRelogio: number): number {
  if (!p) return 0;
  const ms = 'ateMono' in p ? p.ateMono - agoraMono : p.ateRelogio - agoraRelogio;
  return Math.max(0, Math.round(ms / 1000));
}
