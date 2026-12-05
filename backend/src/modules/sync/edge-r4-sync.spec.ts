import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import 'reflect-metadata';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { SyncService } from './sync.service';
import { SyncPushDto } from './dto/push.dto';
import { EdgeFlashSyncService } from './edge-flash-sync.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// RODADA 5 (01/12/2026), no fim deste arquivo (o mesmo banco da loja, sem montar outro):
//  • EDGE-R5-01: a exclusão recebida que um vínculo daqui segura SAÍA da fila no 51º ciclo — liberado o vínculo depois, a linha
//    excluída na nuvem ficava aqui para sempre. Agora fica na fila até o desfecho e a batida sinaliza (`exclusoesBloqueadas`).
//  • EDGE-R5-05: o reparo da descarga (conferência por id) mandava as entradas do insumo num lote ÚNICO — com 5.001 a nuvem
//    recusava (5.000 por lote) e o cadastro válido virava 'recusada'. Agora o mesmo agrupamento do envio normal.

// AUDITORIA DO EDGE, RODADA 4 (30/11/2026) — FRENTE A (sincronização), no daemon de verdade.
//  • EDGE-R4-01: o pagamento de R$ 17 chega ANTES do pedido e vai para a fila de órfãos; a página seguinte traz a EXCLUSÃO dele
//    (zero linhas apagadas: ele não estava na tabela) e a cópia continuava na fila; quando o pedido chegava, a loja INSERIA o
//    pagamento já excluído. Agora a exclusão tira da fila a cópia pendente (pela ordem dos eventos: a recriação posterior fica).
//  • EDGE-R3-01 (parcial da rodada 3): a conferência final POR ID da descarga só perguntava pelas exclusões da loja de até 25
//    dias. A exclusão de 26 dias que o cursor do envio pulou ficava de fora: a descarga saía 0 com a linha ainda na nuvem. Agora
//    todas, pela linha alvo (a nuvem de verdade: `SyncService.conferirEnvio`).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('edge-r4-sync.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(180_000);

// SYNC_DAEMON_DO_TESTE: outra cópia do daemon NA MESMA pasta (ex.: a versão antiga, para provar que o teste reprova nela).
const DAEMON = process.env.SYNC_DAEMON_DO_TESTE || join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs');
const FUTURO = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';

// O BANCO DA LOJA deste arquivo: um banco novo com as migrations do instalador. O daemon mexe no `sync_state` e na `sync_fila`
// (sem empresa): no banco DIVIDIDO do CI, outra spec apagaria e regravaria o mesmo estado ao mesmo tempo (ERR-329/ERR-451/ERR-990).
const APLICAR = join(__dirname, '..', '..', '..', 'scripts', 'apply-all-local.mjs');
const NOME_LOJA = `regem_edge_r4_${process.pid}_${Date.now()}`;
const URL_LOJA = URL_PG
  ? (() => {
      const u = new URL(URL_PG);
      u.pathname = `/${NOME_LOJA}`;
      return u.toString();
    })()
  : '';
let lojaCriada = false;

