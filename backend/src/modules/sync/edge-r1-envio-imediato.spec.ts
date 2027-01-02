import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import 'reflect-metadata';
import { Client, Pool, PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as schema from '../../db/schema';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { SyncService, ehEnvioRapido } from './sync.service';
import { SyncPushDto } from './dto/push.dto';
import { EdgeFlashSyncService } from './edge-flash-sync.service';
import { seqDoEnvioRapido } from './sync-sig';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO EDGE (PDF 345cb252, 07/12/2026) — FRENTE F, o ENVIO IMEDIATO (flash) do servidor da loja:
//  • EDGE-R1-93: as linhas iam numa requisição só. 5.001 produtos → o validador da nuvem (`@ArrayMaxSize(5000)`) devolvia 400 e
//    nenhum passava; 5.000 → o validador aceitava, mas acima de 200 o envio sai da regra do envio rápido e entra na trava do ciclo
//    (429 com o ciclo do daemon em curso). Agora sai em partes de até 200, cada uma assinada e conferida.
//  • EDGE-R1-94: o "enviado" saía do HTTP 2xx sem ler o corpo — a pausa que a nuvem devolve em `pendentes` (o produto ainda não
//    chegou lá) contava como entregue. Agora o resultado é conferido e o pendente vai para a fila de reenvio do daemon.
// A loja é um banco próprio (o `EdgeFlashSyncService` de verdade lendo dele; a `sync_fila` e o `sync_state` não têm empresa — no
// banco dividido do CI outra spec mexeria neles, ERR-990); a nuvem é o `SyncService` de verdade sobre o banco do teste, atrás de um
// servidor HTTP com o VALIDADOR real do corpo (`ValidationPipe` + `SyncPushDto`, como o `main.ts`) e `SYNC_REQUIRE_SIG=true`.
// Prova no código antigo: `git show 345cb252:backend/src/modules/sync/edge-flash-sync.service.ts` no lugar do arquivo (V137).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('edge-r1-envio-imediato.spec: sem TEST_PG_URL — a parte com Postgres foi PULADA');

jest.setTimeout(240_000);

const DAEMON = process.env.SYNC_DAEMON_DO_TESTE || join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs');
const APLICAR = join(__dirname, '..', '..', '..', 'scripts', 'apply-all-local.mjs');
const FUTURO = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';
const NOME_LOJA = `regem_flash_r1_${process.pid}_${Date.now()}`;
const URL_LOJA = URL_PG
  ? (() => {
      const u = new URL(URL_PG);
      u.pathname = `/${NOME_LOJA}`;
      return u.toString();
    })()
  : '';
let lojaCriada = false;

async function noBancoGeral(texto: string) {
  const c = new Client({ connectionString: URL_PG });
  await c.connect();
  try {
    await c.query(texto);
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

function rodarDaemon(cloud: string, token: string): Promise<{ codigo: number; saida: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [DAEMON, '--um-ciclo'], {
      env: {
        ...process.env,
        EDGE_DATABASE_URL: URL_LOJA,
        DATABASE_URL: URL_LOJA,
        CLOUD_API: cloud,
        SYNC_TOKEN: token,
        SYNC_FETCH_RETRIES: '1',
        SYNC_PUSH_LIMITE_MS: '5000',
        EDGE_UNIDADE_ID: '',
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

descrever('EDGE-R1-93 e EDGE-R1-94: o envio imediato em partes, com a resposta da nuvem conferida', () => {
  const nuvem = new Pool({ connectionString: URL_PG });
  const loja = new Pool({ connectionString: URL_LOJA });
  const svc = new SyncService(drizzle(nuvem, { schema }) as any);
  const pipe = new ValidationPipe({ whitelist: true, transform: true }); // o mesmo do main.ts
  const qn = (s: string, p: any[] = []) => nuvem.query(s, p).then((r) => r.rows);
  const ql = (s: string, p: any[] = []) => loja.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const U = randomUUID();
  const SERVIDOR = randomUUID();
  const TOKEN = `tok-r193-${randomUUID()}`;
  const ctx = { tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: TOKEN };
  /** Cada envio que chegou à nuvem: o status, o lote, se a regra da nuvem o tratou como envio rápido e o corpo da resposta. */
  const envios: { status: number; tabela?: string; n?: number; rapido?: boolean; seq?: string; pedido?: string; corpo?: any }[] = [];
  const errosDaNuvem: string[] = [];
  const avisos: string[] = [];
  let srv: Server;
  let cloud = '';
  let flash: EdgeFlashSyncService;

  /** A nuvem exige a assinatura SÓ no verificador do destino (o `SyncService` lê a variável a cada envio). */
  const comExigencia = async <R>(fn: () => Promise<R>): Promise<R> => {
    const antes = process.env.SYNC_REQUIRE_SIG;
    process.env.SYNC_REQUIRE_SIG = 'true';
    try {
      return await fn();
    } finally {
      if (antes === undefined) delete process.env.SYNC_REQUIRE_SIG;
      else process.env.SYNC_REQUIRE_SIG = antes;
    }
  };
  // Sem tipo de propósito: a prova no código antigo compila e reprova aqui, não na compilação.
  const enviarAgora = (tabela: string, ids: string[], rotulo: string): Promise<string> => (flash as any).enviarAgora(tabela, ids, rotulo);
  const cicloEmCurso = () =>
    qn(`insert into sync_push_lock (equipamento_id, em) values ($1, now()) on conflict (equipamento_id) do update set em = now()`, [SERVIDOR]);
  const filaDeReenvio = (tabela: string) =>
    ql(`select registro_id::text as id, tentativas from sync_fila where tipo = 'reenvio' and tabela = $1 order by registro_id`, [tabela]);
  /** Grava com o carimbo dado (a marca do sync, mig 259: o gatilho não troca a data), numa conexão só. */
  const comCarimbo = async (p: Pool, fn: (c: PoolClient) => Promise<unknown>) => {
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
  };
  /** A versão como o banco a guarda: o microssegundo, em UTC. */
  const VERSAO = (col: string) => `to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

  beforeAll(async () => {
    await ql(`create table if not exists sync_state (chave text primary key, valor text)`);
    await ql(`delete from sync_state`);
    await ql(`delete from sync_fila`);
    for (const q of [ql, qn]) {
      await q(`insert into empresa (id, nome) values ($1, 'Teste EDGE-R1-93')`, [T]);
      await q(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja do envio imediato')`, [U, T]);
    }
    await qn(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1, $2, 'servidor_local', 'Servidor', $3)`, [SERVIDOR, T, TOKEN]);
    srv = createServer(async (req, res) => {
      const caminho = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/api\/v1/, '');
      let corpo = '';
      for await (const c of req) corpo += c;
      const h = (n: string) => (req.headers[n] as string | undefined) ?? undefined;
      const json = (status: number, o: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(o ?? {}));
      };
      try {
        if (caminho.startsWith('/sync/') && h('x-sync-token') !== TOKEN) return json(401, { message: 'Token de sync inválido.' });
        if (req.method === 'POST' && caminho === '/sync/push') {
          const assin = { seq: h('x-sync-seq'), ts: h('x-sync-ts'), sig: h('x-sync-sig') };
          let dto: SyncPushDto;
          try {
            dto = await pipe.transform(JSON.parse(corpo || '{}'), { type: 'body', metatype: SyncPushDto });
          } catch (e) {
            if (e instanceof BadRequestException) {
              envios.push({ status: 400, corpo: e.getResponse() });
              return json(400, e.getResponse());
            }
            throw e;
          }
          const lote = dto.lotes?.[0];
          // `pedido`: o corpo cru que chegou (o que o servidor da loja mandou, antes do validador).
          const registro = {
            tabela: lote?.tabela,
            n: lote?.linhas?.length,
            rapido: ehEnvioRapido(dto.lotes, assin),
            seq: assin.seq,
            pedido: corpo,
          };
          try {
            const resposta = await comExigencia(() => svc.push(ctx as any, dto.lotes as any, assin));
            envios.push({ status: 201, ...registro, corpo: resposta });
            return json(201, resposta);
          } catch (e: any) {
            const status = typeof e?.getStatus === 'function' ? e.getStatus() : 500;
            const resposta = typeof e?.getResponse === 'function' ? e.getResponse() : { message: String(e?.message ?? e) };
            if (status >= 500) errosDaNuvem.push(String(e?.stack ?? e));
            envios.push({ status, ...registro, corpo: resposta });
            return json(status, resposta);
          }
        }
        if (req.method === 'POST' && caminho === '/sync/conferir-envio') return json(200, await svc.conferirEnvio(T, JSON.parse(corpo || '{}')));
        if (caminho === '/sync/pull') return json(200, { tabelas: {}, cursores: {} });
        if (caminho.startsWith('/edge/')) return json(200, caminho.startsWith('/edge/comandos') ? [] : {});
        return json(200, {});
      } catch (e: any) {
        errosDaNuvem.push(String(e?.stack ?? e));
        return json(500, { message: String(e?.message ?? e) });
      }
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
    cloud = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`;
    // O serviço de verdade, como no servidor da loja (EDGE_MODE + CLOUD_API + SYNC_TOKEN lidos ao nascer).
    const envAntes = { EDGE_MODE: process.env.EDGE_MODE, CLOUD_API: process.env.CLOUD_API, SYNC_TOKEN: process.env.SYNC_TOKEN };
    process.env.EDGE_MODE = 'true';
    process.env.CLOUD_API = cloud;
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
    // O que o serviço escreve no log (o "registrou sucesso" do auditor) fica guardado para o `expect`.
    const guardar = (m: unknown) => void avisos.push(String(m));
    (flash as any).logger = { log: guardar, warn: guardar, error: guardar, debug: guardar, verbose: guardar };
  });

  afterAll(async () => {
    if (srv?.listening) await new Promise((ok) => srv.close(ok));
    try {
      for (const t of ['pausa_canal', 'produto_pausa_estoque', 'orzuni_envio', 'food99_envio', 'integracao_mudanca', 'sync_marcador', 'sync_exclusao'])
        await qn(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
      await qn(`delete from produto where tenant_id = $1`, [T]);
      await qn(`delete from unidade where tenant_id = $1`, [T]);
      await qn(`delete from sync_push_lock where equipamento_id = $1`, [SERVIDOR]).catch(() => undefined);
      await qn(`delete from equipamento where tenant_id = $1`, [T]);
      await qn(`delete from empresa where id = $1`, [T]);
    } finally {
      await nuvem.end();
      await loja.end();
    }
  });

  beforeEach(() => {
    envios.length = 0;
    avisos.length = 0;
  });

  it.each([5000, 5001])(
    'EDGE-R1-93: %i produtos com o ciclo do daemon segurando a trava — partes de até 200 que o validador e a regra do envio rápido aceitam; todos na nuvem',
    async (n) => {
      const prefixo = `Lote ${n} `;
      await ql(`insert into produto (tenant_id, nome) select $1, $2::text || g from generate_series(1, $3::int) g`, [T, prefixo, n]);
      const ids = (await ql(`select id::text as id from produto where tenant_id = $1 and nome like $2`, [T, `${prefixo}%`])).map((r: any) => r.id);
      expect(ids).toHaveLength(n);
      await cicloEmCurso(); // o daemon empurrando agora: o envio rápido não pode depender da trava dele (ERR-278)

      const situacao = await enviarAgora('produto', ids, 'produto(s) → cardápio online');

      expect(errosDaNuvem).toEqual([]);
      // Antes: UM envio — 5.001 → 400 ("linhas must contain no more than 5000 elements"); 5.000 → 429 (fora da regra do envio rápido).
      expect(envios.filter((e) => e.status !== 201).map((e) => ({ status: e.status, n: e.n }))).toEqual([]);
      expect(envios).toHaveLength(Math.ceil(n / 200));
      expect(envios.every((e) => e.rapido === true && e.tabela === 'produto' && (e.n ?? 0) <= 200 && /^rapido-\d+$/.test(e.seq ?? ''))).toBe(true);
      expect(envios.reduce((s, e) => s + (e.n ?? 0), 0)).toBe(n);
      expect(envios.reduce((s, e) => s + (e.corpo?.resultado?.produto?.aplicadas ?? 0), 0)).toBe(n);
      expect(situacao).toBe('enviado');
      expect(Number((await qn(`select count(*) as n from produto where tenant_id = $1 and nome like $2`, [T, `${prefixo}%`]))[0].n)).toBe(n);
      expect(await filaDeReenvio('produto')).toEqual([]); // tudo confirmado: nada para o daemon repetir
      // A trava continua do ciclo, e a sequência numérica do daemon não andou.
      expect(await qn(`select 1 from sync_push_lock where equipamento_id = $1`, [SERVIDOR])).toHaveLength(1);
      expect(Number((await qn(`select coalesce(last_push_seq, 0) as s from equipamento where id = $1`, [SERVIDOR]))[0].s)).toBe(0);
      await qn(`delete from sync_push_lock where equipamento_id = $1`, [SERVIDOR]);
    },
  );

  it('EDGE-R1-94: a pausa do produto que a nuvem ainda não tem — a resposta da nuvem diz "pendente", ela vai para a fila de reenvio do daemon e o log não diz que foi', async () => {
    const P = randomUUID();
    const PAUSA = randomUUID();
    await ql(`insert into produto (id, tenant_id, nome) values ($1, $2, 'X-Salada da loja')`, [P, T]);
    await ql(
      `insert into produto_pausa_estoque (id, tenant_id, produto_id, unidade_id, pausado, motivo) values ($1, $2, $3, $4, true, 'estoque')`,
      [PAUSA, T, P, U],
    );

    const situacao = await enviarAgora('produto_pausa_estoque', [PAUSA], 'pausa(s) por loja → cardápio online');

    expect(errosDaNuvem).toEqual([]);
    // A resposta do serviço de verdade, no formato do cenário do auditor: HTTP 201, zero aplicadas, uma ignorada, o id pendente.
    expect(envios).toHaveLength(1);
    expect(envios[0].status).toBe(201);
    expect(envios[0].corpo.resultado.produto_pausa_estoque).toEqual({ aplicadas: 0, ignoradas: 1, pendentes: [PAUSA] });
    expect(situacao).toBe('pendente'); // antes: 'enviado'
    expect(await filaDeReenvio('produto_pausa_estoque')).toEqual([{ id: PAUSA, tentativas: 0 }]); // antes: nada na fila
    expect(avisos.some((a) => a.startsWith('flash: '))).toBe(false); // antes: "flash: 1 pausa(s) por loja → cardápio online"
    expect(avisos.some((a) => a.includes('produto_pausa_estoque') && /esperam o pai na nuvem/.test(a) && /fila de reenvio/.test(a))).toBe(true);
    expect(await qn(`select 1 from produto_pausa_estoque where id = $1`, [PAUSA])).toHaveLength(0);

    // A ROTINA DE NOVA TENTATIVA de verdade (o `reenviarPendentes` do sync-daemon, num ciclo): o produto chega à nuvem e a pausa
    // que o envio imediato deixou na fila sobe por ela — nada pelo cursor (todos no fim), só a fila.
    await qn(`insert into produto (id, tenant_id, nome) values ($1, $2, 'X-Salada da loja')`, [P, T]);
    await ql(`insert into sync_state (chave, valor) values ('reconciliacao_pos_1_29_v1', 'feito') on conflict (chave) do update set valor = excluded.valor`);
    const tabelas = (
      await ql(`select distinct table_name from information_schema.columns where table_schema = current_schema() and column_name = 'tenant_id'`)
    ).map((t: any) => t.table_name);
    for (const t of tabelas) {
      await ql(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [`push_${t}`, FUTURO]);
      await ql(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [
        `push_${t}__id`,
        'ffffffff-ffff-ffff-ffff-ffffffffffff',
      ]);
    }
    envios.length = 0;
    const d = await rodarDaemon(cloud, TOKEN);
    expect(errosDaNuvem).toEqual([]);
    const daPausa = envios.filter((e) => e.tabela === 'produto_pausa_estoque');
    expect(daPausa.map((e) => ({ status: e.status, rapido: e.rapido, n: e.n }))).toEqual([{ status: 201, rapido: false, n: 1 }]); // pelo ciclo
    expect(d.codigo).toBe(0);
    expect(await qn(`select pausado, produto_id from produto_pausa_estoque where id = $1`, [PAUSA])).toEqual([{ pausado: true, produto_id: P }]);
    expect(await filaDeReenvio('produto_pausa_estoque')).toEqual([]); // confirmada pela nuvem: saiu da fila
  });

  it('ERR-2197: a pausa do cardápio feita na loja chega à nuvem na hora, como envio rápido; a reabertura também', async () => {
    const PAUSA = randomUUID();
    await ql(
      `insert into pausa_canal (id, tenant_id, unidade_id, canal, ate, motivo, pausado_em) values ($1, $2, null, 'cardapio', now() + interval '30 minutes', 'pedidos', now())`,
      [PAUSA, T],
    );
    expect(await enviarAgora('pausa_canal', [PAUSA], 'pausa(s) de canal → nuvem')).toBe('enviado');
    expect(envios.map((e) => ({ status: e.status, tabela: e.tabela, rapido: e.rapido }))).toEqual([{ status: 201, tabela: 'pausa_canal', rapido: true }]);
    expect(await qn(`select canal, ate > now() as pausado from pausa_canal where id = $1`, [PAUSA])).toEqual([{ canal: 'cardapio', pausado: true }]);

    await ql(`update pausa_canal set ate = null where id = $1`, [PAUSA]);
    expect(await enviarAgora('pausa_canal', [PAUSA], 'pausa(s) de canal → nuvem')).toBe('enviado');
    expect(await qn(`select ate from pausa_canal where id = $1`, [PAUSA])).toEqual([{ ate: null }]);
    expect(errosDaNuvem).toEqual([]);
  });

  it('F-L1: o produto editado aqui às .123900 e na nuvem às .123100 (o mesmo milissegundo) — a versão sobe com o microssegundo e a edição da loja vale', async () => {
    const P = randomUUID();
    const criado = '2026-12-07T14:00:00.000000Z';
    for (const [p, nome, v] of [
      [nuvem, 'X-Burger da nuvem', '2026-12-07T15:00:00.123100Z'],
      [loja, 'X-Burger da loja', '2026-12-07T15:00:00.123900Z'],
    ] as const)
      await comCarimbo(p, (c) =>
        c.query(`insert into produto (id, tenant_id, nome, created_at, updated_at) values ($1, $2, $3, $4, $5)`, [P, T, nome, criado, v]),
      );

    const situacao = await enviarAgora('produto', [P], 'produto(s) → cardápio online');

    expect(errosDaNuvem).toEqual([]);
    expect(envios).toHaveLength(1);
    const linha = JSON.parse(envios[0].pedido ?? '{}').lotes[0].linhas[0];
    expect(linha.updated_at).toBe('2026-12-07T15:00:00.123900Z'); // antes: "2026-12-07T15:00:00.123Z" (o Date pelo JSON)
    expect(linha.created_at).toBe('2026-12-07T14:00:00.000000Z');
    expect(Object.keys(linha).filter((k) => k.startsWith('__'))).toEqual([]); // a auxiliar da leitura não sobe
    // A nuvem aplicou a edição da loja (antes: 0 aplicadas, 1 ignorada — .123100 < .123000 é falso — e o nome da nuvem ficava).
    expect(envios[0].corpo.resultado.produto).toEqual({ aplicadas: 1, ignoradas: 0 });
    expect(situacao).toBe('enviado');
    expect(await qn(`select nome, ${VERSAO('updated_at')} as v from produto where id = $1`, [P])).toEqual([
      { nome: 'X-Burger da loja', v: '2026-12-07T15:00:00.123900Z' },
    ]);
  });
});

// ── Sem Postgres: a orquestração das partes e a leitura da resposta, com um banco falso e o transporte falso ───────────────────
// O transporte falso também no `fetch` global: a prova no código antigo (que o chamava) usa o mesmo.
describe('EDGE-R1-93 e EDGE-R1-94: as partes e a resposta, sem Postgres', () => {
  const dialeto = new PgDialect();
  const T = randomUUID();
  const fetchOriginal = (global as any).fetch;
  afterAll(() => {
    (global as any).fetch = fetchOriginal;
  });

  /**
   * O banco da loja falso: a `sync_state` vazia, as linhas pelos ids pedidos e o que a fila de reenvio gravou. `falharNaLeitura`
   * (EDGE-R2-25): a leitura de linhas de número N (1 = a do 1º grupo) lança, como uma consulta que cai no meio.
   */
  function bancoFalso(opcoes: { falharNaLeitura?: number } = {}) {
    const fila: { tabela: string; id: string }[] = [];
    let leituras = 0;
    const db = {
      execute: jest.fn(async (q: any) => {
        const { sql: texto, params } = dialeto.sqlToQuery(q);
        if (/from sync_state/.test(texto)) return { rows: [] };
        // As colunas de versão da tabela (F-L1): a linha falsa traz a versão já em texto — nenhuma coluna a converter aqui.
        if (/from information_schema\.columns/.test(texto)) return { rows: [] };
        if (/^select \* from/.test(texto.trim())) {
          leituras++;
          if (leituras === opcoes.falharNaLeitura) throw new Error('Connection terminated unexpectedly (simulado)');
          return { rows: params.map((id: any) => ({ id: String(id), tenant_id: T, nome: `Produto ${id}`, updated_at: '2026-12-07T10:00:00.000Z' })) };
        }
        if (/insert into sync_fila/.test(texto)) {
          const [tabela, lista] = params as [string, string];
          for (const id of String(lista).replace(/^\{|\}$/g, '').split(',')) fila.push({ tabela, id });
          return { rows: [] };
        }
        throw new Error(`consulta inesperada no teste: ${texto}`);
      }),
    };
    return { db, fila };
  }
  const ids = (n: number) => Array.from({ length: n }, () => randomUUID());
  const confirmou = (tabela: string, corpo: any) => {
    const lotes = JSON.parse(corpo).lotes;
    const n = lotes[0].linhas.length;
    return {
      ok: true,
      status: 201,
      json: async () => ({}),
      text: async () => JSON.stringify({ serverTime: new Date().toISOString(), resultado: { [tabela]: { aplicadas: n, ignoradas: 0 } } }),
    };
  };
  function montar(transporte: any, opcoes: { falharNaLeitura?: number } = {}) {
    const envAntes = { EDGE_MODE: process.env.EDGE_MODE, CLOUD_API: process.env.CLOUD_API, SYNC_TOKEN: process.env.SYNC_TOKEN };
    process.env.EDGE_MODE = 'true';
    process.env.CLOUD_API = 'https://nuvem.teste/api/v1';
    process.env.SYNC_TOKEN = 'tok-teste';
    const banco = bancoFalso(opcoes);
    let s: any;
    try {
      s = new EdgeFlashSyncService(banco.db as any);
    } finally {
      for (const [k, v] of Object.entries(envAntes)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    (global as any).fetch = transporte; // o código antigo chamava o `fetch` global
    s.transporteDaNuvem = transporte;
    const avisos: string[] = [];
    const guardar = (m: unknown) => void avisos.push(String(m));
    s.logger = { log: guardar, warn: guardar, error: guardar, debug: guardar, verbose: guardar };
    return { s, ...banco, avisos };
  }

  it('450 linhas = 3 partes (200, 200, 50); a 2ª fica sem resposta → a 3ª não sai agora e as 250 vão para a fila de reenvio', async () => {
    const lista = ids(450);
    const corpos: any[] = [];
    const transporte = jest.fn(async (_url: string, pedido: any) => {
      corpos.push(JSON.parse(pedido.body));
      if (corpos.length === 2) throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });
      return confirmou('produto', pedido.body);
    });
    const { s, fila, avisos } = montar(transporte);
    const situacao = await s.enviarAgora('produto', lista, 'produto(s)');
    expect(corpos.map((c) => c.lotes[0].linhas.length)).toEqual([200, 200]); // antes: uma requisição com as 450
    expect(transporte).toHaveBeenCalledTimes(2); // o envio que saiu sem resposta não se repete (ERR-278); a 3ª parte espera
    expect(situacao).toBe('falhou');
    expect(fila.map((x) => x.id).sort()).toEqual(lista.slice(200).sort());
    expect(fila.every((x) => x.tabela === 'produto')).toBe(true);
    expect(avisos.some((a) => /250 linha\(s\) sem confirmação da nuvem/.test(a) && /ECONNRESET/.test(a))).toBe(true);
  });

  it('a resposta de cada parte: o pendente e a que não se entende voltam; a que a nuvem tem mais nova (ignorada sem pendente) fica', async () => {
    const lista = ids(3);
    let i = 0;
    const transporte = jest.fn(async (_url: string, pedido: any) => {
      i++;
      const [a, b, c] = JSON.parse(pedido.body).lotes[0].linhas.map((l: any) => l.id);
      expect([a, b, c]).toEqual(lista); // uma parte só
      return {
        ok: true,
        status: 201,
        json: async () => ({}),
        // a: aplicada; b: ignorada (a da nuvem é mais nova) — sem pendente; c: espera o pai
        text: async () => JSON.stringify({ resultado: { produto_pausa_estoque: { aplicadas: 1, ignoradas: 2, pendentes: [c] } } }),
      };
    });
    const { s, fila } = montar(transporte);
    expect(await s.enviarAgora('produto_pausa_estoque', lista, 'pausa(s)')).toBe('pendente');
    expect(i).toBe(1);
    expect(fila).toEqual([{ tabela: 'produto_pausa_estoque', id: lista[2] }]);
  });

  it.each([
    ['201 com a página de um portal da rede', { ok: true, status: 201, text: '<html>login do wi-fi</html>' }],
    ['201 sem o resultado da tabela', { ok: true, status: 201, text: '{"serverTime":"x","resultado":{}}' }],
    ['503 do gateway', { ok: false, status: 503, text: 'Service Unavailable' }],
    ['429', { ok: false, status: 429, text: '{"message":"Já há um push deste dispositivo em curso."}' }],
    ['400 do validador', { ok: false, status: 400, text: '{"message":["lotes.0.linhas must contain no more than 5000 elements"]}' }],
  ])('%s: nada confirmado — a parte inteira vai para a fila de reenvio e a situação é "falhou"', async (_nome, r: any) => {
    const lista = ids(2);
    const transporte = jest.fn(async () => ({ ok: r.ok, status: r.status, json: async () => ({}), text: async () => r.text }));
    const { s, fila } = montar(transporte);
    expect(await s.enviarAgora('pedido_externo', lista, 'pedido(s)')).toBe('falhou'); // antes: 'enviado' nos dois 201
    expect(fila.map((x) => x.id).sort()).toEqual([...lista].sort());
  });

  // EDGE-R2-25 (auditoria do Edge R2, PDF cdf7a7e3, 09/12/2026 — V147, V142): "Com 201 pausas, a exceção ao ler o 2º grupo perde
  // o pendente da 1ª parte". A 1ª parte saiu e voltou com um id PENDENTE (espera o pai na nuvem); a leitura do 2º grupo lançou e o
  // `catch` geral devolvia 'falhou' sem gravar nada na fila: o pendente da parte 1 nunca ia para a `sync_fila` (só o ciclo pelo
  // cursor o salvaria). Agora o que cada parte não confirmou vai para a fila LOGO depois da resposta dela, e a leitura que falha põe
  // na fila o grupo dela e os seguintes — o que as partes anteriores confirmaram não volta.
  it('EDGE-R2-25: 201 pausas, a 1ª parte volta com um pendente e a leitura do 2º grupo lança — o pendente e o 2º grupo vão para a fila', async () => {
    const lista = ids(201);
    const pendente = lista[5];
    const corpos: any[] = [];
    const transporte = jest.fn(async (_url: string, pedido: any) => {
      const corpo = JSON.parse(pedido.body);
      corpos.push(corpo);
      const n = corpo.lotes[0].linhas.length;
      return {
        ok: true,
        status: 201,
        json: async () => ({}),
        text: async () =>
          JSON.stringify({ resultado: { produto_pausa_estoque: { aplicadas: n - 1, ignoradas: 1, pendentes: [pendente] } } }),
      };
    });
    const { s, fila, avisos } = montar(transporte, { falharNaLeitura: 2 });
    const situacao = await s.enviarAgora('produto_pausa_estoque', lista, 'pausa(s) por loja');
    expect(corpos.map((c) => c.lotes[0].linhas.length)).toEqual([200]); // a 1ª parte saiu; o 2º grupo não foi lido
    expect(situacao).toBe('falhou');
    // Antes: a fila vazia. Agora o pendente da parte 1 e o id do grupo que não foi lido — e nenhum dos 199 confirmados.
    expect(fila.map((x) => x.id).sort()).toEqual([pendente, lista[200]].sort());
    expect(fila.every((x) => x.tabela === 'produto_pausa_estoque')).toBe(true);
    expect(avisos.some((a) => /199 pausa\(s\) por loja/.test(a))).toBe(true); // a confirmação da parte 1 segue no log
    expect(avisos.some((a) => /1 linha\(s\) sem confirmação/.test(a) && /Connection terminated/.test(a))).toBe(true);
  });

  it('EDGE-R2-25: a fila que não grava numa parte não para as outras — a situação é "falhou" e o log diz quantas ficaram de fora', async () => {
    const lista = ids(201);
    const transporte = jest.fn(async (_url: string, pedido: any) => {
      const linhas = JSON.parse(pedido.body).lotes[0].linhas;
      const primeira = linhas.length === 200;
      return {
        ok: true,
        status: 201,
        json: async () => ({}),
        text: async () =>
          JSON.stringify({
            resultado: {
              produto_pausa_estoque: primeira
                ? { aplicadas: 199, ignoradas: 1, pendentes: [linhas[0].id] }
                : { aplicadas: linhas.length, ignoradas: 0 },
            },
          }),
      };
    });
    const { s, db, avisos } = montar(transporte);
    const executar = db.execute.getMockImplementation()!;
    db.execute.mockImplementation(async (q: any) => {
      if (/insert into sync_fila/.test(dialeto.sqlToQuery(q).sql)) throw new Error('disco cheio (simulado)');
      return executar(q);
    });
    expect(await s.enviarAgora('produto_pausa_estoque', lista, 'pausa(s) por loja')).toBe('falhou');
    expect(transporte).toHaveBeenCalledTimes(2); // a 2ª parte saiu mesmo com a fila da 1ª falhando
    expect(avisos.some((a) => /1 linha\(s\) sem confirmação da nuvem e a fila de reenvio não gravou/.test(a) && /disco cheio/.test(a))).toBe(true);
  });

  it('a rede pelo cliente compartilhado do servidor da loja (V121, ERR-1423): nenhum `fetch` solto', () => {
    const fonte = readFileSync(join(__dirname, 'edge-flash-sync.service.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    expect(fonte.match(/(?<![\w.$])fetch\(/g) ?? []).toEqual([]);
    expect(fonte).toMatch(/chamarANuvem\(/);
  });

  it('a parte cheia (200 linhas) é envio rápido para a regra da nuvem; 201 não é (é a conta do `LINHAS_DO_ENVIO_RAPIDO`)', () => {
    const lote = (n: number) => [{ tabela: 'produto', linhas: Array.from({ length: n }, () => ({ id: randomUUID() })) }];
    const assin = { seq: seqDoEnvioRapido(), ts: new Date().toISOString(), sig: 'x' };
    expect(ehEnvioRapido(lote(200), assin)).toBe(true);
    expect(ehEnvioRapido(lote(201), assin)).toBe(false);
  });
});
