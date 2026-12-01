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
import { join } from 'node:path';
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
});