async function noBancoGeral(sql: string) {
  const c = new Client({ connectionString: URL_PG });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

if (URL_PG) {
  beforeAll(async () => {
    await noBancoGeral(`create database "${NOME_LOJA}"`);
    lojaCriada = true;
    const mig = await new Promise<{ codigo: number; saida: string }>((resolve) => {
      const p = spawn(process.execPath, [APLICAR], {
        env: { ...process.env, DATABASE_URL: URL_LOJA, EDGE_MODE: 'true' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let saida = '';
      p.stdout.on('data', (d) => (saida += d));
      p.stderr.on('data', (d) => (saida += d));
      p.on('close', (codigo) => resolve({ codigo: codigo ?? -1, saida }));
    });
    if (mig.codigo !== 0) throw new Error(`as migrations do banco da loja falharam:\n${mig.saida.slice(-2000)}`);
  }, 300_000);

  afterAll(async () => {
    if (lojaCriada) await noBancoGeral(`drop database if exists "${NOME_LOJA}" with (force)`).catch(() => undefined);
  });
}

function rodarDaemon(modo: '--descarregar' | '--um-ciclo' | '--conferir-pedidos', cloud: string, extra: Record<string, string> = {}): Promise<{ codigo: number; saida: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [DAEMON, modo], {
      env: {
        ...process.env,
        EDGE_DATABASE_URL: URL_LOJA,
        DATABASE_URL: URL_LOJA,
        CLOUD_API: cloud,
        SYNC_TOKEN: 'token-do-servidor',
        SYNC_FETCH_RETRIES: '1',
        SYNC_PUSH_LIMITE_MS: '1500',
        EDGE_UNIDADE_ID: '',
        ...extra,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let saida = '';
    p.stdout.on('data', (d) => (saida += d));
    p.stderr.on('data', (d) => (saida += d));
    const prazo = setTimeout(() => p.kill(), 150_000);
    p.on('close', (codigo) => {
      clearTimeout(prazo);
      resolve({ codigo: codigo ?? -1, saida });
    });
  });
}

/** Nuvem falsa do recebimento: cada `GET /sync/pull` entrega a próxima página da lista (depois da última, nada). */
async function nuvemDePaginas(paginas: any[]): Promise<{ srv: Server; url: string; entregues: () => number }> {
  let i = 0;
  const srv = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const caminho = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/api\/v1/, '');
      const json = (status: number, corpo: any) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(corpo));
      };
      if (caminho === '/sync/pull') return json(200, i < paginas.length ? paginas[i++] : { tabelas: {}, cursores: {} });
      if (caminho === '/sync/push') return json(201, { serverTime: new Date().toISOString(), resultado: {} });
      if (caminho.startsWith('/edge/comandos')) return json(200, []);
      return json(200, {});
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
  return { srv, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`, entregues: () => i };
}

descrever('EDGE-R4-01: a exclusão vinda da nuvem tira da fila a cópia que esperava o pai', () => {
  const pool = new Pool({ connectionString: URL_LOJA });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  let empresa = '';

  beforeAll(async () => {
    empresa = (await q(`insert into empresa (nome) values ('Teste EDGE-R4-01') returning id`))[0].id;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    await q(`delete from sync_state where chave in ('reconciliacao', 'pull_cursores')`);
    await q(`insert into sync_state (chave, valor) values ('reconciliacao_pos_1_29_v1', 'feito') on conflict (chave) do update set valor = excluded.valor`);
    // O envio não é o assunto: todas as tabelas com o cursor no fim (nada sobe).
    const tabelas = (await q(`select distinct table_name from information_schema.columns
                               where table_schema = current_schema() and column_name = 'tenant_id'`)).map((t: any) => t.table_name);
    for (const t of tabelas) {
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}`, FUTURO]);
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}__id`, 'ffffffff-ffff-ffff-ffff-ffffffffffff']);
    }
  });

  afterAll(async () => {
    await pool.end();
  });

  const pagamento = (pedido: string, criadoEm: string) => ({
    id: randomUUID(), tenant_id: empresa, pedido_externo_id: pedido, forma: 'dinheiro', forma_pagamento_id: null, valor: '17.00', created_at: criadoEm,
  });
  const pedidoDe = (id: string, em: string) => ({
    id, tenant_id: empresa, canal: 'ifood', tipo: 'entrega', status: 'concluido', total: '17.00', itens: [], criado_em: em, updated_at: em,
  });
  const exclusao = (registro: string, em: string) => ({
    id: randomUUID(), tenant_id: empresa, tabela: 'pedido_externo_pagamento', registro_id: registro, created_at: em,
  });
  const naFila = async (id: string) =>
    (await q(`select tipo from sync_fila where registro_id = $1 order by tipo`, [id])).map((x: any) => x.tipo as string);
  const pagamentoGravado = async (id: string) =>
    (await q(`select valor::float8 as v from pedido_externo_pagamento where id = $1`, [id])).map((x: any) => x.v as number);
  const cursores = async () => JSON.parse((await q(`select valor from sync_state where chave = 'pull_cursores'`))[0]?.valor ?? '{}');

  it('o pagamento excluído enquanto esperava o pedido NÃO reaparece quando o pedido chega (o1 → o2 → o3)', async () => {
    const pedido = randomUUID();
    const pag = pagamento(pedido, '2026-11-30T15:00:00.000Z');
    const paginas = [
      { tabelas: { pedido_externo_pagamento: [pag] }, cursores: { pedido_externo_pagamento: `2026-11-30T15:00:00.000Z|${pag.id}` } },
      { tabelas: { sync_exclusao: [exclusao(pag.id, '2026-11-30T15:01:00.000Z')] }, cursores: { sync_exclusao: `2026-11-30T15:01:00.000Z|o2-${pag.id}` } },
      { tabelas: { pedido_externo: [pedidoDe(pedido, '2026-11-30T15:02:00.000Z')] }, cursores: { pedido_externo: `2026-11-30T15:02:00.000Z|${pedido}` } },
    ];
    const nuvem = await nuvemDePaginas(paginas);
    try {
      const o1 = await rodarDaemon('--um-ciclo', nuvem.url);
      expect(o1.codigo).toBe(0);
      expect(await naFila(pag.id)).toEqual(['orfao']); // chegou antes do pedido: espera o pai
      const o2 = await rodarDaemon('--um-ciclo', nuvem.url);
      expect(o2.codigo).toBe(0);
      expect((await cursores()).sync_exclusao).toBe(paginas[1].cursores.sync_exclusao);
      expect(await naFila(pag.id)).toEqual([]); // antes: a cópia continuava na fila ('orfao')
      const o3 = await rodarDaemon('--um-ciclo', nuvem.url);
      expect(o3.codigo).toBe(0);
      expect(nuvem.entregues()).toBe(3);
      expect(await q(`select 1 from pedido_externo where id = $1`, [pedido])).toHaveLength(1); // o pedido chegou
      expect(await pagamentoGravado(pag.id)).toEqual([]); // antes: [17] — o pagamento excluído entrava
    } finally {
      nuvem.srv.close();
    }
  });

  it('controle: o pagamento JÁ gravado some ao receber a exclusão', async () => {
    const pedido = randomUUID();
    const pag = pagamento(pedido, '2026-11-30T16:00:00.000Z');
    const nuvem = await nuvemDePaginas([
      {
        tabelas: { pedido_externo: [pedidoDe(pedido, '2026-11-30T16:00:00.000Z')], pedido_externo_pagamento: [pag] },
        cursores: { pedido_externo: `2026-11-30T16:00:00.000Z|${pedido}`, pedido_externo_pagamento: `2026-11-30T16:00:00.000Z|${pag.id}` },
      },
      { tabelas: { sync_exclusao: [exclusao(pag.id, '2026-11-30T16:01:00.000Z')] }, cursores: { sync_exclusao: `2026-11-30T16:01:00.000Z|c-${pag.id}` } },
    ]);
    try {
      await rodarDaemon('--um-ciclo', nuvem.url);
      expect(await pagamentoGravado(pag.id)).toEqual([17]);
      await rodarDaemon('--um-ciclo', nuvem.url);
      expect(await pagamentoGravado(pag.id)).toEqual([]);
    } finally {
      nuvem.srv.close();
    }
  });

  it('a recriação POSTERIOR à exclusão (versão mais nova) continua na fila e entra quando o pedido chega', async () => {
    const pedido = randomUUID();
    // A cópia que espera é de DEPOIS da exclusão (a linha voltou a existir na nuvem): a exclusão mais velha não a apaga.
    const pag = pagamento(pedido, '2026-11-30T17:05:00.000Z');
    const nuvem = await nuvemDePaginas([
      { tabelas: { pedido_externo_pagamento: [pag] }, cursores: { pedido_externo_pagamento: `2026-11-30T17:05:00.000Z|${pag.id}` } },
      { tabelas: { sync_exclusao: [exclusao(pag.id, '2026-11-30T17:00:00.000Z')] }, cursores: { sync_exclusao: `2026-11-30T17:00:00.000Z|r-${pag.id}` } },
      { tabelas: { pedido_externo: [pedidoDe(pedido, '2026-11-30T17:06:00.000Z')] }, cursores: { pedido_externo: `2026-11-30T17:06:00.000Z|${pedido}` } },
    ]);
    try {
      await rodarDaemon('--um-ciclo', nuvem.url);
      await rodarDaemon('--um-ciclo', nuvem.url);
      expect(await naFila(pag.id)).toEqual(['orfao']);
      await rodarDaemon('--um-ciclo', nuvem.url);
      expect(await pagamentoGravado(pag.id)).toEqual([17]);
    } finally {
      nuvem.srv.close();
    }
  });

  it('retomada depois de uma queda no meio da página da exclusão: nada pela metade, e a exclusão volta a valer', async () => {
    const pedido = randomUUID();
    const pag = pagamento(pedido, '2026-11-30T18:00:00.000Z');
    const ex = exclusao(pag.id, '2026-11-30T18:01:00.000Z');
    const paginaDaExclusao = (cursor: string) => ({ tabelas: { sync_exclusao: [ex] }, cursores: { sync_exclusao: cursor } });
    // A "queda": a gravação do cursor desta página falha DEPOIS de a exclusão ter sido aplicada na transação.
    await q(`create or replace function zz_queda_r401() returns trigger language plpgsql as $$
             begin
               if new.chave = 'pull_cursores' and new.valor like '%QUEDA-R401%' then
                 raise exception 'queda simulada no meio da página (EDGE-R4-01)' using errcode = '57P01';
               end if;
               return new;
             end $$`);
    await q(`drop trigger if exists zz_queda_r401 on sync_state`);
    await q(`create trigger zz_queda_r401 before insert or update on sync_state for each row execute function zz_queda_r401()`);
    const nuvem = await nuvemDePaginas([
      { tabelas: { pedido_externo_pagamento: [pag] }, cursores: { pedido_externo_pagamento: `2026-11-30T18:00:00.000Z|${pag.id}` } },
      paginaDaExclusao(`2026-11-30T18:01:00.000Z|QUEDA-R401`),
      paginaDaExclusao(`2026-11-30T18:01:00.000Z|${ex.id}`),
      { tabelas: { pedido_externo: [pedidoDe(pedido, '2026-11-30T18:02:00.000Z')] }, cursores: { pedido_externo: `2026-11-30T18:02:00.000Z|${pedido}` } },
    ]);
    try {
      await rodarDaemon('--um-ciclo', nuvem.url);
      expect(await naFila(pag.id)).toEqual(['orfao']);
      const caiu = await rodarDaemon('--um-ciclo', nuvem.url);
      expect(caiu.codigo).toBe(1);
      expect(caiu.saida).toMatch(/queda simulada/);
      expect(await naFila(pag.id)).toEqual(['orfao']); // a transação voltou inteira: a cópia segue lá, o cursor não andou
      expect((await cursores()).sync_exclusao ?? '').not.toMatch(/QUEDA-R401/);
      await q(`drop trigger if exists zz_queda_r401 on sync_state`);
      await rodarDaemon('--um-ciclo', nuvem.url); // a mesma exclusão de novo, agora sem queda
      expect(await naFila(pag.id)).toEqual([]);
      await rodarDaemon('--um-ciclo', nuvem.url);
      expect(await q(`select 1 from pedido_externo where id = $1`, [pedido])).toHaveLength(1);
      expect(await pagamentoGravado(pag.id)).toEqual([]);
    } finally {
      await q(`drop trigger if exists zz_queda_r401 on sync_state`).catch(() => undefined);
      nuvem.srv.close();
    }
  });
});

// ── EDGE-R3-01: a conferência final da descarga e as EXCLUSÕES da loja de mais de 25 dias ─────────────────────────────────────
// A nuvem é o SyncService DE VERDADE sobre o banco do teste (como no `reinstalacao-simulada.spec`); a loja é o banco próprio
// deste arquivo. O cenário do auditor: duas exclusões a 67 ms uma da outra (04/11 19:46:36.004688 e .071688, UTC−3); a mais
// nova subiu primeiro e o cursor do envio parou nela; a mais velha confirmou depois — ficou ATRÁS do cursor e nunca subiu.
descrever('EDGE-R3-01: a descarga confere as exclusões da loja pela linha alvo, de qualquer idade', () => {
  const nuvem = new Pool({ connectionString: URL_PG });
  const loja = new Pool({ connectionString: URL_LOJA });
  const svc = new SyncService(drizzle(nuvem, { schema }) as any);
  const qn = (s: string, p: any[] = []) => nuvem.query(s, p).then((r) => r.rows);
  const ql = (s: string, p: any[] = []) => loja.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const SERVIDOR = randomUUID();
  const TOKEN = `tok-e4a-${randomUUID()}`;
  const ctx = { tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: TOKEN };
  const exclusoesEnviadas: string[] = [];
  const errosDaNuvem: string[] = [];
  let srv: Server;
  let cloud = '';

  beforeAll(async () => {
    // A loja limpa (o que os casos de cima deixaram fica fora — sem disparar o registro de exclusão: TRUNCATE).
    await ql(`truncate empresa, sync_exclusao, sync_fila cascade`);
    await ql(`create table if not exists sync_state (chave text primary key, valor text)`); // rodando só este bloco (-t)
    await ql(`delete from sync_state`);
    await ql(`insert into sync_state (chave, valor) values ('reconciliacao_pos_1_29_v1', 'feito')`);
    await ql(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R3-01 r4')`, [T]);
    await qn(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R3-01 r4')`, [T]);
    await qn(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1, $2, 'servidor_local', 'Servidor', $3)`, [SERVIDOR, T, TOKEN]);
    srv = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      const caminho = url.pathname.replace(/^\/api\/v1/, '');
      let corpo = '';
      for await (const c of req) corpo += c;
      const json = (status: number, o: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(o ?? {}));
      };
      const h = (n: string) => (req.headers[n] as string | undefined) ?? undefined;
      try {
        if (caminho.startsWith('/sync/') && h('x-sync-token') !== TOKEN) return json(401, { message: 'Token de sync inválido.' });
        if (req.method === 'POST' && caminho === '/sync/push') {
          const lotes = JSON.parse(corpo || '{}').lotes ?? [];
          for (const l of lotes) if (l.tabela === 'sync_exclusao') for (const x of l.linhas ?? []) exclusoesEnviadas.push(String(x.id));
          return json(201, await svc.push(ctx as any, lotes, { seq: h('x-sync-seq'), ts: h('x-sync-ts'), sig: h('x-sync-sig') }));
        }
        if (req.method === 'POST' && caminho === '/sync/conferir-envio') return json(200, await svc.conferirEnvio(T, JSON.parse(corpo || '{}')));
        if (caminho === '/sync/pull') return json(200, { tabelas: {}, cursores: {} });
        if (caminho.startsWith('/edge/')) return json(200, caminho.startsWith('/edge/comandos') ? [] : {});
        return json(200, {});
      } catch (e: any) {
        const status = typeof e?.getStatus === 'function' ? e.getStatus() : 500;
        if (status >= 500) errosDaNuvem.push(String(e?.stack ?? e));
        return json(status, typeof e?.getResponse === 'function' ? e.getResponse() : { message: String(e?.message ?? e) });
      }
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
    cloud = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`;
  });

  afterAll(async () => {
    if (srv?.listening) await new Promise((ok) => srv.close(ok));
    try {
      await qn(`delete from categoria_produto where tenant_id = $1`, [T]);
      await qn(`delete from sync_exclusao where tenant_id = $1`, [T]);
      await qn(`delete from sync_push_lock where equipamento_id = $1`, [SERVIDOR]).catch(() => undefined);
      await qn(`delete from equipamento where tenant_id = $1`, [T]);
      await qn(`delete from empresa where id = $1`, [T]);
    } finally {
      await nuvem.end();
      await loja.end();
    }
  });

  // O envio não é o assunto: todas as tabelas com o cursor no fim; o caso posiciona o das exclusões.
  beforeEach(async () => {
    exclusoesEnviadas.length = 0;
    await ql(`delete from sync_state where chave like 'push\\_%' or chave in ('sync_falhando_desde', 'relogio_desvio_s', 'reconciliacao')`);
    const tabelas = (await ql(`select distinct table_name from information_schema.columns
                                where table_schema = current_schema() and column_name = 'tenant_id'`)).map((t: any) => t.table_name);
    for (const t of tabelas) {
      await ql(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}`, FUTURO]);
      await ql(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}__id`, 'ffffffff-ffff-ffff-ffff-ffffffffffff']);
    }
  });

  /** Uma categoria nos dois lados, criada há `diasAtras` dias. */
  const categoria = async (nome: string, diasAtras: number) => {
    const id = randomUUID();
    for (const q1 of [qn, ql]) {
      await q1(
        `insert into categoria_produto (id, tenant_id, nome, created_at, updated_at)
         values ($1, $2, $3, now() - make_interval(days => $4), now() - make_interval(days => $4))`,
        [id, T, nome, diasAtras],
      );
    }
    return id;
  };
  /** Apaga na LOJA (o gatilho grava a exclusão) e põe a exclusão no instante pedido: `dias` atrás, + `micro` microssegundos. */
  const apagarNaLoja = async (id: string, dias: number, micro: number) => {
    await ql(`delete from categoria_produto where id = $1`, [id]);
    const [e] = await ql(
      `update sync_exclusao set created_at = date_trunc('second', now() - make_interval(days => $2)) + make_interval(secs => $3::float8 / 1e6)
        where registro_id = $1 returning id::text as id, created_at, created_at::text as texto`,
      [id, dias, micro],
    );
    // `cursor`: como o envio grava a posição dele (`<coluna>::text|<id>`, com o microssegundo).
    return { id: e.id as string, em: new Date(e.created_at).toISOString(), cursor: `${e.texto}|${e.id}` };
  };
  /** A exclusão que CHEGOU à nuvem: registrada lá e a linha apagada lá (pelo sync — sem eco). */
  const chegouANuvem = async (ex: { id: string; em: string }, registro: string) => {
    const c = await nuvem.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('regem.sync', 'on', true)`);
      await c.query(`insert into sync_exclusao (id, tenant_id, tabela, registro_id, created_at) values ($1, $2, 'categoria_produto', $3, $4)`, [ex.id, T, registro, ex.em]);
      await c.query(`delete from categoria_produto where id = $1 and tenant_id = $2`, [registro, T]);
      await c.query('commit');
    } catch (e) {
      await c.query('rollback');
      throw e;
    } finally {
      c.release();
    }
  };
  const naNuvem = async (id: string) => (await qn(`select 1 from categoria_produto where id = $1 and tenant_id = $2`, [id, T])).length === 1;
  const exclusoesNaNuvem = async (id: string) => (await qn(`select count(*)::int as n from sync_exclusao where id = $1`, [id]))[0].n as number;
  const descarregar = (url: string = cloud) => rodarDaemon('--descarregar', url, { SYNC_TOKEN: TOKEN });

  it.each([24, 26, 27])('aos %i dias: a exclusão que o cursor pulou chega à nuvem; a que já chegou não volta', async (dias) => {
    await ql(`delete from sync_exclusao`); // só as deste caso (a tabela não tem o gatilho de exclusão)
    const a = await categoria(`A ${dias}d`, dias + 1);
    const b = await categoria(`B ${dias}d`, dias + 1);
    const exA = await apagarNaLoja(a, dias, 4688); // a mais VELHA (confirmou depois)
    const exB = await apagarNaLoja(b, dias, 71688); // a mais nova: subiu primeiro
    await chegouANuvem(exB, b);
    // O cursor do envio parou na mais nova (gravado pelo próprio envio): a mais velha ficou atrás dele.
    await ql(`update sync_state set valor = $1 where chave = 'push_sync_exclusao'`, [exB.cursor]);
    expect(await naNuvem(a)).toBe(true);
    const d = await descarregar();
    expect(errosDaNuvem).toEqual([]);
    expect(d.saida).not.toMatch(/descarregar FALHOU/);
    expect(d.codigo).toBe(0);
    expect(await naNuvem(a)).toBe(false); // antes (26 e 27 dias): a linha continuava na nuvem e a descarga saía 0
    expect(await exclusoesNaNuvem(exA.id)).toBe(1);
    expect(exclusoesEnviadas).toEqual([exA.id]); // a que já estava lá não foi reenviada (nunca aplicada duas vezes)
    expect(await exclusoesNaNuvem(exB.id)).toBe(1);
  });

  it('na virada dos 30 dias: a que chegou e saiu pela retenção não volta; a que nunca chegou volta; a linha recriada depois fica', async () => {
    await ql(`delete from sync_exclusao`);
    // (1) chegou e foi aplicada; a nuvem já tirou o registro pela retenção (a linha não existe lá)
    const c = await categoria('C 31d', 32);
    const exC = await apagarNaLoja(c, 31, 1000);
    await chegouANuvem(exC, c);
    await qn(`delete from sync_exclusao where id = $1`, [exC.id]);
    // (2) nunca chegou (a linha continua lá)
    const d = await categoria('D 31d', 32);
    const exD = await apagarNaLoja(d, 31, 2000);
    // (3) chegou, saiu pela retenção, e a mesma linha foi RECRIADA lá depois (criada agora)
    const e = await categoria('E 31d', 32);
    const exE = await apagarNaLoja(e, 31, 3000);
    await chegouANuvem(exE, e);
    await qn(`delete from sync_exclusao where id = $1`, [exE.id]);
    await qn(`insert into categoria_produto (id, tenant_id, nome, created_at, updated_at) values ($1, $2, 'E recriada', now(), now())`, [e, T]);
    // (4) 29 dias, chegou (a nuvem ainda tem o registro)
    const f = await categoria('F 29d', 30);
    const exF = await apagarNaLoja(f, 29, 4000);
    await chegouANuvem(exF, f);
    const r = await descarregar();
    expect(errosDaNuvem).toEqual([]);
    expect(r.codigo).toBe(0);
    expect(await naNuvem(d)).toBe(false); // antes: a de 31 dias que nunca chegou ficava de fora — a linha continuava lá
    expect(exclusoesEnviadas).toEqual([exD.id]); // nem a (1), nem a (3), nem a (4)
    expect(await naNuvem(e)).toBe(true); // a recriação posterior não é apagada pela exclusão velha
    expect(await exclusoesNaNuvem(exC.id)).toBe(0);
    expect(await exclusoesNaNuvem(exF.id)).toBe(1);
  });

  it('a nuvem antiga (sem o "porAlvo"): a exclusão de mais de 25 dias que ela diz faltar não se prova — a descarga sai 1', async () => {
    await ql(`delete from sync_exclusao`); // só a deste caso (a tabela não tem o gatilho de exclusão)
    const g = await categoria('G 26d', 27);
    const exG = await apagarNaLoja(g, 26, 5000);
    // Uma nuvem que só sabe conferir pelo id (a da rodada 3): descarta os campos novos.
    const velha = createServer(async (req, res) => {
      const caminho = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/api\/v1/, '');
      let corpo = '';
      for await (const ch of req) corpo += ch;
      res.writeHead(caminho === '/sync/push' ? 201 : 200, { 'content-type': 'application/json; charset=utf-8' });
      if (caminho === '/sync/conferir-envio') {
        const pelaRodada3 = JSON.parse(corpo || '{}');
        delete pelaRodada3.alvoTabelas;
        delete pelaRodada3.alvoIds;
        return res.end(JSON.stringify(await svc.conferirEnvio(T, pelaRodada3)));
      }
      if (caminho === '/sync/push') return res.end(JSON.stringify({ serverTime: new Date().toISOString(), resultado: {} }));
      if (caminho.startsWith('/edge/comandos')) return res.end('[]');
      return res.end('{}');
    });
    await new Promise<void>((ok) => velha.listen(0, '127.0.0.1', () => ok()));
    try {
      const r = await descarregar(`http://127.0.0.1:${(velha.address() as AddressInfo).port}/api/v1`);
      expect(r.codigo).toBe(1);
      expect(r.saida).toMatch(/a nuvem ainda não confere as exclusões pela linha alvo/);
      expect(await naNuvem(g)).toBe(true); // nada liberado nem reenviado às cegas
      expect(await exclusoesNaNuvem(exG.id)).toBe(0);
    } finally {
      velha.close();
      await ql(`delete from sync_exclusao where id = $1`, [exG.id]); // não fica para os outros casos
    }
  });
});

