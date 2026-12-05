import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { sql, type SQL } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as schema from '../../db/schema';
import { descontoLojaProduto, pedidoVale } from '../../common/faturamento';
import { noPeriodo } from '../../common/fuso-sql';
import { RelatoriosService } from './relatorios.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Curva ABC sem desempate (lateral da auditoria de Desempenho, rodada 2, 05/12/2026). A classe de cada produto sai do
// faturamento acumulado ANTES dele (`RelatoriosService.produtos`), então a POSIÇÃO decide a classe — e a lista era só
// `order by faturamento desc`: dois produtos com o mesmo faturamento no limite (80% ou 95%) ficavam na ordem que o plano
// deixava. Na agregação por hash, a ordem do hash; na agregação ordenada, a da chave na colação do banco — e a colação
// não é a mesma: o servidor da loja ordena em bytes (o instalador roda `initdb --locale=C`), a nuvem pela ICU en_US, que
// ignora o acento (e o CI, en_US). Com os mesmos dados, a loja dava "Pastel" A e "Pão" B; a nuvem, o contrário. Agora o
// empate se desfaz pelo nome em ordem de bytes (`collate "C"`, igual em todo banco — a ordem que a loja já usava) e, com o
// mesmo nome, pela chave do agrupamento: o empatado no limite cai sempre na mesma classe.
//
// ESTÁVEL: um dia com faturamentos 70, 10, 10, 4, 3, 3 (o empate "Pão" × "Pastel" no limite A/B, "Água" × "Azeite" no
// B/C — pares em que a colação que ignora o acento e a ordem em bytes discordam), lido no plano padrão, com a agregação
// ordenada e com a agregação por hash forçada: as classes são as mesmas nos três planos (no CI, en_US, o antigo reprova).
// EQUIVALÊNCIA: contra a CÓPIA LITERAL da consulta antiga, as mesmas linhas e valores e a mesma sequência de faturamento;
// sem empate, a mesma lista com as mesmas classes.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('relatorios-curva-abc-desempate.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const DIA = '2026-03-10';
const DIA_SEM_EMPATE = '2026-03-11';
// [descrição, quantidade, preço unitário] — uma comanda por dia, sem desconto.
const COM_EMPATE: [string, number, number][] = [
  ['Abacaxi', 7, 10], // 70
  ['Pão', 2, 5], //      10 ┐ empate no limite A/B: o acumulado antes do segundo é 80
  ['Pastel', 1, 10], //  10 ┘
  ['Xis', 4, 1], //       4
  ['Água', 3, 1], //      3 ┐ empate no limite B/C: o acumulado antes do segundo é 97
  ['Azeite', 1, 3], //    3 ┘
];
const SEM_EMPATE: [string, number, number][] = [
  ['Pizza', 1, 50], ['Suco', 5, 5], ['Água', 4, 3], ['Café', 2, 4], ['Bala', 5, 1],
];
// Em bytes, "Pastel" vem antes de "Pão" ("s" < "ã") e "Azeite" antes de "Água" ("A" < "Á"); a colação que ignora o acento
// (a da nuvem e a do CI) dá o contrário.
const ESPERADO = [
  ['Abacaxi', 'A'], ['Pastel', 'A'], ['Pão', 'B'], ['Xis', 'B'], ['Azeite', 'B'], ['Água', 'C'],
];

/** A consulta ANTIGA da Curva ABC (cópia literal do `produtos` antes do desempate; o período já completado). */
function consultaAntiga(tenantId: string, ini: string, f: string): SQL {
  return sql`
      with periodo as materialized (
        select c.id
          from comanda c
         where c.tenant_id = ${tenantId} and c.status = 'fechada'
           and ${noPeriodo('c.fechada_em', ini, f)}
      ),
      pedido_desc as (
        select pe.comanda_id, sum(${descontoLojaProduto('pe')}) as desc_loja
          from periodo p
          join pedido_externo pe on pe.comanda_id = p.id
         where pe.tenant_id = ${tenantId} and pe.comanda_id is not null and ${pedidoVale('pe')}
         group by pe.comanda_id
      ),
      linhas as (
        select ci.descricao, ci.produto_id, ci.quantidade,
               ci.quantidade * ci.preco_unitario as bruto,
               sum(ci.quantidade * ci.preco_unitario) over (partition by p.id) as bruto_comanda,
               least(coalesce(pd.desc_loja, 0),
                     sum(ci.quantidade * ci.preco_unitario) over (partition by p.id)) as desc_comanda
          from periodo p
          join comanda_item ci on ci.comanda_id = p.id
          left join pedido_desc pd on pd.comanda_id = p.id
      )
      select max(descricao) as descricao,
             max(produto_id::text) as produto_id,
             coalesce(sum(quantidade),0) as qtd,
             coalesce(sum(bruto),0) as bruto,
             coalesce(sum(case when bruto_comanda > 0
                               then desc_comanda * bruto / bruto_comanda else 0 end),0) as desconto,
             coalesce(sum(bruto),0)
               - coalesce(sum(case when bruto_comanda > 0
                                   then desc_comanda * bruto / bruto_comanda else 0 end),0) as faturamento
      from linhas
      group by coalesce(produto_id::text, 'sem-produto:' || descricao)
      order by faturamento desc`;
}

