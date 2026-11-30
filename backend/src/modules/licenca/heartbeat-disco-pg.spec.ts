import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { LicencaService } from './licenca.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DP-4 (conferência da rodada 2 do edge, 30/11/2026 — vizinho do EDGE-R2-14): só a batida do FIM do ciclo (`comSaude`) mede o
// disco. A batida antecipada (ciclo anterior longo, restauração) gravava `disco_livre_mb = null` por cima da medida: entre ela e
// a batida seguinte, a tela do servidor dizia "medição indisponível" e o vigia fechava o "disco baixo" como recuperado para
// reabri-lo um minuto depois — justo nos ciclos longos, quando o disco importa. Postgres real (a regra é o `on conflict`).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('heartbeat-disco-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

descrever('heartbeat — a batida antecipada não apaga o disco medido (DP-4)', () => {
  let pool: Pool;
  let licenca: LicencaService;
  const q = (s: string, p: any[] = []) => pool.query(s, p);
  const criadas: string[] = [];

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    // Só-nuvem, ausente no banco do CI (montado como servidor local): a batida grava nela.
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`);
    // No CI as specs dividem o banco e mais de dez criam a `edge_heartbeat` cada uma com as SUAS colunas (ERR-329): se outra
    // chegou antes, o `if not exists` não acrescenta nada e o insert do serviço falhava ("ativacao_id não existe"). Garante as
    // colunas que o `heartbeat` grava, qualquer que seja quem criou a tabela.
    for (const [col, tipo] of [
      ['id', 'uuid default gen_random_uuid()'], // o `impressao-fila.spec` cria a tabela sem o id; o Drizzle manda `id` (default)
      ['ativacao_id', 'uuid'], ['tenant_id', 'uuid'], ['unidade_id', 'uuid'], ['versao', 'text'], ['estado', 'text'],
      ['ultimo_sync', 'timestamptz'], ['disco_livre_mb', 'integer'], ['clientes', 'integer'], ['fingerprint', 'text'],
      ['saude', 'jsonb'], ['erro', 'text'], ['recebido_em', 'timestamptz not null default now()'],
    ])
      await q(`alter table edge_heartbeat add column if not exists ${col} ${tipo}`);
    licenca = new LicencaService(drizzle(pool, { schema }) as any, {} as any, {} as any);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of criadas) {
      await q('delete from edge_status where tenant_id = $1', [t]).catch(() => {});
      await q('delete from edge_heartbeat where tenant_id = $1', [t]).catch(() => {});
      await q('delete from empresa where id = $1', [t]).catch(() => {});
    }
    await pool.end();
  });

  const disco = async (eq: string) =>
    (await q('select disco_livre_mb from edge_status where equipamento_id = $1', [eq])).rows[0]?.disco_livre_mb ?? null;

  it('rica com 300 → leve (sem disco) continua 300 → rica que não mediu grava null; edge antigo com o disco vale', async () => {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste disco da batida')`, [t]);
    criadas.push(t);
    const eq = randomUUID();
    const base = { versao: '1.30.17', estado: 'sync_ok' };
    await licenca.heartbeat(t, null, { ...base, comSaude: true, discoLivreMb: 300, saude: {} }, eq);
    expect(await disco(eq)).toBe(300);
    // A batida antecipada do daemon: `comSaude: false` e sem o disco.
    await licenca.heartbeat(t, null, { ...base, comSaude: false }, eq);
    expect(await disco(eq)).toBe(300); // antes: null — "medição indisponível" e o vigia fechava o aviso
    // A do fim do ciclo que não conseguiu medir: null (EDGE-R2-14, nunca 0).
    await licenca.heartbeat(t, null, { ...base, comSaude: true, saude: {} }, eq);
    expect(await disco(eq)).toBeNull();
    // Edge antigo (sem o `comSaude`) que mandou o disco: vale.
    await licenca.heartbeat(t, null, { ...base, discoLivreMb: 120 }, eq);
    expect(await disco(eq)).toBe(120);
  });
});