// ── EDGE-R5-01: a exclusão bloqueada por um vínculo fica na fila até o vínculo sumir ─────────────────────────────────────────
// O cenário do auditor: a nuvem exclui um cliente que um pedido DAQUI ainda referencia (23503). O mesmo ID nos ciclos 50, 51 e
// 52 (os ciclos 2 a 49 só somam a tentativa: a fila é posta em 49). Controle: o vínculo liberado no 4º ciclo conclui a exclusão.
descrever('EDGE-R5-01: a exclusão bloqueada por um vínculo fica na fila até o vínculo sumir', () => {
  const pool = new Pool({ connectionString: URL_LOJA });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  let empresa = '';
  const batidas: any[] = [];
  let pagina: any = null; // a página que a próxima leitura entrega (depois, vazia)
  let srv: Server;
  let cloud = '';

  beforeAll(async () => {
    empresa = (await q(`insert into empresa (nome) values ('Teste EDGE-R5-01') returning id`))[0].id;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    await q(`delete from sync_state where chave in ('reconciliacao', 'pull_cursores')`);
    await q(`insert into sync_state (chave, valor) values ('reconciliacao_pos_1_29_v1', 'feito') on conflict (chave) do update set valor = excluded.valor`);
    const tabelas = (await q(`select distinct table_name from information_schema.columns
                               where table_schema = current_schema() and column_name = 'tenant_id'`)).map((t: any) => t.table_name);
    for (const t of tabelas) {
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}`, FUTURO]);
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}__id`, 'ffffffff-ffff-ffff-ffff-ffffffffffff']);
    }
    srv = createServer((req, res) => {
      let b = '';
      req.on('data', (c) => (b += c));
      req.on('end', () => {
        const caminho = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/api\/v1/, '');
        const json = (status: number, corpo: any) => {
          res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(corpo));
        };
        if (caminho === '/sync/pull') {
          const p = pagina ?? { tabelas: {}, cursores: {} };
          pagina = null;
          return json(200, p);
        }
        if (caminho === '/sync/push') return json(201, { serverTime: new Date().toISOString(), resultado: {} });
        if (caminho === '/edge/heartbeat') {
          try {
            batidas.push(JSON.parse(b || '{}'));
          } catch { /* corpo torto não é o assunto */ }
          return json(200, { ok: true });
        }
        if (caminho.startsWith('/edge/comandos')) return json(200, []);
        return json(200, {});
      });
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
    cloud = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`;
  });

  afterAll(async () => {
    if (srv?.listening) await new Promise((ok) => srv.close(ok));
    await pool.end();
  });

  /** Um cliente daqui com um pedido daqui que o referencia (o vínculo). */
  const clienteComPedido = async () => {
    const [{ id: cliente }] = await q(`insert into cliente (tenant_id, nome) values ($1, 'Cliente R5-01') returning id`, [empresa]);
    const [{ id: pedido }] = await q(`insert into pedido_externo (tenant_id, cliente_id) values ($1, $2) returning id`, [empresa, cliente]);
    return { cliente: cliente as string, pedido: pedido as string };
  };
  const exclusaoDoCliente = (registro: string, em: string) => ({
    id: randomUUID(), tenant_id: empresa, tabela: 'cliente', registro_id: registro, created_at: em,
  });
  const naFila = async (id: string) =>
    (await q(`select tentativas from sync_fila where tipo = 'exclusao' and registro_id = $1`, [id])).map((x: any) => Number(x.tentativas));
  const existe = async (id: string) => (await q(`select 1 from cliente where id = $1`, [id])).length === 1;
  const ciclo = async () => {
    const r = await rodarDaemon('--um-ciclo', cloud);
    expect([r.codigo, r.saida.match(/exclusões não aplicadas.*/)?.[0] ?? null]).toEqual([0, null]);
    return r;
  };

  it('ciclos 50, 51 e 52 com o mesmo ID: a exclusão não sai da fila; liberado o vínculo, o registro sai — e o controle no 4º ciclo', async () => {
    const a = await clienteComPedido(); // o do auditor
    const c = await clienteComPedido(); // o controle
    pagina = {
      tabelas: { sync_exclusao: [exclusaoDoCliente(a.cliente, '2026-12-01T10:00:00.000Z'), exclusaoDoCliente(c.cliente, '2026-12-01T10:00:00.001Z')] },
      cursores: { sync_exclusao: `2026-12-01T10:00:00.001Z|r501-${a.cliente}` },
    };
    await ciclo(); // 1º ciclo: as duas bloqueadas pelo pedido daqui
    expect([await naFila(a.cliente), await naFila(c.cliente)]).toEqual([[1], [1]]);
    // os ciclos 2 a 49 do cliente do auditor (só somam a tentativa)
    await q(`update sync_fila set tentativas = 49 where tipo = 'exclusao' and registro_id = $1`, [a.cliente]);

    const c50 = await ciclo(); // ciclo 50 (controle: 2º)
    expect([await naFila(a.cliente), await existe(a.cliente)]).toEqual([[50], true]);

    batidas.length = 0;
    const c51 = await ciclo(); // ciclo 51 (controle: 3º)
    // antes: [] — a exclusão era "descartada" no 51º ciclo e o registro ficava aqui
    expect([await naFila(a.cliente), await existe(a.cliente)]).toEqual([[51], true]);
    expect(c51.saida).not.toMatch(new RegExp(`exclusão cliente/${a.cliente} descartada`));
    expect(await naFila(c.cliente)).toEqual([3]);
    // o impedimento é sinalizado: no log (a cada 50 ciclos) e na batida do fim do ciclo, para a distribuição
    expect(c50.saida).toMatch(new RegExp(`exclusão cliente/${a.cliente} bloqueada há 50 ciclos por um vínculo`));
    expect(batidas.filter((x) => x.comSaude).map((x) => x.saude?.exclusoesBloqueadas)).toEqual([1]);

    // o vínculo some (o pedido daqui deixa de apontar o cliente) — os dois
    await q(`update pedido_externo set cliente_id = null where id = any($1::uuid[])`, [[a.pedido, c.pedido]]);
    await ciclo(); // ciclo 52 (controle: 4º)
    expect([await existe(a.cliente), await naFila(a.cliente)]).toEqual([false, []]); // antes: o registro ficava para sempre
    expect([await existe(c.cliente), await naFila(c.cliente)]).toEqual([false, []]);
  });
});

// ── EDGE-R5-05: o reparo da descarga reenvia um insumo novo com 5.001 entradas ──────────────────────────────────────────────
// A conferência por id acha um insumo que o cursor do envio já tinha passado e que não está na nuvem; o reparo reenvia o cadastro
// com as entradas dele. A nuvem é o SyncService de verdade, atrás do MESMO ValidationPipe da API (`SyncPushDto`: no máximo 5.000
// linhas por lote, 50 lotes por requisição). As duas direções do limite: 5.000 (já passava) e 5.001 (o cadastro virava 'recusada').
descrever('EDGE-R5-05: o reparo da descarga usa o agrupamento do envio normal (5.000 e 5.001 entradas)', () => {
  const nuvem = new Pool({ connectionString: URL_PG });
  const loja = new Pool({ connectionString: URL_LOJA });
  const svc = new SyncService(drizzle(nuvem, { schema }) as any);
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const qn = (s: string, p: any[] = []) => nuvem.query(s, p).then((r) => r.rows);
  const ql = (s: string, p: any[] = []) => loja.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const SERVIDOR = randomUUID();
  const UNIDADE = randomUUID();
  const TOKEN = `tok-e5a-${randomUUID()}`;
  const ctx = { tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: TOKEN };
  const requisicoes: { tabela: string; n: number }[][] = []; // cada envio aceito: os lotes com o tamanho
  const recusas: string[] = [];
  const errosDaNuvem: string[] = [];
  let srv: Server;
  let cloud = '';

  beforeAll(async () => {
    await ql(`truncate empresa, sync_exclusao, sync_fila cascade`);
    await ql(`create table if not exists sync_state (chave text primary key, valor text)`);
    await ql(`delete from sync_state`);
    await ql(`insert into sync_state (chave, valor) values ('reconciliacao_pos_1_29_v1', 'feito')`);
    for (const q1 of [qn, ql]) {
      await q1(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R5-05')`, [T]);
      await q1(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja')`, [UNIDADE, T]);
    }
    await qn(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1, $2, 'servidor_local', 'Servidor', $3)`, [SERVIDOR, T, TOKEN]);
    srv = createServer(async (req, res) => {
      const caminho = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/api\/v1/, '');
      let corpo = '';
      for await (const c of req) corpo += c;
      const json = (status: number, o: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(o ?? {}));
      };
      const h = (n: string) => (req.headers[n] as string | undefined) ?? undefined;
      try {
        if (caminho.startsWith('/sync/') && h('x-sync-token') !== TOKEN) return json(401, { message: 'Token de sync inválido.' });
        if (req.method === 'POST' && caminho === '/sync/push') {
          let dto: SyncPushDto;
          try {
            dto = await pipe.transform(JSON.parse(corpo || '{}'), { type: 'body', metatype: SyncPushDto });
          } catch (e) {
            if (e instanceof BadRequestException) {
              recusas.push(JSON.stringify(e.getResponse()));
              return json(400, e.getResponse());
            }
            throw e;
          }
          requisicoes.push(dto.lotes.map((l) => ({ tabela: l.tabela, n: l.linhas.length })));
          return json(201, await svc.push(ctx as any, dto.lotes as any, { seq: h('x-sync-seq'), ts: h('x-sync-ts'), sig: h('x-sync-sig') }));
        }
        if (req.method === 'POST' && caminho === '/sync/conferir-envio') return json(200, await svc.conferirEnvio(T, JSON.parse(corpo || '{}')));
        if (caminho === '/sync/pull') return json(200, { tabelas: {}, cursores: {} });
        if (caminho.startsWith('/edge/')) return json(200, caminho.startsWith('/edge/comandos') ? [] : {});
        return json(200, {});
      } catch (e: any) {
        const status = typeof e?.getStatus === 'function' ? e.getStatus() : 500;
        if (status >= 500) errosDaNuvem.push(String(e?.stack ?? e));
        return json(status, typeof e?.getResponse === 'function' ? e.getResponse() : { message: String(e?.message ?? e) });
      }
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
    cloud = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`;
  });

  afterAll(async () => {
    if (srv?.listening) await new Promise((ok) => srv.close(ok));
    try {
      for (const t of ['movimento_lote', 'lote', 'movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'sync_exclusao', 'equipamento', 'unidade'])
        await qn(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
      await qn(`delete from sync_push_lock where equipamento_id = $1`, [SERVIDOR]).catch(() => undefined);
      await qn(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    } finally {
      await nuvem.end();
      await loja.end();
    }
  });

  // O envio normal não é o assunto: todas as tabelas com o cursor no fim (o insumo ficou ATRÁS do cursor e não está na nuvem).
  beforeEach(async () => {
    requisicoes.length = 0;
    recusas.length = 0;
    await ql(`delete from sync_state where chave like 'push\\_%' or chave in ('sync_falhando_desde', 'relogio_desvio_s', 'reconciliacao')`);
    const tabelas = (await ql(`select distinct table_name from information_schema.columns
                                where table_schema = current_schema() and column_name = 'tenant_id'`)).map((t: any) => t.table_name);
    for (const t of tabelas) {
      await ql(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}`, FUTURO]);
      await ql(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}__id`, 'ffffffff-ffff-ffff-ffff-ffffffffffff']);
    }
  });

  /** Um insumo nascido na loja (criado há 1 dia) com `n` entradas daqui. */
  const insumoComEntradas = async (n: number) => {
    const [{ id }] = await ql(
      `insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio, created_at, updated_at)
       values ($1, $2, 'un', 15, now() - interval '1 day', now() - interval '1 day') returning id`,
      [T, `Insumo ${n} ${randomUUID().slice(0, 6)}`],
    );
    await ql(
      `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, data)
       select $1, $2, $3, 'entrada', 1, 20, 'compra', current_date from generate_series(1, $4::int)`,
      [T, UNIDADE, id, n],
    );
    return id as string;
  };
  const naNuvem = async (item: string) => ({
    cadastro: (await qn(`select count(*)::int as n from item_estoque where id = $1 and tenant_id = $2`, [item, T]))[0].n,
    entradas: (await qn(`select count(*)::int as n from movimento_estoque where item_id = $1 and tenant_id = $2`, [item, T]))[0].n,
  });
  const recusadasNaLoja = async () => (await ql(`select tabela, registro_id::text as id from sync_fila where tipo = 'recusada'`));

  it.each([5000, 5001])('%i entradas: o cadastro e as entradas chegam juntos, em lotes de até 1.000; nada é recusado', async (n) => {
    const item = await insumoComEntradas(n);
    const d = await rodarDaemon('--descarregar', cloud, { SYNC_TOKEN: TOKEN });
    expect(errosDaNuvem).toEqual([]);
    expect(recusas).toEqual([]); // antes (5.001): "each value in linhas must contain no more than 5000 elements" — duas vezes
    expect(await recusadasNaLoja()).toEqual([]); // antes: o cadastro válido virava 'recusada' e travava a descarga
    expect(d.saida).not.toMatch(/conferência dead-letter/);
    expect(d.codigo).toBe(0);
    expect(await naNuvem(item)).toEqual({ cadastro: 1, entradas: n });
    // a requisição do reparo: o cadastro e as entradas dele na MESMA requisição, cada lote dentro do limite da API
    const doReparo = requisicoes.find((r) => r.some((l) => l.tabela === 'item_estoque'))!;
    expect(doReparo[0]).toEqual({ tabela: 'item_estoque', n: 1 });
    expect(doReparo.slice(1).every((l) => l.tabela === 'movimento_estoque' && l.n <= 1000)).toBe(true);
    expect(doReparo.slice(1).reduce((s, l) => s + l.n, 0)).toBe(n);
  });
});

