// O PRAZO DO CÓDIGO DE PAREAMENTO PELO RELÓGIO QUE NÃO PULA — EDGE-R1-113 (auditoria do Edge, PDF 345cb252, 07/12/2026; V144).
//
// "Gerar código" (Configurações › Equipamentos) contava o prazo pelo relógio DO PC: `expiraEm` (a hora do servidor) − `Date.now()`.
// Num PC 20 min adiantado o código acabado de sair aparecia "Este código venceu" (e ainda valia 15 min); num PC 20 min atrasado,
// "Vale por 35:00". Agora o servidor manda a DURAÇÃO junto do vencimento (`validoPorSeg`) e a tela mede o tempo passado num
// relógio monotônico, a partir do instante em que a resposta chegou — o acerto do relógio do PC não mexe na contagem. O código
// inicial da reativação vem pelo mesmo caminho. Servidor antigo (sem a duração): pelo relógio do PC, como antes.

export type PrazoDoCodigo = { ateMono: number } | { ateRelogio: number } | null;

/** O relógio que não pula (o `performance.now()` do navegador; fora dele, o relógio de sempre). */
export const relogioMonotonico = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();

/**
 * De onde contar o prazo da resposta `r` que chegou em `chegouMono` (relógio monotônico): a duração que o servidor mandou, a
 * partir dali; sem ela (servidor antigo), o vencimento pelo relógio do PC; sem nada, `null`.
 */
export function prazoDoCodigo(
  r: { expiraEm?: string | Date | null; validoPorSeg?: unknown } | null | undefined,
  chegouMono: number,
): PrazoDoCodigo {
  const seg = Number(r?.validoPorSeg);
  if (r?.validoPorSeg != null && Number.isFinite(seg) && seg > 0) return { ateMono: chegouMono + seg * 1000 };
  const t = r?.expiraEm ? new Date(r.expiraEm).getTime() : NaN;
  return Number.isFinite(t) ? { ateRelogio: t } : null;
}

/** Quantos segundos o código ainda vale (nunca negativo; sem prazo conhecido, 0 = vencido). */
export function segundosQueFaltam(p: PrazoDoCodigo, agoraMono: number, agoraRelogio: number): number {
  if (!p) return 0;
  const ms = 'ateMono' in p ? p.ateMono - agoraMono : p.ateRelogio - agoraRelogio;
  return Math.max(0, Math.round(ms / 1000));
}
