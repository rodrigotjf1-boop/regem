import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CloudFallbackProcessor } from './cloud-fallback.processor';
import { EdgePedidosProcessor } from './edge-pedidos.processor';

/* eslint-disable @typescript-eslint/no-explicit-any */

// TOTENS A PAGAR NÃO TRAVAM O ACEITE (V84; INT-R1-09 da auditoria de Integrações, 28/11/2026) — Postgres (TEST_PG_URL). O
// servidor da loja e o resgate da nuvem liam os N `novo` mais antigos e só DEPOIS pulavam o totem que espera pagamento: com o
// lote cheio deles, o iFood pago atrás nunca era aceito. O teste usa o lote de 3 com 3 totens na frente (o caso dos 50).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fila-do-aceite-totem-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('totens que esperam pagamento não tomam o lote do aceite', () => {
  let pool: Pool;
  const q = (s: string, p: any[] = []) => pool.query(s, p);
  const antes = { edge: process.env.EDGE_MODE, loja: process.env.EDGE_UNIDADE_ID };
  const criadas: string[] = [];
  const log = { warn: () => undefined, log: () => undefined, error: () => undefined };

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    // Tabela só-nuvem ausente no banco do CI (montado como servidor local).
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`).catch((e: any) => {
      // Em paralelo, quem perde a corrida do `create table if not exists` recebe 23505/42P07 — é "já existe" (ERR-128).
      if (!['23505', '42P07'].includes(e?.code)) throw e;
    });
  });
  afterAll(async () => {
    for (const [k, v] of [['EDGE_MODE', antes.edge], ['EDGE_UNIDADE_ID', antes.loja]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    for (const t of criadas) {
      await q('delete from pedido_externo where tenant_id = $1', [t]).catch(() => {});
      await q('delete from edge_status where tenant_id = $1', [t]).catch(() => {});
      await q('delete from equipamento where tenant_id = $1', [t]).catch(() => {});
    }
    await pool.end();
  });

  /** A loja com 2 totens em dinheiro "a pagar" e 1 retido de cartão (os mais antigos) e o iFood pago atrás deles. */
  async function lojaComTotensNaFrente() {
    const t = randomUUID();
    const u = randomUUID();
    await q(`insert into empresa (id, nome) values ($1,'teste fila do aceite')`, [t]);
    criadas.push(t);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [u, t]);
    const pedido = async (canal: string, minutos: number, pago: boolean, forma: string | null) =>
      (await q(`insert into pedido_externo (tenant_id, unidade_id, canal, external_id, status, pago, forma_pagamento, criado_em, itens, total)
                values ($1,$2,$3,$4,'novo',$5,$6, now() - ($7 || ' minutes')::interval, '[]'::jsonb, 10) returning id`,
        [t, u, canal, randomUUID(), pago, forma, String(minutos)])).rows[0].id as string;
    const totens = [await pedido('totem', 30, false, 'dinheiro'), await pedido('totem', 25, false, 'dinheiro'), await pedido('totem', 20, false, 'credito')];
    const ifood = await pedido('ifood', 8, true, 'online');
    return { t, u, totens, ifood };
  }

  it('servidor da loja: o iFood pago atrás de 3 totens a pagar é aceito no primeiro ciclo', async () => {
    const x = await lojaComTotensNaFrente();
    const aceitos: string[] = [];
    process.env.EDGE_MODE = 'true';
    process.env.EDGE_UNIDADE_ID = x.u;
    const p = new EdgePedidosProcessor(drizzle(pool, { schema }) as any, {
      aceitar: async (_t: string, _a: any, id: string) => {
        aceitos.push(id);
        await q("update pedido_externo set status = 'confirmado' where id = $1", [id]);
      },
      totemAposPagamento: async () => true,
    } as any);
    (p as any).logger = log;
    p.lote = 3;
    await p.processar();
    expect(aceitos).toEqual([x.ifood]);
  });

  it('resgate da nuvem (servidor da loja caído): o iFood pago atrás de 3 totens a pagar é resgatado no primeiro ciclo', async () => {
    const x = await lojaComTotensNaFrente();
    await q(`insert into equipamento (tenant_id, unidade_id, nome, token, tipo, ativo, last_push_ts)
             values ($1,$2,'Servidor',$3,'servidor_local',true, now() - interval '1 day')`, [x.t, x.u, 'tok-' + randomUUID()]);
    await q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, versao, recebido_em) values ($1,$2,$3,'1.30.0', now() - interval '10 minutes')`, [randomUUID(), x.t, x.u]);
    const aceitos: string[] = [];
    delete process.env.EDGE_MODE;
    const p = new CloudFallbackProcessor(drizzle(pool, { schema }) as any, {
      aceitar: async (_t: string, _a: any, id: string) => {
        aceitos.push(id);
        await q("update pedido_externo set status = 'confirmado' where id = $1", [id]);
      },
      totemAposPagamento: async () => true,
    } as any);
    (p as any).logger = log;
    (p as any).lote = 3;
    await p.processar([x.t]);
    expect(aceitos).toEqual([x.ifood]);
  });
});