// ── EDGE-R1-54 (auditoria do Edge, Rodada 1 do prompt único, 04/12/2026): o pedido que chega ANTES do cliente ────────────────
// O pedido P vem na 1ª página do recebimento com o cliente C, que só vem na página seguinte. P entrava com o cliente nulo (o
// recebimento não trava no pedido) e nada guardava o vínculo: depois da 2ª página C existia, P seguia sem cliente e a fila estava
// vazia. Agora o vínculo fica na `sync_fila` ('vinculo') junto com o pedido, e o recebimento completa só a referência quando C
// chega — sem mexer no que a loja já fez no pedido. No daemon de verdade, no banco da loja deste arquivo.
descrever('EDGE-R1-54: o pedido que chega antes do cliente ganha o cliente quando ele chega', () => {
  const pool = new Pool({ connectionString: URL_LOJA });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  let empresa = '';
  let paginas: any[] = []; // cada leitura do pull entrega a próxima (depois, nada)
  let lista: any = { pedidos: [] }; // a conferência rápida: o que a nuvem diz que a loja precisa ter
  let porId: any = { tabelas: {} }; // a conferência rápida: o que a nuvem manda pelo id
  let srv: Server;
  let cloud = '';

  beforeAll(async () => {
    empresa = (await q(`insert into empresa (nome) values ('Teste EDGE-R1-54') returning id`))[0].id;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    await q(`delete from sync_state where chave in ('reconciliacao', 'pull_cursores', 'relogio_desvio_s')`);
    await q(`insert into sync_state (chave, valor) values ('reconciliacao_pos_1_29_v1', 'feito') on conflict (chave) do update set valor = excluded.valor`);
    // O envio não é o assunto: todas as tabelas com o cursor no fim (nada sobe).
    const tabelas = (await q(`select distinct table_name from information_schema.columns
                               where table_schema = current_schema() and column_name = 'tenant_id'`)).map((t: any) => t.table_name);
    for (const t of tabelas) {
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}`, FUTURO]);
      await q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}__id`, 'ffffffff-ffff-ffff-ffff-ffffffffffff']);
    }
    srv = createServer((req, res) => {
      let b = '';
      req.on('data', (c) => (b += c));
      req.on('end', () => {
        const caminho = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/api\/v1/, '');
        const json = (status: number, corpo: any) => {
          res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(corpo));
        };
        if (caminho === '/sync/pull') return json(200, paginas.length ? paginas.shift() : { tabelas: {}, cursores: {} });
        if (caminho === '/sync/pedidos-pendentes' && req.method === 'GET') return json(200, lista);
        if (caminho === '/sync/pedidos-pendentes' && req.method === 'POST') return json(201, porId);
        if (caminho === '/sync/push') return json(201, { serverTime: new Date().toISOString(), resultado: {} });
        if (caminho.startsWith('/edge/comandos')) return json(200, []);
        return json(200, {});
      });
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
    cloud = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`;
  });

  afterAll(async () => {
    if (srv?.listening) await new Promise((ok) => srv.close(ok));
    await pool.end();
  });

  // Um telefone por cliente: `cliente` tem `unique (tenant_id, telefone)` (mig 071) — o mesmo número na mesma empresa não entra.
  const telDo = (id: string) => `11${String(parseInt(id.slice(0, 8), 16) % 1_000_000_000).padStart(9, '0')}`;
  const pedidoDaNuvem = (id: string, cliente: string | null, em: string) => ({
    id, tenant_id: empresa, canal: 'ifood', tipo: 'entrega', status: 'novo', total: '30.00', itens: [], cliente_id: cliente,
    cliente_nome: 'Maria da Silva', cliente_telefone: telDo(cliente ?? id), criado_em: em, updated_at: em,
  });
  const clienteDaNuvem = (id: string, em: string) => ({
    id, tenant_id: empresa, nome: 'Maria da Silva', telefone: telDo(id), criado_em: em, atualizado_em: em,
  });
  const noPedido = async (id: string) =>
    (await q(`select cliente_id, cliente_nome, cliente_telefone, status, observacao, updated_at::text as v from pedido_externo where id = $1`, [id]))[0];
  const vinculos = async (id: string) =>
    (await q(`select conteudo->>'cliente_id' as cliente from sync_fila where tipo = 'vinculo' and registro_id = $1`, [id])).map((x: any) => x.cliente);
  const ciclo = async () => {
    const r = await rodarDaemon('--um-ciclo', cloud);
    expect([r.codigo, r.saida.match(/vínculos pendentes não completados.*/)?.[0] ?? null]).toEqual([0, null]);
    return r;
  };

  it('P na 1ª página e C na 2ª: P entra sem C com o vínculo guardado; com C aqui, P ganha C — e o que a loja fez em P fica', async () => {
    const P = randomUUID();
    const C = randomUUID();
    paginas = [
      { tabelas: { pedido_externo: [pedidoDaNuvem(P, C, '2026-12-04T20:00:00.000Z')] }, cursores: { pedido_externo: `2026-12-04T20:00:00.000Z|${P}` } },
      { tabelas: { cliente: [clienteDaNuvem(C, '2026-12-04T20:00:01.000Z')] }, cursores: { cliente: `2026-12-04T20:00:01.000Z|${C}` } },
    ];
    await ciclo();
    expect(await noPedido(P)).toMatchObject({ cliente_id: null, cliente_nome: 'Maria da Silva', cliente_telefone: telDo(C) });
    expect(await vinculos(P)).toEqual([C]); // antes: [] — nada guardava o vínculo
    // A loja mexe no pedido antes de o cliente chegar (aceite, observação): isso tem de ficar.
    await q(`update pedido_externo set status = 'aceito', observacao = 'sem cebola' where id = $1`, [P]);
    const antes = await noPedido(P);
    await ciclo();
    expect(paginas).toHaveLength(0); // as duas páginas foram entregues
    expect(await q(`select 1 from cliente where id = $1`, [C])).toHaveLength(1);
    const depois = await noPedido(P);
    expect(depois.cliente_id).toBe(C); // antes: null para sempre
    // Só a referência: a situação, a observação e a versão (o carimbo) são as que a loja deixou.
    expect({ status: depois.status, observacao: depois.observacao, v: depois.v }).toEqual({ status: 'aceito', observacao: 'sem cebola', v: antes.v });
    expect(await vinculos(P)).toEqual([]); // desfecho: sai da fila
  });

  it('sem o cliente, o vínculo espera ciclo após ciclo (sem teto); a nuvem mandando o pedido sem cliente desfaz o vínculo', async () => {
    const P = randomUUID();
    const C = randomUUID();
    paginas = [{ tabelas: { pedido_externo: [pedidoDaNuvem(P, C, '2026-12-04T21:00:00.000Z')] }, cursores: { pedido_externo: `2026-12-04T21:00:00.000Z|${P}` } }];
    await ciclo();
    await ciclo();
    await ciclo();
    expect(await vinculos(P)).toEqual([C]);
    // O cliente foi esquecido na nuvem (ela desvincula antes de apagar): a versão nova do pedido vem sem cliente.
    paginas = [{ tabelas: { pedido_externo: [pedidoDaNuvem(P, null, '2026-12-04T21:05:00.000Z')] }, cursores: { pedido_externo: `2026-12-04T21:05:00.000Z|${P}` } }];
    await ciclo();
    expect(await vinculos(P)).toEqual([]);
    expect((await noPedido(P)).cliente_id).toBeNull();
  });

  it('a conferência rápida também: o pedido que veio pelo id sem o cliente ganha o cliente no recebimento seguinte', async () => {
    const P = randomUUID();
    const C = randomUUID();
    const j = pedidoDaNuvem(P, C, '2026-12-04T22:00:00.000Z');
    lista = { pedidos: [{ id: P, v: j.updated_at }] };
    porId = { tabelas: { pedido_externo: [j], cliente: [], pedido_externo_pagamento: [] } };
    const r = await rodarDaemon('--conferir-pedidos', cloud);
    expect(r.codigo).toBe(0);
    expect((await noPedido(P)).cliente_id).toBeNull();
    expect(await vinculos(P)).toEqual([C]); // antes: []
    lista = { pedidos: [] };
    paginas = [{ tabelas: { cliente: [clienteDaNuvem(C, '2026-12-04T22:00:05.000Z')] }, cursores: { cliente: `2026-12-04T22:00:05.000Z|${C}` } }];
    await ciclo();
    expect(paginas).toHaveLength(0);
    expect(await q(`select 1 from cliente where id = $1`, [C])).toHaveLength(1);
    expect((await noPedido(P)).cliente_id).toBe(C);
    expect(await vinculos(P)).toEqual([]);
  });
});

// ── EDGE-R1-77 e EDGE-R1-78 (auditoria do Edge, Rodada 1 do prompt único, 04/12/2026): o ENVIO IMEDIATO ───────────────────────
// A loja é o banco próprio deste arquivo (o `EdgeFlashSyncService` de verdade lendo dele); a nuvem é o `SyncService` de verdade
// sobre o banco do teste, atrás de um servidor HTTP, com `SYNC_REQUIRE_SIG` ligado SÓ nele (o verificador do destino).
//  • EDGE-R1-77: o envio imediato mandava as linhas do Drizzle (`produtoId`, `unidadeId`, `updatedAt`): a pausa por loja chegava
//    sem produto, sem loja e sem a versão — o Postgres recusava (`produto_id` nulo); do produto não passava a pausa.
//  • EDGE-R1-78: ia sem assinatura — com a exigência ligada, as três chamadas imediatas levavam 401.
descrever('EDGE-R1-77/78: o envio imediato chega à nuvem com os campos do envio periódico e assinado', () => {
  const nuvem = new Pool({ connectionString: URL_PG });
  const loja = new Pool({ connectionString: URL_LOJA });
  const svc = new SyncService(drizzle(nuvem, { schema }) as any);
  const qn = (s: string, p: any[] = []) => nuvem.query(s, p).then((r) => r.rows);
  const ql = (s: string, p: any[] = []) => loja.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const U = randomUUID();
  const SERVIDOR = randomUUID();
  const TOKEN = `tok-r177-${randomUUID()}`;
  const PRODUTO = randomUUID();
  const PEDIDO = randomUUID();
  const PAUSA = randomUUID();
  const ctx = { tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: TOKEN };
  let exigirAssinatura = false;
  let aoReceber: ((r: any) => void) | null = null;
  const errosDaNuvem: string[] = [];
  let srv: Server;
  let flash: EdgeFlashSyncService;

  /** Espera o próximo envio imediato chegar à nuvem e ser tratado por ela (ou null, se não chegar). */
  const proximoEnvio = (ms = 20_000) =>
    new Promise<{ status: number; corpo: any; seq?: string; sig?: string } | null>((ok) => {
      const t = setTimeout(() => {
        aoReceber = null;
        ok(null);
      }, ms);
      aoReceber = (r) => {
        clearTimeout(t);
        aoReceber = null;
        ok(r);
      };
    });
  const comExigencia = async <R>(fn: () => Promise<R>): Promise<R> => {
    const antes = process.env.SYNC_REQUIRE_SIG;
    process.env.SYNC_REQUIRE_SIG = exigirAssinatura ? 'true' : 'false';
    try {
      return await fn();
    } finally {
      if (antes === undefined) delete process.env.SYNC_REQUIRE_SIG;
      else process.env.SYNC_REQUIRE_SIG = antes;
    }
  };
  const statusDe = async (p: Promise<unknown>) => p.then(() => 201, (e: any) => (typeof e?.getStatus === 'function' ? e.getStatus() : 500));

  beforeAll(async () => {
    await ql(`create table if not exists sync_state (chave text primary key, valor text)`);
    await ql(`delete from sync_state where chave in ('reconciliacao', 'relogio_desvio_s')`);
    for (const q of [ql, qn]) {
      await q(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R1-77')`, [T]);
      await q(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja do envio imediato')`, [U, T]);
      await q(`insert into produto (id, tenant_id, nome) values ($1, $2, 'X-Burger')`, [PRODUTO, T]);
      await q(`insert into pedido_externo (id, tenant_id, canal, status, total) values ($1, $2, 'ifood', 'aceito', 30)`, [PEDIDO, T]);
    }
    await qn(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1, $2, 'servidor_local', 'Servidor', $3)`, [SERVIDOR, T, TOKEN]);
    srv = createServer(async (req, res) => {
      const caminho = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/api\/v1/, '');
      let corpo = '';
      for await (const c of req) corpo += c;
      const h = (n: string) => (req.headers[n] as string | undefined) ?? undefined;
      let status = 200;
      let resposta: any = {};
      if (h('x-sync-token') !== TOKEN) status = 401;
      else if (req.method === 'POST' && caminho === '/sync/push') {
        try {
          resposta = await comExigencia(() => svc.push(ctx as any, JSON.parse(corpo || '{}').lotes ?? [], { seq: h('x-sync-seq'), ts: h('x-sync-ts'), sig: h('x-sync-sig') }));
          status = 201;
        } catch (e: any) {
          status = typeof e?.getStatus === 'function' ? e.getStatus() : 500;
          resposta = typeof e?.getResponse === 'function' ? e.getResponse() : { message: String(e?.message ?? e) };
          if (status >= 500) errosDaNuvem.push(String(e?.stack ?? e));
        }
      }
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(resposta ?? {}));
      aoReceber?.({ status, corpo: resposta, seq: h('x-sync-seq'), sig: h('x-sync-sig') });
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
    // O serviço de verdade, como no servidor da loja (EDGE_MODE + CLOUD_API + SYNC_TOKEN lidos ao nascer).
    const envAntes = { EDGE_MODE: process.env.EDGE_MODE, CLOUD_API: process.env.CLOUD_API, SYNC_TOKEN: process.env.SYNC_TOKEN };
    process.env.EDGE_MODE = 'true';
    process.env.CLOUD_API = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`;
    process.env.SYNC_TOKEN = TOKEN;
    try {
      flash = new EdgeFlashSyncService(drizzle(loja, { schema }) as any);
    } finally {
      for (const [k, v] of Object.entries(envAntes)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    expect(flash.ligado).toBe(true);
  });

  afterAll(async () => {
    if (srv?.listening) await new Promise((ok) => srv.close(ok));
    try {
      await qn(`delete from produto_pausa_estoque where tenant_id = $1`, [T]);
      await qn(`delete from pedido_externo where tenant_id = $1`, [T]);
      await qn(`delete from cliente where tenant_id = $1`, [T]).catch(() => undefined);
      await qn(`delete from produto where tenant_id = $1`, [T]);
      await qn(`delete from unidade where tenant_id = $1`, [T]);
      await qn(`delete from sync_push_lock where equipamento_id = $1`, [SERVIDOR]).catch(() => undefined);
      await qn(`delete from equipamento where tenant_id = $1`, [T]);
      await qn(`delete from sync_exclusao where tenant_id = $1`, [T]).catch(() => undefined);
      await qn(`delete from sync_marcador where tenant_id = $1`, [T]).catch(() => undefined);
      await qn(`delete from integracao_mudanca where tenant_id = $1`, [T]).catch(() => undefined);
      await qn(`delete from empresa where id = $1`, [T]);
    } finally {
      await nuvem.end();
      await loja.end();
    }
  });

  // A versão viaja em JSON (milissegundos), como no envio periódico do daemon: compara-se até o milissegundo.
  const DA_PAUSA = `produto_id, unidade_id, pausado, motivo, date_trunc('milliseconds', updated_at)::text as v`;
  const pausaNaNuvem = async () => (await qn(`select ${DA_PAUSA} from produto_pausa_estoque where id = $1`, [PAUSA]))[0] ?? null;
  const pausaNaLoja = async () => (await ql(`select ${DA_PAUSA} from produto_pausa_estoque where id = $1`, [PAUSA]))[0] ?? null;

  it('EDGE-R1-77: criar e alterar a pausa por loja pelo envio imediato — na nuvem, a mesma linha da loja (produto, loja, pausa, versão)', async () => {
    exigirAssinatura = false; // só os campos: a assinatura é o caso de baixo
    await ql(
      `insert into produto_pausa_estoque (id, tenant_id, produto_id, unidade_id, pausado, motivo) values ($1, $2, $3, $4, true, 'estoque')`,
      [PAUSA, T, PRODUTO, U],
    );
    let chegou = proximoEnvio();
    await flash.flashPausas([PAUSA]);
    let r = await chegou;
    expect(errosDaNuvem).toEqual([]); // antes: null value in column "produto_id" violates not-null constraint
    expect(r?.status).toBe(201);
    expect(await pausaNaNuvem()).toEqual(await pausaNaLoja()); // antes: nenhuma linha na nuvem
    expect((await pausaNaNuvem()).pausado).toBe(true);
    // Alterar: a loja reabastece (a pausa sai). O gatilho da loja carimba a versão nova; a nuvem fica igual à loja.
    await ql(`update produto_pausa_estoque set pausado = false, motivo = null where id = $1`, [PAUSA]);
    chegou = proximoEnvio();
    await flash.flashPausas([PAUSA]);
    r = await chegou;
    expect(r?.status).toBe(201);
    expect(await pausaNaNuvem()).toEqual(await pausaNaLoja());
    expect((await pausaNaNuvem()).pausado).toBe(false); // antes: a nuvem seguia pausada até o ciclo do daemon
  });

  it('EDGE-R1-78: com a nuvem exigindo assinatura, as três chamadas imediatas são aceitas e aplicadas — fora da trava e da sequência do ciclo', async () => {
    exigirAssinatura = true;
    // O ciclo do daemon empurrando agora (a trava dele): o envio imediato não espera nem a solta (ERR-278).
    await qn(`insert into sync_push_lock (equipamento_id, em) values ($1, now()) on conflict (equipamento_id) do update set em = now()`, [SERVIDOR]);
    await ql(`update produto set pausado_estoque = true where id = $1`, [PRODUTO]);
    let chegou = proximoEnvio();
    await flash.flashProdutos([PRODUTO]);
    let r = await chegou;
    expect(r?.status).toBe(201); // antes: 401 "Push sem assinatura."
    expect(r?.seq).toMatch(/^rapido-\d+$/);
    expect(r?.sig).toMatch(/^[0-9a-f]{64}$/);
    expect((await qn(`select pausado_estoque from produto where id = $1`, [PRODUTO]))[0].pausado_estoque).toBe(true); // a pausa do produto chega

    await ql(`update pedido_externo set status = 'pronto' where id = $1`, [PEDIDO]);
    chegou = proximoEnvio();
    await flash.flashPedidos([PEDIDO]);
    r = await chegou;
    expect(r?.status).toBe(201);
    expect((await qn(`select status from pedido_externo where id = $1`, [PEDIDO]))[0].status).toBe('pronto');

    await ql(`update produto_pausa_estoque set pausado = true, motivo = 'estoque' where id = $1`, [PAUSA]);
    chegou = proximoEnvio();
    await flash.flashPausas([PAUSA]);
    r = await chegou;
    expect(r?.status).toBe(201);
    expect(await pausaNaNuvem()).toEqual(await pausaNaLoja());

    expect(errosDaNuvem).toEqual([]);
    // A trava do ciclo continua lá, e a sequência numérica do daemon não andou nem regrediu.
    expect(await qn(`select 1 from sync_push_lock where equipamento_id = $1`, [SERVIDOR])).toHaveLength(1);
    expect((await qn(`select last_push_seq, last_push_ts from equipamento where id = $1`, [SERVIDOR]))[0]).toMatchObject({ last_push_ts: null });
    expect(Number((await qn(`select coalesce(last_push_seq, 0) as s from equipamento where id = $1`, [SERVIDOR]))[0].s)).toBe(0);
    // A política continua: sem assinatura, ou com a assinatura de outro conteúdo, 401.
    const lotes = [{ tabela: 'produto_pausa_estoque', linhas: [] }] as any;
    await comExigencia(async () => {
      expect(await statusDe(svc.push(ctx as any, lotes))).toBe(401);
      expect(await statusDe(svc.push(ctx as any, lotes, { seq: 'rapido-1', ts: new Date().toISOString(), sig: 'f'.repeat(64) }))).toBe(401);
    });
    await qn(`delete from sync_push_lock where equipamento_id = $1`, [SERVIDOR]);
  });

  it('as mesmas regras do envio periódico: sem as colunas em reconciliação, nada com o updated_at em reconciliação ou o relógio travado', async () => {
    exigirAssinatura = true;
    // Sem tipo de propósito: a prova no código antigo (que não tem o `enviarAgora`) compila e reprova aqui, não na compilação.
    const enviarAgora = (tabela: string, ids: string[], rotulo: string): Promise<string> => (flash as any).enviarAgora(tabela, ids, rotulo);
    const fila = (cols: string[]) => JSON.stringify({ produto_pausa_estoque: { cols, desde: '2026-12-04T00:00:00Z', rebobinado: false, pullOk: false } });
    await qn(`update produto_pausa_estoque set motivo = 'o da nuvem' where id = $1`, [PAUSA]);
    await ql(`update produto_pausa_estoque set pausado = false, motivo = 'o da loja' where id = $1`, [PAUSA]);
    await ql(`insert into sync_state (chave, valor) values ('reconciliacao', $1) on conflict (chave) do update set valor = excluded.valor`, [fila(['motivo'])]);
    expect(await enviarAgora('produto_pausa_estoque', [PAUSA], 'pausa')).toBe('enviado');
    expect(await pausaNaNuvem()).toMatchObject({ pausado: false, motivo: 'o da nuvem' }); // o motivo não subiu (em reconciliação)
    await ql(`update sync_state set valor = $1 where chave = 'reconciliacao'`, [fila(['updated_at'])]);
    expect(await enviarAgora('produto_pausa_estoque', [PAUSA], 'pausa')).toBe('esperou');
    await ql(`delete from sync_state where chave = 'reconciliacao'`);
    await ql(`insert into sync_state (chave, valor) values ('relogio_desvio_s', '1200') on conflict (chave) do update set valor = excluded.valor`);
    expect(await enviarAgora('produto_pausa_estoque', [PAUSA], 'pausa')).toBe('esperou');
    await ql(`delete from sync_state where chave = 'relogio_desvio_s'`);
    await ql(`update produto_pausa_estoque set pausado = true where id = $1`, [PAUSA]); // versão nova: sobe inteira
    expect(await enviarAgora('produto_pausa_estoque', [PAUSA], 'pausa')).toBe('enviado');
    expect(await pausaNaNuvem()).toEqual(await pausaNaLoja());
    expect(errosDaNuvem).toEqual([]);
  });

  // EDGE-R1-54, achado lateral (04/12/2026): enquanto o vínculo espera na loja (o cliente ainda não chegou), o pedido da loja
  // tem `cliente_id` nulo — e o aceite ou a situação que ela envia (o envio rápido e o ciclo) levavam esse nulo à nuvem: o
  // `valorDoPush` gravava o nulo e o pedido perdia LÁ o cliente que tinha. O nulo que sobe da loja não apaga o cliente daqui;
  // um cliente que a loja manda ainda troca (a loja não desvincula de propósito: o "esquecer" da LGPD é só da nuvem).
  it('EDGE-R1-54: o aceite e a situação do pedido com o vínculo esperando na loja não apagam o cliente que a nuvem tem', async () => {
    exigirAssinatura = true;
    const P2 = randomUUID();
    const C = randomUUID();
    const C2 = randomUUID();
    await qn(`insert into cliente (id, tenant_id, nome, telefone) values ($1, $2, 'Ana', '21987650001'), ($3, $2, 'Bia', '21987650002')`, [C, T, C2]);
    await qn(
      `insert into pedido_externo (id, tenant_id, canal, status, total, cliente_id, updated_at) values ($1, $2, 'ifood', 'novo', 30, $3, now() - interval '1 minute')`,
      [P2, T, C],
    );
    // A loja: o pedido entrou sem o cliente (ele não chegou) e o vínculo espera na fila — como o recebimento deixa.
    await ql(`insert into pedido_externo (id, tenant_id, canal, status, total) values ($1, $2, 'ifood', 'novo', 30)`, [P2, T]);
    await ql(`insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas) values ('vinculo', 'pedido_externo', $1, $2::jsonb, 0)`, [
      P2,
      JSON.stringify({ cliente_id: C, tenant_id: T }),
    ]);
    const naNuvem = async () => (await qn(`select status, cliente_id from pedido_externo where id = $1`, [P2]))[0];

    // 1) O aceite pelo envio rápido (o serviço de verdade, assinado).
    await ql(`update pedido_externo set status = 'aceito' where id = $1`, [P2]);
    const chegou = proximoEnvio();
    await flash.flashPedidos([P2]);
    const r = await chegou;
    expect(r?.status).toBe(201);
    expect(await naNuvem()).toEqual({ status: 'aceito', cliente_id: C }); // antes: cliente_id null

    // 2) A situação pelo ciclo do daemon (o lote inteiro da loja, com a trava do ciclo).
    await ql(`update pedido_externo set status = 'pronto' where id = $1`, [P2]);
    const linha = JSON.parse(JSON.stringify((await ql(`select * from pedido_externo where id = $1`, [P2]))[0]));
    expect(linha.cliente_id).toBeNull();
    const ciclo: any = await svc.push(ctx as any, [{ tabela: 'pedido_externo', linhas: [linha] }, { tabela: 'produto', linhas: [] }] as any);
    expect(ciclo.resultado.pedido_externo.aplicadas).toBe(1);
    expect(await naNuvem()).toEqual({ status: 'pronto', cliente_id: C }); // antes: cliente_id null

    // 3) Controle: o cliente que a loja MANDA ainda vale (só o nulo não apaga).
    await ql(`insert into cliente (id, tenant_id, nome, telefone) values ($1, $2, 'Bia', '21987650002')`, [C2, T]);
    await ql(`update pedido_externo set cliente_id = $2 where id = $1`, [P2, C2]);
    const ligada = JSON.parse(JSON.stringify((await ql(`select * from pedido_externo where id = $1`, [P2]))[0]));
    const troca: any = await svc.push(ctx as any, [{ tabela: 'pedido_externo', linhas: [ligada] }, { tabela: 'produto', linhas: [] }] as any);
    expect(troca.resultado.pedido_externo.aplicadas).toBe(1);
    expect(await naNuvem()).toEqual({ status: 'pronto', cliente_id: C2 });
    expect(errosDaNuvem).toEqual([]);
  });
});
