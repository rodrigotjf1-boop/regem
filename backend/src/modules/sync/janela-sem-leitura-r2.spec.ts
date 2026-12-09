import { randomUUID } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R2-21 (auditoria do Edge R2, PDF cdf7a7e3, 09/12/2026): "A restauração e o retrato omitem ou incluem registros fora da
// janela quando a leitura da janela falha". Janela configurada de 90 dias; a leitura de `empresa.mirror_dias` falha (erro
// transitório da consulta) e `mirrorDias()` caía em 60 — o `catch` engolia tudo. O arquivo da restauração saía SEM a comanda de
// 75 dias e terminava com `__fim=true` (a loja aplica como completo). Ao contrário (janela de 30 com a falha), saía COM a comanda
// de 45 dias, fora da janela. O mesmo nos deltas (recebimento e restauração) e na conferência rápida dos pedidos.
// Agora: a coluna que ainda não existe (42703) continua no padrão 60; a falha transitória repete a leitura uma vez e, se falhar
// de novo, o arquivo termina SEM o `__fim` (a loja descarta) e os deltas/conferência respondem 503 (a loja tenta de novo).
//
// Postgres de verdade (TEST_PG_URL); tudo filtrado pelas empresas do teste (o CI divide o banco entre as specs). A falha é
// simulada no `pool.query` do teste, só na leitura da janela.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('janela-sem-leitura-r2.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

type Falha = { restam: number; code?: string };

/** Um pool cujo `query` falha nas próximas `falha.restam` leituras da janela (as outras consultas passam). */
function poolComFalhaNaJanela(falha: Falha): Pool {
  const pool = new Pool({ connectionString: URL_PG, max: 3 });
  const original = pool.query.bind(pool) as (...a: any[]) => any;
  (pool as any).query = (cfg: any, ...resto: any[]) => {
    const texto = String(typeof cfg === 'string' ? cfg : cfg?.text ?? '');
    if (/select mirror_dias from empresa/.test(texto) && falha.restam > 0) {
      falha.restam--;
      const e: any = new Error('canceling statement due to statement timeout (simulado)');
      if (falha.code) e.code = falha.code;
      return Promise.reject(e);
    }
    return original(cfg, ...resto);
  };
  return pool;
}

/** O arquivo da restauração como o servidor da loja recebe (NDJSON gzip): as linhas por tabela e se chegou o `__fim`. */
async function arquivo(svc: SyncService, tenantId: string): Promise<{ fim: boolean; tb: Record<string, any[]> }> {
  const chunks: Buffer[] = [];
  const res: any = new PassThrough();
  res.setHeader = () => undefined;
  res.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
  const fim = new Promise((r) => res.on('end', r));
  await svc.snapshot(tenantId, res);
  await fim;
  const objs = gunzipSync(Buffer.concat(chunks))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const tb: Record<string, any[]> = {};
  let atual = '';
  let temFim = false;
  for (const o of objs) {
    if (o.__t) atual = o.__t;
    else if (o.__fim) temFim = true;
    else (tb[atual] ??= []).push(o);
  }
  return { fim: temFim, tb };
}

const ids = (linhas: any[] | undefined) => new Set((linhas ?? []).map((l) => String(l.id)));

async function status503(p: Promise<unknown>): Promise<number | 'resolveu' | string> {
  try {
    await p;
    return 'resolveu';
  } catch (e: any) {
    return e instanceof HttpException ? e.getStatus() : `outro erro: ${e?.message ?? e}`;
  }
}

