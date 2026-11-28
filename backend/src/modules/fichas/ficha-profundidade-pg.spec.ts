import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { PROFUNDIDADE_MAXIMA_DA_FICHA, profundidadeDaCadeia } from '../../common/regras-negocio';
import { FichasService } from './fichas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// FICHAS DENTRO DE FICHAS ATÉ 3 NÍVEIS (EST-R1-05 da auditoria do Estoque, 28/11/2026). A regra escrita
// (docs/logica-negocio.md §1: "explosão recursiva com limite de profundidade 3") não valia em lugar nenhum: a gravação só
// barrava o ciclo e uma cadeia de seis fichas gravava e baixava até o fim. Agora a GRAVAÇÃO recusa a ligação que passaria de 3
// — nos três caminhos que gravam linha de ficha (criar, trocar os ingredientes, acrescentar uma linha).

describe('profundidadeDaCadeia (regra pura)', () => {
  it('conta as fichas de cima, a própria e as de baixo, pela cadeia mais longa', () => {
    expect(PROFUNDIDADE_MAXIMA_DA_FICHA).toBe(3);
    expect(profundidadeDaCadeia('A', [], {})).toBe(1);
    expect(profundidadeDaCadeia('A', ['B'], { B: ['C'] })).toBe(3);
    expect(profundidadeDaCadeia('B', ['C'], { A: ['B'] })).toBe(3); // A usa B; B passa a usar C
    expect(profundidadeDaCadeia('C', ['D'], { A: ['B'], B: ['C'] })).toBe(4);
    expect(profundidadeDaCadeia('A', ['B', 'X'], { B: ['C'], X: [] })).toBe(3); // ramos: vale o mais longo
    expect(profundidadeDaCadeia('A', [], { A: ['B'], B: ['C'], C: ['D'] })).toBe(1); // tirar as sub-receitas encurta
  });
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ficha-profundidade-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('a gravação recusa a cadeia de fichas com mais de 3 níveis (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const fichas = new FichasService(db);
  const empresas: string[] = [];
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;

  afterAll(async () => {
    for (const id of empresas) {
      for (const t of ['ficha_ingrediente', 'ficha_tecnica', 'item_estoque']) await q(`delete from ${t} where tenant_id = $1`, [id]).catch(() => {});
      await q(`delete from empresa where id = $1`, [id]).catch(() => {});
    }
    await pool.end();
  });

  it('A usa B que usa C passa; D usando A, C ganhando uma sub-receita (trocando as linhas ou acrescentando uma) é recusado', async () => {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste profundidade da ficha')`, [t]);
    empresas.push(t);
    const [{ id: item }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, 'Farinha de teste', 'kg', 5) returning id`, [t]);
    const deItem = [{ insumoNome: 'Farinha de teste', itemId: item, quantidade: 1, unidade: 'kg', custoUnitario: 5 }];
    const criar = async (nome: string, sub?: string) =>
      (await fichas.create(t, {
        nome,
        rendimento: 1,
        rendimentoUnidade: 'porção',
        ingredientes: sub ? [{ insumoNome: nome, subFichaId: sub, quantidade: 1, unidade: 'porção' }] : deItem,
      } as any)) as any;

    const c = await criar('C');
    const b = await criar('B', c.id);
    const a = await criar('A', b.id); // A → B → C: 3 níveis, no limite
    const e = await criar('E');

    await expect(criar('D', a.id)).rejects.toThrow(/até 3 níveis.*ficaria com 4/);
    await expect(
      fichas.update(t, c.id, { ingredientes: [{ insumoNome: 'E', subFichaId: e.id, quantidade: 1, unidade: 'porção' }] } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      fichas.addIngrediente(t, c.id, { insumoNome: 'E', subFichaId: e.id, quantidade: 1, unidade: 'porção' } as any),
    ).rejects.toThrow(/até 3 níveis/);
    // Nada ficou gravado pela metade: C segue só com a farinha.
    expect(await q(`select count(*)::int as n from ficha_ingrediente where ficha_id = $1 and deleted_at is null and sub_ficha_id is not null`, [c.id])).toEqual([{ n: 0 }]);

    // Mexer em A sem aumentar a cadeia segue valendo (trocar as linhas mantendo B).
    await fichas.update(t, a.id, { ingredientes: [{ insumoNome: 'B', subFichaId: b.id, quantidade: 2, unidade: 'porção' }] } as any);
    // E a ficha nova que usa uma de 2 níveis (B → C) fica com 3: passa.
    await criar('F', b.id);
  });
});
