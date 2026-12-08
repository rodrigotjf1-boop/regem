import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import 'reflect-metadata';
import { Pool, PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO EDGE, PDF 345cb252 (07/12/2026) — o envio e a conferência por id (frente C).
//  • EDGE-R1-80: a versão da linha viajava em MILISSEGUNDO (o `Date` do pg pelo JSON) e o banco guarda MICROSSEGUNDO. A comanda
//    editada na nuvem às .123100 e aqui às .123900 subia como .123: a nuvem ignorava a edição daqui (a mais nova) e as duas
//    conferências por id (a contínua e a da descarga) diziam "nada falta". Agora a versão viaja como texto com o microssegundo.
// O daemon de verdade (processo filho) num banco de LOJA só deste arquivo (o daemon mexe no `sync_state`, sem empresa —
// ERR-329/ERR-451/ERR-990); a nuvem é o SyncService de verdade sobre o banco do teste, filtrado pela empresa deste arquivo.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('edge-r1-envio-versao-e-conferencia.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(240_000);

// SYNC_DAEMON_DO_TESTE: outra cópia do daemon NA MESMA pasta (ex.: a versão antiga, para provar que o teste reprova nela).
const DAEMON = process.env.SYNC_DAEMON_DO_TESTE || join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs');
const APLICAR = join(__dirname, '..', '..', '..', 'scripts', 'apply-all-local.mjs');
const FUTURO = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';
const ZERO = '00000000-0000-0000-0000-000000000000';
// A versão de uma linha como texto com o microssegundo, em UTC (a mesma forma que o envio manda agora).
const VERSAO_SQL = (col: string) => `to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const NOME_LOJA = `regem_edge_r1c_${process.pid}_${Date.now()}`;
const URL_LOJA = URL_PG
  ? (() => {
      const u = new URL(URL_PG);
      u.pathname = `/${NOME_LOJA}`;
      return u.toString();
    })()
  : '';
let lojaCriada = false;

function rodarNode(args: string[], env: Record<string, string>, ms = 150_000): Promise<{ codigo: number; saida: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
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

const geral = URL_PG ? new Pool({ connectionString: URL_PG, max: 4 }) : (null as unknown as Pool);
const pool = URL_PG ? new Pool({ connectionString: URL_LOJA, max: 4 }) : (null as unknown as Pool);
if (URL_PG) {
  pool.on('error', () => undefined);
  geral.on('error', () => undefined);
}
const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
const qn = (s: string, p: any[] = []) => geral.query(s, p).then((r) => r.rows);
const estado = async (chave: string) =>
  ((await q(`select valor from sync_state where chave = $1`, [chave]))[0]?.valor as string | undefined) ?? null;
const gravarEstado = (chave: string, valor: string) =>
  q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [chave, valor]);

// Grava com o carimbo dado (a marca do sync, mig 259: o gatilho não troca a data), numa conexão só.
async function comCarimbo(p: Pool, fn: (c: PoolClient) => Promise<void>) {
  const c = await p.connect();
  try {
    await c.query('begin');
    await c.query(`select set_config('regem.sync', 'on', true)`);
    await fn(c);
    await c.query('commit');
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

if (URL_PG) {
  beforeAll(async () => {
    await qn(`create database "${NOME_LOJA}"`);
    lojaCriada = true;
    const mig = await rodarNode([APLICAR], { DATABASE_URL: URL_LOJA, EDGE_MODE: 'true' }, 300_000);
    if (mig.codigo !== 0) throw new Error(`as migrations do banco da loja falharam:\n${mig.saida.slice(-2000)}`);
  }, 300_000);

  afterAll(async () => {
    await pool.end().catch(() => undefined); // antes do drop (que derruba as conexões abertas)
    if (lojaCriada) await qn(`drop database if exists "${NOME_LOJA}" with (force)`).catch(() => undefined);
    await geral.end().catch(() => undefined);
  });
}

// Cada caso: todas as tabelas com o cursor do envio no fim (nada sobe pelo cursor), sem reconciliação, sem desvio de relógio,
// sem as passadas da conferência contínua, e as marcas de "uma vez" já dadas (a semeadura da 1.29, a instalação nova, as TVs).
async function estadoLimpo() {
  await q(`create table if not exists sync_state (chave text primary key, valor text)`);
  await q(
    `delete from sync_state where chave like 'push\\_%' or chave like 'conferencia\\_envio\\_%'
        or chave in ('reconciliacao', 'sync_colunas_ausentes', 'relogio_desvio_s', 'sync_falhando_desde', 'sync_ultimo_erro',
                     'pull_cursores', 'pull_cursor')`,
  );
  const tabelas = (await q(`select distinct table_name from information_schema.columns
                             where table_schema = current_schema() and column_name = 'tenant_id'`)).map((t: any) => t.table_name);
  for (const t of tabelas) {
    await gravarEstado(`push_${t}`, FUTURO);
    await gravarEstado(`push_${t}__id`, 'ffffffff-ffff-ffff-ffff-ffffffffffff');
  }
  for (const k of ['reconciliacao_pos_1_29_v1', 'push_instalacao_nova', 'tv_no_envio', 'limpeza_escopo_v1', 'reenvio_lancamento_caixa_v1']) {
    await gravarEstado(k, 'feito');
  }
}

// ── EDGE-R1-80 ─────────────────────────────────────────────────────────────────────────────────────────────────────────

// O cenário do auditor: a comanda na nuvem em .123100 e a edição da loja em .123900, no mesmo milissegundo.
descrever('EDGE-R1-80: a edição mais nova no mesmo milissegundo sobe e a conferência a vê', () => {
  let srv: Server;
  let cloud = '';
  let svc: SyncService;
  const T = randomUUID();
  const LOJA = randomUUID();
  const SERVIDOR = randomUUID();
  const TOKEN = `tok-r180-${randomUUID()}`;
  const ctx = { tenantId: T, unidadeId: LOJA, equipamentoId: SERVIDOR, token: TOKEN };
  const enviadas: any[] = []; // as linhas de comanda que chegaram ao push
  const errosDaNuvem: string[] = [];
  const umaHoraAtras = new Date(Date.now() - 3600_000).toISOString();

  const daemon = (modo: string) =>
    rodarNode([DAEMON, modo], {
      EDGE_DATABASE_URL: URL_LOJA,
      DATABASE_URL: URL_LOJA,
      CLOUD_API: cloud,
      SYNC_TOKEN: TOKEN,
      EDGE_UNIDADE_ID: LOJA,
      SYNC_FETCH_RETRIES: '1',
    });

  beforeAll(async () => {
    // A NUVEM: a empresa, a loja e o servidor da loja (a credencial do sincronismo). A LOJA: a empresa e a loja.
    await qn(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R1-80')`, [T]);
    await qn(`insert into unidade (id, tenant_id, nome, updated_at) values ($1, $2, 'Loja R1-80', $3)`, [LOJA, T, umaHoraAtras]);
    await qn(`insert into equipamento (id, tenant_id, unidade_id, tipo, nome, token) values ($1, $2, $3, 'servidor_local', 'Servidor', $4)`, [
      SERVIDOR, T, LOJA, TOKEN,
    ]);
    await q(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R1-80')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome, updated_at) values ($1, $2, 'Loja R1-80', $3)`, [LOJA, T, umaHoraAtras]);

    svc = new SyncService(drizzle(geral, { schema }) as any);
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
          for (const l of lotes) if (l.tabela === 'comanda') enviadas.push(...(l.linhas ?? []));
          return json(201, await svc.push(ctx as any, lotes, { seq: h('x-sync-seq'), ts: h('x-sync-ts'), sig: h('x-sync-sig') }));
        }
        if (req.method === 'GET' && caminho === '/sync/pull') {
          let cursores: Record<string, string> | undefined;
          try {
            const c = JSON.parse(url.searchParams.get('cursores') ?? '');
            if (c && typeof c === 'object' && !Array.isArray(c)) cursores = c;
          } catch { /* sem cursores: caminho antigo */ }
          return json(200, await svc.pull(T, url.searchParams.get('desde') ?? undefined, cursores, LOJA, SERVIDOR));
        }
        if (req.method === 'POST' && caminho === '/sync/conferir-envio') return json(200, await svc.conferirEnvio(T, JSON.parse(corpo || '{}')));
        if (caminho === '/sync/pedidos-pendentes') {
          return json(200, req.method === 'GET' ? await svc.pedidosPendentes(T, LOJA) : await svc.pedidosPorId(T, JSON.parse(corpo || '{}').ids ?? [], LOJA));
        }
        if (caminho.startsWith('/edge/')) return json(200, caminho.startsWith('/edge/comandos') ? [] : {});
        return json(404, { message: 'rota desconhecida' });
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
    await q(`delete from comanda where tenant_id = $1`, [T]).catch(() => undefined);
    await qn('delete from sync_push_lock where equipamento_id = $1', [SERVIDOR]).catch(() => undefined);
    for (const t of ['pagamento_tef', 'comanda', 'sync_exclusao', 'equipamento', 'unidade'])
      await qn(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await qn('delete from empresa where id = $1', [T]).catch(() => undefined);
  });

  beforeEach(async () => {
    await estadoLimpo();
    enviadas.length = 0;
  });

  // A mesma comanda nos dois lados: na nuvem com o texto e a versão dela; aqui com os da loja.
  async function comandaNosDoisLados(nuvem: { obs: string; v: string }, loja: { obs: string; v: string }) {
    const id = randomUUID();
    const criada = '2026-12-07T14:00:00.000000Z';
    for (const [p, x] of [[geral, nuvem], [pool, loja]] as const) {
      await comCarimbo(p, async (c) => {
        await c.query(`insert into comanda (id, tenant_id, status, obs, created_at, updated_at) values ($1, $2, 'aberta', $3, $4, $5)`, [
          id, T, x.obs, criada, x.v,
        ]);
      });
    }
    return id;
  }
  const naNuvem = async (id: string) =>
    (await qn(`select obs, ${VERSAO_SQL('updated_at')} as v from comanda where id = $1 and tenant_id = $2`, [id, T]))[0];

  it('o envio normal leva a versão inteira: a nuvem aplica a edição da loja (.123900 > .123100)', async () => {
    const id = await comandaNosDoisLados(
      { obs: 'texto da nuvem', v: '2026-12-07T15:00:00.123100Z' },
      { obs: 'texto da loja', v: '2026-12-07T15:00:00.123900Z' },
    );
    await gravarEstado('push_comanda', `2026-12-07T14:59:59Z|${ZERO}`); // a comanda está depois do cursor: sobe neste ciclo
    const r = await daemon('--um-ciclo');
    expect(r.saida).toMatch(/sync ok/);
    // O que subiu: a versão com o microssegundo (antes: "2026-12-07T15:00:00.123Z").
    const subiu = enviadas.filter((x) => x.id === id);
    expect(subiu.length).toBeGreaterThanOrEqual(1);
    expect(subiu[0].updated_at).toBe('2026-12-07T15:00:00.123900Z');
    expect(subiu[0]).not.toHaveProperty('__versao_integral_updated_at');
    // A nuvem ficou com a edição da loja e a versão dela (antes: 0 aplicadas, 1 ignorada — o texto da nuvem ficava).
    expect(await naNuvem(id)).toEqual({ obs: 'texto da loja', v: '2026-12-07T15:00:00.123900Z' });
    expect(errosDaNuvem).toEqual([]);
  });

  it('a descarga (a prova antes da reinstalação) acha a edição que o envio já tinha passado e a leva', async () => {
    // O envio normal já passou desta comanda (o cursor no fim): a edição da loja ficou só aqui — a nuvem tem a dela, mais velha.
    const id = await comandaNosDoisLados(
      { obs: 'texto da nuvem', v: '2026-12-07T15:00:01.123100Z' },
      { obs: 'texto da loja', v: '2026-12-07T15:00:01.123900Z' },
    );
    const d = await daemon('--descarregar');
    if (d.codigo !== 0) throw new Error(`--descarregar saiu ${d.codigo}:\n${d.saida.slice(-3000)}\nerros da nuvem: ${errosDaNuvem.join('\n')}`);
    // Antes: a conferência mandava .123, a nuvem dizia "não falta", a descarga saía 0 e o instalador apagaria o banco com a edição.
    expect(d.saida).toMatch(/comanda: 1 linha\(s\) que o cursor do envio já tinha passado NÃO estavam na nuvem/);
    expect(d.saida).toMatch(/conferência final pelo id — \d+ linha\(s\) conferida\(s\) na nuvem, 1 reenviada\(s\)/);
    expect(await naNuvem(id)).toEqual({ obs: 'texto da loja', v: '2026-12-07T15:00:01.123900Z' });
    // Conferida de novo: nada falta (a versão que o reenvio gravou é a mesma daqui).
    const d2 = await daemon('--descarregar');
    expect(d2.codigo).toBe(0);
    expect(d2.saida).toMatch(/conferência final pelo id — \d+ linha\(s\) conferida\(s\) na nuvem\n/);
    expect(errosDaNuvem).toEqual([]);
  });

  it('a nuvem: "mais velha" pelo valor inteiro na coluna do desempate; na tabela que só acrescenta, no milissegundo, como antes', async () => {
    const id = await comandaNosDoisLados(
      { obs: 'texto da nuvem', v: '2026-12-07T15:00:02.123100Z' },
      { obs: 'texto da loja', v: '2026-12-07T15:00:02.123900Z' },
    );
    const conferir = (tabela: string, coluna: string, ids: string[], versoes: string[]) => svc.conferirEnvio(T, { tabela, coluna, ids, versoes });
    expect((await conferir('comanda', 'updated_at', [id], ['2026-12-07T15:00:02.123900Z'])).faltam).toEqual([id]);
    expect((await conferir('comanda', 'updated_at', [id], ['2026-12-07T15:00:02.123100Z'])).faltam).toEqual([]);
    // O servidor da loja antigo (a versão cortada no milissegundo) continua sem acusar a mais nova da nuvem.
    expect((await conferir('comanda', 'updated_at', [id], ['2026-12-07T15:00:02.123Z'])).faltam).toEqual([]);
    // O comprovante do TEF só acrescenta (`on conflict do nothing`): o que subiu com a versão cortada no milissegundo (o servidor
    // de antes) não falta pela versão com o microssegundo — o reenvio não mudaria a cópia daqui e ela faltaria para sempre.
    const tef = randomUUID();
    await comCarimbo(geral, async (c) => {
      await c.query(`insert into pagamento_tef (id, tenant_id, valor, criado_em, atualizado_em) values ($1, $2, 10, $3, $3)`, [
        tef, T, '2026-12-07T15:00:03.123Z',
      ]);
    });
    expect((await conferir('pagamento_tef', 'atualizado_em', [tef], ['2026-12-07T15:00:03.123900Z'])).faltam).toEqual([]);
    expect((await conferir('pagamento_tef', 'atualizado_em', [tef], ['2026-12-07T15:00:04.000000Z'])).faltam).toEqual([tef]);
  });
});
