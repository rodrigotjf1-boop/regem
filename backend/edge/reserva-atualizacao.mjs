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

const TERMINAL = new Set(['ok', 'erro']);

/** Uma instalação/reversão está rodando AGORA? (não terminou e mudou nos últimos 20 min). */
export function progressoEmCurso(p, agora = Date.now()) {
  if (!p || TERMINAL.has(p.fase)) return false;
  const ts = p.ts ? Date.parse(p.ts) : NaN;
  return Number.isFinite(ts) && agora - ts < VALIDADE_DO_PROGRESSO_MS;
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
 */
export async function reservarVez(consulta, tipo, origem, { pastaLogs, agora = Date.now() } = {}) {
  const nova = novaReserva(randomUUID(), tipo, origem, agora);
  const texto = JSON.stringify(nova);
  let atual = null;
  for (let volta = 0; volta < 3; volta++) {
    const r = await consulta(`select valor from sync_state where chave = $1`, [CHAVE_DA_RESERVA]);
    const visto = r.rows[0] ? (r.rows[0].valor ?? null) : null;
    atual = reservaDe(visto);
    if (reservaVale(atual, pastaLogs ? lerProgresso(pastaLogs) : null, agora)) return { ok: false, reserva: atual };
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

/**
 * O script partiu para a tentativa disparada?
 *  • o progresso traz o id dela → 'partiu';
 *  • script antigo (sem o id) com progresso gravado depois do disparo → 'partiu';
 *  • o pedido dela ainda está lá (o script o apaga no primeiro sinal): dentro do prazo da partida → 'incerta' (espera; nunca
 *    dispara de novo); passado o prazo → 'nao_partiu' (o script nem começou — pode disparar de novo);
 *  • o pedido saiu sem progresso com o id: o script o leu e está gravando → 'partiu' (nunca dispara de novo às cegas).
 */
export function partidaDaTentativa(tent, progresso, pedido, agora = Date.now()) {
  if (progresso?.tentativa && progresso.tentativa === tent.tentativa) return 'partiu';
  const em = Date.parse(tent.em);
  const ts = progresso?.ts ? Date.parse(progresso.ts) : NaN;
  if (progresso && !progresso.tentativa && Number.isFinite(ts) && Number.isFinite(em) && ts > em) return 'partiu';
  if (pedido?.tentativa === tent.tentativa) {
    return Number.isFinite(em) && Math.abs(agora - em) < PRAZO_DA_PARTIDA_MS ? 'incerta' : 'nao_partiu';
  }
  return 'partiu';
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
 *       log: { log, warn }, telemetria: (tipo, msg) => Promise, agora: () => ms }
 */
export async function passoDoAgendamento(d) {
  const ag = await d.getState('update_agendado_para', '');
  const tent = tentativaDoAgendamento(await d.getState('update_agendado_tentativa', ''));
  const limpar = async () => {
    await d.setState('update_agendado_para', '');
    await d.setState('update_agendado_versao', '');
    await d.setState('update_agendado_tentativa', '');
    await d.setState('update_agendado_falha', '');
  };
  if (!ag) {
    if (tent) await d.setState('update_agendado_tentativa', ''); // o gestor cancelou depois do disparo: o registro sai
    return 'sem_agendamento';
  }
  const hora = Date.parse(ag);
  if (!Number.isFinite(hora)) { await limpar(); return 'invalido'; }

  // 1) Um disparo anterior deste horário ainda sem confirmação (EDGE-R4-08): confirma a partida ANTES de tudo.
  if (tent && tent.para === ag) {
    const sit = partidaDaTentativa(tent, lerProgresso(d.pastaLogs), lerPedido(d.pastaLogs), d.agora());
    if (sit === 'partiu') {
      await limpar();
      d.log.log(`  ⬆️ atualização agendada (${ag}): o atualizador partiu (tentativa ${tent.tentativa.slice(0, 8)}).`);
      return 'partiu';
    }
    if (sit === 'incerta') return 'aguardando_partida';
    // Não partiu em 15 min: a vez volta, o pedido sai; o horário FICA e o disparo se repete abaixo.
    await liberarVez(d.consulta, tent.tentativa);
    apagarPedidoDe(d.pastaLogs, tent.tentativa);
    await d.setState('update_agendado_tentativa', '');
    await d.setState('update_agendado_falha', `${new Date(d.agora()).toISOString()}: a tarefa foi pedida e o atualizador não deu sinal em 15 min`);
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
  if (agora - hora > d.toleranciaMs) {
    const falha = await d.getState('update_agendado_falha', '');
    await limpar();
    d.log.warn(`  ⏰ atualização agendada NÃO instalada: ${falha ? `o disparo falhou (${falha})` : 'a loja ficou em operação'} por 12 h depois do horário. Reagende.`);
    await d.telemetria('agenda_expirada', `agendada para ${ag}; ${falha ? `disparo falhou: ${falha}` : 'loja em operação'}`);
    return 'expirada';
  }
  // Já há uma instalação rodando (status recente e não terminado)? Não dispara outra.
  if (progressoEmCurso(lerProgresso(d.pastaLogs), agora)) return 'em_curso';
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

  // 2) A vez (EDGE-R4-03) — a mesma reserva da tela: nunca junto com uma instalação/reversão pedida agora por ela.
  const r = await reservarVez(d.consulta, 'instalar', 'agendada', { pastaLogs: d.pastaLogs, agora });
  if (!r.ok) return 'outra_operacao';
  const { tentativa, em } = r.reserva;
  // O gestor cancelou (ou mudou) o horário enquanto a vez era reservada: não dispara.
  if ((await d.getState('update_agendado_para', '')) !== ag) {
    await liberarVez(d.consulta, tentativa);
    return 'cancelado';
  }
  // 3) A tentativa fica REGISTRADA antes do disparo (V147): uma queda no meio deixa o registro para a confirmação.
  await d.setState('update_agendado_tentativa', JSON.stringify({ tentativa, em, para: ag }));
  if (!gravarPedido(d.pastaLogs, { tentativa, em, tipo: 'instalar' })) {
    // Sem o pedido não há como confirmar a partida: não dispara; tenta no próximo ciclo.
    await liberarVez(d.consulta, tentativa);
    await d.setState('update_agendado_tentativa', '');
    await d.setState('update_agendado_falha', `${new Date(agora).toISOString()}: não gravei o pedido em logs`);
    return 'sem_pedido';
  }
  const res = await dispararTarefa(d.exec, 'RegemEdgeUpdate');
  if (res.situacao === 'recusado') {
    // O Agendador recusou: a tarefa NÃO partiu. A vez volta, o pedido sai, o HORÁRIO FICA — o próximo ciclo tenta de novo.
    await liberarVez(d.consulta, tentativa);
    apagarPedidoDe(d.pastaLogs, tentativa);
    await d.setState('update_agendado_tentativa', '');
    await d.setState('update_agendado_falha', `${new Date(agora).toISOString()}: ${res.erro}`);
    d.log.warn(`  ⏰ atualização agendada (${ag}): o Agendador do Windows recusou o disparo (${res.erro}) — tento de novo no próximo ciclo.`);
    return 'recusado';
  }
  // Aceito (ou sem resposta): o horário só sai com a partida confirmada no próximo ciclo — nunca dispara duas vezes.
  d.log.log(`  ⬆️ atualização agendada (${ag}) ${res.situacao === 'ok' ? 'disparada' : 'pedida sem resposta do Agendador (confiro a partida)'} — loja sem operação.`);
  return res.situacao === 'ok' ? 'disparado' : 'incerto';
}
