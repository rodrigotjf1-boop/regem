import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CardapioService } from '../cardapio/cardapio.service';
import { PEDIDO_EXTERNO } from '../../common/embalagem-da-ficha';
import { VendasService } from '../vendas/vendas.service';
import { FichasService } from './fichas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, "Rodada 1" (PDF de 06/12/2026, main c5dbae14), FRENTE C — fichas técnicas e pausa por estoque, contra o
// Postgres real (TEST_PG_URL), com os números do auditor:
//  • EST-R1-77: o ingrediente com consumo 0 (e sem saldo) pausava o produto que a venda vende sem tocar nele — a pausa passa a olhar
//    só o que a venda BAIXA (`vendas.acumularFicha`: quantidade × fator ÷ rendimento > 0), inclusive nas sub-receitas.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ficha-r1c-pausa-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

descrever('fichas técnicas e pausa por estoque — auditoria do Estoque R1 (frente C)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const fichas = new FichasService(db, { registrar: async () => undefined } as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['complemento_opcao', 'complemento_grupo', 'produto', 'ficha_ingrediente', 'ficha_tecnica', 'movimento_estoque', 'item_estoque'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  async function empresa(nome: string) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste ficha r1c ${nome}`]))[0].id as string;
    empresas.push(t);
    return t;
  }
  const insumo = async (t: string, nome: string, unidade: string, saldo: number) => {
    const [i] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1,$2,$3,1) returning id`, [t, nome, unidade]);
    if (saldo) await q(`insert into movimento_estoque (tenant_id, item_id, tipo, quantidade) values ($1,$2,'entrada',$3)`, [t, i.id, saldo]);
    return i.id as string;
  };
  // O que a VENDA baixa de uma ficha (o pedido do cardápio online: pedido externo), pelo método de verdade.
  const consumoDaVenda = async (t: string, fichaId: string) => {
    const consumo = new Map<string, number>();
    await (VendasService.prototype as any).acumularFicha.call(VendasService.prototype, db, t, fichaId, 1, consumo, new Set(), PEDIDO_EXTERNO);
    return Object.fromEntries(consumo);
  };
  // O motor da pausa por estoque (o mesmo do recálculo e do fechamento do pedido), lendo o banco agora.
  const esgotados = async (t: string, produtos: any[]) => {
    const u = undefined as any;
    const svc = new CardapioService(db, u, u, u, u, u, u, u);
    return [...(await (svc as any).computeEsgotados(t, produtos, null, { semCache: true }))];
  };
  const produto = (fichaId: string) => ({ id: randomUUID(), tipo: 'simples', controlaEstoque: true, permiteNegativo: false, fichaId });

  it('EST-R1-77: o insumo SEM saldo com consumo 0 na ficha não pausa o produto — a venda vende 1 pão e não toca nele', async () => {
    const t = await empresa('consumo zero');
    const pao = await insumo(t, 'Pão de teste', 'unidade', 10);
    const molho = await insumo(t, 'Molho sem saldo', 'kg', 0);
    // A ficha válida (1 pão) e o insumo sem saldo acrescentado com consumo 0 — o cenário do auditor.
    const lanche: any = await fichas.create(t, {
      nome: 'Lanche de teste',
      rendimento: 1,
      ingredientes: [
        { insumoNome: 'Pão de teste', itemId: pao, quantidade: 1, unidade: 'unidade', custoUnitario: 1 },
        { insumoNome: 'Molho sem saldo', itemId: molho, quantidade: 0, unidade: 'kg', custoUnitario: 1 },
      ],
    } as any);
    expect(await consumoDaVenda(t, lanche.id)).toEqual({ [pao]: 1 }); // a baixa: 1 pão, nada do insumo zero
    const p = produto(lanche.id);
    expect(await esgotados(t, [p])).toEqual([]); // antes: [p.id] — "Esgotado" por um insumo que a venda não baixa

    // Controle: o mesmo insumo sem saldo com consumo POSITIVO pausa (a regra continua valendo).
    await q(`update ficha_ingrediente set quantidade = 0.05 where ficha_id = $1 and item_id = $2`, [lanche.id, molho]);
    expect(await consumoDaVenda(t, lanche.id)).toEqual({ [pao]: 1, [molho]: 0.05 });
    expect(await esgotados(t, [p])).toEqual([p.id]);
  });

  it('EST-R1-77: nas sub-receitas também — a sub-receita com consumo 0 e o insumo zero dentro dela não pausam', async () => {
    const t = await empresa('sub com consumo zero');
    const pao = await insumo(t, 'Pão de teste', 'unidade', 10);
    const tomate = await insumo(t, 'Tomate sem saldo', 'kg', 0);
    const cebola = await insumo(t, 'Cebola com saldo', 'kg', 5);
    // Molho: tomate com consumo 0 (sem saldo) + cebola. A sub-receita "Molho zero" entra com consumo 0 na ficha.
    const molho: any = await fichas.create(t, {
      nome: 'Molho de teste', rendimento: 1, rendimentoUnidade: 'kg',
      ingredientes: [
        { insumoNome: 'Tomate sem saldo', itemId: tomate, quantidade: 0, unidade: 'kg', custoUnitario: 1 },
        { insumoNome: 'Cebola com saldo', itemId: cebola, quantidade: 0.5, unidade: 'kg', custoUnitario: 1 },
      ],
    } as any);
    const vazio: any = await fichas.create(t, {
      nome: 'Molho zero', rendimento: 1, rendimentoUnidade: 'kg',
      ingredientes: [{ insumoNome: 'Tomate sem saldo', itemId: tomate, quantidade: 1, unidade: 'kg', custoUnitario: 1 }],
    } as any);
    const lanche: any = await fichas.create(t, {
      nome: 'Lanche com molho', rendimento: 1,
      ingredientes: [
        { insumoNome: 'Pão de teste', itemId: pao, quantidade: 1, unidade: 'unidade', custoUnitario: 1 },
        { insumoNome: 'Molho de teste', subFichaId: molho.id, quantidade: 0.1, unidade: 'kg', custoUnitario: 0 },
        { insumoNome: 'Molho zero', subFichaId: vazio.id, quantidade: 0, unidade: 'kg', custoUnitario: 0 },
      ],
    } as any);
    expect(await consumoDaVenda(t, lanche.id)).toEqual({ [pao]: 1, [cebola]: 0.05 });
    const p = produto(lanche.id);
    expect(await esgotados(t, [p])).toEqual([]);

    // Controle: a sub-receita "Molho zero" com consumo positivo leva o tomate sem saldo — pausa.
    await q(`update ficha_ingrediente set quantidade = 0.1 where ficha_id = $1 and sub_ficha_id = $2`, [lanche.id, vazio.id]);
    expect(await consumoDaVenda(t, lanche.id)).toEqual({ [pao]: 1, [cebola]: 0.05, [tomate]: 0.1 });
    expect(await esgotados(t, [p])).toEqual([p.id]);
  });
});
