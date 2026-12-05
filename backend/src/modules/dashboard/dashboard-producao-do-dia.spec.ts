import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DashboardService } from './dashboard.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DES-R1-25 da auditoria de Desempenho (rodada 2, 05/12/2026): a "Produção do dia" do Painel (`DashboardService.resumo`)
// comparava a data convertida NA COLUNA — `(created_at at time zone 'America/Sao_Paulo')::date = dia` — e nenhum índice
// serve a essa expressão: o banco usava o índice parcial da produção (mig 555) só pela empresa e lia a produção de TODO o
// histórico dela para mostrar um dia. Agora o dia é o intervalo entre as duas meias-noites da operação sobre a própria
// coluna, fim exclusivo (`noPeriodoDeDias`, de `common/fuso-sql.ts`), e o `idx_audit_producao_ficha` atende ao período.
//
// A prova é por CONTAGEM, nunca por tempo: a consulta REAL da produção (texto e parâmetros que o serviço manda) é repetida
// com `explain (analyze, format json)`, com o paralelo desligado e `analyze` antes, e somamos as linhas que os nós sobre a
// `audit_log` tocaram. O plano tem de usar o `idx_audit_producao_ficha` COM a empresa e o período na condição do índice —
// a descida comum da árvore, que vale no Postgres 16 (CI), 17 (loja e nuvem) e 18 (aqui): nada de skip scan (ERR-1467). Uma
// só volta, então a contagem é exata em qualquer versão. A EQUIVALÊNCIA confere a resposta contra a cópia literal da
// consulta antiga, com a sessão do banco em três fusos (V48), nas viradas do dia.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('dashboard-producao-do-dia.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const DIAS = 90; // dias de histórico de cada empresa
const PRIMEIRO_DIA = '2026-04-01';
const DIA = '2026-05-15'; // o dia consultado, no meio do histórico
// Por dia: 12 produções (8 na loja A, 3 na B, 1 sem loja), uma a cada 2 horas desde a meia-noite (a das 00:00:00 em ponto
// é do dia; a 00:00:00 do dia seguinte não é), e 24 registros de outras telas.
const PRODUCOES_POR_DIA = 12;
const OUTRAS_POR_DIA = 24;

