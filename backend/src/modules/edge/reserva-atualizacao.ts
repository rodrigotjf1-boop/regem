// A VEZ DA ATUALIZAÇÃO/REVERSÃO DO SERVIDOR DA LOJA (EDGE-R4-03, auditoria do edge, rodada 4 — 30/11/2026).
//
// Antes, "Instalar agora" e "Reverter" só consultavam o progresso (logs/update-status.json) antes de pedir a tarefa ao Agendador
// do Windows. Dois gestores ao mesmo tempo, antes do primeiro sinal do script, passavam os dois pela consulta, recebiam ids
// diferentes e disparavam as DUAS tarefas (RegemEdgeUpdate e RegemEdgeRollback); o único arquivo de pedido ficava com o id de
// um deles. O agendamento do sync-daemon e o comando remoto de reversão disparavam sem consultar nada.
//
// Agora quem vai disparar RESERVA a vez antes, numa gravação condicional no banco da loja (`sync_state.update_reserva`, a mesma
// linha para a API e o sync-daemon — processos diferentes): o primeiro grava, o segundo encontra a reserva valendo e recebe 409.
// A reserva passa a vez ao progresso quando o script grava o primeiro sinal com o id dela; sem sinal, vale pelo prazo da partida
// (o mesmo do script: pedido de mais de 15 min não é desta execução). A MESMA regra está em `backend/edge/reserva-atualizacao.mjs`
// (o sync-daemon); o `reserva-atualizacao-r4.spec.ts` confere as duas na mesma tabela de casos (V74).
import { ProgressoAtualizacao, progressoEmCurso } from './progresso-atualizacao';

/** Sem nenhum sinal do script, a reserva segura a vez por este tempo (o mesmo do `Ler-TentativaDoPedido` do script). */
export const PRAZO_DA_PARTIDA_MS = 15 * 60 * 1000;

/** A chave no `sync_state` (estado local do servidor da loja; não sincroniza). */
export const CHAVE_DA_RESERVA = 'update_reserva';

export type ReservaAtualizacao = {
  tentativa: string;
  em: string;
  tipo: 'instalar' | 'reverter';
  /** Quem pediu: a tela (gestor), o agendamento do sync-daemon ou o comando remoto da distribuição. */
  origem: 'tela' | 'agendada' | 'comando';
};

/** A reserva gravada (texto do `sync_state`); vazia ou ilegível = nenhuma. */
export function reservaDe(texto: unknown): ReservaAtualizacao | null {
  if (typeof texto !== 'string' || !texto.trim()) return null;
  try {
    const r = JSON.parse(texto);
    return r && typeof r === 'object' && typeof r.tentativa === 'string' && r.tentativa ? (r as ReservaAtualizacao) : null;
  } catch {
    return null;
  }
}

/**
 * A reserva ainda segura a vez?
 *  • o script DESTA tentativa já gravou progresso → vale enquanto ele estiver em curso (terminou ou parou = livre);
 *  • script antigo, sem o id: progresso gravado DEPOIS do pedido é desta execução — a mesma regra;
 *  • nenhum sinal ainda → vale pelo prazo da partida (relógio que voltou também conta: a diferença absoluta).
 */
export function reservaVale(r: ReservaAtualizacao | null, p: ProgressoAtualizacao | null, agora = Date.now()): boolean {
  if (!r) return false;
  if (p?.tentativa && p.tentativa === r.tentativa) return progressoEmCurso(p, agora);
  const em = Date.parse(r.em);
  if (!Number.isFinite(em)) return false;
  const ts = p?.ts ? Date.parse(p.ts) : NaN;
  if (p && !p.tentativa && Number.isFinite(ts) && ts > em) return progressoEmCurso(p, agora);
  return Math.abs(agora - em) < PRAZO_DA_PARTIDA_MS;
}

/** A reserva nova (o `em` no relógio do servidor, o mesmo que o script grava no progresso). */
export function novaReserva(tentativa: string, tipo: ReservaAtualizacao['tipo'], origem: ReservaAtualizacao['origem'], agora = Date.now()): ReservaAtualizacao {
  return { tentativa, em: new Date(agora).toISOString(), tipo, origem };
}
