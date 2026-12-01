// Cenários do lado do sync-daemon (edge/reserva-atualizacao.mjs) — auditoria do edge, rodada 4: EDGE-R4-03 (a vez), EDGE-R4-07
// (a versão agendada) e EDGE-R4-08 (o horário só sai com a partida confirmada). Roda em Node puro (o módulo é ESM; o jest é
// CommonJS) contra o banco que o spec passa, e imprime o resultado em JSON na última linha.
//   node reserva-atualizacao.cenarios.mjs <url> regra            (stdin: [{ r, p, agora }]) → [boolean]
//   node reserva-atualizacao.cenarios.mjs <url> reservar <tipo> <origem>
//   node reserva-atualizacao.cenarios.mjs <url> agenda
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import {
  CHAVE_DA_RESERVA,
  PRAZO_DA_PARTIDA_MS,
  passoDoAgendamento,
  reservaVale,
  reservarVez,
} from '../../../edge/reserva-atualizacao.mjs';

const [url, acao, ...resto] = process.argv.slice(2);
const pool = new pg.Pool({ connectionString: url, max: 3 });
const consulta = (texto, params) => pool.query(texto, params);
const saida = (o) => console.log(JSON.stringify(o));

async function lerEntrada() {
  let s = '';
  for await (const c of process.stdin) s += c;
  return JSON.parse(s || '[]');
}

