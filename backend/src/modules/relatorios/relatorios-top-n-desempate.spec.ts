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

// Corte de top N sem desempate (achado novo da auditoria de Desempenho, rodada 2, 05/12/2026 — o mesmo defeito da Curva ABC).
// O ranking de produtos (`rankingProdutos`, os 30 primeiros) e os mais vendidos do detalhe por canal (`detalheCanal`, os 20
// primeiros) eram `order by qtd desc limit N`: no empate de quantidade em volta do corte, quem entrava era o que o plano
// deixava — a ordem do hash, ou a da chave na colação do banco, que não é a mesma na loja (`initdb --locale=C`, bytes) e na
// nuvem (ICU en_US, que ignora o acento). Agora o empate se desfaz pela descrição — a chave do agrupamento, então única — em
// ordem de bytes (`collate "C"`): a lista é sempre a mesma.
//
// ESTÁVEL: um dia com 28 produtos de quantidades distintas e 4 empatados em 5 ("Água", "Azeite", "Pão" e "Pastel" — pares em
// que a colação que ignora o acento e a ordem em bytes discordam) disputando as 2 últimas vagas do ranking; outro dia com 18 +
// os 4 para as 2 últimas vagas dos mais vendidos do balcão. Lido no plano padrão, com a agregação ordenada e com a agregação
// por hash forçada: a mesma lista nos três, com "Azeite" e "Pastel" (os primeiros em bytes) no corte.
// EQUIVALÊNCIA: num dia sem empate, as duas listas iguais, na ordem, às das cópias literais das consultas antigas.
//
// Auditoria de Relatórios R1 (REL-R1-13): o ranking e os mais vendidos não cortam mais em 30 e 20 — devolvem TODOS os produtos
// do recorte (a tela mostra os 10 primeiros e "Mostrar os N", como na Curva ABC). A ordem continua TOTAL, e é ela que se prova
// aqui: os empatados ficam sempre na mesma posição, e as primeiras 30 (20) linhas são as que o corte antigo devolvia.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('relatorios-top-n-desempate.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const DIA_RANKING = '2026-03-20';
const DIA_CANAL = '2026-03-21';
const DIA_SEM_EMPATE = '2026-03-22';
const EMPATADOS = ['Água', 'Azeite', 'Pão', 'Pastel'];
const produtos = (n: number, de: number) =>
  Array.from({ length: n }, (_, i) => [`Produto ${String(i + 1).padStart(2, '0')}`, de - i] as [string, number]);
// [descrição, quantidade] — uma comanda de balcão por dia, preço 1.
const ITENS_RANKING: [string, number][] = [...produtos(28, 100), ...EMPATADOS.map((d) => [d, 5] as [string, number])];
const ITENS_CANAL: [string, number][] = [...produtos(18, 100), ...EMPATADOS.map((d) => [d, 5] as [string, number])];
const ITENS_SEM_EMPATE: [string, number][] = Array.from({ length: 35 }, (_, i) => [`Item ${String(i + 1).padStart(2, '0')}`, i + 1]);
// Em bytes, "Azeite" < "Pastel" < "Pão" < "Água"; a colação que ignora o acento dá "Água" < "Azeite" < "Pão" < "Pastel".
// A lista inteira (REL-R1-13): no corte antigo, ficavam só "Azeite" e "Pastel" nas 2 últimas vagas.
const ESPERADO_RANKING = [...produtos(28, 100).map(([d]) => d), 'Azeite', 'Pastel', 'Pão', 'Água'];
const ESPERADO_CANAL = [...produtos(18, 100).map(([d]) => d), 'Azeite', 'Pastel', 'Pão', 'Água'];

const completar = (dia: string): [string, string] => [`${dia} 00:00:00`, `${dia} 23:59:59.999999`];

/** A consulta ANTIGA do ranking (cópia literal do `rankingProdutos` antes do desempate; a regra do canal com o texto de hoje). */
function rankingAntigo(tenantId: string, ini: string, f: string): SQL {
  return sql`
      with periodo as materialized (
        select c.id, c.tenant_id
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
        select ci.descricao, ci.quantidade,
               ci.quantidade * ci.preco_unitario as bruto,
               sum(ci.quantidade * ci.preco_unitario) over (partition by c.id) as bruto_comanda,
               least(coalesce(pd.desc_loja, 0),
                     sum(ci.quantidade * ci.preco_unitario) over (partition by c.id)) as desc_comanda,
               exists (select 1 from pedido_externo pex where pex.tenant_id = c.tenant_id and pex.comanda_id = c.id) as is_deliv
          from periodo c
          join comanda_item ci on ci.comanda_id = c.id
          left join pedido_desc pd on pd.comanda_id = c.id
      )
      select descricao,
             coalesce(sum(quantidade),0) as qtd,
             coalesce(sum(bruto),0)
               - coalesce(sum(case when bruto_comanda > 0
                                   then desc_comanda * bruto / bruto_comanda else 0 end),0) as fat,
             coalesce(sum(case when is_deliv then quantidade else 0 end),0) as qtd_delivery,
             coalesce(sum(case when is_deliv then 0 else quantidade end),0) as qtd_balcao
      from linhas
      group by descricao order by qtd desc limit 30`;
}

