import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ComprasService } from './compras.service';
import { custoMedioNaLoja } from '../../common/custo-loja';
import { hojeISO } from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O RECEBIMENTO DA COMPRA EM LOTE (EST-R1-08, auditoria do Estoque, rodadas 1 e 2) — contra Postgres (TEST_PG_URL). O laço gravava
// linha a linha: a conferência da linha e o movimento, cada um uma ida ao banco — 500 linhas = 1.001 escritas, com os insumos
// travados. Agora confere tudo antes e grava em lote; o custo médio continua linha a linha, e a 2ª linha do mesmo insumo pondera
// sobre a 1ª (o saldo "antes" não conta as linhas seguintes desta compra).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('recebimento-em-lote-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

descrever('o recebimento da compra grava em lote (EST-R1-08)', () => {
  let pool: Pool;
  let db: any;
  let compras: ComprasService;
  let escritas = 0;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  let loja: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    // Conta INSERT/UPDATE que passam pelas conexões do pool (as da transação do recebimento).
    pool.on('connect', (cliente: any) => {
      const original = cliente.query.bind(cliente);
      cliente.query = (...args: any[]) => {
        const texto = typeof args[0] === 'string' ? args[0] : args[0]?.text;
        if (/^\s*(insert|update)\b/i.test(String(texto ?? ''))) escritas++;
        return original(...args);
      };
    });
    db = drizzle(pool, { schema }) as any;
    compras = new ComprasService(db, { emit: () => true } as any, { registrar: async () => undefined } as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste recebimento em lote')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [T]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['movimento_lote', 'lote', 'compra_item', 'compra_lista', 'movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  async function pedido(linhas: { item: string; qtd: number; custo?: number }[]) {
    const [{ id: lista }] = await q(`insert into compra_lista (tenant_id, unidade_id, nome, data_recebimento) values ($1, $2, 'Pedido', $3) returning id`, [T, loja, hojeISO()]);
    const ids: string[] = [];
    for (const l of linhas) {
      const [{ id }] = await q(`insert into compra_item (tenant_id, lista_id, item_id, quantidade, custo_unitario) values ($1, $2, $3, $4, $5) returning id`, [T, lista, l.item, l.qtd, l.custo ?? null]);
      ids.push(id);
    }
    return { lista, ids };
  }

  it('40 linhas sem custo: um punhado de escritas, não 81 — e todas as linhas conferidas e no estoque', async () => {
    const itens: string[] = [];
    for (let i = 0; i < 40; i++) {
      const [{ id }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, $2, 'un') returning id`, [T, `Item ${i} ${randomUUID().slice(0, 4)}`]);
      itens.push(id);
    }
    const { lista, ids } = await pedido(itens.map((item) => ({ item, qtd: 2 })));
    escritas = 0;
    await compras.receber(T, lista, null, { itens: ids.map((id, i) => ({ compraItemId: id, qtdRecebida: i === 0 ? 0 : 2 })) } as any, loja, { semConta: true });
    expect(escritas).toBeLessThan(10); // antes: 1 por "não veio" + 2 por linha que veio (79) + a lista
    const [{ n }] = await q(`select count(*)::int as n from compra_item where lista_id = $1 and qtd_recebida is not null`, [lista]);
    expect(n).toBe(40);
    const [{ m }] = await q(`select count(*)::int as m from movimento_estoque where tenant_id = $1 and ref_tipo = 'compra_item' and ref_id = any($2::uuid[])`, [T, ids]);
    expect(m).toBe(39);
    const [primeira] = await q(`select divergencia, qtd_recebida from compra_item where id = $1`, [ids[0]]);
    expect([primeira.divergencia, Number(primeira.qtd_recebida)]).toEqual(['nao_veio', 0]);
  });

  it('duas linhas do MESMO insumo (10 a R$ 20, depois 10 a R$ 40) sobre 10 a R$ 10: R$ 23,33, como linha a linha', async () => {
    const [{ id: item }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, 'Óleo', 'un', 10) returning id`, [T]);
    await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'ajuste', 10, 'contagem', $4)`, [T, loja, item, hojeISO()]);
    const { lista, ids } = await pedido([{ item, qtd: 10, custo: 20 }, { item, qtd: 10, custo: 40 }]);
    await compras.receber(T, lista, null, { itens: ids.map((id) => ({ compraItemId: id, qtdRecebida: 10 })) } as any, loja, { semConta: true });
    // 1ª: (10×10 + 10×20) / 20 = 15; 2ª sobre a 1ª: (20×15 + 10×40) / 30 = 23,33 (contando a 2ª no "antes" da 1ª daria 22,22)
    expect(Number(await custoMedioNaLoja(db, T, item, null))).toBeCloseTo(70 / 3, 4);
  });

  it('o valor da nota troca o custo da linha e guarda o do pedido ao lado; sem o valor, fica o do pedido', async () => {
    const [{ id: a }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Arroz', 'un') returning id`, [T]);
    const [{ id: b }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Feijão', 'un') returning id`, [T]);
    const { lista, ids } = await pedido([{ item: a, qtd: 1, custo: 5 }, { item: b, qtd: 1, custo: 7 }]);
    await compras.receber(T, lista, null, { itens: [{ compraItemId: ids[0], qtdRecebida: 1, custoUnitario: 6 }, { compraItemId: ids[1], qtdRecebida: 1 }] } as any, loja, { semConta: true });
    const linhas = await q(`select id, custo_unitario, custo_pedido from compra_item where id = any($1::uuid[])`, [ids]);
    const de = (id: string) => linhas.find((l: any) => l.id === id);
    expect([Number(de(ids[0]).custo_unitario), Number(de(ids[0]).custo_pedido)]).toEqual([6, 5]);
    expect([Number(de(ids[1]).custo_unitario), de(ids[1]).custo_pedido]).toEqual([7, null]);
  });
});
