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

/**
 * EDGE-R3-11 (auditoria do Edge R3, PDF 6062b7b7): o IDENTIFICADOR DO CICLO da batida completa — `saude.ciclo` do daemon novo
 * (`sync-daemon.mjs › cicloDaBatida`): `epoca` = o banco da loja (muda quando ele é recriado) e `seq` = a sequência das batidas
 * completas, gravada no `sync_state` e que só cresce (o maior entre a gravada + 1 e o relógio em ms: o relógio que volta não a
 * faz voltar; a cópia do banco restaurada, que a voltaria, anda pelo relógio). Duas batidas COMPLETAS entregues fora de ordem —
 * a antiga (sync ok, 12.000 MB) depois da nova (HTTP 502, 256 MB) — trocavam o estado, o erro e o disco pelos velhos: agora só a
 * medição ATUAL os troca; a atrasada registra o contato. Ausente ou fora do formato (daemon antigo) = null: segue como antes.
 */
export type CicloDaBatida = { epoca: string; seq: number };
export function cicloDaBatida(dto: any): CicloDaBatida | null {
  const c = dto?.saude?.ciclo;
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
  const epoca = typeof c.epoca === 'string' ? c.epoca.trim() : '';
  const seq = typeof c.seq === 'number' ? c.seq : typeof c.seq === 'string' && /^[0-9]{1,15}$/.test(c.seq.trim()) ? Number(c.seq) : NaN;
  if (!/^[0-9A-Za-z-]{8,64}$/.test(epoca)) return null;
  if (!Number.isSafeInteger(seq) || seq <= 0 || seq > 999_999_999_999_999) return null;
  return { epoca, seq };
}

/**
 * EDGE-R3-11: a medição guardada só é trocada por uma mais nova. Passado isto sem nenhuma medição aceita (o relógio da nuvem, pelo
 * `fimDeCicloEm` da guardada), a batida completa vale de novo mesmo com a sequência menor — a cópia do banco da loja restaurada com o
 * relógio do Windows atrasado não deixa o servidor parado na medição velha (o daemon manda uma completa por minuto).
 */
export const MEDICAO_GUARDADA_VALE_MS = 10 * 60_000;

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
