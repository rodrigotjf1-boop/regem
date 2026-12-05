import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { sql, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { comandaDePedidoVale, comandaEhDeCanal, pedidoVale } from './faturamento';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "Esta comanda é de um pedido de canal?" (`comandaEhDeCanal`, e o recorte `comandaDePedidoVale`) procura o pedido PELA
// comanda em todo relatório lido pela comanda — o balcão do Painel, a Visão C&O, o detalhe de balcão e de delivery, as
// horas, o ranking, a conferência de taxas, a API de integração e as leituras do Mister. A subconsulta só dizia
// `pex.comanda_id = c.id`: na NUVEM o índice é `(comanda_id)` (mig 297, só nuvem) e servia; no servidor da LOJA e no CI o
// índice é `(tenant_id, comanda_id)` (mig 521), e sem a empresa na condição a coluna INICIAL fica de fora — o Postgres 16
// (CI) e o 17 (loja) não descem a árvore: leem a tabela de pedidos inteira ou o índice inteiro por comanda; só o 18 salta
// pelo skip scan (achado lateral da auditoria de Desempenho, rodada 2, 05/12/2026; ERR-1467).
//
// A prova é por CONTAGEM, nunca por tempo: a consulta com a regra é repetida com `explain (analyze, format json)` (paralelo
// desligado) e o teste exige o NOME do índice e a coluna inicial dele na condição — o que vale em qualquer versão —, sem
// varredura da tabela de pedidos, e as linhas lidas dela no máximo as dos pedidos das comandas da janela. A EQUIVALÊNCIA
// confere, comanda por comanda (fechada, cancelada, com pedido concluído, cancelado, novo, dois pedidos, sem pedido), que a
// regra nova responde o mesmo que a CÓPIA LITERAL da antiga, nas duas funções.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('faturamento-canal-indice.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

// Uma comanda a cada 10 minutos desde 01/02/2026 (Brasília), em DUAS empresas; pedido de canal em ~43% delas.
const COMANDAS = 6000;
const JANELA: [string, string] = ['2026-02-10 18:00:00', '2026-02-10 19:00:00'];

/** As regras como eram antes da correção (cópia literal; o `pedidoVale` não mudou). */
const canalAntigo = (): SQL => sql`exists (select 1 from pedido_externo pex where pex.comanda_id = c.id)`;
const pedidoValeAntigo = (): SQL => sql`exists (select 1 from pedido_externo pex
                      where pex.comanda_id = c.id and ${pedidoVale('pex')})`;

/** Os nós do plano que leem `pedido_externo`: índices, condições, varreduras e linhas lidas. */
function leituraDoPedido(plano: any): { indices: string[]; condicoes: string[]; varreduras: number; linhas: number } {
  const indices: string[] = [];
  const condicoes: string[] = [];
  let varreduras = 0;
  let linhas = 0;
  const andar = (no: any, pai: any) => {
    if (!no) return;
    const daTabela = no['Relation Name'] === 'pedido_externo';
    const indiceDoPai = no['Node Type'] === 'Bitmap Index Scan' && pai?.['Relation Name'] === 'pedido_externo';
    if (daTabela && no['Node Type'] === 'Seq Scan') varreduras += 1;
    if (daTabela) {
      const removidas = Number(no['Rows Removed by Filter'] ?? 0) + Number(no['Rows Removed by Index Recheck'] ?? 0);
      linhas += (Number(no['Actual Rows'] ?? 0) + removidas) * Number(no['Actual Loops'] ?? 0);
    }
    if ((daTabela || indiceDoPai) && no['Index Name']) {
      indices.push(String(no['Index Name']));
      if (no['Index Cond']) condicoes.push(String(no['Index Cond']));
    }
    for (const filho of no.Plans ?? []) andar(filho, no);
  };
  andar(plano[0]?.Plan ?? plano?.Plan, null);
  return { indices, condicoes, varreduras, linhas };
}

descrever('Regra do canal pela comanda: a busca do pedido leva a empresa e desce o índice da loja (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, options: '-c timezone=UTC -c max_parallel_workers_per_gather=0' });
  const dialeto = new PgDialect();
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const t = randomUUID();
  const o = randomUUID();

  /** O plano de uma leitura do Painel/detalhe na janela: comandas fechadas da empresa com a regra no `where`. */
  const planoDa = async (regra: SQL) => {
    const consulta = sql`
      select count(*)::int as n
        from comanda c
       where c.tenant_id = ${t} and c.status = 'fechada'
         and c.fechada_em >= (${JANELA[0]}::timestamp at time zone 'America/Sao_Paulo')
         and c.fechada_em <  (${JANELA[1]}::timestamp at time zone 'America/Sao_Paulo')
         and ${regra}`;
    const { sql: texto, params } = dialeto.sqlToQuery(consulta);
    const r = await pool.query(`explain (analyze, format json) ${texto}`, params as any[]);
    const plano = r.rows[0]['QUERY PLAN'];
    return leituraDoPedido(typeof plano === 'string' ? JSON.parse(plano) : plano);
  };

  beforeAll(async () => {
    for (const [id, nome] of [[t, 'teste regra do canal (empresa)'], [o, 'teste regra do canal (outra)']]) {
      await q(`insert into empresa (id, nome) values ($1, $2)`, [id, nome]);
      const [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [id]);
      const idDaComanda = `md5($1::text || '-c-' || g)::uuid`;
      const quando = `(('2026-02-01 00:00:00'::timestamp at time zone 'America/Sao_Paulo') + g * interval '10 minutes')`;
      await q(
        `insert into comanda (id, tenant_id, unidade_id, status, total, forma, aberta_em, fechada_em, cancelada_em)
         select ${idDaComanda}, $1::uuid, $2, case when g % 29 = 0 then 'cancelada' else 'fechada' end, 50, 'dinheiro',
                ${quando} - interval '20 minutes', case when g % 29 = 0 then null else ${quando} end,
                case when g % 29 = 0 then ${quando} end
           from generate_series(1, ${COMANDAS}) g`,
        [id, loja],
      );
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, status, tipo, total, valor_bruto, comanda_id, criado_em)
         select $1::uuid, $2, 'ifood',
                case when (g + s) % 13 = 0 then 'cancelado' when (g + s) % 31 = 0 then 'novo' else 'concluido' end,
                'entrega', 50, 50, ${idDaComanda}, ${quando} - interval '30 minutes'
           from generate_series(1, ${COMANDAS}) g cross join generate_series(1, 2) s
          where (s = 1 and (g % 3 = 0 or g % 7 = 0)) or (s = 2 and g % 17 = 0)`,
        [id, loja],
      );
    }
    await q('analyze comanda');
    await q('analyze pedido_externo');
  });

  afterAll(async () => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`set local regem.sync = 'on'`);
      for (const tabela of ['pedido_externo', 'comanda']) await c.query(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [[t, o]]);
      await c.query('commit');
    } catch {
      await c.query('rollback').catch(() => undefined);
    } finally {
      c.release();
    }
    await q(`delete from unidade where tenant_id = any($1::uuid[])`, [[t, o]]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [[t, o]]).catch(() => undefined);
    await pool.end();
  });

  it('CONTAGEM: nas duas regras, o pedido é buscado pelo idx_pedido_externo_comanda com a coluna inicial na condição', async () => {
    // A coluna INICIAL do índice no banco em que o teste roda: (tenant_id, comanda_id) na loja e no CI (mig 521).
    const [{ coluna: inicial }] = await q(
      `select a.attname as coluna from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
        where i.indexrelid = to_regclass(current_schema() || '.idx_pedido_externo_comanda')`,
    );
    // Quantos pedidos as comandas fechadas da janela têm: o máximo de linhas de pedido que a regra precisa ler.
    const [{ comandas, pedidos }] = await q(
      `with c as (
         select id from comanda
          where tenant_id = $1 and status = 'fechada'
            and fechada_em >= ($2::timestamp at time zone 'America/Sao_Paulo')
            and fechada_em <  ($3::timestamp at time zone 'America/Sao_Paulo')
       )
       select (select count(*) from c)::int as comandas,
              (select count(*) from pedido_externo pe join c on c.id = pe.comanda_id where pe.tenant_id = $1)::int as pedidos`,
      [t, JANELA[0], JANELA[1]],
    );
    expect(comandas).toBe(6);
    for (const regra of [sql`not ${comandaEhDeCanal('c')}`, comandaDePedidoVale('c')]) {
      const m = await planoDa(regra);
      expect(m.varreduras).toBe(0);
      expect(m.indices).toContain('idx_pedido_externo_comanda');
      expect(m.condicoes.some((cond) => cond.includes('comanda_id') && cond.includes(inicial))).toBe(true);
      expect(m.linhas).toBeLessThanOrEqual(pedidos);
    }
  });

  it('EQUIVALÊNCIA: comanda por comanda, as duas regras respondem o mesmo que a cópia da antiga', async () => {
    const consulta = sql`
      select count(*)::int as comandas,
             count(*) filter (where (${canalAntigo()}) is distinct from (${comandaEhDeCanal('c')}))::int as dif_canal,
             count(*) filter (where (${pedidoValeAntigo()}) is distinct from (${comandaDePedidoVale('c')}))::int as dif_vale,
             count(*) filter (where ${comandaEhDeCanal('c')})::int as de_canal,
             count(*) filter (where ${comandaDePedidoVale('c')})::int as de_pedido_que_vale,
             count(*) filter (where c.status = 'cancelada' and ${comandaEhDeCanal('c')})::int as canceladas_de_canal
        from comanda c
       where c.tenant_id in (${t}, ${o})`;
    const { sql: texto, params } = dialeto.sqlToQuery(consulta);
    const [r] = (await pool.query(texto, params as any[])).rows;
    expect(r.comandas).toBe(2 * COMANDAS);
    expect(r.dif_canal).toBe(0);
    expect(r.dif_vale).toBe(0);
    // O cenário cobre os dois lados de cada regra (e a comanda cancelada com pedido, que o `pedidoVale` tira).
    expect(r.de_canal).toBeGreaterThan(0);
    expect(r.de_canal).toBeLessThan(r.comandas);
    expect(r.de_pedido_que_vale).toBeGreaterThan(0);
    expect(r.de_pedido_que_vale).toBeLessThan(r.de_canal);
    expect(r.canceladas_de_canal).toBeGreaterThan(0);
  });
});
