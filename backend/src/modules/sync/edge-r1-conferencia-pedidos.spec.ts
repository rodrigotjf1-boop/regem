import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as http from 'node:http';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO EDGE (PDF 345cb252, 07/12/2026) — FRENTE D, a conferência rápida dos pedidos (ERR-280) e os laterais da frente A:
//  • EDGE-R1-81: a lista da nuvem parava nos 500 primeiros da ordem; com 501 esperando a loja, o mais antigo nunca aparecia —
//    em quatro conferências a loja viu zero faltando e não o pediu. Agora a lista é paginada (prioridade, data, id) e a loja
//    guarda a posição entre as conferências.
//  • EDGE-R1-91: o pagamento gravado na nuvem com data anterior ao cursor da loja não descia pelo pull e, com o pedido na mesma
//    versão dos dois lados, a conferência não o via. Agora a lista leva os ids dos pagamentos de cada pedido.
//  • D-L2: a conta "pedidos atrás do cursor do pull" devolvia 0 quando a leitura do mapa falhava — agora "não medi" (null).
//  • D-L1: na restauração, a falha passageira ao ler o mapa de cursores regravava o mapa só com as tabelas do snapshot.
// A nuvem é o `SyncService` de verdade (banco do teste, empresas só deste arquivo); a loja é um banco NOVO só deste arquivo,
// com as migrations do instalador (o daemon mexe no `sync_state`, sem empresa — ERR-329, ERR-990), e o daemon roda de verdade
// (`--conferir-pedidos`, `--um-ciclo`), como o `edge-r1-recebimento-daemon.spec`. A falha 57014 só na leitura de
// `pull_cursores`: o `sync_state` vira tabela particionada por chave (essa chave numa partição só dela), o teste trava SÓ essa
// partição e o vigia cancela a leitura do daemon presa atrás dela (`pg_cancel_backend`, só nas conexões dele — `PGAPPNAME`, V72).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('edge-r1-conferencia-pedidos.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(600_000);

const BACKEND = join(__dirname, '..', '..', '..');
// SYNC_DAEMON_DO_TESTE: outra cópia do daemon NA MESMA pasta (a versão antiga, para provar que o teste reprova nela).
const DAEMON = process.env.SYNC_DAEMON_DO_TESTE || join(BACKEND, 'edge', 'sync-daemon.mjs');
const APLICAR = join(BACKEND, 'scripts', 'apply-all-local.mjs');
const FUTURO = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Roda um processo node ASSÍNCRONO (a nuvem de teste responde neste mesmo processo). */
function rodar(args: string[], env: Record<string, string>, ms = 300_000): Promise<{ codigo: number; saida: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, args, { cwd: BACKEND, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    p.stdout.on('data', (d) => (saida += d));
    p.stderr.on('data', (d) => (saida += d));
    const prazo = setTimeout(() => p.kill(), ms);
    p.on('close', (codigo) => {
      clearTimeout(prazo);
      resolve({ codigo: codigo ?? -1, saida });
    });
  });
}

/** O resultado que o `--conferir-pedidos` imprime. */
function resultado(saida: string): any {
  const m = /conferir-pedidos: (\{.*\})/.exec(saida);
  return m ? JSON.parse(m[1]) : null;
}

// ── A loja e a nuvem de teste (para os blocos com o daemon) ─────────────────────────────────────────────────────────────────
const T = randomUUID();
const LOJA = randomUUID();
const SERVIDOR = randomUUID();
const TOKEN = `tok-r81-${randomUUID()}`;
const APP = `zz-r81-${process.pid}`;
let nuvem: Pool;
let loja: Pool; // a sessão "como o daemon grava": marcada como sync (os gatilhos não carimbam a data nem anotam exclusão)
let lojaUrl = '';
let nomeBanco = '';
let svc: SyncService;
let srv: http.Server;
let cloud = '';
const errosDaNuvem: string[] = [];
const pedidosPeloId: string[][] = []; // o que a loja pediu pelo id, por conferência
const listas: string[] = []; // as consultas da lista (o `apos` de cada uma; '' = a 1ª página)
// EDGE-R2-24: com um status aqui, a CONTINUAÇÃO da lista (`?apos=`) responde com ele (503, 400); a 1ª página segue normal.
let continuacaoResponde: number | null = null;
let snapshotAtual: Buffer | null = null;
let aoPedirSnapshot: (() => Promise<void>) | null = null;

