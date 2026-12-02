// A VEZ DA ATUALIZAÇÃO/REVERSÃO NO SERVIDOR DA LOJA, do lado do sync-daemon (auditoria do edge, rodada 4 — 30/11/2026).
//
// EDGE-R4-03 — a tela (API) e o sync-daemon disparam as tarefas do Windows RegemEdgeUpdate/RegemEdgeRollback. Antes, cada um só
// consultava o progresso (logs/update-status.json): dois pedidos antes do primeiro sinal do script disparavam as duas tarefas.
// Agora quem vai disparar RESERVA a vez numa gravação condicional no banco da loja (`sync_state.update_reserva`). A MESMA regra
// está em `src/modules/edge/reserva-atualizacao.ts` (a API); o `reserva-atualizacao-r4.spec.ts` confere as duas (V74).
//
// EDGE-R4-07 — o agendamento guarda a VERSÃO agendada: outra versão no canal não é instalada pelo horário antigo.
// EDGE-R4-08 — o horário saía ANTES de chamar o Agendador do Windows: uma falha passageira dele perdia a instalação que esperava a
// loja fechar. Agora a tentativa é registrada antes do disparo; recusa = o horário fica para o próximo ciclo; o horário só sai
// com a PARTIDA confirmada (o progresso com o id da tentativa); sem resposta do Agendador = incerta, nunca dispara de novo às
// cegas (V142/V147).
//
// EDGE-R6-03 (rodada 6, 02/12/2026) — o daemon encerrado entre gravar a tentativa e criar o pedido voltava, via "sem pedido e sem
// progresso" e tomava isso por partida: a agenda sumia e a tarefa nunca partia. Agora as etapas do despacho ficam gravadas com
// o mesmo id; sem a evidência, a tentativa é refeita ou reconciliada com o Agendador, e o horário fica.
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

/** Sem nenhum sinal do script, a reserva segura a vez por este tempo (o mesmo do `Ler-TentativaDoPedido` do script). */
export const PRAZO_DA_PARTIDA_MS = 15 * 60 * 1000;
/** Progresso que não muda há mais que isto parou (a mesma regra de `progresso-atualizacao.ts`, ERR-322). */
export const VALIDADE_DO_PROGRESSO_MS = 20 * 60 * 1000;
/** O schtasks /run que não responde neste prazo: disparo INCERTO. */
export const PRAZO_DO_AGENDADOR_MS = 30_000;
export const CHAVE_DA_RESERVA = 'update_reserva';
/** EDGE-R5-07: carimbo mais à frente que isto do relógio = o relógio voltou depois da gravação (a mesma da API). */
export const MARGEM_DO_FUTURO_MS = 2 * 60 * 1000;
/** O sinal de vida: as tarefas do atualizador e o estado de cada uma (o nome do estado não muda com o idioma). */
export const COMANDO_DAS_TAREFAS =
  "Get-ScheduledTask -TaskName 'RegemEdgeUpdate','RegemEdgeRollback' -ErrorAction SilentlyContinue | ForEach-Object { $_.TaskName + '=' + $_.State }";

const TERMINAL = new Set(['ok', 'erro']);

/** O carimbo de um progresso não terminado está à frente do relógio além da margem? (EDGE-R5-07) */
export function carimboNoFuturo(p, agora = Date.now()) {
  if (!p || TERMINAL.has(p.fase)) return false;
  const ts = p.ts ? Date.parse(p.ts) : NaN;
  return Number.isFinite(ts) && ts - agora > MARGEM_DO_FUTURO_MS;
}

/**
 * Uma instalação/reversão está rodando AGORA? (não terminou e mudou nos últimos 20 min).
 * EDGE-R5-07: com o carimbo no FUTURO decide o sinal de vida (`tarefaAtiva`): parada → não; rodando ou sem resposta → sim.
 */
export function progressoEmCurso(p, agora = Date.now()) {
  if (!p || TERMINAL.has(p.fase)) return false;
  const ts = p.ts ? Date.parse(p.ts) : NaN;
  if (!Number.isFinite(ts)) return false;
  if (ts - agora > MARGEM_DO_FUTURO_MS) return p.tarefaAtiva !== false;
  return agora - ts < VALIDADE_DO_PROGRESSO_MS;
}

