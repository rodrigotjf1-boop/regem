// A batida do servidor da loja (`POST /edge/heartbeat`): o que cada uma vale para o estado corrente (`edge_status`) e para a
// amostra de 30 min (`edge_heartbeat`). Regra pura, sem banco — o `LicencaService.heartbeat` usa e o teste confere sem Postgres.

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A folga do relógio do servidor da loja entre o fim do ciclo e a batida (o mesmo relógio): menos que isto é arredondamento. */
export const FOLGA_DA_BATIDA_MS = 5_000;

/**
 * EDGE-R1-108: a batida de PRESENÇA — a antecipada (ciclo anterior longo, restauração pedida) e a de antes da restauração — só
 * diz "estou vivo": não traz o resultado do ciclo, nem a saúde, nem o disco. O daemon novo a marca (`presenca`); o antigo manda
 * `comSaude: false` nela. Ela não muda o estado nem o erro do ciclo anterior e não ocupa a amostra de 30 min — antes, a
 * antecipada gravava "sync_ok" sem saúde nem disco na amostra e a do fim do ciclo (com o erro e as medidas) ficava de fora.
 * A "completa" é a do fim do ciclo (`comSaude`), ou a de um servidor muito antigo, que não manda o campo.
 */
export function batidaDePresenca(dto: any): boolean {
  return dto?.presenca === true || dto?.comSaude === false;
}

/**
 * EDGE-R1-127: o "último sync" que a batida informa.
 *  • `idade` — o daemon novo manda o fim do último ciclo CONCLUÍDO com sucesso (`sync_ultimo_ok`) e a hora da batida
 *    (`batidaEm`), os dois pelo relógio do servidor da loja: vale a DIFERENÇA, contada para trás a partir da hora da nuvem
 *    (o relógio adiantado ou atrasado do Windows não entra). O relógio que voltou entre os dois (sucesso "depois" da batida,
 *    além da folga) = idade desconhecida: fica o guardado.
 *  • `instante` — o daemon antigo manda a hora da BATIDA no `ultimoSync`, também no ciclo que falhou: só vale da batida
 *    completa com o sync em dia (o ciclo acabou de dar certo); a do erro e a de presença guardam o de antes.
 *  • `null` — a batida não diz: o estado corrente mantém o último sucesso que já tinha.
 */
export type UltimoSyncDaBatida = { tipo: 'idade'; idadeMs: number } | { tipo: 'instante'; em: Date } | null;

function instanteMs(v: unknown): number | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
}

export function ultimoSyncDaBatida(dto: any): UltimoSyncDaBatida {
  if (dto?.batidaEm != null) {
    const batida = instanteMs(dto.batidaEm);
    const ultimo = instanteMs(dto?.ultimoSync);
    if (batida == null || ultimo == null) return null;
    const idadeMs = batida - ultimo;
    if (idadeMs < -FOLGA_DA_BATIDA_MS) return null;
    return { tipo: 'idade', idadeMs: Math.max(0, Math.round(idadeMs)) };
  }
  if (batidaDePresenca(dto) || dto?.estado !== 'sync_ok') return null;
  const em = instanteMs(dto?.ultimoSync);
  return em == null ? null : { tipo: 'instante', em: new Date(em) };
}
