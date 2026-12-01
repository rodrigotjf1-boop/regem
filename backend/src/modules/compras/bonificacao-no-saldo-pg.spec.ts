import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ComprasService } from './compras.service';
import { custoMedioNaLoja } from '../../common/custo-loja';
import { hojeISO } from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A BONIFICAÇÃO SÓ PESA ENQUANTO ESTÁ NO SALDO (EST-R2-03, reteste da rodada 4) — contra Postgres (TEST_PG_URL). O DP-06 fez a
// unidade grátis (R$ 0 escrito na nota) pesar como custo conhecido quando o custo médio está em 0 — mas pela soma de TODAS as
// entradas grátis da história: 10 grátis que já tinham saído por completo, depois uma contagem de 10 sem preço e uma compra de 10
// a R$ 20 davam R$ 10 (os 10 contados viravam "grátis"); o certo é R$ 20. Agora as saídas consomem as entradas na ordem em que
// entraram e só o resto das grátis pesa como R$ 0.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('bonificacao-no-saldo-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

descrever('a bonificação no custo médio conta só o que ainda está no saldo (EST-R2-03)', () => {
  let pool: Pool;
  let db: any;
  let compras: ComprasService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  let loja: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema }) as any;
    compras = new ComprasService(db, { emit: () => true } as any, { registrar: async () => undefined } as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste bonificação no saldo')`, [T]);
    // Empresa de UMA loja: o custo fica no cadastro.
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [T]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['movimento_lote', 'lote', 'compra_item', 'compra_lista', 'movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  const semCusto = async (nome: string) =>
    (await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, $2, 'un', 0) returning id`, [T, `${nome} ${randomUUID().slice(0, 6)}`]))[0].id as string;
  const nota = (item: string, quantidade: number, custoUnitario: number) =>
    compras.registrarPedidoRecebido(T, { nome: 'NF', fornecedorId: null, dataRecebimento: hojeISO(), notaRef: randomUUID().slice(0, 6), itens: [{ itemId: item, quantidade, custoUnitario }] }, loja);
  const saida = (item: string, qtd: number) =>
    q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'saida', $4, 'venda', $5)`, [T, loja, item, qtd, hojeISO()]);
  const contagem = (item: string, qtd: number) =>
    q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'ajuste', $4, 'contagem', $5)`, [T, loja, item, qtd, hojeISO()]);
  const custo = async (item: string) => Number(await custoMedioNaLoja(db, T, item, null));

  it('o caso do auditor: 10 grátis saem por completo, a contagem põe 10 sem preço, 10 a R$ 20 → R$ 20 (era R$ 10)', async () => {
    const item = await semCusto('Brinde esgotado');
    await nota(item, 10, 0);
    await saida(item, 10);
    await contagem(item, 10);
    await nota(item, 10, 20);
    expect(await custo(item)).toBeCloseTo(20, 4);
  });

  it('parte da bonificação ainda no saldo: 10 grátis, saem 4, contagem +4, 10 a R$ 20 → 6 grátis pesam: R$ 12,50', async () => {
    const item = await semCusto('Brinde em parte');
    await nota(item, 10, 0);
    await saida(item, 4);
    await contagem(item, 4); // saldo 10 = 6 grátis + 4 sem custo conhecido
    await nota(item, 10, 20);
    expect(await custo(item)).toBeCloseTo((10 * 20) / (6 + 10), 4);
  });

  it('a saída consome a mais antiga: contagem de 10 sem preço, depois 10 grátis, saem 10 → as 10 grátis ficam: R$ 10', async () => {
    const item = await semCusto('Contado antes');
    await contagem(item, 10);
    await nota(item, 10, 0);
    await saida(item, 10);
    await nota(item, 10, 20);
    expect(await custo(item)).toBeCloseTo(10, 4);
  });

  it('sem saída (o DP-06): 10 grátis e depois 10 a R$ 20 → R$ 10; só contado sem preço → a compra leva o custo dela', async () => {
    const gratis = await semCusto('Brinde inteiro');
    await nota(gratis, 10, 0);
    await nota(gratis, 10, 20);
    expect(await custo(gratis)).toBeCloseTo(10, 4);
    const contado = await semCusto('Só contado');
    await contagem(contado, 10);
    await nota(contado, 10, 20);
    expect(await custo(contado)).toBeCloseTo(20, 4);
  });
});