/** A saída do `COMANDO_DAS_TAREFAS`: alguma rodando (ou na fila)? Nenhuma linha reconhecida = não sei (null). */
export function tarefasEmExecucao(texto) {
  const linhas = String(texto ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^RegemEdge(Update|Rollback)=/.test(l));
  if (!linhas.length) return null;
  return linhas.some((l) => /=(Running|Queued)$/i.test(l));
}

/** O sinal de vida do atualizador (EDGE-R5-07): true rodando, false parado, null sem resposta. Nunca lança. */
export async function sinalDeVidaDoAtualizador(exec, prazoMs = 20_000) {
  try {
    const r = await exec('powershell', ['-NoProfile', '-NonInteractive', '-Command', COMANDO_DAS_TAREFAS], { timeout: prazoMs, windowsHide: true });
    return tarefasEmExecucao(typeof r === 'string' ? r : r?.stdout);
  } catch {
    return null;
  }
}

/** O progresso com o sinal de vida anotado quando o carimbo está no futuro (`sinalDeVida` = () => Promise<boolean|null>). */
export async function lerProgressoComSinal(pastaLogs, sinalDeVida, agora = Date.now()) {
  const p = lerProgresso(pastaLogs);
  if (!carimboNoFuturo(p, agora)) return p;
  return { ...p, relogioAdiantado: true, tarefaAtiva: sinalDeVida ? await sinalDeVida() : null };
}

/** A versão que o gestor reverteu por último (o reverter.ps1 grava logs/update-revertida.txt; a mesma leitura da API). */
export function lerVersaoRevertida(pastaLogs) {
  try {
    const f = join(pastaLogs, 'update-revertida.txt');
    return existsSync(f) ? readFileSync(f, 'utf8').replace(/^﻿/, '').trim() || null : null;
  } catch {
    return null;
  }
}

/**
 * EDGE-R5-04 (rodada 5): a TRAVA DA AGENDA — a linha da vez (`sync_state.update_reserva`) presa com `for update` numa transação.
 * A API muda a agenda (agendar, remarcar, cancelar, limpar depois do "Instalar agora") sob a MESMA trava; o daemon a segura para
 * adquirir a tentativa agendada e para limpar a agenda. `fn(q)` recebe a consulta da transação (a reserva se grava por ela — outra
 * conexão esperaria a própria trava). As leituras e gravações das outras chaves podem ir por outra conexão: a API só grava a
 * agenda depois de pegar a trava.
 */
export function travaDaAgenda(pool) {
  return async (fn) => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`insert into sync_state (chave, valor) values ($1, '') on conflict (chave) do nothing`, [CHAVE_DA_RESERVA]);
      await c.query(`select valor from sync_state where chave = $1 for update`, [CHAVE_DA_RESERVA]);
      const r = await fn((texto, params) => c.query(texto, params));
      await c.query('commit');
      return r;
    } catch (e) {
      try { await c.query('rollback'); } catch { /* a conexão caiu: o banco desfaz */ }
      throw e;
    } finally {
      c.release();
    }
  };
}

/** A reserva gravada (texto do `sync_state`); vazia ou ilegível = nenhuma. */
export function reservaDe(texto) {
  if (typeof texto !== 'string' || !texto.trim()) return null;
  try {
    const r = JSON.parse(texto);
    return r && typeof r === 'object' && typeof r.tentativa === 'string' && r.tentativa ? r : null;
  } catch {
    return null;
  }
}

/**
 * A reserva ainda segura a vez? (a mesma regra da API)
 *  • o script DESTA tentativa já gravou progresso → vale enquanto ele estiver em curso;
 *  • script antigo, sem o id: progresso gravado DEPOIS do pedido é desta execução;
 *  • nenhum sinal ainda → vale pelo prazo da partida (diferença absoluta: o relógio que voltou também conta).
 */
export function reservaVale(r, p, agora = Date.now()) {
  if (!r) return false;
  if (p?.tentativa && p.tentativa === r.tentativa) return progressoEmCurso(p, agora);
  const em = Date.parse(r.em);
  if (!Number.isFinite(em)) return false;
  const ts = p?.ts ? Date.parse(p.ts) : NaN;
  if (p && !p.tentativa && Number.isFinite(ts) && ts > em) return progressoEmCurso(p, agora);
  return Math.abs(agora - em) < PRAZO_DA_PARTIDA_MS;
}

