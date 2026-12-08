import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DashboardService } from './dashboard.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Migration 559 (auditoria de Desempenho, rodada 2, 05/12/2026 — frente A): os dois índices de período.
//   (a) `idx_comanda_fechada_periodo` — comanda (tenant_id, fechada_em) where status = 'fechada';
//   (b) `idx_pedido_externo_periodo` — pedido_externo (tenant_id, criado_em).
// Sem eles, as vendas do dia do Painel liam TODAS as comandas fechadas da empresa (pelo (tenant_id, status)) e o canal do dia
// TODOS os pedidos dela, para mostrar um dia — o intervalo sobre a própria coluna (V48) já estava no serviço, faltava a árvore.
//
// A prova é por CONTAGEM, nunca por tempo: a consulta REAL do serviço (texto e parâmetros) é repetida com
// `explain (analyze, format json)`, paralelo desligado e `analyze` antes, e somamos as linhas que os nós sobre a tabela
// tocaram. O plano tem de usar o índice pelo NOME, com a coluna inicial dele (lida do `pg_index`) e a coluna do período na
// condição do índice — a descida comum da árvore, que vale no Postgres 16 (CI), 17 (loja e nuvem) e 18 (aqui), sem skip scan.
// A EQUIVALÊNCIA confere que o índice não muda resposta nenhuma: o Painel inteiro com o índice e com as leituras por índice
// desligadas, em três fusos da sessão, nas viradas do dia, sem loja e com cada loja.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('dashboard-indices-periodo.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const PRIMEIRO_DIA = '2026-02-01';
const DIAS = 120; // de 01/02 a 31/05/2026
const DIA = '2026-04-15';
// Por empresa e dia (relógio de Brasília): 40 comandas fechadas, uma a cada 36 min desde a meia-noite (1 em 4 na loja B), e
// 5 canceladas (fora do índice parcial); 30 pedidos de canal, um a cada 48 min (1 em 10 cancelado, 1 em 10 novo, 1 em 3 na B).
const FECHADAS_POR_DIA = 40;
const PEDIDOS_POR_DIA = 30;
// No dia consultado, mais uma comanda e um pedido no último microssegundo (entram); os da véspera no último microssegundo
// são da véspera. Total do dia: 41 comandas fechadas e 31 pedidos da empresa.
const FECHADAS_NO_DIA = FECHADAS_POR_DIA + 1;
const PEDIDOS_NO_DIA = PEDIDOS_POR_DIA + 1;
// As "vendas do dia" do Painel são as do ticket: as comandas do balcão + os pedidos que valem (REL-R1-07, auditoria de
// Relatórios R1). Dos 30 pedidos do dia, 24 valem (fora 1 em 10 cancelado e 1 em 10 "novo"), 8 deles na loja B (k % 3 = 0:
// 3, 6, 9, 12, 15, 18, 24 e 27); mais o do último microssegundo, na A. As comandas não têm pedido.
const VENDAS_NO_DIA = FECHADAS_NO_DIA + 25;
const VENDAS_NO_DIA_A = 31 + 17;
const VENDAS_NO_DIA_B = 10 + 8;

type Leitura = { linhas: number; indices: string[]; condicoes: string[] };

/** Linhas que os nós sobre a tabela tocaram, os índices e as condições de índice num plano `explain (analyze, format json)`. */
function leituraDa(tabela: string, plano: any): Leitura {
  let linhas = 0;
  const indices: string[] = [];
  const condicoes: string[] = [];
  const andar = (n: any) => {
    if (!n) return;
    // Só os nós que leem a TABELA contam linhas (Seq/Index/Index Only/Bitmap Heap Scan); o "Bitmap Index Scan" filho não
    // tem a `Relation Name` — dele vem o nome do índice e a condição.
    if (n['Relation Name'] === tabela) {
      const voltas = Number(n['Actual Loops'] ?? 1);
      linhas += (Number(n['Actual Rows'] ?? 0) + Number(n['Rows Removed by Filter'] ?? 0)
        + Number(n['Rows Removed by Index Recheck'] ?? 0)) * voltas;
    }
    if (n['Index Name']) indices.push(String(n['Index Name']));
    if (n['Index Cond']) condicoes.push(String(n['Index Cond']));
    for (const filho of n.Plans ?? []) andar(filho);
  };
  andar(plano[0]?.Plan ?? plano?.Plan);
  return { linhas, indices, condicoes };
}

