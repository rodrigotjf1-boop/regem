import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { faturamentoPedido, taxaEntregaDaLojaDoPedido, taxaEntregaLoja, taxasServicoPedido } from './faturamento';
import { adaptarIfood } from '../modules/delivery/adapters';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A TAXA DE SERVIÇO DO iFOOD NÃO É FATURAMENTO DA LOJA (pedido do dono, 29/11/2026). O iFood cobra do cliente a "Taxa de serviço"
// (`additionalFees`, `RESTAURANT_SERVICE_FEE_…`) com `liabilities: [{ name: 'IFOOD', percentage: 100 }]` — é receita do iFood.
// O adaptador gravava a taxa sem o dono e o faturamento a somava como serviço da loja: no pedido 9295 (27/11), 81,98 − 20 + 5 +
// 1,55 = 68,53, quando a venda da loja é 66,98; no total, R$ 1.499,64 em 1.329 pedidos desde 13/09. Valores sem dado pessoal.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('taxa-da-plataforma-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const TAXA = 'RESTAURANT_SERVICE_FEE_PRIC_ROLL_25_PER_MIN_099_MAX_399';
const fee = (valor: number, liabilities?: any[]) => ({ type: TAXA, description: 'Taxa de serviço', value: valor, ...(liabilities ? { liabilities } : {}) });

describe('o adaptador do iFood guarda quem recebe cada taxa (liabilities)', () => {
  const taxas = (fees: any[]) => adaptarIfood({ id: 'x', additionalFees: fees, items: [], total: {} }).taxasExtras ?? [];
  it('IFOOD 100% → da plataforma; MERCHANT 100% → da loja; 50/50 → as duas partes', () => {
    expect(taxas([fee(1.55, [{ name: 'IFOOD', percentage: 100 }])])).toEqual([{ tipo: TAXA, rotulo: 'Taxa de serviço', valor: 1.55, dono: 'plataforma' }]);
    expect(taxas([fee(2, [{ name: 'MERCHANT', percentage: 100 }])])).toEqual([{ tipo: TAXA, rotulo: 'Taxa de serviço', valor: 2, dono: 'loja' }]);
    expect(taxas([fee(2.97, [{ name: 'IFOOD', percentage: 50 }, { name: 'MERCHANT', percentage: 50 }])]).map((t: any) => [t.dono, t.valor])).toEqual([
      ['plataforma', 1.48],
      ['loja', 1.49],
    ]);
    // sem liabilities, a taxa adicional do iFood é dele (a doc)
    expect(taxas([fee(1, undefined)])).toEqual([{ tipo: TAXA, rotulo: 'Taxa de serviço', valor: 1, dono: 'plataforma' }]);
  });
});