export function novaReserva(tentativa, tipo, origem, agora = Date.now()) {
  return { tentativa, em: new Date(agora).toISOString(), tipo, origem };
}

/** O progresso que o script grava (logs/update-status.json; o PowerShell 5.1 grava com BOM). Ausente ou ilegível = null. */
export function lerProgresso(pastaLogs) {
  try {
    const f = join(pastaLogs, 'update-status.json');
    if (!existsSync(f)) return null;
    const j = JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, ''));
    const estagio = String(j.estagio ?? '');
    // `fase` deriva do estágio nos scripts antigos (a mesma regra do `lerProgresso` da API).
    const fase = j.fase ?? (estagio === 'baixando' ? 'baixando' : estagio === 'ok' || estagio === 'erro' ? estagio : 'instalando');
    return {
      fase: String(fase),
      estagio,
      ts: j.ts ?? null,
      tentativa: typeof j.tentativa === 'string' && j.tentativa ? j.tentativa : null,
    };
  } catch {
    return null;
  }
}

/** O pedido que o script lê no primeiro sinal (logs/update-pedido.json — o script o APAGA ao ler). */
export function lerPedido(pastaLogs) {
  try {
    const f = join(pastaLogs, 'update-pedido.json');
    if (!existsSync(f)) return null;
    const j = JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, ''));
    return j && typeof j.tentativa === 'string' ? j : null;
  } catch {
    return null;
  }
}

export function gravarPedido(pastaLogs, pedido) {
  try {
    mkdirSync(pastaLogs, { recursive: true });
    writeFileSync(join(pastaLogs, 'update-pedido.json'), JSON.stringify(pedido));
    return true;
  } catch {
    return false;
  }
}

/** Tira o pedido SÓ se ainda for o desta tentativa (o de outro pedido fica). */
export function apagarPedidoDe(pastaLogs, tentativa) {
  try {
    if (lerPedido(pastaLogs)?.tentativa === tentativa) unlinkSync(join(pastaLogs, 'update-pedido.json'));
  } catch { /* já saiu */ }
}

/**
 * Reserva a vez: lê a reserva; se ainda vale, devolve-a sem gravar; senão grava a nova SÓ se a linha ainda for a lida.
 * `consulta(texto, params)` = `pool.query`. Erro do banco sobe: sem a reserva, nada é disparado.
 * `progresso` (opcional, EDGE-R5-07): o progresso já lido com o sinal de vida; sem ele, lê o arquivo.
 */
export async function reservarVez(consulta, tipo, origem, { pastaLogs, agora = Date.now(), progresso } = {}) {
  const nova = novaReserva(randomUUID(), tipo, origem, agora);
  const texto = JSON.stringify(nova);
  let atual = null;
  for (let volta = 0; volta < 3; volta++) {
    const r = await consulta(`select valor from sync_state where chave = $1`, [CHAVE_DA_RESERVA]);
    const visto = r.rows[0] ? (r.rows[0].valor ?? null) : null;
    atual = reservaDe(visto);
    const p = progresso !== undefined ? progresso : pastaLogs ? lerProgresso(pastaLogs) : null;
    if (reservaVale(atual, p, agora)) return { ok: false, reserva: atual };
    const g = await consulta(
      `insert into sync_state (chave, valor) values ($1, $2)
       on conflict (chave) do update set valor = excluded.valor
         where sync_state.valor is not distinct from $3::text
       returning valor`,
      [CHAVE_DA_RESERVA, texto, visto],
    );
    if (g.rows.length) return { ok: true, reserva: nova };
  }
  return { ok: false, reserva: atual };
}

/** Devolve a vez: só se a reserva ainda for a desta tentativa. Nunca lança (a reserva vence sozinha no prazo). */
export async function liberarVez(consulta, tentativa) {
  try {
    await consulta(
      `update sync_state set valor = ''
        where chave = $1
          and (case when left(valor, 1) = '{' then valor::jsonb ->> 'tentativa' end) = $2`,
      [CHAVE_DA_RESERVA, tentativa],
    );
  } catch { /* vence sozinha em 15 min */ }
}