descrever('Migration 559: as vendas e o canal do dia do Painel leem só o dia, pelos índices de período (Postgres)', () => {
  // O paralelo desligado: as linhas de um plano paralelo se dividem entre os processos e a contagem deixaria de ser exata.
  const opcoes = (fuso: string, extra = '') => `-c timezone=${fuso} -c max_parallel_workers_per_gather=0${extra}`;
  const SEM_INDICE = ' -c enable_indexscan=off -c enable_bitmapscan=off -c enable_indexonlyscan=off';
  const pool = new Pool({ connectionString: URL_PG, options: opcoes('UTC') });
  const vendas: Leitura[] = [];
  const canal: Leitura[] = [];
  // O pool que o serviço usa: as consultas das vendas e do canal do dia são medidas com o explain (mesmo texto e parâmetros).
  const medido = new Proxy(pool, {
    get(alvo, prop) {
      if (prop !== 'query') {
        const v = Reflect.get(alvo, prop, alvo);
        return typeof v === 'function' ? v.bind(alvo) : v;
      }
      return async (a: any, b?: any) => {
        const texto: string = typeof a === 'string' ? a : a?.text;
        const valores: any[] = (typeof a === 'string' ? undefined : a?.values) ?? b ?? [];
        // As vendas do dia são as do balcão + as do canal (REL-R1-07): a leitura das comandas é a do balcão.
        const ehVendas = !!texto && /count\(\*\)::int as vendas,/i.test(texto) && /from comanda c\s+where/i.test(texto);
        const ehCanal = !!texto && /count\(\*\)::int as pedidos,/i.test(texto) && /from pedido_externo pe/i.test(texto);
        if (ehVendas || ehCanal) {
          const r = await alvo.query(`explain (analyze, format json) ${texto}`, valores);
          const bruto = r.rows[0]['QUERY PLAN'];
          const plano = typeof bruto === 'string' ? JSON.parse(bruto) : bruto;
          if (ehVendas) vendas.push(leituraDa('comanda', plano));
          else canal.push(leituraDa('pedido_externo', plano));
        }
        return (alvo as any).query(a, b);
      };
    },
  });
  const painel = new DashboardService(drizzle(medido as any, { schema }) as any);
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  /** A primeira coluna do índice, lida do `pg_index` (a que a descida comum precisa na condição). */
  const colunaInicial = async (indice: string): Promise<string | undefined> =>
    (
      await q(
        `select a.attname
           from pg_index i
           join pg_class c on c.oid = i.indexrelid
           join pg_namespace n on n.oid = c.relnamespace
           join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
          where n.nspname = current_schema() and c.relname = $1`,
        [indice],
      )
    )[0]?.attname;

  const t = randomUUID();
  const outra = randomUUID();
  let lojaA = '';
  let lojaB = '';

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste mig 559 (painel)'), ($2, 'teste mig 559 (outra)')`, [t, outra]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [t]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [t]);
    const [{ id: lojaOutra }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja da outra') returning id`, [outra]);
    // A meia-noite (Brasília) do dia `d` do histórico; o parâmetro é o do primeiro dia.
    const meiaNoite = (p: string) => `((${p}::date + d)::timestamp at time zone 'America/Sao_Paulo')`;
    for (const [tenant, a, b] of [[t, lojaA, lojaB], [outra, lojaOutra, lojaOutra]]) {
      await q(
        `insert into comanda (tenant_id, unidade_id, status, total, forma, aberta_em, fechada_em)
         select $1, case when k % 4 = 0 then $3::uuid else $2::uuid end, 'fechada', 50 + k % 5, 'dinheiro',
                ${meiaNoite('$4')} + k * interval '36 minutes' - interval '20 minutes', ${meiaNoite('$4')} + k * interval '36 minutes'
           from generate_series(0, ${DIAS - 1}) d cross join generate_series(0, ${FECHADAS_POR_DIA - 1}) k`,
        [tenant, a, b, PRIMEIRO_DIA],
      );
      await q(
        `insert into comanda (tenant_id, unidade_id, status, total, forma, aberta_em, cancelada_em)
         select $1, $2, 'cancelada', 30, 'dinheiro', ${meiaNoite('$3')} + k * interval '5 hours',
                ${meiaNoite('$3')} + k * interval '5 hours' + interval '10 minutes'
           from generate_series(0, ${DIAS - 1}) d cross join generate_series(0, 4) k`,
        [tenant, a, PRIMEIRO_DIA],
      );
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, status, tipo, total, valor_bruto, criado_em)
         select $1, case when k % 3 = 0 then $3::uuid else $2::uuid end, 'ifood',
                case when k % 10 = 0 then 'cancelado' when k % 10 = 1 then 'novo' else 'concluido' end,
                'entrega', 40 + k % 7, 40 + k % 7, ${meiaNoite('$4')} + k * interval '48 minutes'
           from generate_series(0, ${DIAS - 1}) d cross join generate_series(0, ${PEDIDOS_POR_DIA - 1}) k`,
        [tenant, a, b, PRIMEIRO_DIA],
      );
    }
    // As viradas do dia consultado, na loja A: o último microssegundo dele (entra) e o da véspera (é da véspera).
    for (const quando of [`${DIA} 23:59:59.999999`, '2026-04-14 23:59:59.999999']) {
      await q(
        `insert into comanda (tenant_id, unidade_id, status, total, forma, aberta_em, fechada_em)
         values ($1, $2, 'fechada', 77, 'dinheiro', ($3::timestamp at time zone 'America/Sao_Paulo') - interval '1 hour',
                 ($3::timestamp at time zone 'America/Sao_Paulo'))`,
        [t, lojaA, quando],
      );
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, status, tipo, total, valor_bruto, criado_em)
         values ($1, $2, 'ifood', 'concluido', 'entrega', 33, 33, ($3::timestamp at time zone 'America/Sao_Paulo'))`,
        [t, lojaA, quando],
      );
    }
    // O planejador decide pelo que sabe das tabelas (no CI o banco é dividido entre as suítes).
    await q('analyze comanda');
    await q('analyze pedido_externo');
  });

  afterAll(async () => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`set local regem.sync = 'on'`);
      for (const tabela of ['pedido_externo', 'comanda']) await c.query(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [[t, outra]]);
      await c.query('commit');
    } catch {
      await c.query('rollback').catch(() => undefined);
    } finally {
      c.release();
    }
    await q(`delete from unidade where tenant_id = any($1::uuid[])`, [[t, outra]]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [[t, outra]]).catch(() => undefined);
    await pool.end();
  });

  it('CONTAGEM (a): as vendas do dia leem só as comandas fechadas do dia, pelo idx_comanda_fechada_periodo', async () => {
    vendas.length = 0;
    await painel.resumo(t, DIA, true, null);
    await painel.resumo(t, DIA, true, lojaA);
    expect(vendas).toHaveLength(2);
    // As 41 comandas fechadas do dia da empresa (com a loja A, as mesmas 41 entradas do índice: 31 da loja e 10 tiradas pelo
    // filtro). Sem o índice: as 4.802 comandas fechadas do histórico da empresa, pelo (tenant_id, status).
    expect(vendas.map((m) => m.linhas)).toEqual([FECHADAS_NO_DIA, FECHADAS_NO_DIA]);
    const inicial = await colunaInicial('idx_comanda_fechada_periodo');
    expect(inicial).toBe('tenant_id');
    for (const m of vendas) {
      expect(m.indices).toContain('idx_comanda_fechada_periodo');
      // A coluna inicial E o fechamento na condição do índice: a descida comum da árvore (Postgres 16, 17 e 18).
      expect(m.condicoes.join(' ')).toContain(inicial as string);
      expect(m.condicoes.join(' ')).toMatch(/fechada_em/);
    }
  });

  it('CONTAGEM (b): o canal do dia lê só os pedidos do dia, pelo idx_pedido_externo_periodo', async () => {
    canal.length = 0;
    await painel.resumo(t, DIA, true, null);
    await painel.resumo(t, DIA, true, lojaA);
    expect(canal).toHaveLength(2);
    // Os 31 pedidos do dia da empresa (os que não valem e os de outra loja saem pelo filtro). Sem o índice: os 3.602 pedidos
    // da empresa.
    expect(canal.map((m) => m.linhas)).toEqual([PEDIDOS_NO_DIA, PEDIDOS_NO_DIA]);
    const inicial = await colunaInicial('idx_pedido_externo_periodo');
    expect(inicial).toBe('tenant_id');
    for (const m of canal) {
      expect(m.indices).toContain('idx_pedido_externo_periodo');
      expect(m.condicoes.join(' ')).toContain(inicial as string);
      expect(m.condicoes.join(' ')).toMatch(/criado_em/);
    }
  });

  it.each(['UTC', 'America/Sao_Paulo', 'Asia/Tokyo'])(
    'EQUIVALÊNCIA: o Painel é o mesmo com o índice e com as leituras por índice desligadas (sessão do banco em %s)',
    async (fuso) => {
      const comIndice = new Pool({ connectionString: URL_PG, options: opcoes(fuso) });
      const semIndice = new Pool({ connectionString: URL_PG, options: opcoes(fuso, SEM_INDICE) });
      try {
        const dashCom = new DashboardService(drizzle(comIndice, { schema }) as any);
        const dashSem = new DashboardService(drizzle(semIndice, { schema }) as any);
        const numeros = (r: any) => ({ vendas: r.vendas.total, comercial: r.comercial });
        // O dia (com as viradas), a véspera e o seguinte, o primeiro e o último do histórico, e um dia antes e um depois dele.
        for (const dia of [DIA, '2026-04-14', '2026-04-16', PRIMEIRO_DIA, '2026-05-31', '2026-01-31', '2026-06-01']) {
          for (const unidade of [null, lojaA, lojaB]) {
            expect(numeros(await dashCom.resumo(t, dia, true, unidade))).toEqual(numeros(await dashSem.resumo(t, dia, true, unidade)));
          }
        }
        // Pela construção: 41 comandas no dia (40 + a do último microssegundo; a da véspera fora), 31 na loja A e 10 na B, e os
        // pedidos que valem (25: 17 na A e 8 na B).
        expect((await dashCom.resumo(t, DIA, true, null)).vendas.total).toBe(VENDAS_NO_DIA);
        expect((await dashCom.resumo(t, DIA, true, lojaA)).vendas.total).toBe(VENDAS_NO_DIA_A);
        expect((await dashCom.resumo(t, DIA, true, lojaB)).vendas.total).toBe(VENDAS_NO_DIA_B);
        expect((await dashCom.resumo(t, '2026-01-31', true, null)).vendas.total).toBe(0);
      } finally {
        await comIndice.end();
        await semIndice.end();
      }
    },
  );
});