/** A classe pela regra do serviço (o acumulado ANTES do item), na ordem em que as linhas vieram. */
function classesNaOrdem(rows: any[]): string[][] {
  const total = rows.reduce((s, r) => s + Number(r.faturamento), 0) || 1;
  let acum = 0;
  return rows.map((r) => {
    const antes = (acum / total) * 100;
    acum += Number(r.faturamento);
    return [r.descricao, antes < 80 ? 'A' : antes < 95 ? 'B' : 'C'];
  });
}

descrever('Curva ABC: o empate de faturamento no limite da classe cai sempre na mesma classe (Postgres)', () => {
  const opcoes = (extra = '') => `-c timezone=UTC -c max_parallel_workers_per_gather=0${extra}`;
  const pool = new Pool({ connectionString: URL_PG, options: opcoes() });
  const dialeto = new PgDialect();
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const servicoDe = (p: Pool) => new RelatoriosService(drizzle(p, { schema }) as any, { custoEfetivoMapa: async () => ({}) } as any);
  const t = randomUUID();

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste curva abc desempate')`, [t]);
    const [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [t]);
    for (const [dia, itens] of [[DIA, COM_EMPATE], [DIA_SEM_EMPATE, SEM_EMPATE]] as const) {
      const [{ id }] = await q(
        `insert into comanda (tenant_id, unidade_id, status, total, forma, aberta_em, fechada_em)
         values ($1, $2, 'fechada', 100, 'dinheiro', ($3::date + time '19:00') at time zone 'America/Sao_Paulo',
                 ($3::date + time '20:00') at time zone 'America/Sao_Paulo')
         returning id`,
        [t, loja, dia],
      );
      for (const [descricao, quantidade, preco] of itens) {
        await q(
          `insert into comanda_item (tenant_id, comanda_id, descricao, quantidade, preco_unitario) values ($1, $2, $3, $4, $5)`,
          [t, id, descricao, quantidade, preco],
        );
      }
    }
  });

  afterAll(async () => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`set local regem.sync = 'on'`);
      for (const tabela of ['comanda_item', 'comanda']) await c.query(`delete from ${tabela} where tenant_id = $1`, [t]);
      await c.query('commit');
    } catch {
      await c.query('rollback').catch(() => undefined);
    } finally {
      c.release();
    }
    await q(`delete from unidade where tenant_id = $1`, [t]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [t]).catch(() => undefined);
    await pool.end();
  });

  it.each([
    ['o plano padrão', ''],
    ['a agregação ordenada (enable_hashagg=off)', ' -c enable_hashagg=off'],
    ['a agregação por hash forçada (enable_sort=off)', ' -c enable_sort=off'],
  ])('ESTÁVEL: com %s, os empatados nos limites A/B e B/C caem sempre nas mesmas classes', async (_plano, extra) => {
    const p = new Pool({ connectionString: URL_PG, options: opcoes(extra) });
    try {
      const r: any = await servicoDe(p).produtos(t, DIA, DIA, true, null);
      expect(r.itens.map((i: any) => [i.descricao, i.classe])).toEqual(ESPERADO);
    } finally {
      await p.end();
    }
  });

  it('EQUIVALÊNCIA: as mesmas linhas, valores e sequência de faturamento da consulta antiga; sem empate, as mesmas classes', async () => {
    const relatorios = servicoDe(pool);
    for (const dia of [DIA, DIA_SEM_EMPATE]) {
      const { sql: texto, params } = dialeto.sqlToQuery(consultaAntiga(t, `${dia} 00:00:00`, `${dia} 23:59:59.999999`));
      const antes = (await pool.query(texto, params as any[])).rows;
      const r: any = await relatorios.produtos(t, dia, dia, true, null);
      const linha = (descricao: string, qtd: any, faturamento: any, bruto: any, desconto: any) =>
        [descricao, Number(qtd), Number(Number(faturamento).toFixed(2)), Number(Number(bruto).toFixed(2)), Number(Number(desconto).toFixed(2))];
      expect(r.itens.map((i: any) => linha(i.descricao, i.qtd, i.faturamento, i.bruto, i.desconto)).sort()).toEqual(
        antes.map((x: any) => linha(x.descricao, x.qtd, x.faturamento, x.bruto, x.desconto)).sort(),
      );
      expect(r.itens.map((i: any) => i.faturamento)).toEqual(antes.map((x: any) => Number(Number(x.faturamento).toFixed(2))));
      if (dia === DIA_SEM_EMPATE) expect(r.itens.map((i: any) => [i.descricao, i.classe])).toEqual(classesNaOrdem(antes));
    }
  });
});