descrever('o faturamento não conta a taxa da plataforma (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste taxa da plataforma')`, [T]);
  });
  afterAll(async () => {
    await q(`delete from pedido_externo where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  const pedido = async (o: { canal: string; bruto: number; desconto: number; entrega: number; taxas: any[] }) =>
    (
      await q(
        `insert into pedido_externo (tenant_id, canal, tipo, itens, total, status, valor_bruto, desconto_loja, taxa_entrega, taxa_entrega_dono, taxas_extras_detalhe)
         values ($1, $2, 'entrega', '[]', $3, 'concluido', $3, $4, $5, 'loja', $6::jsonb) returning id`,
        [T, o.canal, o.bruto, o.desconto, o.entrega, JSON.stringify(o.taxas)],
      )
    )[0].id as string;
  const conta = async (id: string) => {
    const r: any = await db.execute(sql`select ${faturamentoPedido('pe')} as fat, ${taxasServicoPedido('pe')} as servico
                                          from pedido_externo pe where pe.id = ${id}`);
    const l = (r.rows ?? r)[0];
    return { faturamento: Number(l.fat), servico: Number(l.servico) };
  };

  it('o pedido 9295 (gravado antes, sem o dono): 81,98 − 20 + 5 = 66,98 — a taxa do iFood de R$ 1,55 fica de fora', async () => {
    const id = await pedido({ canal: 'ifood', bruto: 81.98, desconto: 20, entrega: 5, taxas: [{ tipo: TAXA, rotulo: 'Taxa de serviço', valor: 1.55 }] });
    expect(await conta(id)).toEqual({ faturamento: 66.98, servico: 0 });
  });

  it('o pedido 6013 (gravado agora, com o dono da plataforma): a taxa de R$ 2,96 fica de fora', async () => {
    const id = await pedido({ canal: 'ifood', bruto: 50, desconto: 0, entrega: 0, taxas: [{ tipo: TAXA, rotulo: 'Taxa de serviço', valor: 2.96, dono: 'plataforma' }] });
    expect(await conta(id)).toEqual({ faturamento: 50, servico: 0 });
  });

  it('os controles: a taxa do iFood que é da loja (MERCHANT) e a taxa de outro canal sem dono seguem no faturamento', async () => {
    const daLoja = await pedido({ canal: 'ifood', bruto: 40, desconto: 0, entrega: 0, taxas: [{ tipo: TAXA, rotulo: 'Taxa', valor: 2, dono: 'loja' }] });
    expect(await conta(daLoja)).toEqual({ faturamento: 42, servico: 2 });
    const outroCanal = await pedido({ canal: 'cardapio_web', bruto: 30, desconto: 0, entrega: 0, taxas: [{ tipo: 'service_fee', rotulo: 'Taxa', valor: 3 }] });
    expect(await conta(outroCanal)).toEqual({ faturamento: 33, servico: 3 });
  });

  // ERR-2087 (29/12/2026): o cupom de frete grátis da loja. A Anota AI e o iFood gravam a taxa cheia e o desconto à parte; a 99 grava a
  // taxa já sem ele, e o cardápio grava zero. A consulta e a conta do pedido já lido (a da nota fiscal) dão o mesmo.
  const frete = (valor: number, quemBanca = 'loja') => ({ alvo: 'DELIVERY_FEE', valor, quemBanca, rotulo: 'frete' });
  it.each([
    ['Anota AI, frete grátis da loja: o cliente pagou 46', 'anotaai', 46, 6, 'loja', [frete(6)], 0, 46],
    ['Anota AI, metade do frete pela loja', 'anotaai', 46, 6, 'loja', [frete(2.5)], 3.5, 49.5],
    ['iFood: 5 pela loja e 2 pelo iFood — a parte do iFood volta no repasse', 'ifood', 42, 7, 'loja', [frete(5), frete(2, 'marketplace')], 2, 44],
    ['iFood paga o frete inteiro: a loja recebe cheio', 'ifood', 42, 7, 'loja', [frete(7, 'marketplace')], 7, 49],
    ['99: a taxa já veio sem o desconto', '99food', 50, 4, 'loja', [frete(3)], 4, 54],
    ['99: frete grátis, taxa zero', '99food', 50, 0, 'loja', [frete(7)], 0, 50],
    ['cardápio do Regem: frete grátis, taxa zero e sem dono', 'cardapio', 50, 0, null, [frete(6)], 0, 50],
    ['a entrega do marketplace não é da loja', 'ifood', 50, 9, 'marketplace', [frete(3)], 0, 50],
    ['sem desconto nenhum', 'anotaai', 50, 6, 'loja', null, 6, 56],
    ['o detalhe que não é lista não derruba a conta', 'anotaai', 50, 6, 'loja', { frete: 6 }, 6, 56],
  ])('frete: %s', async (_nome, canal, bruto, taxa, dono, descontos, esperada, faturamento) => {
    const id = (await q(
      `insert into pedido_externo (tenant_id, canal, tipo, itens, total, status, valor_bruto, taxa_entrega, taxa_entrega_dono, descontos)
       values ($1, $2, 'entrega', '[]', $3, 'concluido', $3, $4, $5, $6::jsonb) returning id`,
      [T, canal, bruto, taxa, dono, descontos === null ? null : JSON.stringify(descontos)],
    ))[0].id;
    const r: any = await db.execute(sql`select ${taxaEntregaLoja('pe')} as taxa, ${faturamentoPedido('pe')} as fat from pedido_externo pe where pe.id = ${id}`);
    expect({ taxa: Number(r.rows[0].taxa), fat: Number(r.rows[0].fat) }).toEqual({ taxa: esperada, fat: faturamento });
    expect(taxaEntregaDaLojaDoPedido({ canal, taxaEntrega: taxa, dono, descontos })).toBe(esperada);
  });
});