/** Linhas que os nós sobre a `audit_log` tocaram, os índices e as condições de índice num plano `explain (analyze, format json)`. */
function leituraDaAuditoria(plano: any): { linhas: number; indices: string[]; condicoes: string[] } {
  let linhas = 0;
  const indices: string[] = [];
  const condicoes: string[] = [];
  const andar = (n: any) => {
    if (!n) return;
    // Só os nós que leem a TABELA contam linhas (Seq/Index/Bitmap Heap Scan); o "Bitmap Index Scan" filho não tem a
    // `Relation Name` — dele vem o nome do índice e a condição.
    if (n['Relation Name'] === 'audit_log') {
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

descrever('DES-R1-25: a Produção do dia do Painel lê só a produção do dia (Postgres)', () => {
  // O paralelo desligado: as linhas de um plano paralelo se dividem entre os processos e a contagem deixaria de ser exata.
  const opcoes = (fuso: string) => `-c timezone=${fuso} -c max_parallel_workers_per_gather=0`;
  const pool = new Pool({ connectionString: URL_PG, options: opcoes('UTC') });
  const medidas: { linhas: number; indices: string[]; condicoes: string[] }[] = [];
  // O pool que o serviço usa: a consulta da produção é medida com o explain (mesmo texto, mesmos parâmetros).
  const medido = new Proxy(pool, {
    get(alvo, prop) {
      if (prop !== 'query') {
        const v = Reflect.get(alvo, prop, alvo);
        return typeof v === 'function' ? v.bind(alvo) : v;
      }
      return async (a: any, b?: any) => {
        // O drizzle chama `query({ text, … }, params)`; outros chamam `query(texto, params)` ou `query({ text, values })`.
        const texto: string = typeof a === 'string' ? a : a?.text;
        const valores: any[] = (typeof a === 'string' ? undefined : a?.values) ?? b ?? [];
        if (texto && texto.includes('produziu_ficha') && /from audit_log/i.test(texto)) {
          const r = await alvo.query(`explain (analyze, format json) ${texto}`, valores);
          const plano = r.rows[0]['QUERY PLAN'];
          medidas.push(leituraDaAuditoria(typeof plano === 'string' ? JSON.parse(plano) : plano));
        }
        return (alvo as any).query(a, b);
      };
    },
  });
  const painel = new DashboardService(drizzle(medido as any, { schema }) as any);
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;

  let t = '';
  let outra = '';
  let lojaA = '';
  let lojaB = '';

  /** A consulta ANTIGA da produção do dia, copiada literalmente do `resumo` (a data convertida na coluna). */
  const producaoAntiga = async (p: Pool, tenant: string, dia: string, unidade: string | null) =>
    (
      await p.query(
        `select count(*)::int as producoes,
                coalesce(sum((detalhe->>'quantidade')::numeric), 0) as unidades,
                coalesce(sum((detalhe->>'custoTotal')::numeric), 0) as custo
           from audit_log
          where tenant_id = $1 and acao = 'produziu_ficha' ${unidade ? 'and unidade_id = $3' : ''}
            and (created_at at time zone 'America/Sao_Paulo')::date = $2::date`,
        unidade ? [tenant, dia, unidade] : [tenant, dia],
      )
    ).rows[0];

  beforeAll(async () => {
    t = randomUUID();
    outra = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste des-r1-25 painel'), ($2, 'teste des-r1-25 outra empresa')`, [t, outra]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [t]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [t]);
    const [{ id: lojaOutra }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja da outra') returning id`, [outra]);

    // Por empresa e dia, no relógio de Brasília: as 12 produções (k = 0..11, às k×2 horas) e os 24 registros de outras telas.
    for (const [tenant, a, b] of [[t, lojaA, lojaB], [outra, lojaOutra, lojaOutra]]) {
      await q(
        `insert into audit_log (tenant_id, unidade_id, tipo, acao, entidade_tipo, detalhe, origem, created_at)
         select $1, case when k < 8 then $2::uuid when k < 11 then $3::uuid end, 'estoque', 'produziu_ficha', 'ficha_tecnica',
                jsonb_build_object('quantidade', 1 + k % 3, 'custoTotal', 4 * (1 + k % 3)), 'web',
                (($4::date + d)::timestamp at time zone 'America/Sao_Paulo') + k * interval '2 hours'
           from generate_series(0, ${DIAS - 1}) d cross join generate_series(0, ${PRODUCOES_POR_DIA - 1}) k`,
        [tenant, a, b, PRIMEIRO_DIA],
      );
      await q(
        `insert into audit_log (tenant_id, unidade_id, tipo, acao, entidade_tipo, origem, created_at)
         select $1, $2, 'venda', (array['editou_produto','abriu_caixa','fechou_comanda','moveu_estoque'])[1 + k % 4], 'x', 'web',
                (($3::date + d)::timestamp at time zone 'America/Sao_Paulo') + k * interval '1 hour' + interval '17 minutes'
           from generate_series(0, ${DIAS - 1}) d cross join generate_series(0, ${OUTRAS_POR_DIA - 1}) k`,
        [tenant, a, PRIMEIRO_DIA],
      );
    }
    // As viradas do dia consultado: o último microssegundo dele (entra) e o da véspera (não entra), os dois na loja A.
    const extra = (quando: string, qtd: number, custo: number) =>
      q(
        `insert into audit_log (tenant_id, unidade_id, tipo, acao, entidade_tipo, detalhe, origem, created_at)
         values ($1, $2, 'estoque', 'produziu_ficha', 'ficha_tecnica', $3::jsonb, 'web', ($4::timestamp at time zone 'America/Sao_Paulo'))`,
        [t, lojaA, JSON.stringify({ quantidade: qtd, custoTotal: custo }), quando],
      );
    await extra(`${DIA} 23:59:59.999999`, 5, 7.25);
    await extra('2026-05-14 23:59:59.999999', 50, 1000);
    // O planejador decide pelo que sabe da tabela (no CI o banco é dividido entre as suítes).
    await q('analyze audit_log');
  });

  afterAll(async () => {
    // A auditoria é append-only (mig 023): as linhas ficam, e com elas as empresas de teste — no banco de teste, tanto faz.
    await pool.end();
  });

  it('CONTAGEM: a consulta da produção lê só a produção do dia, pelo índice parcial com a empresa e o período', async () => {
    medidas.length = 0;
    await painel.resumo(t, DIA, true, null);
    await painel.resumo(t, DIA, true, lojaA);
    expect(medidas).toHaveLength(2);
    // O dia tem 13 produções da empresa (12 + a do último microssegundo); com a loja A, as mesmas 13 entradas do índice
    // (9 da loja e 4 tiradas pelo filtro). Antes: as 1.082 produções do histórico inteiro da empresa, a cada abertura.
    for (const m of medidas) {
      expect(m.linhas).toBeLessThanOrEqual(13);
      expect(m.indices).toContain('idx_audit_producao_ficha');
      // A empresa E o período na condição do índice: a descida comum da árvore (Postgres 16, 17 e 18), sem skip scan.
      expect(m.condicoes.join(' ')).toMatch(/tenant_id/);
      expect(m.condicoes.join(' ')).toMatch(/created_at/);
    }
  });

  it.each(['UTC', 'America/Sao_Paulo', 'Asia/Tokyo'])(
    'EQUIVALÊNCIA: produções, unidades e custo do dia iguais aos da consulta antiga (sessão do banco em %s)',
    async (fuso) => {
      const p = new Pool({ connectionString: URL_PG, options: opcoes(fuso) });
      try {
        const dash = new DashboardService(drizzle(p, { schema }) as any);
        // O dia do meio (com as viradas), o primeiro e o último do histórico, a véspera do histórico e o dia seguinte ao último.
        for (const dia of [DIA, PRIMEIRO_DIA, '2026-06-29', '2026-03-31', '2026-06-30', '2026-05-14']) {
          for (const unidade of [null, lojaA, lojaB]) {
            const r: any = await dash.resumo(t, dia, true, unidade);
            const antes = await producaoAntiga(p, t, dia, unidade);
            expect({
              producoes: r.producaoHoje.producoes,
              unidades: r.producaoHoje.unidades,
              custo: r.comercial.producaoCusto,
            }).toEqual({
              producoes: Number(antes.producoes),
              unidades: Number(Number(antes.unidades).toFixed(3)),
              custo: Number(Number(antes.custo).toFixed(2)),
            });
          }
        }
        // Os números do dia, pela construção: 13 produções, 29 unidades, R$ 103,25 (a da véspera às 23:59:59,999999 fora).
        const dia: any = await dash.resumo(t, DIA, true, null);
        expect(dia.producaoHoje).toEqual({ producoes: 13, unidades: 29 });
        expect(dia.comercial.producaoCusto).toBe(103.25);
        const daLoja: any = await dash.resumo(t, DIA, true, lojaA);
        expect(daLoja.producaoHoje).toEqual({ producoes: 9, unidades: 20 });
        expect(daLoja.comercial.producaoCusto).toBe(67.25);
        // A outra empresa tem a mesma produção nos mesmos dias e não entra.
        const semFinanceiro: any = await dash.resumo(t, DIA, false, lojaB);
        expect(semFinanceiro.producaoHoje).toEqual({ producoes: 3, unidades: 6 });
        expect(semFinanceiro.comercial).toBeUndefined();
      } finally {
        await p.end();
      }
    },
  );
});
