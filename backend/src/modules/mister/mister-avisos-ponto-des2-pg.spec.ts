import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as schema from '../../db/schema';
import { ModuloService } from '../modulo/modulo.service';
import { MisterAvisosService } from './mister-avisos.service';
import { situacoesDoPonto, type TurnoDoPonto } from './mister-avisos.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DES-R1-29 (auditoria de Desempenho, rodada 2, 05/12/2026) — contra Postgres (TEST_PG_URL). O aviso do ponto esquecido
// (`pontosEsquecidos`, na volta dos avisos do Mister) conferia o módulo do terminal de ponto LOJA POR LOJA: o `ativo` faz 2 a 3
// consultas por loja (o plano, a linha da loja e, sem ela, a da rede) — 2 empresas × 24 lojas = 128 consultas. Agora as lojas
// de cada empresa vão juntas ao `ModuloService.ativoNasLojas` (#1663, a mesma precedência): uma consulta por empresa; se o lote
// de uma empresa falha, só as lojas dela são lidas uma a uma. A prova roda o `pontosEsquecidos` de verdade, com os turnos
// entregues pelo banco de mentira (a consulta da escala não muda) e o `ModuloService` de verdade sobre o Postgres, contando as
// consultas dele; a régua é a cópia literal do laço antigo, com o mesmo serviço: os mesmos avisos (texto, ordem e loja).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-avisos-ponto-des2-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const dialeto = new PgDialect();
const HOJE_9H = new Date('2026-12-05T12:00:00Z'); // 09:00 em São Paulo: só o turno a turno (o resumo é das 10h)
const HOJE_13H = new Date('2026-12-05T16:00:00Z'); // 13:00 em São Paulo: o resumo de ontem

