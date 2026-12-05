import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { RelatoriosService } from './relatorios.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DES-R1-21 da auditoria de Desempenho (rodada 1, 05/12/2026): o relatório de Produção (`RelatoriosService.producao`) lê a
// `audit_log` por empresa + `acao = 'produziu_ficha'` + período, e nenhum índice da tabela tinha a `acao` — o banco lia TODA a
// auditoria da empresa no período (cada mutação de cada tela) para achar as poucas linhas de produção. A migration 555 cria o
// índice parcial (tenant_id, created_at) where acao = 'produziu_ficha'.
//
// A prova é por CONTAGEM, nunca por tempo: cada consulta REAL do serviço que lê a produção é repetida com
// `explain (analyze, format json)` com o mesmo texto e os mesmos parâmetros, e somamos as linhas que os nós sobre a
// `audit_log` tocaram (devolvidas + tiradas pelo filtro). Sem o índice (o banco antes da 555), as 3 consultas tocam as
// ~5.000 linhas de ruído; com ele, só as da produção. A EQUIVALÊNCIA (o mesmo resumo, por produto e por período, com e sem
// loja) passa nos dois.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('relatorios-producao-indice.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const RUIDO = 5000;

/** Linhas que os nós sobre a `audit_log` tocaram num plano `explain (analyze, format json)`. */
function linhasDaAuditoria(plano: any): { linhas: number; indices: string[] } {
  let linhas = 0;
  const indices: string[] = [];
  const andar = (n: any) => {
    if (!n) return;
    // Só os nós que leem a TABELA contam linhas (Seq/Index/Bitmap Heap Scan); o "Bitmap Index Scan" filho não tem a
    // `Relation Name` — dele vem só o nome do índice.
    if (n['Relation Name'] === 'audit_log') {
      const voltas = Number(n['Actual Loops'] ?? 1);
      linhas += (Number(n['Actual Rows'] ?? 0) + Number(n['Rows Removed by Filter'] ?? 0)
        + Number(n['Rows Removed by Index Recheck'] ?? 0)) * voltas;
    }
    if (n['Index Name']) indices.push(String(n['Index Name']));
    for (const filho of n.Plans ?? []) andar(filho);
  };
  andar(plano[0]?.Plan ?? plano?.Plan);
  return { linhas, indices };
}

