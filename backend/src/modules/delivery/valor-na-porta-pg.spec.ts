import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import * as schema from '../../db/schema';
import { pagoOuSemCusto, pedidoSemCusto, sqlPagoOuSemCusto, sqlPedidoSemCusto } from './valor-na-porta';
import { CASOS_NA_PORTA } from './valor-na-porta.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONSULTA DO PEDIDO SEM CUSTO contra a conta do servidor, caso a caso, em pedidos gravados (V74 e V84). A rotina que finaliza
// sozinha o entregue (AE-14) e a gaveta do acerto escolhem os pedidos pela consulta; a gravação confere pela conta. Se as duas
// divergissem, a rotina pegaria sempre o mesmo pedido que a gravação recusa — ou deixaria para trás o que ela aceitaria.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('valor-na-porta-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('o pedido sem custo: a consulta diz o mesmo que a conta (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await repetirNaCorridaDeCatalogo(() => pool.query(s, p))).rows;
  const t = randomUUID();
  const casos = CASOS_NA_PORTA.filter((c) => !c.soNaMemoria);
  const ids: string[] = [];

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste sem custo')`, [t]);
    for (const { pedido: p } of casos) {
      const [linha] = await q(
        `insert into pedido_externo (tenant_id, canal, tipo, status, total, desconto, descontos, pago, status_pagamento, pagamentos, sinal_valor, sinal_status)
         values ($1, 'cardapio', 'entrega', 'entregue', $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8, $9) returning id::text as id`,
        [
          t,
          p.total,
          p.desconto,
          p.descontos == null ? null : JSON.stringify(p.descontos),
          p.pago,
          p.statusPagamento,
          p.pagamentos == null ? null : JSON.stringify(p.pagamentos),
          p.sinalValor ?? null,
          p.sinalStatus ?? null,
        ],
      );
      ids.push(linha.id);
    }
  });

  afterAll(async () => {
    await pool.query('delete from pedido_externo where tenant_id = $1', [t]).catch(() => {});
    await pool.query('delete from empresa where id = $1', [t]).catch(() => {});
    await pool.end();
  });

  it.each(casos.map((c, i) => [c.nome, c, i] as const))('%s', async (_nome, c, i) => {
    // Pela consulta escrita à mão (a rotina do AE-14, com o apelido) e pela do Drizzle (a gaveta do acerto, sem apelido).
    const [comApelido] = (await db.execute(sql`select ${sqlPedidoSemCusto('p')} as sem, ${sqlPagoOuSemCusto('p')} as sozinho from pedido_externo p where p.id = ${ids[i]}::uuid`)).rows;
    expect(comApelido).toEqual({ sem: c.semCusto, sozinho: c.finalizaSozinho });
    const [semApelido] = await db
      .select({ sem: sqlPedidoSemCusto(), sozinho: sqlPagoOuSemCusto() })
      .from(schema.pedidoExterno)
      .where(eq(schema.pedidoExterno.id, ids[i]));
    expect(semApelido).toEqual({ sem: c.semCusto, sozinho: c.finalizaSozinho });
    // E a conta sobre a linha que o banco devolveu (o numérico volta como texto; o jsonb, como lista).
    const [linha] = await db.select().from(schema.pedidoExterno).where(eq(schema.pedidoExterno.id, ids[i]));
    expect({ sem: pedidoSemCusto(linha), sozinho: pagoOuSemCusto(linha) }).toEqual({ sem: c.semCusto, sozinho: c.finalizaSozinho });
    const [crua] = await q('select * from pedido_externo where id = $1', [ids[i]]);
    expect({ sem: pedidoSemCusto(crua), sozinho: pagoOuSemCusto(crua) }).toEqual({ sem: c.semCusto, sozinho: c.finalizaSozinho });
  });

  it('a consulta serve de filtro: volta o que está pago ou saiu de graça, e só isso', async () => {
    const achados = await db
      .select({ id: schema.pedidoExterno.id })
      .from(schema.pedidoExterno)
      .where(sql`${schema.pedidoExterno.tenantId} = ${t}::uuid and ${sqlPagoOuSemCusto()}`);
    const esperados = ids.filter((_, i) => casos[i].finalizaSozinho);
    expect(achados.map((x: any) => x.id).sort()).toEqual([...esperados].sort());
  });
});