async function agenda() {
  const r = {};
  const pasta = mkdtempSync(join(tmpdir(), 'reserva-r4-'));
  const logs = join(pasta, 'logs');
  let relogio = Date.parse('2026-11-30T08:00:30Z');
  const estado = {};
  const chamadas = [];
  const telemetria = [];
  let execFaz = () => undefined; // padrão: o Agendador aceita
  const limparTudo = async () => {
    for (const k of Object.keys(estado)) delete estado[k];
    chamadas.length = 0;
    telemetria.length = 0;
    rmSync(logs, { recursive: true, force: true });
    await consulta(`delete from sync_state where chave = $1`, [CHAVE_DA_RESERVA]);
  };
  const deps = (o = {}) => ({
    getState: o.getState ?? (async (k, d = '') => (estado[k] ?? d)),
    setState: async (k, v) => void (estado[k] = v),
    consulta,
    pastaLogs: logs,
    exec: async (cmd, args, opts) => {
      chamadas.push([cmd, ...args, opts?.timeout ?? null]);
      execFaz();
    },
    toleranciaMs: 12 * 3600 * 1000,
    log: { log: () => undefined, warn: () => undefined },
    telemetria: async (tipo, msg) => void telemetria.push([tipo, msg]),
    agora: () => relogio,
    operacao: async () => ({ caixas: 0, pedidos: 0 }),
  });
  const reservaNoBanco = async () => {
    const q = await consulta(`select valor from sync_state where chave = $1`, [CHAVE_DA_RESERVA]);
    return q.rows[0]?.valor ?? null;
  };
  const progresso = (o) => {
    const f = join(logs, 'update-status.json');
    writeFileSync(f, '﻿' + JSON.stringify(o)); // o PowerShell 5.1 grava com BOM
  };
  const pedido = () => (existsSync(join(logs, 'update-pedido.json')) ? JSON.parse(readFileSync(join(logs, 'update-pedido.json'), 'utf8')) : null);
  const AG = '2026-11-30T08:00:00.000Z';
  const agendar = (versao = '1.0.1', disp = '1.0.1') => {
    estado.update_agendado_para = AG;
    estado.update_agendado_versao = versao;
    estado.update_disponivel = disp;
  };

  try {
    // ===== EDGE-R4-08: o Agendador recusa o 1º disparo =====
    await limparTudo();
    agendar();
    execFaz = () => { throw Object.assign(new Error('ERRO: o serviço Agendador de Tarefas não está disponível.'), { code: 1 }); };
    const p1 = await passoDoAgendamento(deps());
    r.recusa = {
      passo: p1,
      horarioFica: estado.update_agendado_para === AG,
      versaoFica: estado.update_agendado_versao === '1.0.1',
      semTentativa: !estado.update_agendado_tentativa,
      falhaAnotada: /Agendador de Tarefas/.test(estado.update_agendado_falha ?? ''),
      vezDevolvida: (await reservaNoBanco()) === '',
      pedidoSaiu: pedido() === null,
      disparos: chamadas.length,
      prazoDoAgendador: chamadas[0]?.[4] ?? null,
    };
    // 2ª passagem: o Agendador volta — dispara; o horário só sai com a partida confirmada.
    execFaz = () => undefined;
    relogio += 60_000;
    const p2 = await passoDoAgendamento(deps());
    const tent = JSON.parse(estado.update_agendado_tentativa || 'null');
    r.segunda = {
      passo: p2,
      disparos: chamadas.length,
      horarioFica: estado.update_agendado_para === AG,
      tentativaRegistrada: !!tent?.tentativa && tent.para === AG,
      pedidoDaTentativa: pedido()?.tentativa === tent?.tentativa,
      vezDaTentativa: JSON.parse((await reservaNoBanco()) || '{}').tentativa === tent?.tentativa,
    };
    // 3ª: o script ainda não deu sinal (dentro do prazo) — espera, NÃO dispara de novo.
    relogio += 60_000;
    const p3 = await passoDoAgendamento(deps());
    r.terceira = { passo: p3, disparos: chamadas.length, horarioFica: estado.update_agendado_para === AG };
    // O script leu o pedido (apagou) e gravou o primeiro sinal com o id: partiu — o horário sai.
    rmSync(join(logs, 'update-pedido.json'), { force: true });
    progresso({ fase: 'baixando', estagio: 'iniciando', pct: 0, ts: new Date(relogio).toISOString(), tentativa: tent.tentativa });
    const p4 = await passoDoAgendamento(deps());
    r.partiu = {
      passo: p4,
      disparos: chamadas.length,
      horarioSaiu: estado.update_agendado_para === '',
      versaoSaiu: estado.update_agendado_versao === '',
      tentativaSaiu: estado.update_agendado_tentativa === '',
    };

    // ===== EDGE-R4-08: o Agendador não responde no prazo (incerto) =====
    await limparTudo();
    relogio = Date.parse('2026-11-30T08:00:30Z');
    agendar();
    execFaz = () => { throw Object.assign(new Error('Command failed: schtasks'), { killed: true, signal: 'SIGTERM' }); };
    const i1 = await passoDoAgendamento(deps());
    execFaz = () => undefined;
    relogio += 5 * 60_000;
    const i2 = await passoDoAgendamento(deps());
    const disparosNoPrazo = chamadas.length;
    // 16 min depois o pedido continua lá (o script nunca leu): não partiu — dispara de novo, com outra tentativa.
    const tentIncerta = JSON.parse(estado.update_agendado_tentativa || 'null')?.tentativa;
    relogio += PRAZO_DA_PARTIDA_MS + 60_000;
    const i3 = await passoDoAgendamento(deps());
    const tentNova = JSON.parse(estado.update_agendado_tentativa || 'null')?.tentativa;
    r.incerto = {
      passos: [i1, i2, i3],
      disparosNoPrazo,
      disparosDepois: chamadas.length,
      horarioFica: estado.update_agendado_para === AG,
      outraTentativa: !!tentNova && tentNova !== tentIncerta,
      pedidoDaNova: pedido()?.tentativa === tentNova,
    };

    // ===== EDGE-R4-07: a versão agendada saiu do canal e outra entrou =====
    await limparTudo();
    relogio = Date.parse('2026-11-30T08:00:30Z');
    agendar('1.0.1', '1.0.2');
    const v1 = await passoDoAgendamento(deps());
    r.versaoTrocada = {
      passo: v1,
      disparos: chamadas.length,
      horarioSaiu: estado.update_agendado_para === '',
      telemetria: telemetria.map((t) => t[0]),
    };
    // Agendamento antigo, sem a versão (de antes desta regra): a disponível, como antes.
    await limparTudo();
    agendar('', '1.0.2');
    const v2 = await passoDoAgendamento(deps());
    r.semVersao = { passo: v2, disparos: chamadas.length };

    // ===== EDGE-R4-03: a tela reservou a vez agora (instalar ou reverter) — o agendamento não dispara =====
    await limparTudo();
    agendar();
    const daTela = await reservarVez(consulta, 'reverter', 'tela', { pastaLogs: logs, agora: relogio });
    const o1 = await passoDoAgendamento(deps());
    r.outraOperacao = {
      reservouATela: daTela.ok,
      passo: o1,
      disparos: chamadas.length,
      horarioFica: estado.update_agendado_para === AG,
      vezDaTela: JSON.parse((await reservaNoBanco()) || '{}').tentativa === daTela.reserva?.tentativa,
    };

    // O gestor cancelou enquanto a vez era reservada: não dispara e devolve a vez.
    await limparTudo();
    agendar();
    let leituras = 0;
    const getStateQueCancela = async (k, d = '') => {
      if (k === 'update_agendado_para' && ++leituras >= 2) return '';
      return estado[k] ?? d;
    };
    const c1 = await passoDoAgendamento(deps({ getState: getStateQueCancela }));
    r.cancelado = { passo: c1, disparos: chamadas.length, vezDevolvida: (await reservaNoBanco()) === '' };

    // 12 h depois do horário com o disparo falhando: desiste e diz POR QUÊ (não "loja em operação").
    await limparTudo();
    agendar();
    estado.update_agendado_falha = '2026-11-30T08:01:00.000Z: ERRO: o serviço Agendador de Tarefas não está disponível.';
    relogio = Date.parse(AG) + 12 * 3600 * 1000 + 60_000;
    const e1 = await passoDoAgendamento(deps());
    r.expirada = { passo: e1, disparos: chamadas.length, horarioSaiu: estado.update_agendado_para === '', telemetria };
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
  return r;
}

try {
  if (acao === 'regra') {
    const casos = await lerEntrada();
    saida(casos.map((c) => reservaVale(c.r, c.p, c.agora)));
  } else if (acao === 'reservar') {
    saida(await reservarVez(consulta, resto[0], resto[1], {}));
  } else if (acao === 'agenda') {
    saida(await agenda());
  } else {
    throw new Error(`ação desconhecida: ${acao}`);
  }
} finally {
  await pool.end();
}
