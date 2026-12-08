import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as http from 'node:http';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import 'reflect-metadata';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO EDGE (PDF 345cb252, 07/12/2026) — FRENTE A, EDGE-R1-117: uma falha passageira ao ler os cursores fazia a loja
// perder a posição de uma carga em andamento. O daemon lia `pull_cursores` num `try` que engolia qualquer falha e seguia com o
// mapa VAZIO: o catálogo no meio da carga (1.000 de 1.001) partia do piso global (já depois dele), nada descia e o mapa era
// regravado SEM a posição do catálogo — a 3ª leitura, saudável, também não trazia nada.
// O daemon DE VERDADE (`--um-ciclo`) num banco de LOJA só deste arquivo (ele mexe no `sync_state`, sem empresa — ERR-329,
// ERR-990); a nuvem é o `SyncService` de verdade sobre o banco do teste (como o `reinstalacao-simulada.spec`). A falha 57014 só
// na leitura de `pull_cursores`: o `sync_state` vira tabela particionada por chave (a chave numa partição só dela); o teste
// trava SÓ essa partição e o vigia cancela a leitura do daemon presa atrás dela (`pg_cancel_backend`, só nas conexões dele —
// `PGAPPNAME`, V72), como o `edge-r1-envio-reconciliacao.spec` (EDGE-R1-71).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('edge-r1-recebimento-daemon.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(600_000);

const BACKEND = join(__dirname, '..', '..', '..');
// SYNC_DAEMON_DO_TESTE: outra cópia do daemon NA MESMA pasta (a versão antiga, para provar que o teste reprova nela).
const DAEMON = process.env.SYNC_DAEMON_DO_TESTE || join(BACKEND, 'edge', 'sync-daemon.mjs');
const APLICAR = join(BACKEND, 'scripts', 'apply-all-local.mjs');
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

