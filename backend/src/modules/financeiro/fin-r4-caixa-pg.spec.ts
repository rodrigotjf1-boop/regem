import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FinanceiroService } from './financeiro.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// FIN-R4-09 (auditoria do Financeiro, rodada 4): às 23h30 de 30/11 na loja de Manaus a equipe põe R$ 12 no caixa e tira R$ 5. No
// Rio o mesmo instante já é 01/12 — e os dois lançamentos de Manaus entravam em 01/12 (no dia e no mês seguintes). A data do
// movimento sai do instante e do fuso GRAVADO da loja do turno. Contra Postgres (TEST_PG_URL); o relógio do Node é fixado no
// instante da virada (só a data — os temporizadores seguem os de verdade, para o driver do banco).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fin-r4-caixa-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('a data da sangria e do suprimento é a da loja do turno (FIN-R4-09)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const financeiro = new FinanceiroService(db, { registrar: async () => undefined } as any, {
    imprimirCupomCaixa: async () => ({ enfileirados: 0, aviso: null }),
  } as any);
  let operador: string;
  const lojas: Record<string, { loja: string; terminal: string; sessao: string }> = {};
  const VIRADA = new Date('2026-12-01T03:30:00Z'); // 23h30 de 30/11 em Manaus (UTC−4); 00h30 de 01/12 no Rio (UTC−3)

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste fin r4 caixa')`, [T]);
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Caixa', 'execucao') returning id`, [T]);
    [{ id: operador }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Caio', $2) returning id`, [T, funcao]);
    await financeiro.setCaixaLivre(T, true);
    for (const [nome, fuso] of [
      ['Manaus', 'America/Manaus'],
      ['Rio', 'America/Sao_Paulo'],
    ]) {
      const [{ id: loja }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, $2, $3) returning id`, [T, nome, fuso]);
      const [{ id: terminal }] = await q(
        `insert into equipamento (tenant_id, unidade_id, tipo, nome, token) values ($1, $2, 'pdv', $3, $4) returning id`,
        [T, loja, `Caixa ${nome}`, randomUUID()],
      );
      const s: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: 0 });
      lojas[nome] = { loja, terminal, sessao: s.id };
    }
  });
  afterAll(async () => {
    jest.useRealTimers();
    for (const t of ['lancamento_caixa', 'caixa_sessao', 'equipamento', 'entitlement', 'colaborador', 'funcao', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it.each([
    ['Manaus', '2026-11-30'],
    ['Rio', '2026-12-01'],
  ])('%s: suprimento e sangria às 03h30 UTC de 01/12 entram em %s', async (nome, dia) => {
    const l = lojas[nome];
    jest.useFakeTimers({
      now: VIRADA,
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
    });
    try {
      await financeiro.movimentarCaixa(T, operador, 'execucao', { tipo: 'suprimento', valor: 12, terminalId: l.terminal, sessaoId: l.sessao });
      await financeiro.movimentarCaixa(T, operador, 'execucao', { tipo: 'sangria', valor: 5, terminalId: l.terminal, sessaoId: l.sessao });
    } finally {
      jest.useRealTimers();
    }
    const linhas = await q(
      `select categoria, valor::float8 as v, to_char(data, 'YYYY-MM-DD') as dia from lancamento_caixa where sessao_id = $1 order by categoria`,
      [l.sessao],
    );
    expect(linhas).toEqual([
      { categoria: 'sangria', v: 5, dia },
      { categoria: 'suprimento', v: 12, dia },
    ]);
  });
});