/** A tentativa ainda está no prazo da partida? (diferença absoluta: o relógio que voltou também conta) */
function noPrazoDaPartida(tent, agora) {
  const em = Date.parse(tent.em);
  return Number.isFinite(em) && Math.abs(agora - em) < PRAZO_DA_PARTIDA_MS;
}

/**
 * O script partiu para a tentativa disparada?
 *  • o progresso traz o id dela → 'partiu';
 *  • EDGE-R6-03: a tentativa ficou na etapa 'registrada' (o daemon parou antes de gravar a etapa 'pedido', que vem ANTES do
 *    Agendador; a tarefa é só sob demanda) → 'nao_disparada': nada foi pedido — o horário fica e o disparo se refaz;
 *  • script antigo (sem o id) com progresso gravado depois do disparo → 'partiu';
 *  • o pedido dela ainda está lá (o script o apaga no primeiro sinal): dentro do prazo da partida → 'incerta' (espera; nunca
 *    dispara de novo); passado o prazo → 'nao_partiu' (o script nem começou — pode disparar de novo);
 *  • EDGE-R6-03 (rodada 6): sem o pedido e sem progresso dela (já pedida, ou registro antigo sem a etapa) → 'inconclusiva' —
 *    quem chama reconcilia com o Agendador (`resolverInconclusiva`). Antes, a ausência do pedido valia como "partiu": o daemon
 *    encerrado entre registrar a tentativa e criar o pedido voltava, limpava a agenda e a tarefa nunca partia.
 */
export function partidaDaTentativa(tent, progresso, pedido, agora = Date.now()) {
  if (progresso?.tentativa && progresso.tentativa === tent.tentativa) return 'partiu';
  if (tent.etapa === 'registrada') return 'nao_disparada';
  const em = Date.parse(tent.em);
  const ts = progresso?.ts ? Date.parse(progresso.ts) : NaN;
  if (progresso && !progresso.tentativa && Number.isFinite(ts) && Number.isFinite(em) && ts > em) return 'partiu';
  if (pedido?.tentativa === tent.tentativa) return noPrazoDaPartida(tent, agora) ? 'incerta' : 'nao_partiu';
  return 'inconclusiva';
}

/**
 * EDGE-R6-03: a tentativa INCONCLUSIVA (sem o pedido e sem progresso dela) reconciliada com o Agendador do Windows —
 * `tarefaAtiva` = o sinal de vida (true rodando/na fila, false parada, null sem resposta). Rodando → espera; no prazo da
 * partida → espera (o script pode estar começando); passado o prazo, parada ou sem resposta → 'nao_partiu': o horário FICA e o
 * disparo se refaz (o atualizar.ps1 tem a própria trava — uma segunda execução sai sem mexer em nada). Nunca 'partiu' sem a
 * evidência (o progresso com o id).
 */
export function resolverInconclusiva(tent, tarefaAtiva, agora = Date.now()) {
  if (tarefaAtiva === true) return 'incerta';
  return noPrazoDaPartida(tent, agora) ? 'incerta' : 'nao_partiu';
}

/**
 * `schtasks /run` com prazo. 'ok' = o Agendador aceitou; 'recusado' = respondeu com erro (a tarefa não partiu); 'incerto' = não
 * respondeu no prazo (pode ter partido). `exec` = execFile promisificado.
 */
export async function dispararTarefa(exec, nome, prazoMs = PRAZO_DO_AGENDADOR_MS) {
  try {
    await exec('schtasks', ['/run', '/tn', nome], { timeout: prazoMs, windowsHide: true });
    return { situacao: 'ok', erro: null };
  } catch (e) {
    const semResposta = !!(e?.killed || e?.signal || e?.code === 'ETIMEDOUT');
    return { situacao: semResposta ? 'incerto' : 'recusado', erro: String(e?.message ?? e).slice(0, 300) };
  }
}

/** A tentativa registrada do agendamento (`sync_state.update_agendado_tentativa`). */
export function tentativaDoAgendamento(texto) {
  if (typeof texto !== 'string' || !texto.trim()) return null;
  try {
    const t = JSON.parse(texto);
    return t && typeof t.tentativa === 'string' && t.tentativa ? t : null;
  } catch {
    return null;
  }
}