descrever('DES-R1-21: o relatório de Produção lê só as linhas da produção na auditoria (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const medidas: { texto: string; linhas: number; indices: string[] }[] = [];
  // O pool que o serviço usa: cada consulta que lê a produção é medida com o explain (mesmo texto, mesmos parâmetros).
  const medido = new Proxy(pool, {
    get(alvo, prop) {
      if (prop !== 'query') {
        const v = Reflect.get(alvo, prop, alvo);
        return typeof v === 'function' ? v.bind(alvo) : v;
      }
      return async (a: any, b?: any) => {
        // O drizzle chama `query({ name, text }, params)`; outros chamam `query(texto, params)` ou `query({ text, values })`.
        const texto: string = typeof a === 'string' ? a : a?.text;
        const valores: any[] = (typeof a === 'string' ? undefined : a?.values) ?? b ?? [];
        if (texto && texto.includes('produziu_ficha') && /from audit_log/i.test(texto)) {
          const r = await alvo.query(`explain (analyze, format json) ${texto}`, valores);
          const plano = r.rows[0]['QUERY PLAN'];
          medidas.push({ texto, ...linhasDaAuditoria(typeof plano === 'string' ? JSON.parse(plano) : plano) });
        }
        return (alvo as any).query(a, b);
      };
    },
  });
  const relatorios = new RelatoriosService(drizzle(medido as any, { schema }) as any, { custoEfetivoMapa: async () => ({}) } as any);
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;

  let t = '';
  let loja = '';
  let outraLoja = '';
  let fichaA = '';
  let fichaB = '';

  beforeAll(async () => {
    t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste des-r1-21 producao')`, [t]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [t]);
    [{ id: outraLoja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [t]);
    [{ id: fichaA }] = await q(`insert into ficha_tecnica (tenant_id, nome) values ($1, 'Molho da casa') returning id`, [t]);
    [{ id: fichaB }] = await q(`insert into ficha_tecnica (tenant_id, nome) values ($1, 'Pão de alho') returning id`, [t]);

    // O RUÍDO: a auditoria de todas as telas da empresa no mesmo período (o que o relatório NÃO deve ler).
    await q(
      `insert into audit_log (tenant_id, unidade_id, acao, entidade_tipo, origem, created_at)
       select $1, $2, (array['editou_produto','abriu_caixa','fechou_comanda','moveu_estoque'])[1 + g % 4], 'x', 'web',
              ('2026-10-01 08:00:00'::timestamp at time zone 'America/Sao_Paulo') + (g * interval '7 minutes')
         from generate_series(1, ${RUIDO}) g`,
      [t, loja],
    );
    // A PRODUÇÃO: 5 registros no período (4 na Loja A, 1 na Loja B) e 1 fora dele.
    const prod = async (ficha: string, unidade: string, qtd: number, custo: number, quando: string) =>
      q(
        `insert into audit_log (tenant_id, unidade_id, acao, entidade_tipo, entidade_id, detalhe, origem, created_at)
         values ($1, $2, 'produziu_ficha', 'ficha_tecnica', $3, $4::jsonb, 'web', ($5::timestamp at time zone 'America/Sao_Paulo'))`,
        [t, unidade, ficha, JSON.stringify({ quantidade: qtd, custoTotal: custo }), quando],
      );
    await prod(fichaA, loja, 2, 10, '2026-10-05 10:00:00');
    await prod(fichaA, loja, 3, 15, '2026-10-05 16:00:00');
    await prod(fichaB, loja, 1, 4.5, '2026-10-12 09:00:00');
    await prod(fichaA, loja, 1, 5, '2026-10-20 11:00:00');
    await prod(fichaB, outraLoja, 4, 18, '2026-10-21 11:00:00');
    await prod(fichaA, loja, 9, 99, '2026-11-02 11:00:00'); // fora do período
    // O planejador decide pelo que sabe da tabela (no CI o banco é dividido entre as suítes).
    await q('analyze audit_log');
  });

  afterAll(async () => {
    // A auditoria é append-only (mig 023): as linhas ficam; a empresa só sai se não tiver auditoria — no banco de teste, tanto faz.
    await q(`delete from ficha_tecnica where tenant_id = $1`, [t]).catch(() => undefined);
    await pool.end();
  });

  it('EQUIVALÊNCIA: o resumo, por produto e por período, da empresa inteira e de uma loja', async () => {
    const todas: any = await relatorios.producao(t, '2026-10-01', '2026-10-31', 'dia', true, null);
    expect(todas.resumo).toEqual(expect.objectContaining({ producoes: 5 }));
    expect(Number(todas.resumo.qtd)).toBe(11);
    expect(Number(todas.resumo.custo)).toBeCloseTo(52.5, 6);
    const porFicha = Object.fromEntries(todas.porProduto.map((p: any) => [p.nome, Number(p.qtd)]));
    expect(porFicha).toEqual({ 'Molho da casa': 6, 'Pão de alho': 5 });
    expect(todas.porPeriodo.map((p: any) => [p.periodo, p.producoes])).toEqual([
      ['2026-10-05', 2], ['2026-10-12', 1], ['2026-10-20', 1], ['2026-10-21', 1],
    ]);

    const daLoja: any = await relatorios.producao(t, '2026-10-01', '2026-10-31', 'mes', true, loja);
    expect(daLoja.resumo).toEqual(expect.objectContaining({ producoes: 4 }));
    expect(Number(daLoja.resumo.qtd)).toBe(7);
    expect(daLoja.porPeriodo.map((p: any) => [p.periodo, p.producoes])).toEqual([['2026-10', 4]]);
  });

  it('CONTAGEM: cada consulta da produção toca só as linhas da produção na auditoria, nunca o ruído', async () => {
    medidas.length = 0;
    await relatorios.producao(t, '2026-10-01', '2026-10-31', 'dia', true, null);
    await relatorios.producao(t, '2026-10-01', '2026-10-31', 'semana', true, loja);
    // 3 consultas por chamada (resumo, por produto, por período).
    expect(medidas).toHaveLength(6);
    const lidas = medidas.map((m) => m.linhas);
    // Antes da 555: cada consulta tocava as ~5.000 linhas de ruído da empresa no período. Agora: só as 5 da produção.
    expect(Math.max(...lidas)).toBeLessThanOrEqual(5);
    for (const m of medidas) expect(m.indices).toContain('idx_audit_producao_ficha');
  });
});
