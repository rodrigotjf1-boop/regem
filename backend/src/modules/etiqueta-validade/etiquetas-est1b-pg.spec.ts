import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { EtiquetaValidadeService } from './etiqueta-validade.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ETIQUETAS DE VALIDADE — auditoria do Estoque, 2º PDF da rodada 1 (EST-R1-51..71, 04/12/2026), contra Postgres (TEST_PG_URL), com os
// números do auditor:
//  • EST-R1-54 — fabricação em 30/11, 5 dias fechado e 3 depois de aberto. Em 04/12, gerar FECHADA e abrir dava 05/12; gerar direto
//    como "Usado" dava 07/12 (hoje + 3, sem olhar a validade de fechado). Agora a aberta nunca passa da fechada, nos dois caminhos.
// Só o relógio (`Date`) é simulado: os temporizadores do pg seguem os de verdade.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('etiquetas-est1b-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const SO_A_DATA = {
  doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'] as any,
};
const DIA_4_TARDE = new Date('2026-12-04T18:00:00Z'); // 15h de 04/12 em São Paulo

descrever('etiquetas de validade, 2º PDF da rodada 1 do Estoque (Postgres real)', () => {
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
  async function fichaDeDias(fechado: number | null, aberto: number | null) {
    const [{ id }] = await q(
      `insert into ficha_tecnica (tenant_id, nome, validade_dias, validade_aberto_dias) values ($1, $2, $3, $4) returning id`,
      [T, `Molho ${randomUUID().slice(0, 6)}`, fechado, aberto],
    );
    return id as string;
  }
  const naHora = (d: Date) => jest.useFakeTimers({ now: d, ...SO_A_DATA });

  beforeAll(async () => {
    // Como NUVEM (V44): a via da etiqueta pergunta se a loja tem servidor local (`edge_status`/`edge_heartbeat`, só da nuvem).
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
    await q(`insert into empresa (id, nome) values ($1, 'teste etiquetas est1b')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja SP', 'America/Sao_Paulo') returning id`, [T]);
  });
  afterEach(async () => {
    jest.useRealTimers();
    for (const t of ['impressao_job', 'etiqueta_validade', 'movimento_lote', 'lote', 'item_estoque'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
  });
  afterAll(async () => {
    for (const t of ['impressao_job', 'etiqueta_validade', 'movimento_lote', 'lote', 'item_estoque', 'ficha_tecnica', 'produto', 'categoria_produto', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  // ─── EST-R1-54 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  it('EST-R1-54: o pote de 30/11 (5 dias fechado, 3 aberto) em 04/12 — fechado e aberto dá 05/12; direto como "Usado" também (antes: 07/12)', async () => {
    const pesto = await produtoDeDias(5, 3);
    naHora(DIA_4_TARDE);
    // Caminho 1: gerar fechada e abrir. A aberta (04/12 + 3 = 07/12) não passa da fechada (05/12): a mesma etiqueta, 05/12.
    const fechada: any = await etiquetas.criar(T, null, { produtoId: pesto, tipoUso: 'novo', quantidade: 1, fabricacao: '2026-11-30' }, loja);
    expect(fechada.etiquetas[0].validade).toBe('2026-12-05');
    const aberta: any = await etiquetas.abrir(T, null, fechada.etiquetas[0].id);
    expect([aberta.substituida, String(aberta.etiqueta.validade).slice(0, 10)]).toEqual([false, '2026-12-05']);
    // Caminho 2: direto como "Usado", com a mesma fabricação — a MESMA validade (antes: 07/12, dois dias a mais para o mesmo pote).
    const direta: any = await etiquetas.criar(T, null, { produtoId: pesto, tipoUso: 'usado', quantidade: 1, fabricacao: '2026-11-30' }, loja);
    expect([direta.etiquetas[0].status, direta.etiquetas[0].fabricacao, direta.etiquetas[0].validade]).toEqual(['em_uso', '2026-11-30', '2026-12-05']);
  });

  it('EST-R1-54: fabricado hoje, a aberta é hoje + os dias de aberto (07/12); a ficha segue a mesma régua; sem dias de fechado, a regra de uso', async () => {
    naHora(DIA_4_TARDE);
    const pesto = await produtoDeDias(5, 3);
    // Sem fabricação no corpo (fabricado hoje): min(04/12 + 3, 04/12 + 5) = 07/12 — nada muda para o caso comum.
    const hoje: any = await etiquetas.criar(T, null, { produtoId: pesto, tipoUso: 'usado', quantidade: 1 }, loja);
    expect([hoje.etiquetas[0].fabricacao, hoje.etiquetas[0].validade]).toEqual(['2026-12-04', '2026-12-07']);
    // A ficha técnica (validade_dias = fechado): a mesma régua.
    const molho = await fichaDeDias(5, 3);
    const daFicha: any = await etiquetas.criar(T, null, { fichaId: molho, tipoUso: 'usado', quantidade: 1, fabricacao: '2026-11-30' }, loja);
    expect(daFicha.etiquetas[0].validade).toBe('2026-12-05');
    // Sem a validade de fechado cadastrada, não há o que limitar: hoje + os dias de aberto (a regra de uso, preservada).
    const soAberto = await produtoDeDias(null, 3);
    const semFechado: any = await etiquetas.criar(T, null, { produtoId: soAberto, tipoUso: 'usado', quantidade: 1, fabricacao: '2026-11-30' }, loja);
    expect(semFechado.etiquetas[0].validade).toBe('2026-12-07');
  });

  it('EST-R1-54: fabricação que não existe no calendário → 400 antes de gravar (antes: erro 500 no cálculo)', async () => {
    naHora(DIA_4_TARDE);
    const pesto = await produtoDeDias(5, 3);
    for (const fabricacao of ['2026-02-30', '30/11/2026', 'ontem'])
      await expect(etiquetas.criar(T, null, { produtoId: pesto, tipoUso: 'novo', quantidade: 1, fabricacao }, loja)).rejects.toMatchObject({ status: 400 });
    expect(Number((await q(`select count(*)::int n from etiqueta_validade where tenant_id = $1`, [T]))[0].n)).toBe(0);
  });
});
