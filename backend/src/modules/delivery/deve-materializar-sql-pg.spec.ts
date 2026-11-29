import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { deveMaterializar, sqlForaOTotemAPagar } from './deve-materializar';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A REGRA DO TOTEM é uma só nos dois lados (V74; INT-R1-09): o que a leitura dos processadores tira (`sqlForaOTotemAPagar`) é
// exatamente o que `deveMaterializar` recusa — para cada canal, pago, forma e configuração da empresa. Postgres (TEST_PG_URL).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('deve-materializar-sql-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('a regra do totem na leitura é a mesma do deveMaterializar', () => {
  let pool: Pool;
  const q = (s: string, p: any[] = []) => pool.query(s, p);
  const criadas: string[] = [];

  beforeAll(() => {
    pool = new Pool({ connectionString: URL_PG });
  });
  afterAll(async () => {
    for (const t of criadas) {
      await q('delete from pedido_externo where tenant_id = $1', [t]).catch(() => {});
      await q('delete from delivery_config where tenant_id = $1', [t]).catch(() => {});
    }
    await pool.end();
  });

  // undefined = a empresa sem linha de configuração (vale "produz só depois de pagar").
  it.each([[true], [false], [undefined]])('configuração da empresa: produz só depois de pagar = %s', async (apos) => {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1,'teste regra do totem')`, [t]);
    criadas.push(t);
    if (apos !== undefined)
      await q(`insert into delivery_config (tenant_id, unidade_id, totem_producao_apos_pagamento) values ($1, null, $2)`, [t, apos]);
    const casos: { canal: string; pago: boolean | null; forma: string | null }[] = [];
    for (const canal of ['totem', 'TOTEM', 'ifood'])
      for (const pago of [true, false, null])
        for (const forma of ['dinheiro', ' Dinheiro ', 'credito', 'pix', '', null]) casos.push({ canal, pago, forma });
    const ids: string[] = [];
    for (const c of casos)
      ids.push((await q(`insert into pedido_externo (tenant_id, canal, external_id, status, pago, forma_pagamento, itens, total)
                         values ($1,$2,$3,'novo',$4,$5,'[]'::jsonb,10) returning id`, [t, c.canal, randomUUID(), c.pago ?? false, c.forma])).rows[0].id);
    // `pago` é not null no banco: o caso null vira false nos dois lados.
    const db = drizzle(pool, { schema }) as any;
    const passam = new Set(
      (await db.select({ id: schema.pedidoExterno.id }).from(schema.pedidoExterno)
        .where(and(eq(schema.pedidoExterno.tenantId, t), inArray(schema.pedidoExterno.id, ids), sqlForaOTotemAPagar())))
        .map((r: any) => String(r.id)),
    );
    const divergentes = casos
      .map((c, i) => ({ ...c, sql: passam.has(ids[i]), ts: deveMaterializar({ canal: c.canal, pago: c.pago ?? false, formaPagamento: c.forma }, apos ?? true) }))
      .filter((c) => c.sql !== c.ts);
    expect(divergentes).toEqual([]);
  });
});