descrever('EDGE-R1-117: a falha ao ler os cursores do recebimento não perde a posição da carga', () => {
  let nuvem: Pool;
  let loja: Pool;
  let lojaUrl = '';
  let nomeBanco = '';
  let srv: http.Server;
  let cloud = '';
  const T = randomUUID();
  const LOJA = randomUUID();
  const SERVIDOR = randomUUID();
  const TOKEN = `tok-r117-${randomUUID()}`;
  const APP = `zz-r117-${process.pid}`;
  const telemetria: string[] = [];
  const errosDaNuvem: string[] = [];

  const daemon = (extra: Record<string, string> = {}) =>
    rodar([DAEMON, '--um-ciclo'], {
      EDGE_DATABASE_URL: lojaUrl,
      DATABASE_URL: lojaUrl,
      CLOUD_API: cloud,
      SYNC_TOKEN: TOKEN,
      EDGE_UNIDADE_ID: LOJA,
      EDGE_MODE: 'true',
      SYNC_FETCH_RETRIES: '1',
      ...extra,
    });
  const produtosNaLoja = async () =>
    Number((await loja.query(`select count(*)::int as n from produto where tenant_id = $1`, [T])).rows[0].n);
  const estado = async (chave: string) =>
    ((await loja.query(`select valor from sync_state where chave = $1`, [chave])).rows[0]?.valor as string | undefined) ?? null;

  // Transação numa conexão só (o `pool.query` de cada linha pode cair noutra conexão).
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
  // pid dela) e cancela só a leitura do estado (o 57014); qualquer outra presa fica anotada (o teste reprova). Solta a trava.
  function vigiarECancelar(trava: Client, pidTrava: number) {
    return (async () => {
      const r = { cancelou: false, outraPresa: '' };
      const fim = Date.now() + 120_000;
      while (Date.now() < fim && !r.cancelou && !r.outraPresa) {
        const presas = (await loja.query(
          `select pid, query from pg_stat_activity
            where application_name = $1 and wait_event_type = 'Lock' and $2 = any(pg_blocking_pids(pid))`,
          [APP, pidTrava],
        )).rows;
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

  beforeAll(async () => {
    nuvem = new Pool({ connectionString: URL_PG, max: 4 });
    // O banco da LOJA: um banco novo com as migrations do instalador (como o do CI e o de uma instalação nova).
    nomeBanco = `regem_r117_${process.pid}_${Date.now()}`;
    await nuvem.query(`create database "${nomeBanco}"`);
    const u = new URL(URL_PG!);
    u.pathname = `/${nomeBanco}`;
    lojaUrl = u.toString();
    const mig = await rodar([APLICAR], { DATABASE_URL: lojaUrl, EDGE_MODE: 'true' });
    if (mig.codigo !== 0) throw new Error(`as migrations do banco da loja falharam:\n${mig.saida.slice(-2000)}`);
    loja = new Pool({ connectionString: lojaUrl, max: 4 });
    loja.on('error', () => undefined);

    // A NUVEM: a empresa, a loja (com a data MAIS RECENTE que a de todos os produtos), o servidor da loja e 1.001 produtos.
    await nuvem.query(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R1-117')`, [T]);
    await nuvem.query(`insert into unidade (id, tenant_id, nome, updated_at) values ($1, $2, 'Loja R1-117', now() - interval '1 hour')`, [LOJA, T]);
    await nuvem.query(
      `insert into equipamento (id, tenant_id, unidade_id, tipo, nome, token) values ($1, $2, $3, 'servidor_local', 'Servidor', $4)`,
      [SERVIDOR, T, LOJA, TOKEN],
    );
    await nuvem.query(
      `insert into produto (tenant_id, nome, updated_at)
       select $1, 'Produto ' || g, now() - interval '2 days' from generate_series(1, 1001) g`,
      [T],
    );

    // A NUVEM DE TESTE: o recebimento no SyncService DE VERDADE; o envio é aceito sem gravar (o catálogo da nuvem fica
    // intacto); a telemetria fica anotada; as rotas de saúde respondem vazio.
    const svc = new SyncService(drizzle(nuvem, { schema }) as any);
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
        if (req.method === 'GET' && caminho === '/sync/pull') {
          let cursores: Record<string, string> | undefined;
          try {
            const c = JSON.parse(url.searchParams.get('cursores') ?? '');
            if (c && typeof c === 'object' && !Array.isArray(c)) cursores = c;
          } catch { /* sem cursores: caminho antigo */ }
          return json(200, await svc.pull(T, url.searchParams.get('desde') ?? undefined, cursores, LOJA, SERVIDOR));
        }
        if (caminho === '/sync/push') return json(201, { serverTime: new Date().toISOString(), resultado: {} });
        if (caminho === '/sync/conferir-envio') return json(200, { faltam: [] });
        if (caminho === '/sync/pedidos-pendentes') return json(200, []);
        if (caminho === '/edge/telemetria') {
          telemetria.push(String(JSON.parse(corpo || '{}').tipo ?? ''));
          return json(201, {});
        }
        if (caminho.startsWith('/edge/')) return json(200, caminho.startsWith('/edge/comandos') ? [] : {});
        return json(404, { message: 'rota desconhecida' });
      } catch (e: any) {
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
    await nuvem?.query(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await nuvem?.end().catch(() => undefined);
  });

  it('o cancelamento (57014) só na leitura de pull_cursores não grava nada; a leitura seguinte traz o produto que faltava', async () => {
    // 1ª leitura: 1.000 produtos e a posição de cada tabela.
    const r1 = await daemon();
    expect(r1.saida).toMatch(/sync ok/);
    expect(await produtosNaLoja()).toBe(1000);
    const mapa1 = JSON.parse((await estado('pull_cursores')) ?? '{}');
    expect(mapa1.produto).toBeTruthy();

    // 2ª leitura com a falha SÓ ao ler `pull_cursores`.
    await particionarEstado();
    const trava = new Client({ connectionString: lojaUrl });
    await trava.connect();
    try {
      const pidTrava = (await trava.query('select pg_backend_pid() as p')).rows[0].p as number;
      await trava.query('begin');
      await trava.query('lock table sync_state_cur in access exclusive mode');
      const vigia = vigiarECancelar(trava, pidTrava);
      const r2 = await daemon({ PGAPPNAME: APP });
      const v = await vigia;
      expect(v.outraPresa).toBe('');
      expect(v.cancelou).toBe(true);
      // antes: "sync ok" com zero produtos e o mapa regravado SEM a posição do catálogo
      expect(r2.saida).toMatch(/sync FALHOU/);
      expect(r2.codigo).toBe(1);
      expect(JSON.parse((await estado('pull_cursores')) ?? '{}').produto).toBe(mapa1.produto);
      expect(await produtosNaLoja()).toBe(1000);
    } finally {
      await trava.query('rollback').catch(() => undefined);
      await trava.end().catch(() => undefined);
      await desfazerParticao();
    }

    // 3ª leitura, já saudável: traz o restante (antes: zero — a posição tinha sumido).
    const r3 = await daemon();
    expect(r3.saida).toMatch(/sync ok/);
    expect(await produtosNaLoja()).toBe(1001);
    expect(errosDaNuvem).toEqual([]);
  });

  it('o mapa ilegível recomeça do começo (com aviso) em vez de seguir sem a posição', async () => {
    // Não depende do resultado do teste anterior (a prova no código antigo roda os dois): conta a partir do que a loja tem.
    // Outros 1.001 produtos na nuvem, MAIS NOVOS que tudo (todos com a mesma data): a 1ª leitura traz 1.000 e o piso global
    // (`pull_cursor` = o maior cursor visto) fica nessa data — o milésimo primeiro, empatado nela, só desce pela posição.
    const antes = await produtosNaLoja();
    await nuvem.query(
      `insert into produto (tenant_id, nome, updated_at)
       select $1, 'Produto B' || g, now() from generate_series(1, 1001) g`,
      [T],
    );
    const r1 = await daemon();
    expect(r1.saida).toMatch(/sync ok/);
    expect(await produtosNaLoja()).toBe(antes + 1000);
    // O mapa ilegível (só por edição à mão).
    await loja.query(`update sync_state set valor = '{"produto": ' where chave = 'pull_cursores'`);
    // Do começo: os 2.002 produtos da nuvem descem em 3 páginas de 1.000 (um ciclo de folga).
    for (let i = 0; i < 4; i++) {
      const r = await daemon();
      expect(r.saida).toMatch(/sync ok/);
    }
    // antes: o mapa vazio com o piso global — o milésimo primeiro, empatado no piso, nunca descia
    expect(await produtosNaLoja()).toBe(antes + 1001);
    expect(await produtosNaLoja()).toBe(2002);
    expect(telemetria).toContain('pull_cursores_ilegivel');
    expect(errosDaNuvem).toEqual([]);
  });
});
