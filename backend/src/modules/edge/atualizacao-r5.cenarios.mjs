// Cenários do lado do sync-daemon (edge/reserva-atualizacao.mjs) — auditoria do edge, rodada 5 (01/12/2026). Roda em Node puro
// (o módulo é ESM; o jest é CommonJS) contra o banco que o spec passa e imprime o resultado em JSON na última linha. O estado é o
// do BANCO (`sync_state`), como no sync-daemon de verdade — a API do spec grava no mesmo banco.
//   node atualizacao-r5.cenarios.mjs <url> operacao                 EDGE-R5-02
//   node atualizacao-r5.cenarios.mjs <url> agenda <json>            EDGE-R5-04/R5-06/R5-07 (um passo, com os ganchos do json)
import { mkdirSync, mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import * as modulo from '../../../edge/reserva-atualizacao.mjs';

const { passoDoAgendamento, CHAVE_DA_RESERVA } = modulo;
const [url, acao, arg] = process.argv.slice(2);
const pool = new pg.Pool({ connectionString: url, max: 5 });
const consulta = (texto, params) => pool.query(texto, params);
const saida = (o) => console.log(JSON.stringify(o));

const get = async (k, d = '') => (await consulta('select valor from sync_state where chave=$1', [k])).rows[0]?.valor ?? d;
const set = async (k, v) =>
  consulta(`insert into sync_state(chave,valor) values($1,$2) on conflict(chave) do update set valor=$2`, [k, v]);

// Avisa o spec (a API roda lá) e espera ele mandar seguir — o gancho do momento exato do cenário do auditor.
async function avisarEEsperar(nome) {
  await set('teste_sinal', nome);
  const ini = Date.now();
  while ((await get('teste_sinal')) !== `seguir:${nome}`) {
    if (Date.now() - ini > 30_000) throw new Error(`o spec não mandou seguir depois de ${nome}`);
    await new Promise((r) => setTimeout(r, 40));
  }
}

function deps(pasta, o = {}) {
  const chamadas = [];
  const telemetria = [];
  const avisos = [];
  const ganchoSet = o.ganchoSet ?? null; // { chave, valor?: 'qualquer'|texto, nome }
  // EDGE-R6-03 (rodada 6): o processo MORRE logo depois desta gravação (o Windows encerrou o daemon no meio) — { chave, valor }.
  const encerrar = o.encerrarDepoisDoSet ?? null;
  let ganchoFeito = false;
  const d = {
    getState: get,
    setState: async (k, v) => {
      const casa = ganchoSet && (ganchoSet.valor === 'json' ? String(v).startsWith('{') : v === ganchoSet.valor);
      if (ganchoSet && !ganchoFeito && k === ganchoSet.chave && casa) {
        ganchoFeito = true;
        await avisarEEsperar(ganchoSet.nome);
      }
      await set(k, v);
      if (encerrar && k === encerrar.chave && (encerrar.valor === 'json' ? String(v).startsWith('{') : v === encerrar.valor)) process.exit(70);
    },
    consulta,
    pastaLogs: join(pasta, 'logs'),
    exec: async (cmd, args, opts) => {
      chamadas.push([cmd, ...args]);
      if (o.execFalha) throw Object.assign(new Error('ERRO'), { code: 1 });
      if (cmd === 'powershell') return { stdout: o.tarefas ?? '' };
      return { stdout: '' };
    },
    toleranciaMs: 12 * 3600 * 1000,
    log: { log: () => undefined, warn: (m) => void avisos.push(String(m)) },
    telemetria: async (tipo, msg) => void telemetria.push([tipo, msg]),
    agora: () => o.agora ?? Date.now(),
    operacao: o.operacao ?? (async () => ({ caixas: 0, pedidos: 0 })),
  };
  // A trava da agenda (EDGE-R5-04) — a do sync-daemon, se o módulo a tiver.
  if (typeof modulo.travaDaAgenda === 'function') d.comATrava = modulo.travaDaAgenda(pool);
  if (typeof modulo.sinalDeVidaDoAtualizador === 'function') d.sinalDeVida = () => modulo.sinalDeVidaDoAtualizador(d.exec);
  return { d, chamadas, telemetria, avisos };
}

const disparosDe = (chamadas) => chamadas.filter((c) => c[0] === 'schtasks' && c[1] === '/run').length;

async function operacao() {
  const pasta = mkdtempSync(join(tmpdir(), 'r5-op-'));
  const r = {};
  const AG = new Date(Date.now() - 60_000).toISOString();
  const casos = {
    falhou: async () => { throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }); },
    vazia: async () => ({}),
    nula: async () => null,
    caixaAberto: async () => ({ caixas: 1, pedidos: 0 }),
    livre: async () => ({ caixas: 0, pedidos: 0 }),
  };
  try {
    for (const [nome, fn] of Object.entries(casos)) {
      rmSync(pasta, { recursive: true, force: true });
      mkdirSync(join(pasta, 'logs'), { recursive: true });
      await consulta(`delete from sync_state where chave like 'update_%'`);
      await set('update_agendado_para', AG);
      await set('update_agendado_versao', '9.9.9');
      await set('update_disponivel', '9.9.9');
      const { d, chamadas } = deps(pasta, { operacao: fn });
      const passo = await passoDoAgendamento(d).catch((e) => `lancou: ${e?.message ?? e}`);
      r[nome] = { passo, disparos: disparosDe(chamadas), horarioFica: (await get('update_agendado_para')) === AG };
    }
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
  return r;
}

// Um passo da agenda com o estado e os ganchos que o spec manda (o spec prepara o banco e os arquivos antes).
async function agenda(cfg) {
  const pasta = cfg.pasta;
  const op = cfg.ganchoOperacao
    ? async () => {
        await avisarEEsperar(cfg.ganchoOperacao);
        return { caixas: 0, pedidos: 0 };
      }
    : undefined;
  const { d, chamadas, telemetria, avisos } = deps(pasta, {
    operacao: op,
    ganchoSet: cfg.ganchoSet ?? null,
    encerrarDepoisDoSet: cfg.encerrarDepoisDoSet ?? null,
    agora: cfg.agora,
    tarefas: cfg.tarefas,
  });
  const passo = await passoDoAgendamento(d).catch((e) => `lancou: ${e?.message ?? e}`);
  const pedido = existsSync(join(pasta, 'logs', 'update-pedido.json'))
    ? JSON.parse(readFileSync(join(pasta, 'logs', 'update-pedido.json'), 'utf8'))
    : null;
  return {
    passo,
    disparos: disparosDe(chamadas),
    telemetria: telemetria.map((t) => t[0]),
    avisos,
    pedido,
    reserva: await get(CHAVE_DA_RESERVA, null),
  };
}

try {
  if (acao === 'operacao') saida(await operacao());
  else if (acao === 'agenda') saida(await agenda(JSON.parse(arg)));
  else if (acao === 'regra') {
    // V74: a regra do "em curso" e a leitura do sinal de vida do lado do daemon, na mesma tabela de casos da API.
    const { casos, textos } = JSON.parse(arg);
    saida({
      emCurso: casos.map((c) => modulo.progressoEmCurso(c.p, c.agora)),
      tarefas: textos.map((t) => (typeof modulo.tarefasEmExecucao === 'function' ? modulo.tarefasEmExecucao(t) : 'ausente')),
    });
  }
  else throw new Error(`ação desconhecida: ${acao}`);
} finally {
  await pool.end();
}
