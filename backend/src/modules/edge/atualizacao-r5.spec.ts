/* eslint-disable @typescript-eslint/no-explicit-any */

// A ATUALIZAÇÃO PELO SERVIDOR DA LOJA — auditoria do edge, rodada 5 (01/12/2026), contra um Postgres de verdade (V6), com os
// números dos cenários do auditor:
//  • EDGE-R5-02 (alto): com caixa aberto, a consulta da atividade da loja falhou UMA vez e o "Instalar agora" sem confirmação
//    respondeu `iniciada=true` e pediu a tarefa ao Agendador. Agora a medida tem três situações e "não medido" ≠ "livre".
//  • EDGE-R5-04 (alto): o gestor cancela ou remarca enquanto o sync-daemon consulta o movimento da loja / dispara / confirma a
//    partida — a API confirmava e a instalação partia no horário antigo (e a remarcação de 10h era apagada).
//  • EDGE-R5-06: agendar aceitava a versão que o gestor reverteu, sem a confirmação que o "Instalar agora" pede.
//  • EDGE-R5-07: o relógio da loja voltou um dia; o progresso parado com carimbo no FUTURO ficava "baixando" e a reversão era
//    recusada até o carimbo + 20 min.
//
// O `sync_state` é o estado do servidor da loja, SEM empresa: no banco DIVIDIDO do CI outro spec mexeria na mesma linha. Este
// arquivo cria um banco SÓ DELE (ERR-329/ERR-451/ERR-990). O `schtasks`/`powershell` é trocado por um falso: o teste NUNCA
// dispara nem consulta tarefa de verdade no Windows desta máquina.
const mockExec = { chamadas: [] as string[][], tarefas: '', falharPowershell: false };
jest.mock('child_process', () => {
  const real = jest.requireActual('child_process');
  return {
    ...real,
    execFile: jest.fn((cmd: string, args: string[], a: any, b?: any) => {
      const cb = typeof a === 'function' ? a : b;
      mockExec.chamadas.push([cmd, ...args]);
      if (cmd === 'powershell') {
        if (mockExec.falharPowershell) return setTimeout(() => cb(Object.assign(new Error('sem acesso'), { code: 1 }), '', ''), 5);
        return setTimeout(() => cb(null, mockExec.tarefas, ''), 5);
      }
      setTimeout(() => cb(null, '', ''), 5);
    }),
  };
});