descrever('DES-R1-29 — o aviso do ponto confere o módulo por empresa, não loja por loja (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  // O pool do serviço dos módulos conta as consultas (o `pg` instrumentado no cliente — nada de relógio).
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
  let A: { t: string; lojas: string[]; n: number };
  let B: { t: string; lojas: string[]; n: number };

  async function empresa(n: number) {
    const t = (await q(`insert into empresa (nome) values ('teste DES-R1-29 ${n}') returning id`))[0].id as string;
    empresas.push(t);
    const lojas = (
      await q(`insert into unidade (tenant_id, nome) select $1, 'Loja ' || lpad(g::text, 2, '0') from generate_series(1, 24) g order by g returning id`, [t])
    ).map((r: any) => r.id as string);
    return { t, lojas, n };
  }

  beforeAll(async () => {
    A = await empresa(1);
    B = await empresa(2);
    // As regras da rede opostas e as exceções em 1/3 das lojas: a A liga na rede e desliga 8 lojas (16 ligadas); a B
    // desliga na rede e liga 8 lojas (8 ligadas). A B tem plano com o ponto (o plano entra na conta, como no `ativo`).
    await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, null, 'terminal_ponto', true), ($2, null, 'terminal_ponto', false)`, [A.t, B.t]);
    for (const [e, ativo] of [
      [A, false],
      [B, true],
    ] as const) {
      const excecoes = e.lojas.filter((_, i) => i % 3 === 0);
      await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) select $1, u, 'terminal_ponto', $2 from unnest($3::uuid[]) u`, [e.t, ativo, excecoes]);
    }
    await q(`insert into ativacao (tenant_id, token_hash, status, modulos) values ($1, $2, 'ativado', '["kds","ponto"]'::jsonb)`, [B.t, `teste-des2-29-${randomUUID()}`]);
  });

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['modulo_ativacao', 'ativacao', 'unidade']) await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
    await poolContado.end();
  });

  afterEach(() => jest.restoreAllMocks());

  /**
   * As linhas da escala como a consulta devolve: 3 turnos por loja, INTERCALADOS (o 1º turno de todas as lojas das duas
   * empresas, depois o 2º, depois o 3º). `hoje`: turnos de hoje sem a entrada; `ontem`: turnos de ontem sem a saída.
   */
  function linhasDaEscala(modo: 'hoje' | 'ontem') {
    const out: any[] = [];
    for (let s = 0; s < 3; s++)
      for (let i = 0; i < 24; i++)
        for (const e of [A, B]) {
          const base =
            modo === 'hoje'
              ? { data: '2026-12-05', inicio: `0${6 + s}:00`, fim: `1${2 + s}:00`, inicioEm: new Date(Date.UTC(2026, 11, 5, 9 + s)), entradas: 0, saidas: 0 }
              : { data: '2026-12-04', inicio: `1${5 + s}:00`, fim: '23:00', inicioEm: new Date(Date.UTC(2026, 11, 4, 18 + s)), entradas: 1, saidas: 0 };
          out.push({
            alocacaoId: `aloc-${e.n}-${i + 1}-${s + 1}`,
            tenantId: e.t,
            unidadeId: e.lojas[i],
            loja: `Loja ${e.n}.${String(i + 1).padStart(2, '0')}`,
            nome: ['Bia Chapa', 'Caio Caixa', 'Ana Salão'][s],
            ...base,
            fimEm: modo === 'hoje' ? new Date(base.inicioEm.getTime() + 6 * 3_600_000) : new Date(Date.UTC(2026, 11, 5, 2)),
          });
        }
    return out;
  }

  /** O serviço dos avisos com a consulta da escala respondida pelo banco de mentira (ela não muda nesta correção). */
  function avisosCom(escala: any[]) {
    const db = {
      execute: async (consulta: any) => {
        if (!/from escala_alocacao a/.test(dialeto.sqlToQuery(consulta).sql)) throw new Error('consulta inesperada');
        return { rows: escala.map((l) => ({ ...l })) };
      },
    };
    return new MisterAvisosService(db as any, {} as any, {} as any, modulos);
  }
  const pontosEsquecidos = (escala: any[], agora: Date) => (avisosCom(escala) as any).pontosEsquecidos(() => sql``, agora);

  /** A cópia literal do laço antigo (a régua): o `ativo` loja por loja, com o mesmo `ModuloService`. */
  async function reguaAntiga(escala: any[], agora: Date) {
    const usaPonto = new Map<string, boolean>();
    const turnos: TurnoDoPonto[] = [];
    for (const l of escala.map((x) => ({ ...x }))) {
      const k = `${l.tenantId}|${l.unidadeId}`;
      if (!usaPonto.has(k)) usaPonto.set(k, await modulos.ativo(l.tenantId, l.unidadeId, 'terminal_ponto').catch(() => false));
      if (!usaPonto.get(k)) continue;
      turnos.push({ ...l, inicioEm: new Date(l.inicioEm), fimEm: new Date(l.fimEm), entradas: Number(l.entradas), saidas: Number(l.saidas) });
    }
    return situacoesDoPonto(turnos, agora);
  }

  /** Roda o novo e a régua; devolve os avisos e as consultas do serviço dos módulos de cada um. */
  async function osDois(escala: any[], agora: Date) {
    consultas.length = 0;
    const regua = await reguaAntiga(escala, agora);
    const doAntigo = consultas.length;
    consultas.length = 0;
    const novo = await pontosEsquecidos(escala, agora);
    return { regua, novo, doAntigo, doNovo: consultas.length };
  }

  it('contagem: 2 empresas × 24 lojas × 3 turnos intercalados — 128 consultas do módulo → 2; os mesmos 72 avisos', async () => {
    const r = await osDois(linhasDaEscala('hoje'), HOJE_9H);
    // A régua do auditor: por loja, o plano + a linha da loja (8 exceções: 2 consultas) ou o plano + a loja + a rede (3).
    expect(r.doAntigo).toBe(2 * (8 * 2 + 16 * 3));
    expect(r.doNovo).toBe(2);
    expect(r.novo).toHaveLength(72);
    expect(JSON.stringify(r.novo)).toBe(JSON.stringify(r.regua));
    // O resumo de ontem (13h): as mesmas 2 consultas, contra as 128 do laço antigo.
    const ontem = await osDois(linhasDaEscala('ontem'), HOJE_13H);
    expect([ontem.doAntigo, ontem.doNovo]).toEqual([128, 2]);
  });

  it('equivalência: os mesmos avisos (texto, ordem e loja) no turno a turno e no resumo de ontem', async () => {
    const hoje = await osDois(linhasDaEscala('hoje'), HOJE_9H);
    expect(hoje.novo).toEqual(hoje.regua);
    // Quem tem o ponto ligado: as 16 lojas da A sem exceção e as 8 exceções da B; 3 avisos por loja.
    const porLoja = new Map<string, number>();
    for (const s of hoje.novo) porLoja.set(String(s.unidadeId), (porLoja.get(String(s.unidadeId)) ?? 0) + 1);
    expect([...porLoja.keys()].sort()).toEqual([...A.lojas.filter((_, i) => i % 3 !== 0), ...B.lojas.filter((_, i) => i % 3 === 0)].sort());
    expect([...porLoja.values()].every((n) => n === 3)).toBe(true);
    // A ordem é a da escala: a 1ª linha (a loja 1 da A) é exceção desligada; a 2ª (a loja 1 da B) é exceção ligada.
    expect(hoje.novo[0]).toMatchObject({ tipo: 'ponto_esquecido', tenantId: B.t, unidadeId: B.lojas[0], titulo: 'Loja 2.01 · Bia Chapa sem a entrada do ponto (turno das 06:00)' });
    expect(hoje.novo[1]).toMatchObject({ tenantId: A.t, unidadeId: A.lojas[1], titulo: 'Loja 1.02 · Bia Chapa sem a entrada do ponto (turno das 06:00)' });

    const ontem = await osDois(linhasDaEscala('ontem'), HOJE_13H);
    expect(ontem.novo).toEqual(ontem.regua);
    expect(ontem.novo).toHaveLength(24); // um resumo por loja com o ponto
    expect(ontem.novo.every((s: any) => s.dados?.modo === 'resumo' && s.dados?.faltas === 3)).toBe(true);
  });

  it('o lote de UMA empresa falha: só as lojas dela são lidas uma a uma (65 consultas) e os avisos são os mesmos', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const original = modulos.ativoNasLojas.bind(modulos);
    const lote = jest.spyOn(modulos, 'ativoNasLojas').mockImplementation(async (t: string, ids: string[], m: string) => {
      if (t === A.t) throw new Error('o lote da empresa A falhou (simulado)');
      return original(t, ids, m);
    });
    let r = await osDois(linhasDaEscala('hoje'), HOJE_9H);
    expect(lote).toHaveBeenCalledTimes(2);
    expect(r.doNovo).toBe(8 * 2 + 16 * 3 + 1); // as 24 lojas da A uma a uma + o lote da B
    expect(r.novo).toEqual(r.regua);
    expect(r.novo).toHaveLength(72);

    // E se, além do lote, a leitura de UMA loja da A falha: ela conta como sem o ponto — como no laço antigo.
    const ativoOriginal = modulos.ativo.bind(modulos);
    const lojaQueFalha = A.lojas[1];
    jest.spyOn(modulos, 'ativo').mockImplementation(async (t: string, u: string | null, m: string) => {
      if (u === lojaQueFalha) throw new Error('a leitura desta loja falhou (simulado)');
      return ativoOriginal(t, u, m);
    });
    r = await osDois(linhasDaEscala('hoje'), HOJE_9H);
    expect(r.novo).toEqual(r.regua);
    expect(r.novo).toHaveLength(69);
    expect(r.novo.some((s: any) => s.unidadeId === lojaQueFalha)).toBe(false);
  });

  it('sem turno nenhum: nenhuma consulta do módulo', async () => {
    consultas.length = 0;
    expect(await pontosEsquecidos([], HOJE_9H)).toEqual([]);
    expect(consultas).toEqual([]);
  });
});