/**
 * Um passo da instalação AGENDADA (chamado a cada ciclo do sync-daemon). Devolve o que aconteceu (para o log e o teste).
 * d = { getState, setState, consulta, pastaLogs, exec, operacao: () => ({ caixas, pedidos }), toleranciaMs,
 *       log: { log, warn }, telemetria: (tipo, msg) => Promise, agora: () => ms,
 *       comATrava?: travaDaAgenda(pool) (EDGE-R5-04), sinalDeVida?: () => Promise<boolean|null> (EDGE-R5-07) }
 */
export async function passoDoAgendamento(d) {
  // EDGE-R5-04 (rodada 5): a trava da agenda, a MESMA da API. Sem ela (teste antigo, só memória), roda direto.
  const comATrava = d.comATrava ?? (async (fn) => fn(d.consulta));
  const ag = await d.getState('update_agendado_para', '');
  // A revisão da agenda lida por este passo: a API grava uma nova a cada agendar, remarcar e cancelar (EDGE-R5-04).
  const rev = await d.getState('update_agendado_revisao', '');
  const tent = tentativaDoAgendamento(await d.getState('update_agendado_tentativa', ''));
  const limparTudo = async () => {
    await d.setState('update_agendado_para', '');
    await d.setState('update_agendado_versao', '');
    await d.setState('update_agendado_confirmada', '');
    await d.setState('update_agendado_tentativa', '');
    await d.setState('update_agendado_falha', '');
  };
  // A agenda ainda é a que este passo leu? (horário e revisão)
  const mesmaAgenda = async () =>
    (await d.getState('update_agendado_para', '')) === ag && (await d.getState('update_agendado_revisao', '')) === rev;
  // EDGE-R5-04: limpa SÓ a agenda que este passo leu, sob a trava. O gestor que remarcou no meio fica com o horário novo — antes,
  // a confirmação da partida das 08h apagava a remarcação das 10h que a API já tinha confirmado.
  const limpar = async () =>
    comATrava(async () => {
      if (!(await mesmaAgenda())) return false;
      await limparTudo();
      return true;
    });
  if (!ag) {
    if (tent) await d.setState('update_agendado_tentativa', ''); // o gestor cancelou depois do disparo: o registro sai
    return 'sem_agendamento';
  }
  const hora = Date.parse(ag);
  if (!Number.isFinite(hora)) { await limpar(); return 'invalido'; }

  // 1) Um disparo anterior deste horário ainda sem confirmação (EDGE-R4-08): confirma a partida ANTES de tudo.
  if (tent && tent.para === ag) {
    let sit = partidaDaTentativa(tent, lerProgresso(d.pastaLogs), lerPedido(d.pastaLogs), d.agora());
    // EDGE-R6-03: sem o pedido e sem progresso — o Agendador decide (nunca "partiu" sem a evidência).
    if (sit === 'inconclusiva') sit = resolverInconclusiva(tent, d.sinalDeVida ? await d.sinalDeVida() : null, d.agora());
    if (sit === 'partiu') {
      await limpar();
      d.log.log(`  ⬆️ atualização agendada (${ag}): o atualizador partiu (tentativa ${tent.tentativa.slice(0, 8)}).`);
      return 'partiu';
    }
    if (sit === 'incerta') return 'aguardando_partida';
    // Não partiu em 15 min — ou nunca foi pedida (EDGE-R6-03: o daemon parou entre registrar a tentativa e pedir a tarefa): a vez
    // volta, o pedido sai; o horário FICA e o disparo se repete abaixo. A falha só se anota na agenda que este passo leu (sob a
    // trava — EDGE-R5-04), e a vez volta por último.
    const motivo =
      sit === 'nao_disparada'
        ? 'o daemon parou entre registrar a tentativa e pedir a tarefa (nada foi pedido ao Agendador) — pedi de novo'
        : 'a tarefa foi pedida e o atualizador não deu sinal em 15 min';
    if (sit === 'nao_disparada') {
      d.log.warn(`  ⏰ atualização agendada (${ag}): a tentativa ${tent.tentativa.slice(0, 8)} parou antes do disparo — o horário fica e peço a tarefa de novo.`);
    }
    apagarPedidoDe(d.pastaLogs, tent.tentativa);
    await comATrava(async (q) => {
      if (await mesmaAgenda()) {
        await d.setState('update_agendado_tentativa', '');
        await d.setState('update_agendado_falha', `${new Date(d.agora()).toISOString()}: ${motivo}`);
      }
      await liberarVez(q, tent.tentativa);
    });
  } else if (tent) {
    await d.setState('update_agendado_tentativa', ''); // de outro horário: não serve a este
  }

  const agora = d.agora();
  if (agora < hora) return 'antes_da_hora';
  const disp = await d.getState('update_disponivel', '');
  if (!disp) { await limpar(); return 'sem_versao'; }
  // EDGE-R4-07: o agendamento é da versão agendada (vazio = agendamento antigo, de antes desta regra: a disponível).
  const versao = await d.getState('update_agendado_versao', '');
  if (versao && versao !== disp) {
    await limpar();
    d.log.warn(`  ⏰ atualização agendada NÃO instalada: a versão agendada (${versao}) saiu do canal — a disponível agora é a ${disp}. Agende de novo.`);
    await d.telemetria('agenda_versao_trocada', `agendada a ${versao} para ${ag}; disponível agora a ${disp}`);
    return 'versao_trocada';
  }
  // EDGE-R5-06 (rodada 5): a versão que o gestor REVERTEU só parte com a confirmação DELA gravada com a agenda (a mesma regra do
  // "Instalar agora"). Antes, a agenda aceitava a versão revertida sem confirmar e o daemon pedia a partida ao vencer.
  const revertida = lerVersaoRevertida(d.pastaLogs);
  if (revertida && revertida === disp && (await d.getState('update_agendado_confirmada', '')) !== disp) {
    if (await limpar()) {
      d.log.warn(`  ⏰ atualização agendada NÃO instalada: o gestor reverteu a versão ${disp} e a agenda não tem a confirmação dela. Agende de novo, confirmando.`);
      await d.telemetria('agenda_versao_revertida', `agendada a ${disp} para ${ag} sem a confirmação da versão revertida`);
    }
    return 'versao_revertida';
  }
  if (agora - hora > d.toleranciaMs) {
    const falha = await d.getState('update_agendado_falha', '');
    await limpar();
    d.log.warn(`  ⏰ atualização agendada NÃO instalada: ${falha ? `o disparo falhou (${falha})` : 'a loja ficou em operação'} por 12 h depois do horário. Reagende.`);
    await d.telemetria('agenda_expirada', `agendada para ${ag}; ${falha ? `disparo falhou: ${falha}` : 'loja em operação'}`);
    return 'expirada';
  }
  // Já há uma instalação rodando (status recente e não terminado)? Não dispara outra. Carimbo no futuro: o sinal de vida decide
  // (EDGE-R5-07).
  const prog = await lerProgressoComSinal(d.pastaLogs, d.sinalDeVida, agora);
  if (progressoEmCurso(prog, agora)) return 'em_curso';
  // EDGE-R5-02 (rodada 5): a medida em TRÊS situações. A falha da consulta (ou a resposta sem as contagens) é "não medido" —
  // nunca "loja parada": não dispara e tenta no próximo ciclo (V37/V153). Antes, `?? {}` fazia da resposta vazia uma loja livre.
  let op;
  try {
    op = await d.operacao();
  } catch (e) {
    d.log.warn(`  ⏰ atualização agendada (${ag}): não consegui conferir se a loja está em operação (${e?.message ?? e}) — não disparo; tento no próximo ciclo.`);
    return 'operacao_indeterminada';
  }
  const caixas = Number(op?.caixas);
  const pedidos = Number(op?.pedidos);
  if (!op || !Number.isFinite(caixas) || !Number.isFinite(pedidos)) return 'operacao_indeterminada';
  if (caixas || pedidos) return 'em_operacao'; // ainda operando: tenta no próximo ciclo

  // 2) A vez (EDGE-R4-03) e a AGENDA conferida, as duas sob a trava (EDGE-R5-04): a tentativa só é adquirida se horário, versão
  // e revisão ainda forem os lidos DEPOIS da medida da operação. Antes, o gestor cancelava/remarcava enquanto o daemon media o
  // movimento ou registrava a tentativa, a API confirmava e a partida saía no horário antigo. Agora quem chega primeiro vence:
  // a API que mudou antes → `cancelado` aqui; a tentativa adquirida antes → a API responde 409 ("já está começando").
  const aq = await comATrava(async (q) => {
    const r = await reservarVez(q, 'instalar', 'agendada', { pastaLogs: d.pastaLogs, agora, progresso: prog });
    if (!r.ok) return { passo: 'outra_operacao' };
    const mudou = !(await mesmaAgenda()) || (await d.getState('update_agendado_versao', '')) !== versao;
    if (mudou) {
      await liberarVez(q, r.reserva.tentativa);
      return { passo: 'cancelado' };
    }
    // 3) A tentativa fica REGISTRADA antes do disparo (V147), ainda sob a trava: uma queda no meio deixa o registro para a
    // confirmação. EDGE-R6-03 (rodada 6): com a ETAPA — 'registrada' (nada pedido ainda) → 'pedido' (o arquivo gravado) →
    // 'disparada' (o Agendador respondeu ou não respondeu no prazo), sempre com o mesmo id. A etapa 'pedido' é gravada ANTES do
    // Agendador: a tentativa que ficou em 'registrada' com certeza não partiu.
    await d.setState('update_agendado_tentativa', JSON.stringify({ tentativa: r.reserva.tentativa, em: r.reserva.em, para: ag, revisao: rev, etapa: 'registrada' }));
    return { reserva: r.reserva };
  });
  if (aq.passo) return aq.passo;
  const { tentativa, em } = aq.reserva;
  const registro = { tentativa, em, para: ag, revisao: rev };
  // EDGE-R6-02 (rodada 6): o pedido leva a VERSÃO conferida acima (a agendada = a disponível) — o atualizar.ps1 só instala essa;
  // se o canal passar a oferecer outra antes de o script começar, ele para antes de baixar, com o motivo.
  if (!gravarPedido(d.pastaLogs, { tentativa, em, tipo: 'instalar', versao: disp })) {
    // Sem o pedido não há como confirmar a partida: não dispara; tenta no próximo ciclo. A vez volta por último (enquanto ela
    // vale, a API não muda a agenda — a falha anotada é desta agenda).
    await d.setState('update_agendado_tentativa', '');
    await d.setState('update_agendado_falha', `${new Date(agora).toISOString()}: não gravei o pedido em logs`);
    await liberarVez(d.consulta, tentativa);
    return 'sem_pedido';
  }
  // EDGE-R6-03: o pedido está gravado — a partir daqui, a ausência dele (sem progresso) é inconclusiva, não "nunca pedida".
  await d.setState('update_agendado_tentativa', JSON.stringify({ ...registro, etapa: 'pedido' }));
  const res = await dispararTarefa(d.exec, 'RegemEdgeUpdate');
  if (res.situacao === 'recusado') {
    // O Agendador recusou: a tarefa NÃO partiu. O pedido sai, o HORÁRIO FICA, a vez volta por último — o próximo ciclo tenta
    // de novo.
    apagarPedidoDe(d.pastaLogs, tentativa);
    await d.setState('update_agendado_tentativa', '');
    await d.setState('update_agendado_falha', `${new Date(agora).toISOString()}: ${res.erro}`);
    await liberarVez(d.consulta, tentativa);
    d.log.warn(`  ⏰ atualização agendada (${ag}): o Agendador do Windows recusou o disparo (${res.erro}) — tento de novo no próximo ciclo.`);
    return 'recusado';
  }
  // Aceito (ou sem resposta): o horário só sai com a partida confirmada no próximo ciclo — nunca dispara duas vezes.
  await d.setState('update_agendado_tentativa', JSON.stringify({ ...registro, etapa: 'disparada', agendador: res.situacao }));
  d.log.log(`  ⬆️ atualização agendada (${ag}) ${res.situacao === 'ok' ? 'disparada' : 'pedida sem resposta do Agendador (confiro a partida)'} — loja sem operação.`);
  return res.situacao === 'ok' ? 'disparado' : 'incerto';
}