import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as regraDoProgresso from './progresso-atualizacao';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ConflictException } from '@nestjs/common';
import { EdgeService } from './edge.service';

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('atualizacao-r5.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(90_000);

const NOME = `regem_atualizacao_r5_${process.pid}_${Date.now()}`;
const URL_LOJA = URL_PG
  ? (() => {
      const u = new URL(URL_PG);
      u.pathname = `/${NOME}`;
      return u.toString();
    })()
  : '';
const CENARIOS = join(__dirname, 'atualizacao-r5.cenarios.mjs');

async function noBancoGeral(texto: string) {
  const c = new Client({ connectionString: URL_PG });
  await c.connect();
  try {
    await c.query(texto);
  } finally {
    await c.end();
  }
}

function cenario(acao: string, args: string[] = []): any {
  const p = spawnSync(process.execPath, [CENARIOS, URL_LOJA, acao, ...args], { encoding: 'utf8', timeout: 60_000 });
  if (p.status !== 0) throw new Error(`cenário ${acao} falhou: ${p.stderr || p.error}`);
  return JSON.parse(p.stdout.trim().split('\n').pop()!);
}

// O cenário que para num gancho e espera o spec agir (a API de verdade) antes de seguir.
function cenarioAssincrono(acao: string, cfg: unknown): Promise<any> {
  return new Promise((ok, falha) => {
    const p = spawn(process.execPath, [CENARIOS, URL_LOJA, acao, JSON.stringify(cfg)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (b) => (out += b));
    p.stderr.on('data', (b) => (err += b));
    p.on('error', falha);
    p.on('close', (codigo) => {
      if (codigo !== 0) return falha(new Error(`cenário ${acao} falhou (${codigo}): ${err}`));
      try {
        ok(JSON.parse(out.trim().split('\n').pop()!));
      } catch (e) {
        falha(e);
      }
    });
  });
}

descrever('a atualização pelo servidor da loja (EDGE-R5-02, R5-04, R5-06, R5-07)', () => {
  let pool: Pool;
  let progresso: any = null;
  let revertida: string | null = null;
  let falharOperacao = 0;
  let consultasDeOperacao = 0;
  const avisos: string[] = [];

  beforeAll(async () => {
    await noBancoGeral(`create database "${NOME}"`);
    pool = new Pool({ connectionString: URL_LOJA, max: 8 });
    // A tabela como o sync-daemon a cria; caixa e produção só com as colunas que a medida da operação lê (o SQL de verdade
    // contra o esquema inteiro é conferido no atualizacao-edge.spec).
    await pool.query(`create table if not exists sync_state (chave text primary key, valor text)`);
    await pool.query(`create table if not exists caixa_sessao (id serial primary key, unidade_id uuid, status text, aberta_em timestamptz default now())`);
    await pool.query(`create table if not exists producao_pedido (id serial primary key, unidade_id uuid, status text, created_at timestamptz default now())`);
    // A consulta da atividade falha quando o teste manda (as outras leituras e gravações seguem).
    const original = pool.query.bind(pool);
    (pool as any).query = (cfg: any, ...resto: any[]) => {
      const texto = typeof cfg === 'string' ? cfg : cfg?.text ?? '';
      if (/from caixa_sessao/.test(texto)) {
        consultasDeOperacao++;
        if (falharOperacao > 0) {
          falharOperacao--;
          return Promise.reject(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }));
        }
      }
      return original(cfg, ...resto);
    };
  });

  afterAll(async () => {
    await pool?.end();
    if (URL_PG) await noBancoGeral(`drop database if exists "${NOME}" with (force)`);
  });

  beforeEach(async () => {
    mockExec.chamadas.length = 0;
    mockExec.tarefas = '';
    mockExec.falharPowershell = false;
    progresso = null;
    revertida = null;
    falharOperacao = 0;
    consultasDeOperacao = 0;
    avisos.length = 0;
    delete process.env.EDGE_UNIDADE_ID;
    await pool.query(`delete from sync_state`);
    await pool.query(`delete from caixa_sessao`);
    await pool.query(`delete from producao_pedido`);
    await pool.query(`insert into sync_state (chave, valor) values ('update_disponivel', '9.9.9')`);
  });

  // O serviço de verdade com o banco de verdade; o resto da máquina (o progresso do script, o arquivo do pedido) falso.
  function servico(): EdgeService {
    const svc = new EdgeService(drizzle(pool) as any);
    const s = svc as any;
    s.garanteEdge = () => undefined;
    s.versaoRevertida = () => revertida;
    s.fusoDaLoja = async () => 'America/Sao_Paulo';
    s.lerProgresso = () => (progresso ? { ...progresso } : null);
    s.gravarPedidoDaTentativa = () => true;
    s.logger = { warn: (m: string) => avisos.push(String(m)), log: () => undefined, error: () => undefined };
    return svc;
  }
  const disparos = () => mockExec.chamadas.filter((c) => c[0] === 'schtasks' && c[1] === '/run').map((c) => c[3]);
  const estado = async (k: string) => (await pool.query(`select valor from sync_state where chave = $1`, [k])).rows[0]?.valor ?? null;

  describe('EDGE-R5-02: a consulta da atividade falhou — não medido não é loja livre', () => {
    it('caixa aberto + a consulta falha UMA vez + "Instalar agora" sem confirmar: 409, zero partidas, a vez não é tomada', async () => {
      await pool.query(`insert into caixa_sessao (status) values ('aberta')`);
      falharOperacao = 1;
      const e = await servico().aplicarAtualizacao({}).catch((x) => x);
      expect(falharOperacao).toBe(0); // a falha foi consumida pela medida da operação
      expect(consultasDeOperacao).toBeGreaterThan(0);
      expect(e).toBeInstanceOf(ConflictException); // antes: { iniciada: true } e o /run da RegemEdgeUpdate
      expect((e.getResponse() as any).details).toEqual({ operacaoNaoMedida: true });
      expect(e.message).toMatch(/Não consegui conferir se a loja está em operação/);
      expect(disparos()).toEqual([]);
      expect(await estado('update_reserva')).toBeNull();
      expect(avisos.join('\n')).toMatch(/statement timeout/);
      // "Consultar de novo" (a consulta saudável): o caixa aberto aparece — 409 de operação, ainda sem partir.
      const e2 = await servico().aplicarAtualizacao({}).catch((x) => x);
      expect((e2.getResponse() as any).details).toEqual({ emOperacao: { caixasAbertos: 1, pedidosEmProducao: 0 } });
      expect(disparos()).toEqual([]);
    });

    it('controle: loja livre com a consulta saudável dispara; o status mostra a situação medida', async () => {
      const r: any = await servico().aplicarAtualizacao({});
      expect(r.iniciada).toBe(true);
      expect(disparos()).toEqual(['RegemEdgeUpdate']);
      falharOperacao = 1;
      const st: any = await servico().statusAtualizacao();
      expect(st.emOperacao).toEqual({ caixasAbertos: null, pedidosEmProducao: null, situacao: 'indeterminada' });
    });

    it('confirmar (forcar) segue sem a medida, como antes', async () => {
      falharOperacao = 1;
      const r: any = await servico().aplicarAtualizacao({ forcar: true });
      expect(r.iniciada).toBe(true);
    });

    it('o agendamento no sync-daemon: consulta que falha, ou resposta sem as contagens, não dispara', () => {
      const r = cenario('operacao');
      expect(r.falhou).toEqual({ passo: 'operacao_indeterminada', disparos: 0, horarioFica: true });
      expect(r.vazia).toEqual({ passo: 'operacao_indeterminada', disparos: 0, horarioFica: true }); // antes: disparado
      expect(r.nula).toEqual({ passo: 'operacao_indeterminada', disparos: 0, horarioFica: true }); // antes: disparado
      expect(r.caixaAberto).toEqual({ passo: 'em_operacao', disparos: 0, horarioFica: true });
      expect(r.livre).toMatchObject({ passo: 'disparado', disparos: 1, horarioFica: true });
    });
  });

  // ===== apoio da agenda: o sync-daemon num processo à parte, parado num gancho, e a API de verdade agindo nesse instante =====
  const vencida = () => new Date(Date.now() - 60_000).toISOString();
  async function gravar(linhas: Record<string, string>) {
    for (const [k, v] of Object.entries(linhas))
      await pool.query(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [k, v]);
  }
  async function prepararAgenda(para: string, extra: Record<string, string> = {}) {
    await gravar({ update_agendado_para: para, update_agendado_versao: '9.9.9', update_agendado_revisao: 'r1', ...extra });
  }
  const pastasCriadas: string[] = [];
  afterAll(() => {
    for (const p of pastasCriadas) rmSync(p, { recursive: true, force: true });
  });
  function pastaDaLoja(): string {
    const p = mkdtempSync(join(tmpdir(), 'r5-agenda-'));
    pastasCriadas.push(p);
    mkdirSync(join(p, 'logs'), { recursive: true });
    return p;
  }
  async function esperarSinal(nome: string) {
    const ini = Date.now();
    while ((await estado('teste_sinal')) !== nome) {
      if (Date.now() - ini > 30_000) throw new Error(`o cenário não chegou ao gancho ${nome}`);
      await new Promise((r) => setTimeout(r, 30));
    }
  }
  const seguir = (nome: string) => gravar({ teste_sinal: `seguir:${nome}` });
  // A chamada da API terminou, ou ficou presa numa trava do banco (esperando o daemon)? (V72: pela espera de trava no banco)
  async function terminouOuPresa(p: Promise<unknown>): Promise<'terminou' | 'presa' | 'nada'> {
    let terminou = false;
    p.then(
      () => (terminou = true),
      () => (terminou = true),
    );
    const ini = Date.now();
    while (Date.now() - ini < 8_000) {
      if (terminou) return 'terminou';
      const r = await pool.query(
        `select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
      );
      if (r.rows[0].n > 0) return 'presa';
      await new Promise((ok) => setTimeout(ok, 25));
    }
    return terminou ? 'terminou' : 'nada';
  }

  describe('EDGE-R5-04: cancelar ou remarcar enquanto o sync-daemon decide a partida agendada', () => {
    it('o cenário do auditor — cancelar enquanto o daemon mede o movimento da loja: a API confirma e nada parte', async () => {
      const para = vencida();
      await prepararAgenda(para);
      const filho = cenarioAssincrono('agenda', { pasta: pastaDaLoja(), ganchoOperacao: 'operacao' });
      await esperarSinal('operacao');
      expect(await servico().aplicarAtualizacao({ agendarPara: null })).toEqual({ agendadaPara: null });
      await seguir('operacao');
      const d = await filho;
      expect(d).toMatchObject({ passo: 'cancelado', disparos: 0, reserva: '' });
      expect(await estado('update_agendado_para')).toBe('');
    });

    it('o cenário do auditor — remarcar para 2 h depois enquanto o daemon mede o movimento: nada parte e o horário novo fica', async () => {
      await prepararAgenda(vencida());
      const filho = cenarioAssincrono('agenda', { pasta: pastaDaLoja(), ganchoOperacao: 'operacao' });
      await esperarSinal('operacao');
      const novo = new Date(Date.now() + 2 * 3600_000).toISOString();
      const r: any = await servico().aplicarAtualizacao({ agendarPara: novo });
      expect(r.agendadaPara).toBe(novo);
      await seguir('operacao');
      const d = await filho;
      expect(d).toMatchObject({ passo: 'cancelado', disparos: 0 });
      expect(await estado('update_agendado_para')).toBe(novo);
    });

    it('cancelar no instante em que o daemon registra a tentativa: a API só confirma o que vai acontecer', async () => {
      const para = vencida();
      await prepararAgenda(para);
      const filho = cenarioAssincrono('agenda', {
        pasta: pastaDaLoja(),
        ganchoSet: { chave: 'update_agendado_tentativa', valor: 'json', nome: 'tentativa' },
      });
      await esperarSinal('tentativa');
      const api = servico().aplicarAtualizacao({ agendarPara: null });
      const comoFicou = await terminouOuPresa(api);
      await seguir('tentativa');
      const d = await filho;
      const resp: any = await api.then(
        (ok) => ({ ok }),
        (erro) => ({ erro }),
      );
      // A regra: "cancelado" confirmado ⇒ nenhuma partida. Antes: a API confirmava e a tarefa partia no horário antigo.
      if (resp.ok) expect(d.disparos).toBe(0);
      expect(comoFicou).toBe('presa'); // a API esperou a trava que o daemon segurava
      expect(resp.erro).toBeInstanceOf(ConflictException);
      expect((resp.erro.getResponse() as any).details).toMatchObject({ emCurso: true, tentativa: d.pedido.tentativa });
      expect(d).toMatchObject({ passo: 'disparado', disparos: 1 });
      expect(await estado('update_agendado_para')).toBe(para); // sai só com a partida confirmada (EDGE-R4-08)
    });

    it('remarcar no instante em que o daemon confirma a partida das 08h: a confirmação não apaga o horário novo', async () => {
      const para = new Date(Date.now() - 30 * 60_000).toISOString();
      const T = randomUUID();
      const em = new Date(Date.now() - 29 * 60_000).toISOString();
      await prepararAgenda(para, {
        update_agendado_tentativa: JSON.stringify({ tentativa: T, em, para, revisao: 'r1' }),
        update_reserva: JSON.stringify({ tentativa: T, em, tipo: 'instalar', origem: 'agendada' }),
      });
      const pasta = pastaDaLoja();
      // O atualizador desta tentativa terminou (a vez dela não vale mais: a API pode remarcar).
      progresso = { fase: 'ok', estagio: 'ok', pct: 100, ts: new Date(Date.now() - 5 * 60_000).toISOString(), tentativa: T };
      writeFileSync(join(pasta, 'logs', 'update-status.json'), '﻿' + JSON.stringify(progresso));
      const filho = cenarioAssincrono('agenda', { pasta, ganchoSet: { chave: 'update_agendado_para', valor: '', nome: 'limpar' } });
      await esperarSinal('limpar');
      const novo = new Date(Date.now() + 2 * 3600_000).toISOString();
      const api = servico().aplicarAtualizacao({ agendarPara: novo });
      await terminouOuPresa(api);
      await seguir('limpar');
      const d = await filho;
      const r: any = await api;
      expect(d.passo).toBe('partiu');
      expect(r.agendadaPara).toBe(novo);
      expect(await estado('update_agendado_para')).toBe(novo); // antes: '' — a confirmação da partida apagava a remarcação
      expect(await estado('update_agendado_versao')).toBe('9.9.9');
    });
  });

  describe('EDGE-R5-06: a versão revertida não se agenda sem a confirmação dela', () => {
    it('agendar a revertida sem confirmar: 409 como o "Instalar agora"; outra versão confirmada não vale; a dela agenda', async () => {
      revertida = '9.9.9';
      const quando = new Date(Date.now() + 3600_000).toISOString();
      const e = await servico().aplicarAtualizacao({ agendarPara: quando }).catch((x) => x);
      expect(e).toBeInstanceOf(ConflictException); // antes: { agendadaPara, versao: '9.9.9' }
      expect((e.getResponse() as any).details).toEqual({ revertida: true, versao: '9.9.9' });
      expect(await estado('update_agendado_para')).toBeNull();
      const agora = await servico().aplicarAtualizacao({}).catch((x) => x); // a mesma regra do imediato
      expect((agora.getResponse() as any).details).toEqual({ revertida: true, versao: '9.9.9' });
      const outra = await servico().aplicarAtualizacao({ agendarPara: quando, versaoConfirmada: '9.9.8' }).catch((x) => x);
      expect(outra).toBeInstanceOf(ConflictException);
      expect((outra.getResponse() as any).details).toMatchObject({ versaoMudou: true, versao: '9.9.9' });
      const r: any = await servico().aplicarAtualizacao({ agendarPara: quando, versaoConfirmada: '9.9.9' });
      expect(r).toMatchObject({ agendadaPara: quando, versao: '9.9.9' });
      expect(await estado('update_agendado_confirmada')).toBe('9.9.9');
      expect(disparos()).toEqual([]);
    });

    it('no sync-daemon: a agenda da revertida sem a confirmação não parte (e sai, com o motivo); com ela, parte', async () => {
      const pasta = pastaDaLoja();
      writeFileSync(join(pasta, 'logs', 'update-revertida.txt'), '﻿9.9.9\r\n');
      await prepararAgenda(vencida());
      const sem = await cenarioAssincrono('agenda', { pasta });
      expect(sem).toMatchObject({ passo: 'versao_revertida', disparos: 0, telemetria: ['agenda_versao_revertida'] }); // antes: disparado
      expect(await estado('update_agendado_para')).toBe('');
      await prepararAgenda(vencida(), { update_agendado_confirmada: '9.9.9' });
      const com = await cenarioAssincrono('agenda', { pasta });
      expect(com).toMatchObject({ passo: 'disparado', disparos: 1 });
    });
  });

  describe('EDGE-R5-07: o relógio voltou e o progresso parado ficou com o carimbo no futuro', () => {
    const baixando = (ts: number) => ({
      fase: 'baixando', estagio: 'baixando', pct: 40, versao: '9.9.9', baixadoMb: 10, totalMb: 50,
      erro: null, acaoFinal: null, ts: new Date(ts).toISOString(), tentativa: null,
    });
    const consultasAoAgendador = () => mockExec.chamadas.filter((c) => c[0] === 'powershell').length;

    it('controle (08h30): o registro parado das 08h vira "interrompida" e a reversão pode ser pedida', async () => {
      progresso = baixando(Date.now() - 30 * 60_000);
      const st: any = await servico().statusAtualizacao();
      expect(st.progresso.fase).toBe('interrompida');
      expect((await servico().reverterAtualizacao() as any).iniciada).toBe(true);
      expect(consultasAoAgendador()).toBe(0); // carimbo no passado: nada a consultar
    });

    it('o registro de AMANHÃ 08h (o relógio voltou um dia) com a tarefa parada: "interrompida" e a reversão pode ser pedida', async () => {
      progresso = baixando(Date.now() + 23.5 * 3600_000);
      mockExec.tarefas = 'RegemEdgeUpdate=Ready\r\nRegemEdgeRollback=Ready\r\n';
      const st: any = await servico().statusAtualizacao();
      expect(st.progresso).toMatchObject({ fase: 'interrompida', relogioAdiantado: true, tarefaAtiva: false }); // antes: baixando
      const r: any = await servico().reverterAtualizacao(); // antes: 409 até amanhã 08h20
      expect(r.iniciada).toBe(true);
      expect(disparos()).toEqual(['RegemEdgeRollback']);
    });

    it('com a tarefa do atualizador rodando de verdade: continua em curso — nada disputa com ela', async () => {
      progresso = baixando(Date.now() + 23.5 * 3600_000);
      mockExec.tarefas = 'RegemEdgeUpdate=Running\r\nRegemEdgeRollback=Ready\r\n';
      const st: any = await servico().statusAtualizacao();
      expect(st.progresso).toMatchObject({ fase: 'baixando', relogioAdiantado: true, tarefaAtiva: true });
      const e = await servico().reverterAtualizacao().catch((x) => x);
      expect(e).toBeInstanceOf(ConflictException);
      expect(disparos()).toEqual([]);
    });

    it('sem resposta do Agendador: não se sabe — segue em curso (não disputar) e a tela vê o relógio adiantado', async () => {
      progresso = baixando(Date.now() + 23.5 * 3600_000);
      mockExec.falharPowershell = true;
      const st: any = await servico().statusAtualizacao();
      expect(st.progresso).toMatchObject({ fase: 'baixando', relogioAdiantado: true, tarefaAtiva: null });
      await expect(servico().reverterAtualizacao()).rejects.toBeInstanceOf(ConflictException);
      expect(avisos.join('\n')).toMatch(/sinal de vida do atualizador/);
    });

    it('a regra é a MESMA na API e no sync-daemon (V74)', () => {
      const agora = Date.parse('2026-12-01T11:30:00Z');
      const casos = [
        { p: { fase: 'baixando', ts: '2026-12-01T11:00:00Z' }, agora }, // parou há 30 min
        { p: { fase: 'baixando', ts: '2026-12-01T11:25:00Z' }, agora }, // andando
        { p: { fase: 'baixando', ts: '2026-12-01T11:31:00Z' }, agora }, // 1 min à frente: dentro da margem
        { p: { fase: 'baixando', ts: '2026-12-02T11:00:00Z' }, agora }, // amanhã, sem sinal: não disputar
        { p: { fase: 'baixando', ts: '2026-12-02T11:00:00Z', tarefaAtiva: false }, agora },
        { p: { fase: 'baixando', ts: '2026-12-02T11:00:00Z', tarefaAtiva: true }, agora },
        { p: { fase: 'baixando', ts: '2026-12-02T11:00:00Z', tarefaAtiva: null }, agora },
        { p: { fase: 'ok', ts: '2026-12-02T11:00:00Z', tarefaAtiva: true }, agora },
        { p: { fase: 'baixando', ts: null }, agora },
      ];
      const textos = [
        'RegemEdgeUpdate=Ready\r\nRegemEdgeRollback=Ready',
        'RegemEdgeUpdate=Running',
        'RegemEdgeRollback=Queued\nRegemEdgeUpdate=Ready',
        '',
        'Get-ScheduledTask : Acesso negado.',
        'RegemEdgeUpdate=Disabled',
      ];
      const emCurso = casos.map((c) => regraDoProgresso.progressoEmCurso(c.p as any, c.agora));
      const ler = (regraDoProgresso as any).tarefasEmExecucao;
      const tarefas = textos.map((t) => (typeof ler === 'function' ? ler(t) : 'ausente'));
      expect(emCurso).toEqual([false, true, true, true, false, true, true, false, false]);
      expect(tarefas).toEqual([false, true, true, null, null, false]);
      expect(cenario('regra', [JSON.stringify({ casos, textos })])).toEqual({ emCurso, tarefas });
    });

    it('no sync-daemon: a agenda não espera o carimbo de amanhã com a tarefa parada; com ela rodando, espera', async () => {
      const pasta = pastaDaLoja();
      writeFileSync(join(pasta, 'logs', 'update-status.json'), '﻿' + JSON.stringify(baixando(Date.now() + 23.5 * 3600_000)));
      await prepararAgenda(vencida());
      const rodando = await cenarioAssincrono('agenda', { pasta, tarefas: 'RegemEdgeUpdate=Running' });
      expect(rodando).toMatchObject({ passo: 'em_curso', disparos: 0 });
      const parada = await cenarioAssincrono('agenda', { pasta, tarefas: 'RegemEdgeUpdate=Ready\r\nRegemEdgeRollback=Ready' });
      expect(parada).toMatchObject({ passo: 'disparado', disparos: 1 }); // antes: em_curso por um dia (e a agenda vencia)
    });
  });
});
