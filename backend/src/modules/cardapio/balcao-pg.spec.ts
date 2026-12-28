import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CardapioService } from './cardapio.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O BALCÃO AGORA, contra o Postgres: o "vendendo" pede o caixa do BALCÃO aberto há menos de um dia, da loja do cardápio, e o servidor
// dela com sinal — o caixa que a nuvem vê aberto com a loja sem internet pode já ter fechado.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('balcao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const HORARIOS = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, ativo: true, abre: '19:00', fecha: '05:30' }));
const AGORA = new Date('2026-12-26T04:40:00-03:00');
const ha = (min: number) => new Date(AGORA.getTime() - min * 60_000);

descrever('o balcão da loja agora (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const cardapio: any = new CardapioService(db, {} as any, {} as any, {} as any, {} as any, {} as any, { emit: () => true } as any, {} as any);
  const T = randomUUID();
  let U: string;
  let OUTRA: string;
  let edgeTemEquipamento = false;
  const token = `tk-${randomUUID()}`;
  const antes = process.env.EDGE_MODE;

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    await pool
      .query(`create table if not exists edge_status (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
      .catch((e: any) => {
        if (!['23505', '42P07'].includes(e?.code)) throw e;
      });
    edgeTemEquipamento = (await q(`select 1 from information_schema.columns where table_name = 'edge_status' and column_name = 'equipamento_id'`)).length > 0;
    await q(`insert into empresa (id, nome) values ($1, 'teste balcao agora')`, [T]);
    [{ id: U }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja um') returning id`, [T]);
    [{ id: OUTRA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja dois') returning id`, [T]);
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo) values ($1,$2,$3,true,'retirada')`, [T, U, token]);
  });
  beforeEach(async () => {
    await q(`update cardapio_config set horarios_balcao = $2::jsonb where tenant_id = $1`, [T, JSON.stringify(HORARIOS)]);
    await q(`delete from caixa_sessao where tenant_id = $1`, [T]);
    await q(`delete from edge_status where tenant_id = $1`, [T]);
  });
  afterAll(async () => {
    if (antes !== undefined) process.env.EDGE_MODE = antes;
    for (const t of ['caixa_sessao', 'edge_status', 'equipamento', 'cardapio_config', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });

  const caixa = (o: { origem?: string; status?: string; loja?: string | null; abertaHa?: number } = {}) =>
    q(`insert into caixa_sessao (tenant_id, unidade_id, origem, status, aberta_em) values ($1,$2,$3,$4,$5)`, [
      T, o.loja === undefined ? U : o.loja, o.origem ?? 'pdv', o.status ?? 'aberta', ha(o.abertaHa ?? 600),
    ]);
  const batida = async (minAtras: number) => {
    await q(`delete from edge_status where tenant_id = $1`, [T]);
    if (edgeTemEquipamento) {
      const [{ id }] = await q(`insert into equipamento (tenant_id, unidade_id, nome, tipo, token) values ($1,$2,'Servidor','servidor_local',$3) returning id`, [T, U, `tok-${randomUUID()}`]);
      await q(`insert into edge_status (tenant_id, unidade_id, equipamento_id, recebido_em) values ($1,$2,$3,$4)`, [T, U, id, ha(minAtras)]);
    } else await q(`insert into edge_status (tenant_id, unidade_id, recebido_em) values ($1,$2,$3)`, [T, U, ha(minAtras)]);
  };
  const estado = async () => (await cardapio.balcaoDoRobo(token, AGORA))?.estado ?? null;

  it('vendendo só com o caixa do balcão desta loja aberto; o do delivery, o fechado, o de outra loja e o de anteontem não provam', async () => {
    expect(await estado()).toBe('sem_confirmar');
    for (const o of [{ origem: 'delivery' }, { status: 'fechada' }, { loja: OUTRA }, { abertaHa: 25 * 60 }]) await caixa(o);
    expect(await estado()).toBe('sem_confirmar');
    await caixa();
    expect(await cardapio.balcaoDoRobo(token, AGORA)).toMatchObject({ estado: 'vendendo', ate: '05:30' });
  });

  it('o servidor da loja sem sinal: não se confirma; com sinal (ou sem servidor), vale o caixa', async () => {
    await caixa();
    await batida(30);
    expect(await estado()).toBe('sem_confirmar');
    await batida(1);
    expect(await estado()).toBe('vendendo');
  });

  it('sem o horário do balcão, null e nenhuma leitura do caixa; a leitura que falha também é null', async () => {
    await q(`update cardapio_config set horarios_balcao = '[]'::jsonb where tenant_id = $1`, [T]);
    expect(await cardapio.balcaoDoRobo(token, AGORA)).toBeNull();
    const aviso = jest.spyOn(cardapio.logger, 'warn').mockImplementation(() => undefined);
    expect(await cardapio.balcaoDoRobo('token-que-nao-existe', AGORA)).toBeNull();
    expect(aviso).toHaveBeenCalledTimes(1);
  });

  it('o horário do balcão se grava pela tela de Horários e o ausente mantém', async () => {
    await cardapio.setConfig(T, U, { horariosBalcao: [HORARIOS[5]] });
    const l = async () => (await q(`select horarios_balcao from cardapio_config where tenant_id = $1`, [T]))[0].horarios_balcao;
    expect(await l()).toEqual([HORARIOS[5]]);
  });
});
