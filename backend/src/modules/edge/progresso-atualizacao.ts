// Progresso da instalação/reversão do servidor da loja, gravado pelo atualizar.ps1 / reverter.ps1 em
// logs/update-status.json. Regra ÚNICA de "em curso" (ERR-322): a API usa para aceitar um novo clique
// e a tela usa para travar os botões — antes eram duas réguas diferentes.
//
// Um status que não terminou (nem `ok` nem `erro`) e não muda há mais de 20 min é uma execução que
// PAROU (PC desligado, processo encerrado, script antigo que não fechava o status). Ele vai para a tela
// como `interrompida`: a tela avisa e libera "Instalar agora", em vez de mostrar "Iniciando… 2%" para
// sempre com os botões desligados.
//
// A MESMA regra está em `backend/edge/reserva-atualizacao.mjs` (o sync-daemon); o `atualizacao-r5.spec.ts` confere as duas na
// mesma tabela de casos (V74).

export const VALIDADE_DO_PROGRESSO_MS = 20 * 60 * 1000;

/**
 * EDGE-R5-07 (auditoria do edge, rodada 5): um carimbo mais à frente que isto do relógio do servidor NÃO é "recente" — o relógio
 * voltou depois da gravação. Aí o carimbo não diz nada; quem decide é o sinal de vida da tarefa do atualizador (`tarefaAtiva`).
 */
export const MARGEM_DO_FUTURO_MS = 2 * 60 * 1000;

/** O sinal de vida: as tarefas do atualizador e o estado de cada uma (`Get-ScheduledTask`; o nome do estado não muda com o idioma). */
export const COMANDO_DAS_TAREFAS =
  "Get-ScheduledTask -TaskName 'RegemEdgeUpdate','RegemEdgeRollback' -ErrorAction SilentlyContinue | ForEach-Object { $_.TaskName + '=' + $_.State }";

export type ProgressoAtualizacao = {
  fase: string;
  estagio: string;
  pct: number;
  versao: string | null;
  baixadoMb: number | null;
  totalMb: number | null;
  erro: string | null;
  acaoFinal: string | null;
  ts: string | null;
  /** O id da tentativa que gravou o progresso (EDGE-R2-10, rodada 3); null no script antigo. */
  tentativa?: string | null;
  /** EDGE-R5-07: o carimbo está à frente do relógio do servidor (o relógio voltou depois da gravação). */
  relogioAdiantado?: boolean;
  /** EDGE-R5-07: com o carimbo no futuro, a tarefa do atualizador está rodando? null = não consegui conferir. */
  tarefaAtiva?: boolean | null;
};

const TERMINAL = new Set(['ok', 'erro']);

/** O carimbo de um progresso não terminado está à frente do relógio além da margem? (EDGE-R5-07) */
export function carimboNoFuturo(p: ProgressoAtualizacao | null, agora = Date.now()): boolean {
  if (!p || TERMINAL.has(p.fase)) return false;
  const ts = p.ts ? Date.parse(p.ts) : NaN;
  return Number.isFinite(ts) && ts - agora > MARGEM_DO_FUTURO_MS;
}

/**
 * Uma instalação/reversão está rodando AGORA? (não terminou e mudou nos últimos 20 min).
 * EDGE-R5-07: com o carimbo no FUTURO, a idade não se mede — decide o sinal de vida: tarefa parada → não está; rodando ou sem
 * resposta → está (nunca disputar com uma execução de verdade). Antes, o carimbo de amanhã segurava "baixando" por um dia.
 */
export function progressoEmCurso(p: ProgressoAtualizacao | null, agora = Date.now()): boolean {
  if (!p || TERMINAL.has(p.fase)) return false;
  const ts = p.ts ? Date.parse(p.ts) : NaN;
  if (!Number.isFinite(ts)) return false;
  if (ts - agora > MARGEM_DO_FUTURO_MS) return p.tarefaAtiva !== false;
  return agora - ts < VALIDADE_DO_PROGRESSO_MS;
}

/** O que a tela recebe: o status como está, ou `interrompida` quando parou sem terminar. */
export function progressoParaTela(p: ProgressoAtualizacao | null, agora = Date.now()): ProgressoAtualizacao | null {
  if (!p || TERMINAL.has(p.fase) || progressoEmCurso(p, agora)) return p;
  return { ...p, fase: 'interrompida' };
}

/** A saída do `COMANDO_DAS_TAREFAS`: alguma rodando (ou na fila)? Nenhuma linha reconhecida = não sei (null). */
export function tarefasEmExecucao(texto: unknown): boolean | null {
  const linhas = String(texto ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^RegemEdge(Update|Rollback)=/.test(l));
  if (!linhas.length) return null;
  return linhas.some((l) => /=(Running|Queued)$/i.test(l));
}
