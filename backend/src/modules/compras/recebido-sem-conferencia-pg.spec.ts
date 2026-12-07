import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ComprasService } from './compras.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EST-R1-68 (auditoria do Estoque R1b) — contra Postgres (TEST_PG_URL). O pedido de 3 × R$ 20 recebido pelo caminho que NÃO
// mexe no estoque (a nota do Mister com "Não", `marcarRecebidoSemEstoque`) ficava com a quantidade recebida NULA em toda linha,
// e a lista de pedidos dizia "R$ 60 · conferido": o valor era o do pedido (a soma usa `coalesce(qtd_recebida, quantidade)`).
// Agora a lista leva a conferência EFETIVA (`conferida`: recebido e toda linha aferida) e a tela diz "estimativa".
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('recebido-sem-conferencia-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

descrever('o pedido recebido sem conferência não aparece como conferido (EST-R1-68)', () => {
  let pool: Pool;
  let db: any;
  let compras: ComprasService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  let loja: string;
  let forn: string;
  let tomate: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema }) as any;
    compras = new ComprasService(db, { emit: () => true } as any, { registrar: async () => undefined } as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste recebido sem conferencia')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [T]);
    [{ id: forn }] = await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Hortifruti EST68') returning id`, [T]);
    [{ id: tomate }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Tomate EST68', 'un') returning id`, [T]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['titulo_financeiro', 'movimento_lote', 'lote', 'compra_item', 'compra_lista', 'movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'fornecedor', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  async function pedido(nome: string) {
    const [{ id: lista }] = await q(`insert into compra_lista (tenant_id, unidade_id, nome, fornecedor_id) values ($1, $2, $3, $4) returning id`, [T, loja, nome, forn]);
    const [{ id: linha }] = await q(`insert into compra_item (tenant_id, lista_id, item_id, quantidade, custo_unitario) values ($1, $2, $3, 3, 20) returning id`, [T, lista, tomate]);
    return { lista: lista as string, linha: linha as string };
  }
  const naLista = async (id: string) => (await compras.listListas(T, loja)).find((l: any) => l.id === id) as any;

  it('3 × R$ 20 recebido sem conferência: R$ 60 é estimativa (conferida = false); a quantidade fica nula no banco', async () => {
    const { lista, linha } = await pedido('Pedido sem conferência');
    await compras.marcarRecebidoSemEstoque(T, lista, loja, null, '4471');
    expect((await q(`select qtd_recebida from compra_item where id = $1`, [linha]))[0].qtd_recebida).toBeNull();
    expect(await naLista(lista)).toMatchObject({ status: 'recebida', valorEstimado: 60, conferida: false });
  });

  it('o mesmo pedido conferido (2 de 3 chegaram): conferida = true e o valor é o que chegou', async () => {
    const { lista, linha } = await pedido('Pedido conferido');
    await compras.receber(T, lista, null, { itens: [{ compraItemId: linha, qtdRecebida: 2 }] } as any, loja);
    expect(await naLista(lista)).toMatchObject({ status: 'recebida', valorEstimado: 40, conferida: true });
  });

  it('o pedido que ainda aguarda não é "conferido"', async () => {
    const { lista } = await pedido('Pedido aguardando');
    expect(await naLista(lista)).toMatchObject({ valorEstimado: 60, conferida: false });
  });

  it('EST-R1-73 (Mister): o pedido de "Todas as lojas" marcado recebido numa empresa de uma loja só fica com a loja', async () => {
    const [{ id: lista }] = await q(`insert into compra_lista (tenant_id, unidade_id, nome) values ($1, null, 'Pedido em Todas') returning id`, [T]);
    await compras.marcarRecebidoSemEstoque(T, lista, null, null, null);
    expect((await q(`select status, unidade_id from compra_lista where id = $1`, [lista]))[0]).toEqual({ status: 'recebida', unidade_id: loja });
  });
});

// EST-R1-73 no caminho do Mister (frente I da auditoria do Estoque R2, 07/12/2026): `marcarRecebidoSemEstoque` (a nota do Mister com
// "Só marcar recebido") gravava o pedido de "Todas as lojas" como recebido SEM loja numa rede — o `receber` já exigia a loja física.
descrever('o pedido marcado recebido sem estoque numa rede precisa da loja (EST-R1-73, Mister)', () => {
  let pool: Pool;
  let compras: ComprasService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const R = randomUUID();
  let lojaA: string;
  let lojaB: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    compras = new ComprasService(drizzle(pool, { schema }) as any, { emit: () => true } as any, { registrar: async () => undefined } as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste rede marcar recebido')`, [R]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [R]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [R]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['auditoria', 'compra_item', 'compra_lista', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [R]).catch(() => undefined);
    await q('delete from empresa where id = $1', [R]).catch(() => undefined);
    await pool.end();
  });
  const emTodas = async () => (await q(`insert into compra_lista (tenant_id, unidade_id, nome) values ($1, null, 'Pedido da rede') returning id`, [R]))[0].id as string;

  it('sem a loja: 400 ESCOLHA_A_LOJA e o pedido segue aguardando, sem loja', async () => {
    const lista = await emTodas();
    const erro: any = await compras.marcarRecebidoSemEstoque(R, lista, null, null, '77').catch((e) => e);
    expect(erro?.getStatus?.()).toBe(400);
    expect(erro.getResponse()).toMatchObject({ code: 'ESCOLHA_A_LOJA' });
    expect((await q(`select status, unidade_id, nota_ref from compra_lista where id = $1`, [lista]))[0]).toEqual({ status: 'aberta', unidade_id: null, nota_ref: null });
  });

  it('com a loja de quem recebe: recebido NA loja (não em todas)', async () => {
    const lista = await emTodas();
    await compras.marcarRecebidoSemEstoque(R, lista, lojaB, null, '78');
    expect((await q(`select status, unidade_id from compra_lista where id = $1`, [lista]))[0]).toEqual({ status: 'recebida', unidade_id: lojaB });
  });

  it('o pedido da loja A fica na A (a loja do pedido vence)', async () => {
    const [{ id: lista }] = await q(`insert into compra_lista (tenant_id, unidade_id, nome) values ($1, $2, 'Pedido da A') returning id`, [R, lojaA]);
    await compras.marcarRecebidoSemEstoque(R, lista, null, null, null);
    expect((await q(`select status, unidade_id from compra_lista where id = $1`, [lista]))[0]).toEqual({ status: 'recebida', unidade_id: lojaA });
  });
});
