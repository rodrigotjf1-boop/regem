import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { EtiquetaValidadeService } from './etiqueta-validade.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ETIQUETAS DE VALIDADE — auditoria do Estoque, rodada 1 de 06/12/2026 (PDF "Regem_Estoque_R1_c5dbae1", frente F), contra Postgres
// (TEST_PG_URL), com os números do auditor:
//  • EST-R1-96 — gerar e repetir com a mesma chave devolvia o mesmo id; depois de ABRIR o pote (sem encurtar a validade) o reenvio do
//    pedido original dava 409 (abrir mudava o `tipo` para "usado"), e com o prazo do cadastro apagado depois da emissão o reenvio
//    idêntico dava 400 (a fonte era lida antes da chave). Agora a chave é conferida pelos dados da GERAÇÃO, antes da fonte.
// Só o relógio (`Date`) é simulado: os temporizadores do pg seguem os de verdade.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('etiquetas-est2f-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const SO_A_DATA = {
  doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'] as any,
};
const DIA_6_TARDE = new Date('2026-12-06T18:00:00Z'); // 15h de 06/12 em São Paulo

descrever('etiquetas de validade, frente F da rodada 1 do Estoque de 06/12 (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const aud = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const etiquetas = new EtiquetaValidadeService(db, aud, eventos, new DesperdicioService(db)) as any;
  let loja: string;

  async function produtoDeDias(fechado: number | null, aberto: number | null) {
    const [{ id: cat }] = await q(`insert into categoria_produto (tenant_id, nome) values ($1, $2) returning id`, [T, `Preparos ${randomUUID().slice(0, 4)}`]);
    const [{ id }] = await q(
      `insert into produto (tenant_id, nome, categoria_id, preco_venda, controla_validade, validade_fechado_dias, validade_aberto_dias)
       values ($1, $2, $3, 10, true, $4, $5) returning id`,
      [T, `Pesto ${randomUUID().slice(0, 6)}`, cat, fechado, aberto],
    );
    return id as string;
  }
  async function insumoComValidade(validade: string, aberto: number | null = null) {
    const [{ id }] = await q(
      `insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida, validade, validade_aberto_dias) values ($1, $2, $3, 'un', $4, $5) returning id`,
      [T, loja, `Creme ${randomUUID().slice(0, 6)}`, validade, aberto],
    );
    return id as string;
  }
  const naHora = (d: Date) => jest.useFakeTimers({ now: d, ...SO_A_DATA });
  const recusa = (p: Promise<any>) => p.then(() => ({ status: 'sem recusa' }), (e: any) => ({ status: e?.status, ...(e?.response ?? {}) }));
  const gravadas = async () => Number((await q(`select count(*)::int n from etiqueta_validade where tenant_id = $1`, [T]))[0].n);

  beforeAll(async () => {
    // Como NUVEM (V44): a via da etiqueta pergunta se a loja tem servidor local (`edge_status`/`edge_heartbeat`, só da nuvem).
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
    await q(`insert into empresa (id, nome) values ($1, 'teste etiquetas est2f')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja SP', 'America/Sao_Paulo') returning id`, [T]);
  });
  afterEach(async () => {
    jest.useRealTimers();
    for (const t of ['impressao_job', 'etiqueta_validade', 'movimento_lote', 'desperdicio', 'movimento_estoque', 'lote', 'item_estoque'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
  });
  afterAll(async () => {
    for (const t of ['impressao_job', 'etiqueta_validade', 'movimento_lote', 'desperdicio', 'movimento_estoque', 'lote', 'item_estoque', 'ficha_tecnica', 'produto', 'categoria_produto', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  // ─── EST-R1-96 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  it('EST-R1-96: gerar, repetir (mesmo id), ABRIR sem encurtar e repetir o pedido original → o mesmo id (antes: 409)', async () => {
    naHora(DIA_6_TARDE);
    // 10 dias fechado, 30 aberto: abrir hoje (06/12 + 30) não encurta a validade de 16/12 — a mesma etiqueta passa a "em uso".
    const pesto = await produtoDeDias(10, 30);
    const corpo = { produtoId: pesto, tipoUso: 'novo', quantidade: 1, fabricacao: '2026-12-06', chave: `est2f-96a-${randomUUID()}` };
    const r: any = await etiquetas.criar(T, null, corpo, loja);
    const id = r.etiquetas[0].id;
    expect([r.repetida, r.etiquetas[0].validade]).toEqual([false, '2026-12-16']);
    expect((await etiquetas.criar(T, null, corpo, loja)).etiquetas.map((e: any) => e.id)).toEqual([id]);
    const aberta: any = await etiquetas.abrir(T, null, id);
    expect([aberta.substituida, aberta.etiqueta.id, aberta.etiqueta.status]).toEqual([false, id, 'em_uso']);
    // A resposta do 1º "Gerar" se perdeu e o reenvio chega depois de o pote ter sido aberto: o que foi gravado, sem gerar outra.
    const deNovo: any = await etiquetas.criar(T, null, corpo, loja);
    expect([deNovo.repetida, deNovo.etiquetas.map((e: any) => e.id), deNovo.etiquetas[0].status]).toEqual([true, [id], 'em_uso']);
    expect(await gravadas()).toBe(1);
  });

  it('EST-R1-96: o prazo do cadastro apagado depois da emissão — o reenvio idêntico devolve o conjunto (antes: 400)', async () => {
    naHora(DIA_6_TARDE);
    const pesto = await produtoDeDias(10, 3);
    const creme = await insumoComValidade('2026-12-20');
    for (const [dto, apagar] of [
      [{ produtoId: pesto }, `update produto set validade_fechado_dias = null, validade_dias = null where id = '${pesto}'`],
      [{ itemId: creme }, `update item_estoque set validade = null where id = '${creme}'`],
    ] as [any, string][]) {
      const corpo = { ...dto, tipoUso: 'novo', quantidade: 2, chave: `est2f-96b-${randomUUID()}` };
      const r: any = await etiquetas.criar(T, null, corpo, loja);
      await q(apagar); // o cadastro muda depois do 1º sucesso (a resposta se perdeu)
      const deNovo: any = await etiquetas.criar(T, null, corpo, loja);
      const ids = (x: any) => x.etiquetas.map((e: any) => e.id).sort();
      expect([deNovo.repetida, ids(deNovo)]).toEqual([true, ids(r)]);
      // Uma geração NOVA (outra chave) da mesma fonte, agora sem o prazo, é recusada com o motivo de sempre.
      expect((await recusa(etiquetas.criar(T, null, { ...corpo, chave: `est2f-96b-${randomUUID()}` }, loja))).status).toBe(400);
    }
    expect(await gravadas()).toBe(4);
  });

  it('EST-R1-96 (V149): o uso trocado na mesma chave segue 409 — inclusive depois de abrir o pote gerado fechado', async () => {
    naHora(DIA_6_TARDE);
    const pesto = await produtoDeDias(10, 30);
    // Gerado "Usado" e reenviado "Novo" com a mesma chave: outra intenção.
    const usado = { produtoId: pesto, tipoUso: 'usado', quantidade: 1, fabricacao: '2026-12-06', chave: `est2f-96c-${randomUUID()}` };
    await etiquetas.criar(T, null, usado, loja);
    expect((await recusa(etiquetas.criar(T, null, { ...usado, tipoUso: 'novo' }, loja))).status).toBe(409);
    // Gerado "Novo", aberto, e reenviado como "Usado" com a mesma chave: também outra intenção (o aberto não vira "gerado usado").
    const novo = { ...usado, tipoUso: 'novo', chave: `est2f-96c-${randomUUID()}` };
    const r: any = await etiquetas.criar(T, null, novo, loja);
    await etiquetas.abrir(T, null, r.etiquetas[0].id);
    expect((await recusa(etiquetas.criar(T, null, { ...novo, tipoUso: 'usado' }, loja))).status).toBe(409);
    expect(await gravadas()).toBe(2);
  });
});
