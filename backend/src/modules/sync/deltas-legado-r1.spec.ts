import { randomUUID } from 'node:crypto';
import 'reflect-metadata';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Laterais da integração da auditoria do Edge (PDF 345cb252, 08/12/2026) no recebimento pela nuvem (`deltas()`):
// - Z-L3 (suspeita da frente B, conferida e NÃO é defeito — este teste fica de guarda): o recebimento LEGADO — o servidor da loja
//   que não manda `cursores` (daemon anterior a 29/08/2026, #393) — completa os empatados da borda por `= borda`. A suspeita era a
//   borda chegar do driver como `Date` (milissegundos) com a coluna em microssegundos: com mais de 1.000 linhas no mesmo
//   milissegundo, nada casaria e a mesma página voltaria para sempre. Mas o Drizzle troca o tradutor de datas do `pg` (a data volta
//   em TEXTO, com os microssegundos): o `= borda` casa as empatadas e o cursor sai com os microssegundos — o daemon antigo o guarda
//   em texto (`sync_state.valor`). Se o tradutor mudar, este teste reprova.
// - Z-L1: o filtro da loja ia duas vezes na consulta keyset.
//
// Postgres de verdade (TEST_PG_URL); tudo da empresa do teste (o CI divide o banco entre as specs).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('deltas-legado-r1.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

const CLIENTE = { tabela: 'cliente', direcao: 'ambos', cursor: 'atualizado_em' } as any;
const DESPERDICIO = { tabela: 'desperdicio', direcao: 'ambos', cursor: 'updated_at' } as any;

descrever('o recebimento pela nuvem (deltas): Z-L3 e Z-L1', () => {
  let pool: Pool;
  let svc: SyncService;
  const textos: string[] = [];
  const T = randomUUID();
  const U = randomUUID();
  const EMPATE = '2026-12-01T10:00:00.123456Z';
  const empatados = Array.from({ length: 1001 }, () => randomUUID());
  const seguinte = randomUUID(); // no instante EXATO do milissegundo seguinte ao do empate
  const depois = randomUUID();

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, max: 2 });
    const db: any = drizzle(pool, { schema });
    // O texto de cada consulta, para o Z-L1 (o mesmo dialeto do app).
    const dialeto = new PgDialect();
    const executar = db.execute.bind(db);
    db.execute = (q: any) => {
      try {
        textos.push(dialeto.sqlToQuery(q).sql);
      } catch {
        textos.push(String(q));
      }
      return executar(q);
    };
    svc = new SyncService(db);
    const c = await pool.connect();
    try {
      await c.query('begin');
      // As datas ficam como gravadas (o gatilho do sync não troca a data de quem chega pelo sync).
      await c.query(`select set_config('regem.sync', 'on', true)`);
      await c.query(`insert into empresa (id, nome) values ($1, 'Teste Z-L3')`, [T]);
      await c.query(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja Z-L3')`, [U, T]);
      // 1.001 clientes no MESMO instante, em microssegundos — a gravação em massa (o mesmo `now()` da transação).
      await c.query(
        `insert into cliente (id, tenant_id, nome, origem_id, criado_em, atualizado_em)
         select x.id, $2, 'Cliente ' || x.n, x.id::text, $3::timestamptz, $3::timestamptz
           from unnest($1::uuid[]) with ordinality as x(id, n)`,
        [empatados, T, EMPATE],
      );
      await c.query(
        `insert into cliente (id, tenant_id, nome, origem_id, criado_em, atualizado_em)
         values ($1::uuid, $3, 'Seguinte', $1::uuid::text, $4::timestamptz, $4::timestamptz),
                ($2::uuid, $3, 'Depois', $2::uuid::text, $5::timestamptz, $5::timestamptz)`,
        [seguinte, depois, T, '2026-12-01T10:00:00.124Z', '2026-12-01T10:00:00.200Z'],
      );
      await c.query('commit');
    } catch (e) {
      await c.query('rollback');
      throw e;
    } finally {
      c.release();
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('Z-L3 (guarda): o servidor sem `cursores` passa da borda com 1.001 linhas no mesmo milissegundo e recebe o que veio depois', async () => {
    const recebidos = new Set<string>();
    let desde: any = '2026-12-01T09:00:00Z';
    let primeiroCursor: unknown = null;
    let voltas = 0;
    let terminou = false;
    for (; voltas < 6; voltas++) {
      const r: any = await (svc as any).deltas(T, [CLIENTE], desde, undefined, null);
      const linhas: any[] = r.tabelas.cliente ?? [];
      for (const l of linhas) recebidos.add(String(l.id));
      // O daemon antigo guarda o cursor como ele chega no JSON da resposta (em texto, no `sync_state`).
      desde = JSON.parse(JSON.stringify({ c: r.proximoCursor })).c;
      if (voltas === 0) primeiroCursor = desde;
      if (!linhas.length) {
        terminou = true;
        break;
      }
    }
    // A página que saturou no empate devolve o cursor COM os microssegundos da borda (a data em texto) — com a borda em
    // milissegundos, a consulta seguinte traria as mesmas linhas para sempre.
    expect(String(primeiroCursor)).toContain('.123456');
    expect(recebidos.has(seguinte)).toBe(true);
    expect(recebidos.has(depois)).toBe(true);
    expect(empatados.filter((id) => !recebidos.has(id))).toEqual([]);
    expect(terminou).toBe(true);
    expect(new Date(desde).getTime()).toBeGreaterThanOrEqual(new Date('2026-12-01T10:00:00.200Z').getTime());
  });

  it('Z-L3 (guarda): a página que não satura segue como antes (controle)', async () => {
    const r: any = await (svc as any).deltas(T, [CLIENTE], '2026-12-01T10:00:00.150Z', undefined, null);
    expect((r.tabelas.cliente ?? []).map((l: any) => String(l.id))).toEqual([depois]);
  });

  it('Z-L1: a consulta keyset leva o filtro da loja uma vez só (antes: duas)', async () => {
    textos.length = 0;
    await (svc as any).deltas(T, [DESPERDICIO], '2026-12-01T09:00:00Z', {}, U);
    const consulta = textos.find((s) => /from "desperdicio"/.test(s) && /order by/.test(s));
    expect(consulta).toBeDefined();
    const vezes = (consulta!.match(/\("unidade_id" = \$\d+ or "unidade_id" is null\)/g) ?? []).length;
    expect(vezes).toBe(1);
  });
});
