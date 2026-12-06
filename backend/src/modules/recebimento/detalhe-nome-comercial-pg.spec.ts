import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { RecebimentoService } from './recebimento.service';
// A regra da TELA (sem DOM): o nome que a compra mostra (V119).
import { nomeDeApoio, nomeDeCompra } from '../../../../frontend/src/lib/produto-compra';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EST-R1-71 (auditoria do Estoque R1b; V119) — contra Postgres (TEST_PG_URL). O detalhe da nota de recebimento (Estoque ›
// Recebimento › ver) mostrava o nome INTERNO do insumo ("Carne 56g"); a compra mostra o nome comercial, o que está escrito na
// caixa e na nota ("Caixa Hambúrguer 56g"). Agora o detalhe traz `nomeComercial` e a tela usa o `nomeDeCompra` das outras telas.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('detalhe-nome-comercial-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

descrever('o detalhe do recebimento traz o nome comercial (EST-R1-71)', () => {
  let pool: Pool;
  let rec: RecebimentoService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  let loja: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    rec = new RecebimentoService(drizzle(pool, { schema }) as any, { registrar: async () => undefined } as any, { emit: () => true } as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste detalhe nome comercial')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [T]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['recebimento_item', 'recebimento', 'item_estoque_unidade', 'item_estoque', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  it('"Carne 56g" com o comercial "Caixa Hambúrguer 56g": o detalhe mostra o comercial e, embaixo, o do estoque; sem comercial, o nome', async () => {
    const [{ id: carne }] = await q(`insert into item_estoque (tenant_id, nome, nome_comercial, unidade_medida) values ($1, 'Carne 56g', 'Caixa Hambúrguer 56g', 'un') returning id`, [T]);
    const [{ id: sal }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Sal refinado', 'kg') returning id`, [T]);
    const r: any = await rec.create(T, { itens: [{ itemId: carne, qtdRecebida: 2, custoUnitario: 30 }, { itemId: sal, qtdRecebida: 1, custoUnitario: 3 }] } as any, loja);
    const det: any = await rec.findOne(T, r.id, loja);
    const naTela = det.itens.map((i: any) => [nomeDeCompra({ nome: i.itemNome, nomeComercial: i.nomeComercial }), nomeDeApoio({ nome: i.itemNome, nomeComercial: i.nomeComercial })]);
    // Em ordem do nome que aparece: "Caixa…" antes de "Sal…" (antes, pelo nome interno: "Carne…" e o comercial sumia).
    expect(naTela).toEqual([
      ['Caixa Hambúrguer 56g', 'Carne 56g'],
      ['Sal refinado', ''],
    ]);
  });
});
