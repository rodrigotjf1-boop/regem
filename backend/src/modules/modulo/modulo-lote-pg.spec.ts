import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { MODULOS, ModuloService } from './modulo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DES-R1-18 (auditoria de Desempenho, rodada 1, 04/12/2026) — contra Postgres (TEST_PG_URL). O resumo de candidatos do Mister
// conferia o módulo de vagas loja por loja: `ativo` faz 2 a 3 consultas por loja (o plano, a linha da loja e, sem ela, a da
// rede) — 100 lojas = 275 consultas. `ativoNasLojas` lê o plano e as linhas da rede e das lojas pedidas numa consulta só e
// resolve pela MESMA precedência (fora do plano → a loja → a rede → o padrão do módulo). A prova: a contagem de consultas
// (1 em qualquer tamanho; lista vazia = 0) e a equivalência loja a loja com o `ativo`, em 10, 100 e 500 lojas, com 25% das
// lojas com escolha própria, com e sem a linha da rede, com e sem plano, e com duas empresas (nada vaza de uma para a outra).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('modulo-lote-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const CHAVES = [...MODULOS.map((m) => m.chave), 'modulo_que_nao_existe'];

descrever('DES-R1-18 — o estado do módulo de várias lojas numa consulta só (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  // O pool que o serviço usa conta as consultas (o `pg` instrumentado no cliente — nada de relógio).
  const poolContado = new Pool({ connectionString: URL_PG });
  const consultas: string[] = [];
  const queryOriginal = poolContado.query.bind(poolContado) as any;
  (poolContado as any).query = (...args: any[]) => {
    const a = args[0];
    consultas.push(typeof a === 'string' ? a : String(a?.text ?? ''));
    return queryOriginal(...args);
  };
  const modulos = new ModuloService(drizzle(poolContado, { schema }) as any, { registrar: async () => {} } as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['modulo_ativacao', 'ativacao', 'unidade']) await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
    await poolContado.end();
  });

  async function empresa(n: number) {
    const t = (await q(`insert into empresa (nome) values ('teste DES-R1-18') returning id`))[0].id as string;
    empresas.push(t);
    const lojas = (await q(`insert into unidade (tenant_id, nome) select $1, 'Loja ' || lpad(g::text, 4, '0') from generate_series(1, $2::int) g returning id`, [t, n])).map(
      (r: any) => r.id as string,
    );
    return { t, lojas };
  }
  // 25% das lojas com escolha própria (metade ligada, metade desligada).
  const comEscolha = (t: string, lojas: string[], modulo: string) => {
    const escolhidas = lojas.filter((_, i) => i % 4 === 0);
    return q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) select $1, u, $2, a from unnest($3::uuid[], $4::bool[]) x(u, a)`, [
      t,
      modulo,
      escolhidas,
      escolhidas.map((_, i) => i % 2 === 0),
    ]);
  };
  const daRede = (t: string, modulo: string, ativo: boolean) =>
    q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, null, $2, $3)`, [t, modulo, ativo]);
  const plano = (t: string, mods: string[], status = 'ativado') =>
    q(`insert into ativacao (tenant_id, token_hash, status, modulos) values ($1, $2, $3, $4::jsonb)`, [t, `teste-des1-${randomUUID()}`, status, JSON.stringify(mods)]);

  /** O `ativo` loja por loja (a régua) × o lote, para cada módulo; devolve as consultas de cada caminho. */
  async function conferir(t: string, lojas: string[]) {
    const contagem: Record<string, { lote: number; porLoja: number }> = {};
    for (const modulo of CHAVES) {
      consultas.length = 0;
      const lote = await modulos.ativoNasLojas(t, lojas, modulo);
      const doLote = consultas.length;
      consultas.length = 0;
      const regua = new Map<string, boolean>();
      for (const l of lojas) regua.set(l, await modulos.ativo(t, l, modulo));
      contagem[modulo] = { lote: doLote, porLoja: consultas.length };
      expect([modulo, [...lote.entries()]]).toEqual([modulo, [...regua.entries()]]);
    }
    return contagem;
  }

  it('lista vazia: nenhuma consulta e nenhum resultado', async () => {
    const e = await empresa(1);
    consultas.length = 0;
    expect((await modulos.ativoNasLojas(e.t, [], 'vagas')).size).toBe(0);
    expect(consultas).toEqual([]);
  });

  it('10 lojas, sem plano e sem a linha da rede: o padrão de cada módulo e as escolhas das lojas; 1 consulta contra 2 a 3 por loja', async () => {
    const e = await empresa(10);
    await comEscolha(e.t, e.lojas, 'vagas');
    await comEscolha(e.t, e.lojas, 'mister'); // o Mister nasce desligado: a escolha da loja vence o padrão
    const c = await conferir(e.t, e.lojas);
    for (const m of CHAVES) expect(c[m].lote).toBe(1);
    // A régua do auditor: com 25% das lojas com escolha própria, 2,75 consultas por loja (10 lojas: 27 ou 28).
    expect(c.vagas.porLoja).toBe(10 + 10 + (10 - 3));
    expect(c.kds.porLoja).toBe(10 * 3);
  });

  it('100 lojas, a rede desligada e o plano só com o KDS: a loja vence a rede, o que está fora do plano desliga todas', async () => {
    const e = await empresa(100);
    await daRede(e.t, 'vagas', false);
    await daRede(e.t, 'kds', false);
    await comEscolha(e.t, e.lojas, 'vagas');
    await comEscolha(e.t, e.lojas, 'kds');
    await comEscolha(e.t, e.lojas, 'terminal_ponto'); // fora do plano: nem a escolha da loja liga
    await plano(e.t, ['kds']);
    await plano(e.t, ['kds', 'ponto'], 'emitido'); // plano que não está "ativado" não vale
    const c = await conferir(e.t, e.lojas);
    for (const m of CHAVES) expect(c[m].lote).toBe(1);
    expect(c.vagas.porLoja).toBe(100 + 100 + 75); // as 275 do auditor
    const lote = await modulos.ativoNasLojas(e.t, e.lojas, 'terminal_ponto');
    expect([...lote.values()].every((v) => v === false)).toBe(true);
  });

  it('500 lojas, a rede ligando o Mister e o plano vazio (= sem limite); outra empresa com escolhas nas MESMAS chaves não vaza', async () => {
    const e = await empresa(500);
    const outra = await empresa(20);
    await daRede(e.t, 'mister', true);
    await comEscolha(e.t, e.lojas, 'mister');
    await comEscolha(e.t, e.lojas, 'vagas');
    await plano(e.t, []);
    // A outra empresa desliga tudo na rede e nas lojas dela.
    for (const m of ['vagas', 'mister', 'kds']) await daRede(outra.t, m, false);
    await comEscolha(outra.t, outra.lojas, 'vagas');
    await plano(outra.t, ['bot']);
    // Lojas das duas empresas na mesma lista: a loja da outra empresa vale como "sem escolha" desta (como no `ativo`).
    const lista = [...e.lojas, ...outra.lojas.slice(0, 5)];
    const c = await conferir(e.t, lista);
    for (const m of CHAVES) expect(c[m].lote).toBe(1);
    expect(c.vagas.porLoja).toBe(505 + 505 + (505 - 125));
    // A outra empresa, com a régua dela.
    await conferir(outra.t, outra.lojas);
  });

  it('a chave da loja volta como veio (maiúsculas também) e a repetida não muda o resultado', async () => {
    const e = await empresa(4);
    await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, $2, 'vagas', false)`, [e.t, e.lojas[0]]);
    const maiuscula = e.lojas[0].toUpperCase();
    const r = await modulos.ativoNasLojas(e.t, [maiuscula, e.lojas[1], e.lojas[1]], 'vagas');
    expect([...r.entries()]).toEqual([
      [maiuscula, false],
      [e.lojas[1], true],
    ]);
    expect(await modulos.ativo(e.t, e.lojas[0], 'vagas')).toBe(false);
  });
});
