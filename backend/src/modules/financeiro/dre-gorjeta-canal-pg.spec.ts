import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FinanceiroService } from './financeiro.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A GORJETA DO PEDIDO DE CANAL NA DRE (FIN-R2-13, auditoria do Financeiro, 29/11/2026), contra o Postgres. A loja conferiu na
// porta R$ 110 de um pedido — R$ 100 de produtos e R$ 10 de gorjeta que o canal informou: o caixa recebe os R$ 110 (o dinheiro
// entrou), mas a DRE dava R$ 110 de receita e zero de gorjeta — ela só olhava a taxa de serviço da comanda, e a do pedido vem
// nas taxas dele (`gorjetaPedido`, `common/faturamento.ts`). A gorjeta é repasse, não receita, e conta quando entra no caixa.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('dre-gorjeta-canal-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('a gorjeta do pedido de canal sai das receitas da DRE (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const financeiro = new FinanceiroService(db, { registrar: async () => undefined } as any, {} as any);
  const empresas: string[] = [];

  afterAll(async () => {
    for (const t of empresas) {
      for (const tab of ['lancamento_caixa', 'pedido_externo', 'comanda']) await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [t]).catch(() => undefined);
    }
    await pool.end();
  });

  const empresa = async () => {
    const t = randomUUID();
    empresas.push(t);
    await q(`insert into empresa (id, nome) values ($1, 'teste dre gorjeta canal')`, [t]);
    return t;
  };
  /** Um pedido de canal de R$ 110 (R$ 100 de produtos + R$ 10 de gorjeta) com a comanda dele (os itens, R$ 100). */
  const pedidoComGorjeta = async (t: string) => {
    const comanda = (await q(`insert into comanda (tenant_id, status, total, forma) values ($1, 'fechada', 100, 'dinheiro') returning id::text as id`, [t]))[0].id;
    await q(
      `insert into pedido_externo (tenant_id, canal, tipo, itens, total, status, comanda_id, taxas_extras_detalhe)
       values ($1, 'ifood', 'entrega', '[]', 110, 'concluido', $2, '[{"tipo":"TIP","valor":10}]'::jsonb)`,
      [t, comanda],
    );
    return comanda as string;
  };
  const entrada = async (t: string, comanda: string, valor: number, dia: string, forma = 'dinheiro') =>
    (
      await q(
        `insert into lancamento_caixa (tenant_id, comanda_id, tipo, valor, data, categoria, forma) values ($1, $2, 'entrada', $3, $4, 'venda', $5) returning id::text as id`,
        [t, comanda, valor, dia, forma],
      )
    )[0].id as string;
  const dre = async (t: string, de: string, ate: string) => {
    const r: any = await financeiro.dreCaixa(t, de, ate, null);
    return { receitas: r.receitas, gorjeta: r.gorjeta };
  };

  it('o pedido de R$ 110 conferido na porta: R$ 100 de receita e R$ 10 de gorjeta (antes: R$ 110 e zero)', async () => {
    const t = await empresa();
    await entrada(t, await pedidoComGorjeta(t), 110, '2026-11-10');
    expect(await dre(t, '2026-11-10', '2026-11-10')).toEqual({ receitas: 100, gorjeta: 10 });
  });

  it('a venda do marketplace lançada só pelos itens (a gorjeta nunca passou pelo caixa) não perde receita', async () => {
    const t = await empresa();
    await entrada(t, await pedidoComGorjeta(t), 100, '2026-11-11', 'online');
    expect(await dre(t, '2026-11-11', '2026-11-11')).toEqual({ receitas: 100, gorjeta: 0 });
  });

  it('o sinal num mês e o resto (com a gorjeta) no outro: a gorjeta conta no mês em que entrou', async () => {
    const t = await empresa();
    const c = await pedidoComGorjeta(t);
    await entrada(t, c, 30, '2026-10-31', 'online');
    await entrada(t, c, 80, '2026-11-02');
    expect(await dre(t, '2026-10-01', '2026-10-31')).toEqual({ receitas: 30, gorjeta: 0 });
    expect(await dre(t, '2026-11-01', '2026-11-30')).toEqual({ receitas: 70, gorjeta: 10 });
    expect(await dre(t, '2026-10-01', '2026-11-30')).toEqual({ receitas: 100, gorjeta: 10 });
  });

  it('o recebimento estornado não conta nem como receita nem como gorjeta', async () => {
    const t = await empresa();
    const c = await pedidoComGorjeta(t);
    const id = await entrada(t, c, 110, '2026-11-12');
    await q(
      `insert into lancamento_caixa (tenant_id, comanda_id, tipo, valor, data, categoria, forma, estorno_de) values ($1, $2, 'saida', 110, '2026-11-12', 'venda', 'dinheiro', $3)`,
      [t, c, id],
    );
    expect(await dre(t, '2026-11-12', '2026-11-12')).toEqual({ receitas: 0, gorjeta: 0 });
  });

  it('o controle: a comanda do salão com 10% segue com a gorjeta pela taxa de serviço; o pedido sem gorjeta, nada', async () => {
    const t = await empresa();
    const salao = (await q(`insert into comanda (tenant_id, status, total, taxa_servico_pct, forma) values ($1, 'fechada', 110, 10, 'dinheiro') returning id::text as id`, [t]))[0].id;
    await entrada(t, salao, 110, '2026-11-13');
    const semGorjeta = (await q(`insert into comanda (tenant_id, status, total, forma) values ($1, 'fechada', 50, 'pix') returning id::text as id`, [t]))[0].id;
    await q(`insert into pedido_externo (tenant_id, canal, tipo, itens, total, status, comanda_id) values ($1, 'cardapio', 'entrega', '[]', 50, 'concluido', $2)`, [t, semGorjeta]);
    await entrada(t, semGorjeta, 50, '2026-11-13', 'pix');
    expect(await dre(t, '2026-11-13', '2026-11-13')).toEqual({ receitas: 150, gorjeta: 10 });
  });
});
