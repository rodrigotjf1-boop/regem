import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { EstoqueService } from '../estoque/estoque.service';
import { LoteService } from './lote.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// VALIDADES DOS LOTES — auditoria do Estoque do prompt único ("Rodada 1", IDs EST-R1-21..50), contra Postgres (TEST_PG_URL):
//  • EST-R1-33 — às 23h30 de 31/12 em Manaus (00h30 de 01/01 em São Paulo), o lote com validade 31/12 saía "vencido" no painel
//    (`GET /estoque/validades`) e "vencido há 1 dia" na aba Validades (`GET /lotes`). Agora o dia é o da LOJA DO LOTE, também na
//    visão de várias lojas; o lote sem loja conta pelo fuso da loja escolhida.
//  • EST-R1-50 — a validade PENDENTE e a SEM validade vinham iguais (validade nula): a consulta não dizia qual era qual.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('validades-est1-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

// Só o relógio (a data): o `pg` precisa dos temporizadores de verdade.
const SO_A_DATA = {
  doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'] as any,
};

descrever('validades dos lotes, auditoria do Estoque do prompt único (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const estoque = new EstoqueService(db, { registrar: jest.fn().mockResolvedValue(undefined) } as any);
  const lotes = new LoteService(db);
  let manaus: string;
  let rio: string;
  let item: string;

  async function loteDe(unidadeId: string | null, codigo: string, validade: string | null, extra: { pendente?: boolean; indefinida?: boolean } = {}) {
    await q(
      `insert into lote (tenant_id, item_id, unidade_id, codigo, validade, validade_pendente, validade_indefinida, quantidade, entrada)
       values ($1, $2, $3, $4, $5, $6, $7, 4, '2026-12-01')`,
      [T, item, unidadeId, codigo, validade, !!extra.pendente, !!extra.indefinida],
    );
  }

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste validades est1')`, [T]);
    [{ id: manaus }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja Manaus', 'America/Manaus') returning id`, [T]);
    [{ id: rio }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Rio') returning id`, [T]); // America/Sao_Paulo
    [{ id: item }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Queijo de rede', 'kg') returning id`, [T]);
  });
  afterEach(async () => {
    jest.useRealTimers();
    await q(`delete from lote where tenant_id = $1`, [T]);
  });
  afterAll(async () => {
    for (const t of ['lote', 'item_estoque', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('EST-R1-33: 23h30 de 31/12 em Manaus — o lote de Manaus que vence em 31/12 vence HOJE (painel e aba), o do Rio já venceu', async () => {
    await loteDe(manaus, 'M1', '2026-12-31');
    await loteDe(rio, 'R1', '2026-12-31');
    await loteDe(null, 'L0', '2026-12-31'); // o lote antigo, sem loja: serve a todas
    jest.useFakeTimers({ now: new Date('2027-01-01T03:30:00Z'), ...SO_A_DATA }); // 23h30 de 31/12 em Manaus; 00h30 de 01/01 no Rio

    // Painel "Validades (FEFO)" da loja de Manaus: antes, [-1, 'vencido'] para os dois.
    const daLoja = (await estoque.validades(T, manaus)) as any[];
    expect(daLoja.map((l) => [l.codigo, l.diasParaVencer, l.status]).sort()).toEqual([
      ['L0', 0, 'critico'],
      ['M1', 0, 'critico'],
    ]);
    // Visão de várias lojas (presidente na rede; o alerta das 06:10 por loja): cada lote pelo fuso da loja DELE.
    const daRede = (await estoque.validades(T, null)) as any[];
    expect(daRede.map((l) => [l.codigo, l.diasParaVencer, l.status]).sort()).toEqual([
      ['L0', -1, 'vencido'], // sem loja e sem loja escolhida, numa empresa de duas lojas: o fuso da operação
      ['M1', 0, 'critico'],
      ['R1', -1, 'vencido'],
    ]);

    // A aba Validades (`GET /lotes`): o fuso de cada lote (a tela conta os dias na hora em que mostra) e os dias do serviço.
    const aba = (await lotes.listar(T, null)) as any[];
    expect(aba.map((l) => [l.codigo, l.fuso, l.diasParaVencer]).sort()).toEqual([
      ['L0', 'America/Sao_Paulo', -1],
      ['M1', 'America/Manaus', 0],
      ['R1', 'America/Sao_Paulo', -1],
    ]);
    const abaManaus = (await lotes.listar(T, manaus)) as any[];
    expect(abaManaus.map((l) => [l.codigo, l.fuso, l.diasParaVencer]).sort()).toEqual([
      ['L0', 'America/Manaus', 0],
      ['M1', 'America/Manaus', 0],
    ]);
  });

  it('EST-R1-50: validade PENDENTE, SEM validade e com data futura — a consulta diz qual é qual', async () => {
    await loteDe(rio, 'P', null, { pendente: true });
    await loteDe(rio, 'S', null, { indefinida: true });
    await loteDe(rio, 'F', '2099-03-10');
    const aba = (await lotes.listar(T, rio)) as any[];
    const marca = (c: string) => {
      const l = aba.find((x) => x.codigo === c);
      return [l.validade ? String(l.validade).slice(0, 10) : null, l.validadePendente, l.validadeIndefinida];
    };
    expect(marca('P')).toEqual([null, true, false]);
    expect(marca('S')).toEqual([null, false, true]);
    expect(marca('F')).toEqual(['2099-03-10', false, false]);
    expect(aba.find((x) => x.codigo === 'P').diasParaVencer).toBeNull();
  });
});