/** A consulta ANTIGA dos mais vendidos do balcão (cópia literal do `detalheCanal` antes do desempate). */
function maisVendidosAntigo(tenantId: string, ini: string, f: string): SQL {
  return sql`
      select ci.descricao, coalesce(sum(ci.quantidade),0) as qtd,
             coalesce(sum(ci.quantidade * ci.preco_unitario),0) as fat
      from comanda_item ci join comanda c on c.id = ci.comanda_id
      where c.tenant_id = ${tenantId} and c.status = 'fechada'
        and ${noPeriodo('c.fechada_em', ini, f)}
        and not exists (select 1 from pedido_externo pex where pex.tenant_id = c.tenant_id and pex.comanda_id = c.id)
      group by ci.descricao order by qtd desc limit 20`;
}

descrever('Top N com desempate: o empatado no corte do ranking e dos mais vendidos é sempre o mesmo (Postgres)', () => {
  const opcoes = (extra = '') => `-c timezone=UTC -c max_parallel_workers_per_gather=0${extra}`;
  const pool = new Pool({ connectionString: URL_PG, options: opcoes() });
  const dialeto = new PgDialect();
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const servicoDe = (p: Pool) => new RelatoriosService(drizzle(p, { schema }) as any, { custoEfetivoMapa: async () => ({}) } as any);
  const t = randomUUID();

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste top n desempate')`, [t]);
    const [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [t]);
    for (const [dia, itens] of [[DIA_RANKING, ITENS_RANKING], [DIA_CANAL, ITENS_CANAL], [DIA_SEM_EMPATE, ITENS_SEM_EMPATE]] as const) {
      const [{ id }] = await q(
        `insert into comanda (tenant_id, unidade_id, status, total, forma, aberta_em, fechada_em)
         values ($1, $2, 'fechada', 100, 'dinheiro', ($3::date + time '19:00') at time zone 'America/Sao_Paulo',
                 ($3::date + time '20:00') at time zone 'America/Sao_Paulo')
         returning id`,
        [t, loja, dia],
      );
      await q(
        `insert into comanda_item (tenant_id, comanda_id, descricao, quantidade, preco_unitario)
         select $1, $2, x.descricao, x.quantidade, 1
           from unnest($3::text[], $4::int[]) as x(descricao, quantidade)`,
        [t, id, itens.map(([d]) => d), itens.map(([, n]) => n)],
      );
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
  ])('ESTÁVEL: com %s, o ranking e os mais vendidos do balcão cortam os empatados sempre do mesmo jeito', async (_plano, extra) => {
    const p = new Pool({ connectionString: URL_PG, options: opcoes(extra) });
    try {
      const svc = servicoDe(p);
      const ranking: any = await svc.rankingProdutos(t, DIA_RANKING, DIA_RANKING, true, null);
      expect(ranking.itens.map((i: any) => i.descricao)).toEqual(ESPERADO_RANKING);
      const balcao: any = await svc.detalheCanal(t, 'balcao', DIA_CANAL, DIA_CANAL, true, null);
      expect(balcao.maisVendidos.map((i: any) => i.descricao)).toEqual(ESPERADO_CANAL);
    } finally {
      await p.end();
    }
  });

  it('EQUIVALÊNCIA: sem empate, o ranking e os mais vendidos são, na ordem, os das consultas antigas', async () => {
    const svc = servicoDe(pool);
    const [ini, fim] = completar(DIA_SEM_EMPATE);
    const rodar = async (s: SQL) => {
      const { sql: texto, params } = dialeto.sqlToQuery(s);
      return (await pool.query(texto, params as any[])).rows;
    };
    const rankingAntes = await rodar(rankingAntigo(t, ini, fim));
    const ranking: any = await svc.rankingProdutos(t, DIA_SEM_EMPATE, DIA_SEM_EMPATE, true, null);
    expect(rankingAntes).toHaveLength(30);
    // Os 35 itens do dia (REL-R1-13); os 30 primeiros, na ordem, os do corte antigo.
    expect(ranking.itens).toHaveLength(35);
    expect(ranking.itens.slice(0, 30).map((i: any) => [i.descricao, i.qtd, i.faturamento, i.qtdDelivery, i.qtdBalcao])).toEqual(
      rankingAntes.map((r: any) => [r.descricao, Number(r.qtd), Number(r.fat), Number(r.qtd_delivery), Number(r.qtd_balcao)]),
    );
    const maisAntes = await rodar(maisVendidosAntigo(t, ini, fim));
    const balcao: any = await svc.detalheCanal(t, 'balcao', DIA_SEM_EMPATE, DIA_SEM_EMPATE, true, null);
    expect(maisAntes).toHaveLength(20);
    expect(balcao.maisVendidos).toHaveLength(35);
    expect(balcao.maisVendidos.slice(0, 20).map((i: any) => [i.descricao, i.qtd, i.faturamento])).toEqual(
      maisAntes.map((r: any) => [r.descricao, Number(r.qtd), Number(r.fat)]),
    );
    // Pela construção: do Item 35 ao Item 01, nas duas listas (o corte antigo parava no Item 06 e no Item 16).
    expect(ranking.itens[0].descricao).toBe('Item 35');
    expect(ranking.itens[29].descricao).toBe('Item 06');
    expect(ranking.itens[34].descricao).toBe('Item 01');
    expect(balcao.maisVendidos[19].descricao).toBe('Item 16');
    expect(balcao.maisVendidos[34].descricao).toBe('Item 01');
  });
});