if (URL_PG) {
  beforeAll(async () => {
    nuvem = new Pool({ connectionString: URL_PG, max: 4 });
    svc = new SyncService(drizzle(nuvem, { schema }) as any);
    // O banco da LOJA: um banco novo com as migrations do instalador (como o do CI e o de uma instalação nova).
    nomeBanco = `regem_r81_${process.pid}_${Date.now()}`;
    await nuvem.query(`create database "${nomeBanco}"`);
    const u = new URL(URL_PG);
    u.pathname = `/${nomeBanco}`;
    lojaUrl = u.toString();
    const mig = await rodar([APLICAR], { DATABASE_URL: lojaUrl, EDGE_MODE: 'true' });
    if (mig.codigo !== 0) throw new Error(`as migrations do banco da loja falharam:\n${mig.saida.slice(-2000)}`);
    loja = new Pool({ connectionString: lojaUrl, max: 4, options: '-c regem.sync=on' });
    loja.on('error', () => undefined);
    await loja.query(`create table if not exists sync_state (chave text primary key, valor text)`); // como o `ensureState` do daemon

    await nuvem.query(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R1-81')`, [T]);
    await nuvem.query(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja R1-81')`, [LOJA, T]);
    await nuvem.query(
      `insert into equipamento (id, tenant_id, unidade_id, tipo, nome, token) values ($1, $2, $3, 'servidor_local', 'Servidor', $4)`,
      [SERVIDOR, T, LOJA, TOKEN],
    );
    await loja.query(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R1-81')`, [T]);
    await loja.query(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja R1-81')`, [LOJA, T]);

    // A NUVEM DE TESTE: a conferência no SyncService DE VERDADE (a lista e o pedido pelo id); o recebimento e o envio respondem
    // vazio (o ciclo da restauração só precisa passar por eles); o arquivo da restauração é o do teste.
    srv = http.createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      const caminho = url.pathname.replace(/^\/api\/v1/, '');
      let corpo = '';
      for await (const c of req) corpo += c;
      const json = (status: number, o: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(o ?? {}));
      };
      try {
        if (caminho.startsWith('/sync/') && req.headers['x-sync-token'] !== TOKEN) return json(401, { message: 'Token de sync inválido.' });
        if (caminho === '/sync/pedidos-pendentes' && req.method === 'GET') {
          const apos = url.searchParams.get('apos');
          listas.push(apos ?? '');
          if (apos != null && continuacaoResponde) return json(continuacaoResponde, { message: 'Continuação indisponível (teste)' });
          return json(200, await svc.pedidosPendentes(T, LOJA, apos));
        }
        if (caminho === '/sync/pedidos-pendentes' && req.method === 'POST') {
          const ids = JSON.parse(corpo || '{}').ids ?? [];
          pedidosPeloId.push(ids);
          return json(201, await svc.pedidosPorId(T, ids, LOJA));
        }
        if (caminho === '/sync/pull') return json(200, { tabelas: {}, cursores: {} });
        if (caminho === '/sync/push') return json(201, { serverTime: new Date().toISOString(), resultado: {} });
        if (caminho === '/sync/conferir-envio') return json(200, { faltam: [], porAlvo: true });
        if (caminho === '/sync/snapshot') {
          if (!snapshotAtual) return json(404, { message: 'sem arquivo de restauração no teste' });
          if (aoPedirSnapshot) await aoPedirSnapshot();
          // Como a nuvem manda: gzip como corpo OPACO (octet-stream), sem Content-Encoding.
          res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' });
          res.end(snapshotAtual);
          return;
        }
        if (caminho === '/edge/telemetria') return json(201, {});
        if (caminho.startsWith('/edge/comandos')) return json(200, []);
        return json(200, {}); // a batida, a licença e o resto: como o molde (`restauracao-daemon.spec`)
      } catch (e: any) {
        if (e instanceof BadRequestException) return json(400, { message: e.message });
        errosDaNuvem.push(String(e?.stack ?? e));
        return json(500, { message: String(e?.message ?? e) });
      }
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
    cloud = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`;
  }, 600_000);

  afterAll(async () => {
    if (srv?.listening) await new Promise((ok) => srv.close(ok));
    await loja?.end().catch(() => undefined);
    if (nomeBanco) await nuvem?.query(`drop database if exists "${nomeBanco}" with (force)`).catch(() => undefined);
    await nuvem?.query('delete from pedido_externo where tenant_id = $1', [T]).catch(() => undefined);
    await nuvem?.query('delete from sync_exclusao where tenant_id = $1', [T]).catch(() => undefined);
    await nuvem?.query('delete from equipamento where tenant_id = $1', [T]).catch(() => undefined);
    await nuvem?.query('delete from unidade where tenant_id = $1', [T]).catch(() => undefined);
    await nuvem?.query('delete from empresa where id = $1', [T]).catch(() => undefined);
    await nuvem?.end().catch(() => undefined);
  });
}

const ambienteDoDaemon = (extra: Record<string, string> = {}) => ({
  EDGE_DATABASE_URL: lojaUrl,
  DATABASE_URL: lojaUrl,
  CLOUD_API: cloud,
  SYNC_TOKEN: TOKEN,
  EDGE_UNIDADE_ID: LOJA,
  EDGE_MODE: 'true',
  SYNC_FETCH_RETRIES: '1',
  SYNC_PEDIDOS_INTERVALO_MS: '0', // sem a conferência rápida ao lado do ciclo
  ...extra,
});
const conferir = (extra: Record<string, string> = {}) => rodar([DAEMON, '--conferir-pedidos'], ambienteDoDaemon(extra));
const umCiclo = (extra: Record<string, string> = {}) => rodar([DAEMON, '--um-ciclo'], ambienteDoDaemon(extra));
const naLoja = async (ids: string[]) =>
  Number((await loja.query(`select count(*)::int as n from pedido_externo where id = any($1::uuid[])`, [ids])).rows[0].n);
const pagamentoNaLoja = async (id: string) =>
  Number((await loja.query(`select count(*)::int as n from pedido_externo_pagamento where id = $1`, [id])).rows[0].n) === 1;
const estado = async (chave: string) =>
  ((await loja.query(`select valor from sync_state where chave = $1`, [chave])).rows[0]?.valor as string | undefined) ?? null;
const gravarEstado = (chave: string, valor: string) =>
  loja.query(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [chave, valor]);

/**
 * `n` pedidos esperando a loja na NUVEM (novo, sem venda, do mais novo ao mais antigo, 10 s entre eles, terminando `ateHa`
 * antes de agora) e, na LOJA, a mesma cópia (mesma versão) dos `presentes` primeiros — como o pull os gravou.
 */
async function pedidos(n: number, presentes: number, ateHa = '1 minute') {
  const linhas = (
    await nuvem.query(
      `insert into pedido_externo (tenant_id, unidade_id, canal, status, criado_em, updated_at)
       select $1, $2, 'ifood', 'novo', d, d
         from (select now() - interval '${ateHa}' - g * interval '10 seconds' as d, g from generate_series(1, $3::int) g) s
        order by g
       returning id::text as id, updated_at::text as v, criado_em::text as c`,
      [T, LOJA, n],
    )
  ).rows as { id: string; v: string; c: string }[];
  const copia = linhas.slice(0, presentes);
  if (copia.length) {
    await loja.query(
      `insert into pedido_externo (id, tenant_id, unidade_id, canal, status, criado_em, updated_at)
       select x.id, $1, $2, 'ifood', 'novo', x.c, x.v
         from unnest($3::uuid[], $4::timestamptz[], $5::timestamptz[]) as x(id, v, c)`,
      [T, LOJA, copia.map((x) => x.id), copia.map((x) => x.v), copia.map((x) => x.c)],
    );
  }
  return linhas.map((x) => x.id);
}
async function limparPedidos() {
  pedidosPeloId.length = 0;
  listas.length = 0;
  continuacaoResponde = null;
  await nuvem.query('delete from pedido_externo where tenant_id = $1', [T]);
  await loja.query('delete from pedido_externo where tenant_id = $1', [T]);
  await loja.query('delete from sync_exclusao where tenant_id = $1', [T]); // a exclusão anotada pelo teste do 91 não sobe depois
  await loja.query(`delete from sync_state where chave in ('conferencia_pedidos_apos', 'pull_cursores')`);
}

// O `sync_state` particionado por chave: `pull_cursores` numa partição só dela (a trava do teste pega só essa leitura).
async function emTransacao(fn: (c: any) => Promise<void>) {
  const c = await loja.connect();
  try {
    await c.query('begin');
    await fn(c);
    await c.query('commit');
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}
async function particionarEstado() {
  await emTransacao(async (c) => {
    await c.query(`create table sync_state_p (chave text not null primary key, valor text) partition by list (chave)`);
    await c.query(`create table sync_state_cur partition of sync_state_p for values in ('pull_cursores')`);
    await c.query(`create table sync_state_resto partition of sync_state_p default`);
    await c.query(`insert into sync_state_p select chave, valor from sync_state`);
    await c.query(`alter table sync_state rename to sync_state_plana`);
    await c.query(`alter table sync_state_p rename to sync_state`);
  });
}
async function desfazerParticao() {
  await emTransacao(async (c) => {
    await c.query(`create table sync_state_volta (chave text primary key, valor text)`);
    await c.query(`insert into sync_state_volta select chave, valor from sync_state`);
    await c.query(`drop table sync_state`);
    await c.query(`drop table sync_state_plana`);
    await c.query(`alter table sync_state_volta rename to sync_state`);
  });
}
// O vigia (V72): espera a sessão do daemon (`PGAPPNAME` = APP) presa ATRÁS da trava do teste (`pg_blocking_pids` a partir do
// pid dela) e cancela só a leitura do estado (o 57014); qualquer outra presa antes fica anotada (o teste reprova). Solta a trava.
function vigiarECancelar(trava: Client, pidTrava: number) {
  return (async () => {
    const r = { cancelou: false, outraPresa: '' };
    const fim = Date.now() + 120_000;
    while (Date.now() < fim && !r.cancelou && !r.outraPresa) {
      const presas = (
        await loja.query(
          `select pid, query from pg_stat_activity
            where application_name = $1 and wait_event_type = 'Lock' and $2 = any(pg_blocking_pids(pid))`,
          [APP, pidTrava],
        )
      ).rows;
      for (const x of presas) {
        if (!r.cancelou && /select valor from sync_state where chave/i.test(x.query)) {
          await loja.query('select pg_cancel_backend($1)', [x.pid]);
          r.cancelou = true;
        } else if (!r.cancelou) {
          r.outraPresa = String(x.query).slice(0, 200);
        }
      }
      await espera(40);
    }
    await espera(300);
    await trava.query('rollback').catch(() => undefined);
    return r;
  })();
}

// ── EDGE-R1-81 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

descrever('EDGE-R1-81: a lista da conferência é paginada (nuvem)', () => {
  let pool: Pool;
  let svcN: SyncService;
  const TN = randomUUID();
  const LOJA_N = randomUUID();
  // Como a resposta chega ao servidor da loja: em JSON.
  const pagina = async (apos?: string | null) => JSON.parse(JSON.stringify(await svcN.pedidosPendentes(TN, LOJA_N, apos)));
  const novos = async (n: number, o: { mesmaData?: boolean } = {}) =>
    (
      await pool.query(
        `insert into pedido_externo (tenant_id, unidade_id, canal, status, criado_em, updated_at)
         select $1, $2, 'ifood', 'novo', d, d
           from (select ${o.mesmaData ? `date_trunc('second', now()) - interval '1 hour'` : `now() - g * interval '10 seconds'`} as d, g
                   from generate_series(1, $3::int) g) s
          order by g
         returning id::text as id`,
        [TN, LOJA_N, n],
      )
    ).rows.map((x) => x.id as string);
  const limpar = () => pool.query('delete from pedido_externo where tenant_id = $1', [TN]);

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, max: 3 });
    svcN = new SyncService(drizzle(pool, { schema }) as any);
    await pool.query(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R1-81 nuvem')`, [TN]);
    await pool.query(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja R1-81 nuvem')`, [LOJA_N, TN]);
  });
  afterEach(() => limpar());
  afterAll(async () => {
    if (!pool) return;
    await limpar().catch(() => undefined);
    await pool.query('delete from sync_exclusao where tenant_id = $1', [TN]).catch(() => undefined);
    await pool.query('delete from unidade where tenant_id = $1', [TN]).catch(() => undefined);
    await pool.query('delete from empresa where id = $1', [TN]).catch(() => undefined);
    await pool.end();
  });

  it('o cenário do auditor — 501 esperando a loja: a 1ª página traz 500 e a posição; a seguinte, o mais antigo', async () => {
    const ids = await novos(501); // o 1º é o mais novo; o 501º, o mais antigo
    const p1 = await pagina();
    expect(p1.pedidos).toHaveLength(500);
    expect(p1.pedidos.map((x: any) => x.id)).not.toContain(ids[500]);
    // antes: a resposta não tinha `proximo` e o mais antigo nunca aparecia
    expect(p1.proximo).toMatch(/^1\|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z\|[0-9a-f-]{36}$/);
    const p2 = await pagina(p1.proximo);
    expect(p2.pedidos.map((x: any) => x.id)).toEqual([ids[500]]);
    expect(p2.proximo).toBeNull();
  });

  it('exatamente 500 é o fim, sem `proximo` — a nuvem lê uma linha além do teto para saber se há mais (V84)', async () => {
    await novos(500);
    const p1 = await pagina();
    expect(p1.pedidos).toHaveLength(500);
    expect(p1.proximo).toBeNull();
  });

  it('a mesma data em 501 pedidos: o id desempata — nenhum repetido, nenhum pulado entre as páginas (ordem total, V168)', async () => {
    const ids = await novos(501, { mesmaData: true });
    const p1 = await pagina();
    const p2 = await pagina(p1.proximo);
    const vistos = [...p1.pedidos, ...p2.pedidos].map((x: any) => x.id);
    expect(vistos).toHaveLength(501);
    expect(new Set(vistos)).toEqual(new Set(ids));
  });

  it('o que espera a loja vem antes do que só mudou nos últimos 5 min, também na posição', async () => {
    const esperando = await novos(500);
    // 1 pedido já aceito (com venda) que mudou agora: entra pela regra dos "últimos 5 min", DEPOIS dos que esperam.
    const aceito = (
      await pool.query(
        `insert into pedido_externo (tenant_id, unidade_id, canal, status, comanda_id, criado_em, updated_at)
         values ($1, $2, 'ifood', 'confirmado', gen_random_uuid(), now() - interval '2 hours', now()) returning id::text as id`,
        [TN, LOJA_N],
      )
    ).rows[0].id;
    const p1 = await pagina();
    expect(new Set(p1.pedidos.map((x: any) => x.id))).toEqual(new Set(esperando));
    const p2 = await pagina(p1.proximo);
    expect(p2.pedidos.map((x: any) => x.id)).toEqual([aceito]);
    expect(p2.proximo).toBeNull();
  });

  it('a posição torta é recusada com 400 (também a data que não existe no calendário); vazia = do começo', async () => {
    await expect(svcN.pedidosPendentes(TN, LOJA_N, `1|2026-12-08T03:00:00.123456Z|${randomUUID()}`)).resolves.toBeTruthy();
    for (const torta of [
      'x',
      `2|2026-12-08T03:00:00.123456Z|${randomUUID()}`,
      `1|2026-12-08T03:00:00.123Z|${randomUUID()}`,
      `1|2026-02-30T03:00:00.123456Z|${randomUUID()}`,
      `1|2026-12-08T03:00:00.123456Z|nao-e-uuid`,
      `1|2026-12-08T03:00:00.123456Z|${randomUUID()}|a mais`,
    ]) {
      await expect(svcN.pedidosPendentes(TN, LOJA_N, torta)).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(svcN.pedidosPendentes(TN, LOJA_N, '')).resolves.toBeTruthy();
  });
});

descrever('EDGE-R1-81: o servidor da loja chega ao pedido mais antigo (daemon de verdade)', () => {
  afterEach(() => limparPedidos());

  it('o cenário do auditor — 501 esperando, os 500 mais novos já na loja: o mais antigo chega (antes: 4 conferências e nada)', async () => {
    const ids = await pedidos(501, 500);
    const maisAntigo = ids[500];
    expect(await naLoja([maisAntigo])).toBe(0);
    for (let i = 0; i < 4; i++) {
      const r = await conferir();
      expect(r.codigo).toBe(0);
      if (i === 0) expect(resultado(r.saida)).toMatchObject({ lista: 501, faltavam: 1, gravados: 1 });
    }
    // antes: a lista repetia os mesmos 500 nas quatro conferências, zero faltando, nada pedido pelo id
    expect(await naLoja([maisAntigo])).toBe(1);
    expect(pedidosPeloId[0]).toEqual([maisAntigo]);
    expect(errosDaNuvem).toEqual([]);
  });

  it('1.010 já na loja antes do que falta (N+10, V84): a posição guardada entre as conferências chega a ele — mesmo com novos entrando', async () => {
    const ids = await pedidos(1011, 1010);
    const maisAntigo = ids[1010];
    // 1ª conferência: a 1ª página e a continuação (do 501º ao 1.000º) — todos já na loja; a posição fica guardada.
    const r1 = await conferir();
    expect(r1.codigo).toBe(0);
    expect(resultado(r1.saida)).toMatchObject({ lista: 1000, faltavam: 0 });
    const posicao = await estado('conferencia_pedidos_apos');
    expect(posicao).toMatch(/^1\|.+\|[0-9a-f-]{36}$/);
    // Entre as conferências, 5 pedidos NOVOS chegam à nuvem (ainda não na loja): entram no começo da lista.
    const recentes = await pedidos(5, 0, '1 second');
    // 2ª conferência: a 1ª página (com os 5 novos) e a continuação DE ONDE PAROU — o mais antigo vem junto.
    const r2 = await conferir();
    expect(r2.codigo).toBe(0);
    expect(listas.filter((x) => x === posicao)).toHaveLength(1);
    expect(await naLoja([maisAntigo])).toBe(1);
    expect(await naLoja(recentes)).toBe(5);
    // chegou ao fim: a próxima continua logo depois da 1ª página
    expect(await estado('conferencia_pedidos_apos')).toBe('');
    expect(errosDaNuvem).toEqual([]);
  });

  it('sobrando faltantes além do teto do pedido pelo id (200), a posição não anda: nada da página fica para trás', async () => {
    const ids = await pedidos(1011, 500);
    for (let i = 0; i < 4; i++) {
      const r = await conferir();
      expect(r.codigo).toBe(0);
    }
    // 200 + 200 + 100 da 2ª página (a posição parada nela) e, só então, os 11 da 3ª
    expect(pedidosPeloId.map((x) => x.length)).toEqual([200, 200, 100, 11]);
    expect(await naLoja(ids)).toBe(1011);
    expect(errosDaNuvem).toEqual([]);
  });
});

// ── EDGE-R2-24 (auditoria do Edge R2, PDF cdf7a7e3, 09/12/2026 — V84, V140) ─────────────────────────────────────────────────
// "Com a continuação da lista em 503, o daemon pula também os pedidos da 1ª página": a conferência lia a 1ª página (com pedidos
// que faltavam na loja) e a continuação (`?apos=`) respondia 503 — o `throw` saía antes de conferir a 1ª página: zero consultas
// locais e zero pedidos pelo id. Agora a 1ª página é conferida e aplicada do mesmo jeito, a posição da continuação fica para a
// próxima, e a falha da continuação sai separada no resultado e no log.

descrever('EDGE-R2-24: a continuação da lista que falha não leva junto a 1ª página (daemon de verdade)', () => {
  afterEach(() => limparPedidos());

  it('o cenário do auditor — 5 faltando na 1ª página e a continuação em 503: os 5 chegam pelo id e a posição fica para a próxima', async () => {
    const ids = await pedidos(501, 495); // os 495 mais novos já na loja: faltam 5 da 1ª página e o 501º (na continuação)
    const daPrimeira = ids.slice(495, 500);
    const maisAntigo = ids[500];
    // A posição de uma conferência anterior (a continuação logo depois da 1ª página), como o daemon a grava.
    const guardada = String(JSON.parse(JSON.stringify(await svc.pedidosPendentes(T, LOJA))).proximo);
    expect(guardada).toMatch(/^1\|.+\|[0-9a-f-]{36}$/);
    await gravarEstado('conferencia_pedidos_apos', guardada);
    continuacaoResponde = 503;
    const r = await conferir();
    // Antes: código 1, `{ erro: "lista dos pedidos (continuação) HTTP 503…" }` e nenhum pedido pelo id.
    expect([r.codigo, resultado(r.saida)]).toEqual([
      0,
      { lista: 500, faltavam: 5, gravados: 5, foraDoCursor: 0, continuacao: { erro: expect.stringContaining('HTTP 503') } },
    ]);
    expect(pedidosPeloId).toEqual([daPrimeira]);
    expect(await naLoja(daPrimeira)).toBe(5);
    expect(await estado('conferencia_pedidos_apos')).toBe(guardada); // a posição fica para tentar de novo
    expect(r.saida).toMatch(/continuação da lista falhou/);
    // A nuvem volta: a próxima conferência continua da posição guardada e o mais antigo chega.
    continuacaoResponde = null;
    const r2 = await conferir();
    expect(r2.codigo).toBe(0);
    expect(resultado(r2.saida)?.continuacao).toBeUndefined();
    expect(await naLoja([maisAntigo])).toBe(1);
    expect(listas.filter((x) => x === guardada)).toHaveLength(2);
    expect(errosDaNuvem).toEqual([]);
  });

  it('a posição recusada (400) sai e a 1ª página é conferida do mesmo jeito', async () => {
    const ids = await pedidos(501, 499); // falta 1 da 1ª página
    const guardada = String(JSON.parse(JSON.stringify(await svc.pedidosPendentes(T, LOJA))).proximo);
    await gravarEstado('conferencia_pedidos_apos', guardada);
    continuacaoResponde = 400;
    const r = await conferir();
    expect([r.codigo, resultado(r.saida)]).toEqual([
      0,
      { lista: 500, faltavam: 1, gravados: 1, foraDoCursor: 0, continuacao: { erro: expect.stringContaining('HTTP 400') } },
    ]);
    expect(pedidosPeloId).toEqual([[ids[499]]]);
    expect(await estado('conferencia_pedidos_apos')).toBe(''); // a próxima continua logo depois da 1ª página
    expect(errosDaNuvem).toEqual([]);
  });
});

// ── EDGE-R1-91 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

descrever('EDGE-R1-91: a conferência confere os pagamentos de cada pedido', () => {
  afterEach(() => limparPedidos());

  it('na lista, cada pedido leva os ids dos pagamentos dele (`pg`, em ordem); sem pagamento, sem o campo', async () => {
    const [comPg, semPg] = await pedidos(2, 0);
    const g = (
      await nuvem.query(
        `insert into pedido_externo_pagamento (tenant_id, pedido_externo_id, forma, valor)
         values ($1, $2, 'pix', 10), ($1, $2, 'dinheiro', 5) returning id::text as id`,
        [T, comPg],
      )
    ).rows.map((x) => x.id as string).sort();
    const l = JSON.parse(JSON.stringify(await svc.pedidosPendentes(T, LOJA)));
    expect(l.pedidos.find((x: any) => x.id === comPg).pg).toEqual(g);
    expect(l.pedidos.find((x: any) => x.id === semPg)).not.toHaveProperty('pg');
  });

  it('o cenário do auditor — o pedido igual dos dois lados e um pagamento da nuvem atrás do cursor da loja: chega (antes: zero faltando)', async () => {
    const [id] = await pedidos(1, 1);
    const pagamento = (
      await nuvem.query(
        `insert into pedido_externo_pagamento (tenant_id, pedido_externo_id, forma, valor, created_at)
         values ($1, $2, 'pix', 42.5, now() - interval '2 hours') returning id::text as id`,
        [T, id],
      )
    ).rows[0].id as string;
    // O pedido na MESMA versão dos dois lados (nenhum gatilho da nuvem mexe nele ao gravar o pagamento; igualado por garantia).
    const versao = (await nuvem.query(`select updated_at::text as v from pedido_externo where id = $1`, [id])).rows[0].v;
    await loja.query(`update pedido_externo set updated_at = $2 where id = $1`, [id, versao]);
    // O cursor do recebimento da loja já passou dele: o pull não o traria.
    const cursores = JSON.stringify({ pedido_externo_pagamento: `${new Date().toISOString()}|ffffffff-ffff-ffff-ffff-ffffffffffff` });
    await gravarEstado('pull_cursores', cursores);
    const r = await conferir();
    expect(r.codigo).toBe(0);
    // antes: "faltavam":0 e nada pedido pelo id
    expect(pedidosPeloId).toEqual([[id]]);
    expect(await pagamentoNaLoja(pagamento)).toBe(true);
    expect(r.saida).toMatch(/1 pagamento\(s\) que faltava\(m\) aqui/);
    expect(await estado('pull_cursores')).toBe(cursores); // a conferência não mexe no cursor
    // Com o pagamento aqui, a próxima não pede de novo (nada de laço a cada 30 s).
    const r2 = await conferir();
    expect(resultado(r2.saida)).toMatchObject({ faltavam: 0 });
    expect(pedidosPeloId).toHaveLength(1);
    expect(errosDaNuvem).toEqual([]);
  });

  it('no pedido que a loja já aceitou só entra o pagamento que falta — a linha do pedido fica, e o que a loja apagou não volta', async () => {
    const [id] = await pedidos(1, 1);
    const [A, B] = (
      await nuvem.query(
        `insert into pedido_externo_pagamento (tenant_id, pedido_externo_id, forma, valor)
         values ($1, $2, 'pix', 30), ($1, $2, 'dinheiro', 12.5) returning id::text as id`,
        [T, id],
      )
    ).rows.map((x) => x.id as string);
    // Na loja: o pedido aceito (com a venda) e o B recebido e depois apagado AQUI (a divisão refeita no caixa; a exclusão ainda
    // não subiu) — pela sessão do PDV, sem a marca do sync: o gatilho anota a exclusão.
    const venda = randomUUID();
    await loja.query(`update pedido_externo set status = 'confirmado', comanda_id = $2, updated_at = now() where id = $1`, [id, venda]);
    await loja.query(
      `insert into pedido_externo_pagamento (id, tenant_id, pedido_externo_id, forma, valor) values ($1, $2, $3, 'dinheiro', 12.5)`,
      [B, T, id],
    );
    const doCaixa = new Pool({ connectionString: lojaUrl, max: 1 });
    try {
      await doCaixa.query(`delete from pedido_externo_pagamento where id = $1`, [B]);
    } finally {
      await doCaixa.end();
    }
    expect(Number((await loja.query(`select count(*)::int as n from sync_exclusao where registro_id = $1`, [B])).rows[0].n)).toBe(1);
    const r = await conferir();
    expect(r.codigo).toBe(0);
    // antes: o pedido tocado não era pedido — o pagamento A nunca chegava por aqui
    expect(pedidosPeloId).toEqual([[id]]);
    expect(await pagamentoNaLoja(A)).toBe(true);
    expect(await pagamentoNaLoja(B)).toBe(false); // o que a loja apagou não volta
    expect((await loja.query(`select status, comanda_id from pedido_externo where id = $1`, [id])).rows[0]).toEqual({
      status: 'confirmado',
      comanda_id: venda,
    });
    // E não vira laço: o B (apagado aqui) não faz a conferência pedir o pedido de novo.
    const r2 = await conferir();
    expect(resultado(r2.saida)).toMatchObject({ faltavam: 0 });
    expect(pedidosPeloId).toHaveLength(1);
    expect(errosDaNuvem).toEqual([]);
  });
});

// ── D-L2 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

descrever('D-L2: a conta dos pedidos atrás do cursor não vira zero quando não mediu', () => {
  afterEach(() => limparPedidos());
  // O cursor do pedido no mapa da loja 1 h à frente: o pedido que a conferência traz está ATRÁS dele (a conta lida dá 1).
  const mapaAFrente = () =>
    JSON.stringify({ pedido_externo: `${new Date(Date.now() + 3600_000).toISOString()}|ffffffff-ffff-ffff-ffff-ffffffffffff` });

  it('controle — com o mapa lido, a conta mede: 1 pedido atrás do cursor', async () => {
    await gravarEstado('pull_cursores', mapaAFrente());
    const [id] = await pedidos(1, 0);
    const r = await conferir();
    expect(r.codigo).toBe(0);
    expect(resultado(r.saida)).toMatchObject({ faltavam: 1, gravados: 1, foraDoCursor: 1 });
    expect(await naLoja([id])).toBe(1);
  });

  it('o cancelamento (57014) só na leitura de pull_cursores: "não medi" (null), nunca 0 — e o pedido entra do mesmo jeito', async () => {
    await gravarEstado('pull_cursores', mapaAFrente());
    const [id] = await pedidos(1, 0);
    await particionarEstado();
    const trava = new Client({ connectionString: lojaUrl });
    await trava.connect();
    try {
      const pidTrava = (await trava.query('select pg_backend_pid() as p')).rows[0].p as number;
      await trava.query('begin');
      await trava.query('lock table sync_state_cur in access exclusive mode');
      const vigia = vigiarECancelar(trava, pidTrava);
      const r = await conferir({ PGAPPNAME: APP });
      const v = await vigia;
      expect(v.outraPresa).toBe('');
      expect(v.cancelou).toBe(true);
      expect(r.codigo).toBe(0);
      // antes: "foraDoCursor":0 — a telemetria recebia um zero que ninguém mediu
      expect(resultado(r.saida)).toMatchObject({ faltavam: 1, gravados: 1, foraDoCursor: null });
      expect(r.saida).toMatch(/não deu para medir quantos estavam atrás do cursor do pull/);
      expect(await naLoja([id])).toBe(1); // a conta é só observação: o pedido entrou
    } finally {
      await trava.query('rollback').catch(() => undefined);
      await trava.end().catch(() => undefined);
      await desfazerParticao();
    }
  });
});

// ── D-L1 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

descrever('D-L1: a falha ao ler o mapa na restauração não apaga a posição das outras tabelas', () => {
  const MAPA = { produto: `2026-12-07 10:00:00.123456+00|${randomUUID()}` }; // o catálogo no meio de uma carga
  // O arquivo da restauração: uma linha de `cliente` e o marcador de fim.
  const arquivoDeRestauracao = (linha: any) =>
    gzipSync(Buffer.from([JSON.stringify({ __t: 'cliente' }), JSON.stringify(linha), JSON.stringify({ __fim: true })].join('\n') + '\n', 'utf8'));
  const clienteNaLoja = async (id: string) =>
    Number((await loja.query(`select count(*)::int as n from cliente where id = $1`, [id])).rows[0].n) === 1;

  // A restauração pedida, com as rotinas de uma vez só já feitas e o envio de cada tabela no fim (nada a enviar).
  async function pedirRestauracao() {
    // (sem `reconciliacao_pos_1_29_v1`, a reconciliação rebobinaria o catálogo; sem as de reparo, o reparo apagaria posições)
    for (const marca of [
      'reconciliacao_pos_1_29_v1',
      'push_instalacao_nova',
      'limpeza_escopo_v1',
      'reenvio_lancamento_caixa_v1',
      'tv_no_envio',
      'reparo_ledger_completo_v1',
      'reparo_item_fornecedor_chave_v1',
    ]) {
      await gravarEstado(marca, 'feito');
    }
    await loja.query(
      `insert into sync_state (chave, valor)
       select 'push_' || t.table_name, $1 from (select distinct table_name from information_schema.columns
                                                where table_schema = current_schema() and column_name = 'tenant_id') t
       union all
       select 'push_' || t.table_name || '__id', 'ffffffff-ffff-ffff-ffff-ffffffffffff'
         from (select distinct table_name from information_schema.columns
                where table_schema = current_schema() and column_name = 'tenant_id') t
       on conflict (chave) do update set valor = excluded.valor`,
      [FUTURO],
    );
    await loja.query(`delete from sync_state where chave = any($1::text[])`, [
      ['restauracao_tentativa', 'restaurado_em', 'restore_progresso', 'restore_erro', 'sync_falhando_desde'],
    ]);
    await gravarEstado('restaurar_solicitado', '1');
    await gravarEstado('restaurando', '0');
    await gravarEstado('pull_cursores', JSON.stringify(MAPA));
    const linha = { id: randomUUID(), tenant_id: T, nome: 'Cliente da restauração', atualizado_em: new Date().toISOString() };
    snapshotAtual = arquivoDeRestauracao(linha);
    return linha;
  }
  afterEach(async () => {
    snapshotAtual = null;
    aoPedirSnapshot = null;
    await loja.query(`delete from sync_state where chave = 'pull_cursores'`).catch(() => undefined);
  });

  it('controle — com o mapa lido, a restauração acrescenta a posição do cliente e mantém a do catálogo', async () => {
    const linha = await pedirRestauracao();
    const r = await umCiclo();
    expect(r.saida).toMatch(/Restore \(snapshot\) CONCLUÍDO — 1 linha\(s\) aplicadas/);
    expect(await clienteNaLoja(linha.id)).toBe(true);
    const mapa = JSON.parse((await estado('pull_cursores')) ?? '{}');
    expect(mapa.produto).toBe(MAPA.produto);
    expect(mapa.cliente).toBeTruthy();
  });

  it('o cancelamento (57014) só na leitura do mapa: nada é regravado — a posição do catálogo fica e a restauração segue concluída', async () => {
    const linha = await pedirRestauracao();
    await particionarEstado();
    const trava = new Client({ connectionString: lojaUrl });
    await trava.connect();
    const travado: { vigia?: Promise<{ cancelou: boolean; outraPresa: string }> } = {};
    try {
      const pidTrava = (await trava.query('select pg_backend_pid() as p')).rows[0].p as number;
      // A trava entra quando o daemon pede o arquivo: o recebimento do mesmo ciclo (antes) lê o mapa sem falha.
      aoPedirSnapshot = async () => {
        aoPedirSnapshot = null;
        await trava.query('begin');
        await trava.query('lock table sync_state_cur in access exclusive mode');
        travado.vigia = vigiarECancelar(trava, pidTrava);
      };
      const r = await umCiclo({ PGAPPNAME: APP });
      expect(travado.vigia).toBeDefined();
      const v = await travado.vigia!;
      expect(v.outraPresa).toBe('');
      expect(v.cancelou).toBe(true);
      expect(r.saida).toMatch(/Restore \(snapshot\) CONCLUÍDO — 1 linha\(s\) aplicadas/);
      expect(r.saida).toMatch(/Restore: não posicionou cursores/);
      // antes: o mapa regravado SÓ com o cliente — a posição do catálogo sumia (o defeito do EDGE-R1-117)
      expect(JSON.parse((await estado('pull_cursores')) ?? '{}')).toEqual(MAPA);
      // A restauração segue concluída e coerente: o resultado entrou na transação da carga.
      expect(await clienteNaLoja(linha.id)).toBe(true);
      expect(await estado('restaurando')).toBe('0');
      expect(await estado('restore_erro')).toBe('');
      expect(await estado('restore_progresso')).toBe('1');
      expect(await estado('restaurado_em')).toBeTruthy();
      expect(await estado('restaurar_solicitado')).toBe('0');
      expect(await estado('restauracao_tentativa')).toMatch(/^[0-9a-z]+-[0-9a-z]+$/); // a tentativa desta restauração, marcada no começo
    } finally {
      await trava.query('rollback').catch(() => undefined);
      await trava.end().catch(() => undefined);
      await desfazerParticao();
    }
  });

  it('o mapa ilegível (só por edição à mão) não é regravado pela restauração: o recebimento seguinte recomeça do começo', async () => {
    const linha = await pedirRestauracao();
    // O mapa fica ilegível depois do recebimento do mesmo ciclo (que o lê antes) e antes da posição semeada.
    aoPedirSnapshot = async () => {
      aoPedirSnapshot = null;
      await gravarEstado('pull_cursores', 'isto não é JSON');
    };
    const r = await umCiclo();
    expect(r.saida).toMatch(/Restore \(snapshot\) CONCLUÍDO — 1 linha\(s\) aplicadas/);
    expect(r.saida).toMatch(/Restore: o mapa de cursores do recebimento está ilegível/);
    // antes: regravado SÓ com o cliente — o recebimento o via legível e as tabelas fora da restauração partiam do piso antigo
    expect(await estado('pull_cursores')).toBe('isto não é JSON');
    expect(await clienteNaLoja(linha.id)).toBe(true);
    expect(await estado('restaurando')).toBe('0');
    expect(await estado('restore_erro')).toBe('');
    // O ciclo seguinte: o recebimento vê o mapa ilegível e recomeça TODAS as tabelas do começo (a regra do EDGE-R1-117).
    const r2 = await umCiclo();
    expect(r2.saida).toMatch(/mapa de cursores do recebimento está ilegível .*recomeçando todas as tabelas do começo/);
  });
});
