import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CardapioService } from '../cardapio/cardapio.service';
import { SO_INGREDIENTES } from '../../common/embalagem-da-ficha';
import { VendasService } from './vendas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// COMBO DENTRO DE COMBO (EST-R1-01 da auditoria do Estoque, 28/11/2026) — contra Postgres (TEST_PG_URL). O cadastro aceita um
// combo como produto de outro combo (o editor lista todos os produtos) e o custo já resolve assim (`custo-do-combo.ts`), mas a
// venda só baixava componente com ficha ou com item: o combo de dentro não tem nenhum dos dois, e as latas dele não saíam do
// estoque. O "esgotado" do cardápio espelha a venda e tinha o mesmo buraco: o combo de fora nunca esgotava pelas latas.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('combo-dentro-de-combo-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('combo dentro de combo baixa e esgota pelos produtos de dentro (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  // Insere preenchendo as colunas obrigatórias sem padrão com um valor qualquer do tipo (o molde do custo-do-combo-pg.spec).
  async function inserir(tabela: string, valores: Record<string, unknown>): Promise<string> {
    const cols = await q(
      `select column_name, data_type from information_schema.columns
        where table_schema = current_schema() and table_name = $1 and is_nullable = 'NO' and column_default is null`,
      [tabela],
    );
    const v: Record<string, unknown> = { ...valores };
    for (const c of cols) {
      if (c.column_name in v) continue;
      const t = String(c.data_type);
      v[c.column_name] = t.includes('uuid') ? randomUUID() : t.includes('int') || t === 'numeric' ? 0 : t === 'boolean' ? false : t.includes('json') ? '{}' : t.includes('timestamp') ? new Date() : 'x';
    }
    const ks = Object.keys(v);
    const r = await q(`insert into ${tabela} (${ks.join(',')}) values (${ks.map((_, i) => `$${i + 1}`).join(',')}) returning id::text as id`, ks.map((k) => v[k]));
    return r[0].id;
  }

  // A baixa da venda (interna): chamada no protótipo, com o banco no lugar da transação — não usa outra dependência.
  const consumoDaVenda = async (t: string, p: any, quantidade = 1) => {
    const consumo = new Map<string, number>();
    await (VendasService.prototype as any).acumularProduto.call(VendasService.prototype, db, t, p, 1, quantidade, [], consumo, SO_INGREDIENTES);
    return Object.fromEntries(consumo);
  };
  const esgotados = async (t: string, produtos: any[]) => {
    const u = undefined as any;
    const svc = new CardapioService(db, u, u, u, u, u, u, u);
    process.env.CARDAPIO_ESTOQUE_TTL_MS = '0'; // sem o cache de 30 s: cada leitura vê o saldo de agora
    return [...(await (svc as any).computeEsgotados(t, produtos))];
  };

  const ttlAntes = process.env.CARDAPIO_ESTOQUE_TTL_MS;
  afterAll(async () => {
    // O processo do jest é dividido entre arquivos: devolve o cache como estava.
    if (ttlAntes === undefined) delete process.env.CARDAPIO_ESTOQUE_TTL_MS;
    else process.env.CARDAPIO_ESTOQUE_TTL_MS = ttlAntes;
    if (empresas.length) {
      for (const t of ['produto_combo_item', 'produto', 'movimento_estoque', 'item_estoque', 'categoria_produto'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  async function montar() {
    const t = (await q(`insert into empresa (nome) values ('teste combo dentro de combo') returning id::text as id`))[0].id as string;
    empresas.push(t);
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Combos' });
    const lata = await inserir('item_estoque', { tenant_id: t, nome: 'Lata (teste)', unidade_medida: 'un', custo_medio: '2' });
    await q(`insert into movimento_estoque (tenant_id, item_id, tipo, quantidade) values ($1, $2, 'entrada', 12)`, [t, lata]);
    const prod = (nome: string, extra: Record<string, unknown> = {}) =>
      inserir('produto', { tenant_id: t, nome, categoria_id: cat, preco_venda: '10', controla_estoque: true, ...extra });
    const lataVenda = await prod('Lata', { item_id: lata, item_fator: '1' });
    const filho = await prod('Trio de latas', { tipo: 'combo' });
    const pai = await prod('Combo família', { tipo: 'combo' });
    const item = (combo: string, componente: string, quantidade: string) =>
      inserir('produto_combo_item', { tenant_id: t, combo_produto_id: combo, componente_produto_id: componente, quantidade, deleted_at: null });
    await item(filho, lataVenda, '3');
    await item(pai, filho, '1');
    const comoProduto = (id: string) => ({ id, tipo: 'combo', controlaEstoque: true, permiteNegativo: false, fichaId: null, itemId: null });
    return { t, lata, lataVenda, filho, pai, item, comoProduto };
  }

  it('vender o combo de fora baixa as latas do combo de dentro (e a quantidade multiplica em cada nível)', async () => {
    const { t, lata, pai, comoProduto } = await montar();
    expect(await consumoDaVenda(t, comoProduto(pai))).toEqual({ [lata]: 3 });
    expect(await consumoDaVenda(t, comoProduto(pai), 2)).toEqual({ [lata]: 6 });
  });

  it('o combo de fora esgota quando a lata do combo de dentro acaba', async () => {
    const { t, lata, pai, filho, comoProduto } = await montar();
    expect(await esgotados(t, [comoProduto(pai), comoProduto(filho)])).toEqual([]);
    await q(`insert into movimento_estoque (tenant_id, item_id, tipo, quantidade) values ($1, $2, 'saida', 12)`, [t, lata]);
    expect((await esgotados(t, [comoProduto(pai), comoProduto(filho)])).sort()).toEqual([pai, filho].sort());
  });

  it('o combo de dentro com "Controlar estoque" desligado não baixa nem esgota o de fora — a mesma regra do componente simples', async () => {
    const { t, lata, pai, filho, comoProduto } = await montar();
    await q(`update produto set controla_estoque = false where id = $1`, [filho]);
    expect(await consumoDaVenda(t, comoProduto(pai))).toEqual({});
    await q(`insert into movimento_estoque (tenant_id, item_id, tipo, quantidade) values ($1, $2, 'saida', 12)`, [t, lata]);
    expect(await esgotados(t, [comoProduto(pai)])).toEqual([]);
  });

  it('ciclo (o de dentro contém o de fora) não trava: cada combo baixa uma vez o que é dele', async () => {
    const { t, lata, pai, filho, item, comoProduto } = await montar();
    await item(filho, pai, '1'); // o cadastro aceitou: A dentro de B dentro de A
    expect(await consumoDaVenda(t, comoProduto(pai))).toEqual({ [lata]: 3 });
    expect(await esgotados(t, [comoProduto(pai)])).toEqual([]);
  });
});
