import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FichasService } from '../fichas/fichas.service';
import { ProdutoController } from './produto.controller';
import { ProdutoService } from './produto.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ALTERAÇÃO EM MASSA DE OPÇÕES (custo e exclusão) — contra Postgres (TEST_PG_URL), pelas rotas (`ProdutoController`).
//
// EST-R1-49 (auditoria do Estoque, 04/12/2026): o serviço cortava a lista em 5.000 (`slice(0, 5000)`) sem avisar. Com 5.001
// ids a resposta dizia sucesso com 5.000 alterações, a última ficava intacta e a tela limpava a seleção — ninguém sabia que
// faltou uma. Agora (V39) a lista acima do teto é recusada com 400 e o motivo ANTES de alterar qualquer coisa; a tela manda em
// lotes do tamanho aceito.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('opcoes-massa-teto-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('alteração em massa de opções: o teto recusa antes de alterar (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const produtos = new (ProdutoService as any)(db, { registrar: async () => undefined }, { flashProdutos: async () => undefined }, new FichasService(db)) as ProdutoService;
  const rotas = new ProdutoController(produtos);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const gestor = (t: string) => ({ tenantId: t, colaboradorId: randomUUID(), categoria: 'gerente', permissoes: { ver_financeiro: true } }) as any;

  afterAll(async () => {
    if (empresas.length) {
      await pool.query(`delete from opcao where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  // Uma empresa com `n` opções de custo R$ 4,50 (um insert só) — os ids na ordem em que a tela os mandaria.
  async function comOpcoes(n: number) {
    const t = (await q(`insert into empresa (nome) values ('teste massa de opções') returning id`))[0].id as string;
    empresas.push(t);
    const ids = (await q(
      `insert into opcao (tenant_id, nome, preco_custo)
       select $1, 'Opção de teste ' || lpad(g::text, 5, '0'), 4.5 from generate_series(1, $2::int) g
       returning id`,
      [t, n],
    )).map((x: any) => x.id as string);
    const custo = async (valor: number) => Number((await q(`select count(*) as n from opcao where tenant_id = $1 and preco_custo = $2`, [t, valor]))[0].n);
    const vivas = async () => Number((await q(`select count(*) as n from opcao where tenant_id = $1 and deleted_at is null`, [t]))[0].n);
    return { t, ids, custo, vivas };
  }

  it('5.001 ids: custo e exclusão recusados com 400 e o motivo, sem alterar NENHUMA — com 5.000, todas (EST-R1-49)', async () => {
    const c = await comOpcoes(5001);

    // custo: antes, 5.000 viravam R$ 2 e a 5.001ª seguia R$ 4,50 com "sucesso"
    await expect(rotas.precoCustoOpcoesMassa(gestor(c.t), { ids: c.ids, precoCusto: 2 })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('5001 opções; o limite por vez é 5000'),
    });
    expect([await c.custo(2), await c.custo(4.5)]).toEqual([0, 5001]);

    // exclusão: antes, 5.000 eram excluídas e a 5.001ª ficava
    await expect(rotas.excluirOpcoesMassa(gestor(c.t), { ids: c.ids })).rejects.toMatchObject({ status: 400 });
    expect(await c.vivas()).toBe(5001);

    // exatamente 5.000 passa inteiro (o lote que a tela manda)
    const lote = c.ids.slice(0, 5000);
    expect(await rotas.precoCustoOpcoesMassa(gestor(c.t), { ids: lote, precoCusto: 2 })).toEqual({ ok: true, atualizadas: 5000 });
    expect([await c.custo(2), await c.custo(4.5)]).toEqual([5000, 1]);
    expect(await rotas.excluirOpcoesMassa(gestor(c.t), { ids: lote })).toEqual({ ok: true, excluidas: 5000 });
    expect(await c.vivas()).toBe(1);
  });

  it('a lista conta os ids DISTINTOS (o repetido não estoura o teto) e recusa o que não é lista de ids', async () => {
    const c = await comOpcoes(3);
    const repetidos = Array.from({ length: 6000 }, (_, i) => c.ids[i % 3]); // 6.000 posições, 3 opções
    expect(await rotas.precoCustoOpcoesMassa(gestor(c.t), { ids: repetidos, precoCusto: 1 })).toEqual({ ok: true, atualizadas: 3 });
    await expect(rotas.excluirOpcoesMassa(gestor(c.t), { ids: 'tudo' as any })).rejects.toMatchObject({ status: 400 });
    await expect(rotas.excluirOpcoesMassa(gestor(c.t), { ids: [c.ids[0], 'não é id'] })).rejects.toMatchObject({ status: 400 });
    expect(await c.vivas()).toBe(3);
    // nada para fazer continua respondendo zero
    expect(await rotas.excluirOpcoesMassa(gestor(c.t), { ids: [] })).toEqual({ ok: true, excluidas: 0 });
  });

  it('custo em massa sem valor, com texto ou negativo: 400 — nunca "zera" as opções escolhidas', async () => {
    const c = await comOpcoes(2);
    for (const precoCusto of [undefined, 'abc', -1, null])
      await expect(rotas.precoCustoOpcoesMassa(gestor(c.t), { ids: c.ids, precoCusto } as any)).rejects.toMatchObject({ status: 400 });
    expect(await c.custo(4.5)).toBe(2);
    expect(await rotas.precoCustoOpcoesMassa(gestor(c.t), { ids: c.ids, precoCusto: 0 })).toEqual({ ok: true, atualizadas: 2 });
    expect(await c.custo(0)).toBe(2);
  });
});
