import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { comandaItem } from '../../db/schema';
import { centavosDaLinha } from '../../common/total-da-venda';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from './vendas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ABRIR UMA MESA — DES-R1-07 (auditoria de DESEMPENHO, rodada 1, 05/12/2026), contra o Postgres (TEST_PG_URL).
//
// `getMesa` lia os itens com UMA consulta por comanda: a mesa de 80 comandas fazia 82 idas ao banco (a mesa, as comandas e
// 80 leituras de itens). Agora os itens de todas as comandas vêm numa consulta só e são distribuídos em memória — 3 idas.
// · contagem: as consultas que o `getMesa` faz, pelo `logger` do drizzle (o código antigo dá 82 e 22 e reprova);
// · equivalência: a resposta é a MESMA do jeito antigo (os itens de cada comanda lidos um a um, na ordem do banco), com a
//   comanda sem item (lista vazia, total 0), a comanda FECHADA da mesma mesa e a comanda de OUTRA mesa (fora), a quantidade
//   fracionada e o preço com centavos (o total pela regra do fechamento) — passa no código antigo e no novo.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mesa-itens-em-lote-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('abrir uma mesa lê os itens de todas as comandas numa consulta só (DES-R1-07, Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  let contando = false;
  let consultas: string[] = [];
  const db = drizzle(pool, {
    schema,
    logger: { logQuery: (texto: string) => { if (contando) consultas.push(texto); } },
  }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const empresas: string[] = [];

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['comanda_item', 'comanda', 'mesa', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  // Uma mesa com `n` comandas abertas; a comanda i tem 4 itens, menos as de `semItens` (nenhum). Mais uma comanda FECHADA na
  // mesma mesa e uma aberta em OUTRA mesa, ambas com itens — nenhuma das duas pode aparecer.
  async function mesaCom(n: number, semItens: number[] = []) {
    const t = (await q(`insert into empresa (nome) values ('teste mesa itens em lote') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]))[0].id as string;
    const mesa = (await q(`insert into mesa (tenant_id, unidade_id, numero, status) values ($1,$2,'12','aberta') returning id`, [t, u]))[0].id as string;
    const outra = (await q(`insert into mesa (tenant_id, unidade_id, numero, status) values ($1,$2,'13','aberta') returning id`, [t, u]))[0].id as string;
    const comandas = await q(
      `insert into comanda (tenant_id, unidade_id, mesa_id, mesa, status, cliente)
       select $1, $2, $3, '12', 'aberta', 'Cliente ' || g from generate_series(1, $4::int) g order by g returning id, cliente`,
      [t, u, mesa, n],
    );
    const fechada = (await q(`insert into comanda (tenant_id, unidade_id, mesa_id, mesa, status, cliente) values ($1,$2,$3,'12','fechada','Fechada') returning id`, [t, u, mesa]))[0].id as string;
    const daOutra = (await q(`insert into comanda (tenant_id, unidade_id, mesa_id, mesa, status, cliente) values ($1,$2,$3,'13','aberta','Outra mesa') returning id`, [t, u, outra]))[0].id as string;
    const comItens = comandas.filter((c: any) => !semItens.includes(Number(String(c.cliente).replace('Cliente ', ''))));
    await q(
      `insert into comanda_item (tenant_id, comanda_id, descricao, quantidade, preco_unitario)
       select $1, c.id, c.cliente || ' · item ' || j, case when j = 2 then 0.5 else j end, 10.35 + j
         from unnest($2::uuid[], $3::text[]) with ordinality as c(id, cliente, ord) cross join generate_series(1, 4) j
        order by c.ord, j`,
      [t, comItens.map((c: any) => c.id), comItens.map((c: any) => c.cliente)],
    );
    await q(
      `insert into comanda_item (tenant_id, comanda_id, descricao, quantidade, preco_unitario) values ($1,$2,'não aparece',1,99),($1,$3,'não aparece',1,99)`,
      [t, fechada, daOutra],
    );
    return { t, u, mesa, outra };
  }

  async function contar<T>(fn: () => Promise<T>) {
    consultas = [];
    contando = true;
    try {
      return { r: await fn(), n: consultas.length };
    } finally {
      contando = false;
    }
  }

  it('contagem: mesa de 80 comandas = 3 consultas (eram 82); de 20 = 3 (eram 22); sem comanda aberta = 2', async () => {
    const grande = await mesaCom(80, [5, 40]);
    const a = await contar(() => vendas.getMesa(grande.t, grande.mesa, grande.u));
    expect(a.r.comandas).toHaveLength(80);
    expect(a.r.comandas.reduce((s: number, c: any) => s + c.itens.length, 0)).toBe(78 * 4);
    expect(a.n).toBe(3);

    const media = await mesaCom(20);
    const b = await contar(() => vendas.getMesa(media.t, media.mesa, null));
    expect(b.r.comandas).toHaveLength(20);
    expect(b.n).toBe(3);

    // A outra mesa da loja só tem a comanda "Outra mesa" aberta; uma mesa sem comanda aberta não lê itens.
    const vazia = (await q(`insert into mesa (tenant_id, unidade_id, numero, status) values ($1,$2,'14','aberta') returning id`, [media.t, media.u]))[0].id as string;
    const c = await contar(() => vendas.getMesa(media.t, vazia, null));
    expect(c.r.comandas).toEqual([]);
    expect(c.n).toBe(2);
  });

  it('equivalência: a mesma resposta do jeito antigo (itens de cada comanda lidos um a um), com os casos de borda', async () => {
    const l = await mesaCom(12, [3, 7, 12]);
    const r: any = await vendas.getMesa(l.t, l.mesa, l.u);

    // O jeito antigo, no mesmo banco: as comandas abertas da mesa e, para cada uma, a leitura dos itens dela.
    const comandas = await q(`select id from comanda where mesa_id = $1 and status = 'aberta'`, [l.mesa]);
    expect(r.comandas.map((c: any) => c.id).sort()).toEqual(comandas.map((c: any) => c.id).sort());
    for (const c of r.comandas) {
      const antigo = await db.select().from(comandaItem).where(eq(comandaItem.comandaId, c.id));
      expect(c.itens).toEqual(antigo);
      expect(c.total).toBe(antigo.reduce((s: number, it: any) => s + centavosDaLinha(it.precoUnitario, it.quantidade), 0) / 100);
    }

    // Os casos de borda escritos à mão: a comanda sem item, a com 4 itens (quantidade 0,5 no segundo; preço com centavos),
    // e nada da comanda fechada nem da outra mesa.
    const porCliente = new Map(r.comandas.map((c: any) => [c.cliente, c]));
    for (const sem of ['Cliente 3', 'Cliente 7', 'Cliente 12']) expect(porCliente.get(sem)).toMatchObject({ itens: [], total: 0 });
    const c1: any = porCliente.get('Cliente 1');
    expect(c1.itens.map((i: any) => i.descricao).sort()).toEqual([1, 2, 3, 4].map((j) => `Cliente 1 · item ${j}`));
    // 11,35 × 1 + 12,35 × 0,5 (6,175 → 6,18) + 13,35 × 3 + 14,35 × 4 = 11,35 + 6,18 + 40,05 + 57,40 = 114,98
    expect(c1.total).toBe(114.98);
    expect(r.comandas.some((c: any) => ['Fechada', 'Outra mesa'].includes(c.cliente))).toBe(false);
    expect(r.comandas.flatMap((c: any) => c.itens).some((i: any) => i.descricao === 'não aparece')).toBe(false);
    expect(r.comandas.every((c: any) => c.itens.every((i: any) => i.comandaId === c.id))).toBe(true);
  });
});
