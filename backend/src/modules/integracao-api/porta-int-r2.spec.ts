import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CatalogoIntegracaoService } from './catalogo-integracao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE INTEGRAÇÕES, RODADAS 2 E 3 (30/11 e 01/12/2026) — a porta DMS (`/integracao`): o catálogo e as fichas lidos
// num retrato só (INT-R2-11). Postgres real, com uma SEGUNDA conexão que grava (e commita) no meio da leitura.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('porta-int-r2.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('INT-R2-11 — o catálogo da porta DMS num retrato só (Postgres real, duas conexões)', () => {
  let pool: Pool;
  let outra: Pool;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const empresas: string[] = [];
  beforeAll(() => {
    pool = new Pool({ connectionString: URL_PG });
    outra = new Pool({ connectionString: URL_PG, max: 1 });
  });
  afterAll(async () => {
    for (const t of empresas) {
      for (const tabela of ['ficha_ingrediente', 'ficha_tecnica', 'produto_variacao', 'produto', 'unidade'])
        await q(`delete from ${tabela} where tenant_id = $1`, [t]).catch(() => {});
      await q('delete from empresa where id = $1', [t]).catch(() => {});
    }
    await outra.end();
    await pool.end();
  });

  async function empresa() {
    const t = (await q(`insert into empresa (nome) values ('teste catalogo da porta r2') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [t]))[0].id as string;
    return { t, u, ctx: { tenantId: t, unidadeId: u, lojaUnica: false, escopos: ['catalogo.ler', 'fichas.ler'] } as any };
  }

  /** O serviço com uma gravação COMMITADA por outra conexão logo depois da leitura de número `depoisDa`. */
  function comGravacaoNoMeio(depoisDa: number, gravar: () => Promise<unknown>) {
    const svc: any = new CatalogoIntegracaoService(drizzle(pool, { schema }) as any);
    const original = svc.rows.bind(svc);
    let n = 0;
    svc.rows = async (...args: any[]) => {
      const r = await original(...args);
      if (++n === depoisDa) await gravar();
      return r;
    };
    return svc as CatalogoIntegracaoService;
  }

  it('produto e variação renomeados na MESMA transação no meio da leitura: o catálogo inteiro de antes, nunca "Combo pequeno" com "Grande"', async () => {
    const { t, ctx } = await empresa();
    const p = (await q(`insert into produto (tenant_id, nome, preco_venda) values ($1, 'Combo pequeno', 20) returning id`, [t]))[0].id as string;
    await q(`insert into produto_variacao (tenant_id, produto_id, nome) values ($1, $2, 'Pequena')`, [t, p]);
    const nomes = (r: any) => {
      const prod = r.produtos.find((x: any) => x.id === p);
      return [prod.nome, prod.variacoes.map((v: any) => v.nome)];
    };
    const antes: any = await new CatalogoIntegracaoService(drizzle(pool, { schema }) as any).catalogo(ctx);
    expect(nomes(antes)).toEqual(['Combo pequeno', ['Pequena']]);

    // A 3ª leitura é a dos produtos; entre ela e a das variações, a outra conexão renomeia os dois numa transação só.
    const svc = comGravacaoNoMeio(3, () =>
      outra.query(`begin;
                   update produto set nome = 'Combo grande' where id = '${p}';
                   update produto_variacao set nome = 'Grande' where produto_id = '${p}';
                   commit;`),
    );
    const durante: any = await svc.catalogo(ctx);
    // Antes: ['Combo pequeno', ['Grande']] — a dupla nunca gravada, com uma terceira versão.
    expect(nomes(durante)).toEqual(['Combo pequeno', ['Pequena']]);
    expect(durante.versao).toBe(antes.versao);

    const depois: any = await new CatalogoIntegracaoService(drizzle(pool, { schema }) as any).catalogo(ctx);
    expect(nomes(depois)).toEqual(['Combo grande', ['Grande']]);
    expect(depois.versao).not.toBe(antes.versao);
  });

  it('as fichas também: a ficha e o ingrediente renomeados entre as duas leituras chegam como estavam antes', async () => {
    const { t, ctx } = await empresa();
    const f = (await q(`insert into ficha_tecnica (tenant_id, nome) values ($1, 'Molho pequeno') returning id`, [t]))[0].id as string;
    await q(`insert into ficha_ingrediente (tenant_id, ficha_id, insumo_nome, quantidade) values ($1, $2, 'Tomate pequeno', 1)`, [t, f]);
    const svc = comGravacaoNoMeio(1, () =>
      outra.query(`begin;
                   update ficha_tecnica set nome = 'Molho grande' where id = '${f}';
                   update ficha_ingrediente set insumo_nome = 'Tomate grande' where ficha_id = '${f}';
                   commit;`),
    );
    const r: any = await svc.fichas(ctx);
    const ficha = r.fichas.find((x: any) => x.id === f);
    // Antes: ['Molho pequeno', ['Tomate grande']].
    expect([ficha.nome, ficha.ingredientes.map((i: any) => i.nome)]).toEqual(['Molho pequeno', ['Tomate pequeno']]);
  });
});
