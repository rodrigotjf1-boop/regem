import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { EtiquetaValidadeService } from './etiqueta-validade.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ETIQUETAS DE VALIDADE — auditoria do Estoque do prompt único ("Rodada 1", IDs EST-R1-21..50), contra Postgres (TEST_PG_URL):
//  • EST-R1-31 — o mesmo insumo de rede em duas lojas, lote A1 na loja A (6 kg, vence 23/02) e B1 na loja B (7 kg, vence 28/02): a
//    gaveta da loja A oferecia A1 e B1 e a geração criava a etiqueta da loja A ligada a B1 (5 dias a mais). Agora o lote (e o insumo)
//    tem de servir à loja da etiqueta — "da loja OU sem loja" (V4) — ao LISTAR, ao LER a fonte e de novo na TRANSAÇÃO.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('etiquetas-est1-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

descrever('etiquetas de validade, auditoria do Estoque do prompt único (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const aud = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const etiquetas = new EtiquetaValidadeService(db, aud, eventos, new DesperdicioService(db)) as any;
  let lojaA: string;
  let lojaB: string;

  async function insumo(nome: string, unidadeId: string | null, validade: string | null = null) {
    const [{ id }] = await q(
      `insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida, validade) values ($1, $2, $3, 'kg', $4) returning id`,
      [T, unidadeId, `${nome} ${randomUUID().slice(0, 4)}`, validade],
    );
    return id as string;
  }
  async function loteDe(item: string, unidadeId: string | null, codigo: string, qtd: number, validade: string) {
    const [{ id }] = await q(
      `insert into lote (tenant_id, item_id, unidade_id, codigo, validade, quantidade, entrada) values ($1, $2, $3, $4, $5, $6, '2026-12-01') returning id`,
      [T, item, unidadeId, codigo, validade, qtd],
    );
    return id as string;
  }
  const etiquetasDoTenant = async () =>
    q(`select unidade_id, lote_id, validade::text as validade from etiqueta_validade where tenant_id = $1 order by created_at`, [T]);

  beforeAll(async () => {
    // Como NUVEM (V44): a via da etiqueta pergunta se a loja tem servidor local (`edge_status`/`edge_heartbeat`, só da nuvem).
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
    await q(`insert into empresa (id, nome) values ($1, 'teste etiquetas est1')`, [T]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
  });
  afterEach(async () => {
    for (const t of ['impressao_job', 'etiqueta_validade', 'movimento_lote', 'lote', 'item_estoque'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
  });
  afterAll(async () => {
    for (const t of ['impressao_job', 'etiqueta_validade', 'movimento_lote', 'lote', 'item_estoque', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('EST-R1-31: a loja A não lista nem gera etiqueta do lote da loja B (insumo de rede); o lote sem loja serve às duas', async () => {
    const queijo = await insumo('Queijo de rede', null);
    const a1 = await loteDe(queijo, lojaA, 'A1', 6, '2027-02-23');
    const b1 = await loteDe(queijo, lojaB, 'B1', 7, '2027-02-28');
    const antigo = await loteDe(queijo, null, 'L0', 2, '2027-03-05'); // lote de antes da mig 246, sem loja
    // O controle do auditor: insumo exclusivo da B, com lote na B — e um insumo exclusivo da B com a validade no cadastro.
    const molhoDaB = await insumo('Molho da B', lojaB);
    await loteDe(molhoDaB, lojaB, 'BX', 3, '2027-02-20');
    const fermentoDaB = await insumo('Fermento da B', lojaB, '2027-04-01');

    // LISTAR: a gaveta da loja A oferece A1 e o lote sem loja — nunca B1 (antes vinham A1 e B1) nem o insumo exclusivo da B.
    const fa: any = await etiquetas.fontes(T, lojaA);
    expect(fa.lotes.map((l: any) => l.codigo)).toEqual(['A1', 'L0']);
    expect(fa.itens.map((i: any) => i.id)).not.toContain(fermentoDaB);
    const fb: any = await etiquetas.fontes(T, lojaB);
    expect(fb.lotes.map((l: any) => l.codigo)).toEqual(['BX', 'B1', 'L0']);
    expect(fb.itens.map((i: any) => i.id)).toContain(fermentoDaB);

    // LER A FONTE: o lote B1 pedido pela loja A → 404, nada gravado (antes: etiqueta da loja A ligada a B1, vencendo em 28/02).
    await expect(etiquetas.criar(T, null, { loteId: b1, tipoUso: 'novo', quantidade: 1 }, lojaA)).rejects.toMatchObject({ status: 404 });
    await expect(etiquetas.criar(T, null, { itemId: fermentoDaB, tipoUso: 'novo', quantidade: 1 }, lojaA)).rejects.toMatchObject({ status: 404 });
    expect(await etiquetasDoTenant()).toEqual([]);

    // O lote da própria loja e o sem loja: a etiqueta da A com a validade DAQUELA entrega.
    await etiquetas.criar(T, null, { loteId: a1, tipoUso: 'novo', quantidade: 1 }, lojaA);
    await etiquetas.criar(T, null, { loteId: antigo, tipoUso: 'novo', quantidade: 1 }, lojaA);
    expect(await etiquetasDoTenant()).toEqual([
      { unidade_id: lojaA, lote_id: a1, validade: '2027-02-23' },
      { unidade_id: lojaA, lote_id: antigo, validade: '2027-03-05' },
    ]);
  });

  it('EST-R1-31: o lote que passou a ser da loja B entre a leitura e a transação não gera a etiqueta da loja A', async () => {
    const queijo = await insumo('Queijo de rede', null);
    const a2 = await loteDe(queijo, lojaA, 'A2', 6, '2027-02-23');
    // A loja do lote corrigida (o sync trazendo a correção) DEPOIS da leitura da fonte e ANTES da transação que grava.
    const original = etiquetas.getTemplate.bind(etiquetas);
    etiquetas.getTemplate = async (t: string) => {
      await q(`update lote set unidade_id = $1 where id = $2`, [lojaB, a2]);
      return original(t);
    };
    try {
      await expect(etiquetas.criar(T, null, { loteId: a2, tipoUso: 'novo', quantidade: 1 }, lojaA)).rejects.toMatchObject({ status: 404 });
    } finally {
      etiquetas.getTemplate = original;
    }
    expect(await etiquetasDoTenant()).toEqual([]);
  });
});
