import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FichasService } from './fichas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE R1b (2º PDF) — EST-R1-64, V136. Criar, editar e acrescentar linha de ficha abrem UMA transação e, dentro
// dela, liam as unidades dos produtos e das sub-receitas (`linhasParaGravar` → `unidadesDosItens`/`unidadesDasFichas`) pelo
// `this.db` — outra conexão do pool, enquanto a da transação ficava presa esperando. Com o pool cheio de transações assim, cada
// uma esperava uma conexão que só as outras liberariam: duas fichas criadas ao mesmo tempo num pool de 2 conexões travavam até o
// tempo de espera do pool e as duas falhavam ("timeout exceeded when trying to connect"). Agora tudo dentro da transação sai pelo
// `tx`, em sequência. A prova: `Pool({ max: 2 })` e as operações em paralelo — no código antigo, todas recusadas pelo tempo.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ficha-pool-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('EST-R1-64 — fichas gravadas ao mesmo tempo não esgotam o pool (Postgres real, Pool max 2)', () => {
  // O pool pequeno é o desta prova; a montagem e a limpeza usam outro, para não disputar as 2 conexões.
  const apoio = new Pool({ connectionString: URL_PG, max: 2 });
  const pool = new Pool({ connectionString: URL_PG, max: 2, connectionTimeoutMillis: 4000 });
  const db = drizzle(pool, { schema }) as any;
  const fichas = new FichasService(db, { registrar: async () => undefined } as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => apoio.query(s, p).then((r) => r.rows);

  afterAll(async () => {
    if (empresas.length) await apoio.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
    await apoio.end();
  }, 120_000);

  async function empresa(nome: string) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste est1b-64 ${nome}`]))[0].id as string;
    empresas.push(t);
    // Produto do estoque em kg: a linha informada em grama é convertida na gravação (lê a unidade e as conversões do produto).
    const farinha = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, 'Farinha', 'kg', 6) returning id`, [t]))[0].id as string;
    const linhasDa = async (fichaId: string) =>
      (await q(`select insumo_nome as nome, quantidade::float8 as q, unidade from ficha_ingrediente where ficha_id = $1 and deleted_at is null order by insumo_nome`, [fichaId])) as any[];
    return { t, farinha, linhasDa };
  }
  const deFarinha = (farinha: string, gramas = 1000) => ({ insumoNome: 'Farinha', itemId: farinha, quantidade: gramas, unidade: 'grama', fatorCorrecao: 1 });

  it('duas fichas criadas ao mesmo tempo (empresas diferentes e a mesma empresa) entram as duas, com a linha convertida', async () => {
    const a = await empresa('A');
    const b = await empresa('B');
    const criar = (t: string, nome: string, farinha: string) =>
      fichas.create(t, { nome, rendimento: 1, rendimentoUnidade: 'porção', ingredientes: [deFarinha(farinha)] } as any) as Promise<any>;
    // Antes: as duas transações seguravam as 2 conexões e cada uma esperava uma terceira — "timeout exceeded when trying to connect".
    const [fa, fb] = await Promise.all([criar(a.t, 'Pão A', a.farinha), criar(b.t, 'Pão B', b.farinha)]);
    expect(await a.linhasDa(fa.id)).toEqual([{ nome: 'Farinha', q: 1, unidade: 'grama' }]); // 1000 grama = 1 kg
    expect(await b.linhasDa(fb.id)).toEqual([{ nome: 'Farinha', q: 1, unidade: 'grama' }]);
    const [f1, f2] = await Promise.all([criar(a.t, 'Bolo 1', a.farinha), criar(a.t, 'Bolo 2', a.farinha)]);
    expect(f1.custoTotal).toBe(6);
    expect(f2.custoTotal).toBe(6);
  });

  it('editar as linhas e acrescentar uma linha ao mesmo tempo, e duas fichas com sub-receita (a trava da estrutura), também passam', async () => {
    const a = await empresa('C');
    const b = await empresa('D');
    const base = (t: string, farinha: string) =>
      fichas.create(t, { nome: 'Massa base', rendimento: 1, rendimentoUnidade: 'kg', ingredientes: [deFarinha(farinha)] } as any) as Promise<any>;
    const ma = await base(a.t, a.farinha);
    const mb = await base(b.t, b.farinha);
    await Promise.all([
      fichas.update(a.t, ma.id, { ingredientes: [deFarinha(a.farinha, 2000)] } as any),
      fichas.addIngrediente(b.t, mb.id, deFarinha(b.farinha, 500) as any),
    ]);
    expect(await a.linhasDa(ma.id)).toEqual([{ nome: 'Farinha', q: 2, unidade: 'grama' }]);
    expect((await b.linhasDa(mb.id)).map((l: any) => l.q).sort()).toEqual([0.5, 1]);
    // A sub-receita em grama de uma ficha que rende em kg: a gravação lê a unidade da sub-receita (`unidadesDasFichas`).
    const comSub = (t: string, nome: string, sub: string) =>
      fichas.create(t, { nome, rendimento: 1, rendimentoUnidade: 'porção', ingredientes: [{ insumoNome: 'Massa base', subFichaId: sub, quantidade: 250, unidade: 'grama' }] } as any) as Promise<any>;
    const [pa, pb, pc] = await Promise.all([comSub(a.t, 'Pizza A', ma.id), comSub(b.t, 'Pizza B', mb.id), comSub(a.t, 'Pizza C', ma.id)]);
    for (const [p, e] of [[pa, a], [pb, b], [pc, a]] as const) expect(await e.linhasDa(p.id)).toEqual([{ nome: 'Massa base', q: 0.25, unidade: 'grama' }]);
  });
});