descrever('EDGE-R2-21 — a janela do espelho que não pôde ser lida nunca vira o padrão 60 calado', () => {
  let base: Pool;
  const T90 = randomUUID();
  const T30 = randomUUID();
  const U90 = randomUUID();
  const U30 = randomUUID();
  const C75 = randomUUID(); // T90: fechada há 75 dias — DENTRO da janela de 90, FORA da de 60
  const I75 = randomUUID();
  const C100 = randomUUID(); // T90: fechada há 100 dias — fora de qualquer uma
  const C45 = randomUUID(); // T30: fechada há 45 dias — FORA da janela de 30, DENTRO da de 60
  const avisos: string[] = [];

  beforeAll(async () => {
    base = new Pool({ connectionString: URL_PG, max: 2 });
    const c = await base.connect();
    try {
      await c.query('begin');
      // Os carimbos de data ficam como gravados (o gatilho do sync não troca a data de quem chega pelo sync).
      await c.query(`select set_config('regem.sync', 'on', true)`);
      await c.query(`insert into empresa (id, nome, mirror_dias) values ($1, 'Teste EDGE-R2-21 (90)', 90), ($2, 'Teste EDGE-R2-21 (30)', 30)`, [T90, T30]);
      await c.query(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja 90'), ($3, $4, 'Loja 30')`, [U90, T90, U30, T30]);
      const d = (dias: number) => `now() - interval '${dias} days'`;
      const comanda = (id: string, t: string, u: string, dias: number) =>
        c.query(
          `insert into comanda (id, tenant_id, unidade_id, status, aberta_em, fechada_em, created_at, updated_at)
           values ($1, $2, $3, 'fechada', ${d(dias)}, ${d(dias)}, ${d(dias)}, ${d(dias)})`,
          [id, t, u],
        );
      await comanda(C75, T90, U90, 75);
      await comanda(C100, T90, U90, 100);
      await comanda(C45, T30, U30, 45);
      await c.query(
        `insert into comanda_item (id, tenant_id, comanda_id, descricao, quantidade, preco_unitario, created_at, updated_at)
         values ($1, $2, $3, 'Item de 75 dias', 1, 30, ${d(75)}, ${d(75)})`,
        [I75, T90, C75],
      );
      await c.query('commit');
    } catch (e) {
      await c.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
    const r = await base.query(`select (now() - created_at) > interval '74 days' as velho from comanda where id = $1`, [C75]);
    expect(r.rows[0].velho).toBe(true);
  });

  afterAll(async () => {
    if (!base) return;
    for (const t of ['comanda_item', 'comanda', 'sync_marcador', 'unidade'])
      await base.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [[T90, T30]]).catch(() => undefined);
    await base.query('delete from empresa where id = any($1::uuid[])', [[T90, T30]]).catch(() => undefined);
    await base.end();
  });

  /** Um SyncService com a leitura da janela falhando como pedido; o logger guarda os avisos. */
  function servico(falha: Falha) {
    const pool = poolComFalhaNaJanela(falha);
    const svc = new SyncService(drizzle(pool, { schema }) as any);
    const anotar = (m: unknown) => avisos.push(String(m));
    (svc as any).logger = { log: () => undefined, warn: anotar, error: anotar, debug: () => undefined, verbose: () => undefined };
    return { svc, pool };
  }

  it('o cenário do auditor: janela de 90, a leitura falha sempre — o arquivo NÃO termina com o __fim (a loja descarta)', async () => {
    const { svc, pool } = servico({ restam: 99, code: '57014' });
    try {
      const a = await arquivo(svc, T90);
      // Antes: __fim=true e a comanda de 75 dias fora (a loja aplicava como completo, sem ela).
      expect({ fim: a.fim, temC75: ids(a.tb.comanda).has(C75) }).toEqual({ fim: false, temC75: false });
      expect(avisos.some((m) => /janela do espelho/i.test(m))).toBe(true);
    } finally {
      await pool.end();
    }
  });

  it('ao contrário: janela de 30, a leitura falha sempre — o arquivo não sai "completo" com a comanda de 45 dias', async () => {
    const { svc, pool } = servico({ restam: 99, code: '57014' });
    try {
      const a = await arquivo(svc, T30);
      // Antes: __fim=true COM a comanda de 45 dias (fora da janela de 30).
      expect(a.fim).toBe(false);
    } finally {
      await pool.end();
    }
  });

  it('a falha de passagem: a leitura falha UMA vez, repete e o arquivo sai completo com a janela de 90', async () => {
    const falha = { restam: 1 };
    const { svc, pool } = servico(falha);
    try {
      const a = await arquivo(svc, T90);
      expect(falha.restam).toBe(0); // a falha aconteceu
      expect({
        fim: a.fim,
        temC75: ids(a.tb.comanda).has(C75),
        temI75: ids(a.tb.comanda_item).has(I75),
        temC100: ids(a.tb.comanda).has(C100),
      }).toEqual({ fim: true, temC75: true, temI75: true, temC100: false });
    } finally {
      await pool.end();
    }
  });

  it('a coluna que ainda não existe (42703) continua no padrão 60 — o arquivo sai completo pela janela padrão', async () => {
    const { svc, pool } = servico({ restam: 99, code: '42703' });
    try {
      const a90 = await arquivo(svc, T90);
      const a30 = await arquivo(svc, T30);
      expect({ fim90: a90.fim, temC75: ids(a90.tb.comanda).has(C75), fim30: a30.fim, temC45: ids(a30.tb.comanda).has(C45) }).toEqual({
        fim90: true,
        temC75: false,
        fim30: true,
        temC45: true,
      });
    } finally {
      await pool.end();
    }
  });

  it('nos deltas (recebimento e restauração) a falha que persiste é 503 — nunca a janela padrão calada', async () => {
    const { svc, pool } = servico({ restam: 99, code: '57014' });
    try {
      // Antes: os dois resolviam com a janela de 60 (sem a comanda de 75 dias; com a de 45 na janela de 30).
      expect(await status503(svc.pull(T90, undefined, {}))).toBe(503);
      expect(await status503(svc.restore(T30))).toBe(503);
    } finally {
      await pool.end();
    }
  });

  it('nos deltas, a falha de passagem repete a leitura e traz a janela configurada', async () => {
    const { svc, pool } = servico({ restam: 1 });
    try {
      const r: any = await svc.pull(T90, undefined, {});
      expect({ temC75: ids(r.tabelas.comanda).has(C75), temC100: ids(r.tabelas.comanda).has(C100) }).toEqual({ temC75: true, temC100: false });
      const falha30 = servico({ restam: 1 });
      try {
        const r30: any = await falha30.svc.restore(T30);
        expect(ids(r30.tabelas.comanda).has(C45)).toBe(false);
      } finally {
        await falha30.pool.end();
      }
    } finally {
      await pool.end();
    }
  });

  it('a conferência rápida dos pedidos também responde 503 com a janela sem leitura', async () => {
    const { svc, pool } = servico({ restam: 99, code: '57014' });
    try {
      expect(await status503(svc.pedidosPendentes(T90))).toBe(503);
    } finally {
      await pool.end();
    }
  });
});
