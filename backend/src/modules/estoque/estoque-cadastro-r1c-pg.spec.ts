import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { EstoqueService } from './estoque.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE ("Rodada 1" do PDF de 06/12/2026, IDs EST-R1-72..106) — FRENTE B: cadastro, exclusão, planilha e fornecedor,
// contra Postgres (TEST_PG_URL), com os números do auditor. Cada teste cria a sua empresa (o banco do CI é dividido entre as specs);
// todas saem no fim.
//  EST-R1-74: saldo 0; a exclusão conferia o saldo, a entrada de 8 kg concluía no meio e a gravação tirava o produto dos ativos com
//             8 kg no razão. Agora a exclusão e o movimento passam pela MESMA trava do insumo e cada um relê depois dela.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('estoque-cadastro-r1c-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

descrever('estoque, auditoria R1 de 06/12, frente B: exclusão, planilha, categoria e fornecedor (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const eventos = { emit: jest.fn() };
  const ator = { colaboradorId: undefined, categoria: 'gerente' } as any;
  const q = (s: string, p: any[] = []) =>
    repetirNoImpasse(async () => (await pool.query(s, p)).rows, {
      aoRepetir: (n, e: any) => console.warn(`estoque-cadastro-r1c: impasse no banco (tentativa ${n}): ${e?.detail ?? e?.message}`),
    });
  const estoque = () => new (EstoqueService as any)(db, auditoria, eventos) as EstoqueService;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  async function empresa(nome = 'Estoque R1-B') {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `${nome} ${t.slice(0, 6)}`]);
    empresas.push(t);
    return t;
  }
  const loja = async (t: string, nome: string) =>
    (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, $2, 'America/Sao_Paulo') returning id`, [t, nome]))[0].id as string;
  const insumo = async (t: string, nome: string, unidade = 'kg', unidadeId: string | null = null) =>
    (await q(`insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida) values ($1, $2, $3, $4) returning id`, [t, unidadeId, nome, unidade]))[0].id as string;
  const saldo = async (itemId: string) =>
    Number(
      (
        await q(
          `select coalesce(sum(case tipo when 'entrada' then quantidade when 'saida' then -quantidade else quantidade end), 0)::float8 as s
             from movimento_estoque where item_id = $1`,
          [itemId],
        )
      )[0].s,
    );
  const excluido = async (itemId: string) => (await q(`select deleted_at is not null as e from item_estoque where id = $1`, [itemId]))[0].e as boolean;

  /** Uma conexão do teste com a transação aberta (para segurar a trava do insumo) e o número dela no banco. */
  const conexaoComTransacao = async (): Promise<{ c: PoolClient; pid: number }> => {
    const c = await pool.connect();
    await c.query('begin');
    const [{ pid }] = (await c.query('select pg_backend_pid() as pid')).rows;
    return { c, pid };
  };
  /** Espera `quantas` sessões presas atrás da conexão `pid` do teste (direto ou na fila de quem espera por ela — V72). */
  const esperarPresas = async (pid: number, quantas: number) => {
    for (let i = 0; i < 160; i++) {
      const [{ n }] = await q(
        `with recursive presas(p) as (
           select a.pid from pg_stat_activity a where $1 = any(pg_blocking_pids(a.pid))
           union
           select a.pid from pg_stat_activity a join presas on presas.p = any(pg_blocking_pids(a.pid))
         )
         select count(*)::int as n from presas`,
        [pid],
      );
      if (n >= quantas) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  };
  /** O erro de uma promessa que tem de recusar. */
  const recusa = async (p: Promise<unknown>): Promise<any> => {
    try {
      await p;
    } catch (e) {
      return e;
    }
    throw new Error('não recusou');
  };
  /**
   * Segura a linha do insumo; começa a 1ª operação e espera ela ficar presa; começa a 2ª e espera as duas; solta. A ordem da fila é a
   * ordem de chegada — o cruzamento do auditor sem depender do relógio (o padrão do EST-R1-23).
   */
  async function cruzar(itemId: string, primeira: () => Promise<unknown>, segunda: () => Promise<unknown>) {
    const { c, pid } = await conexaoComTransacao();
    let p1!: Promise<unknown>;
    let p2!: Promise<unknown>;
    try {
      await c.query(`select id from item_estoque where id = $1 for update`, [itemId]);
      p1 = primeira();
      p1.catch(() => undefined);
      expect(await esperarPresas(pid, 1)).toBe(true);
      p2 = segunda();
      p2.catch(() => undefined);
      expect(await esperarPresas(pid, 2)).toBe(true);
      await c.query('commit');
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
    return [p1, p2] as const;
  }

  // ── EST-R1-74 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  it('EST-R1-74: saldo 0, a entrada de 8 kg conclui ENTRE a conferência da exclusão e a gravação → a exclusão é recusada e o produto fica ativo com 8 kg (antes: excluído com 8 kg no razão)', async () => {
    const t = await empresa('Exclusão R1-74a');
    const l = await loja(t, 'Loja');
    const s = estoque();
    const farinha = await insumo(t, 'Farinha R1-74a', 'kg', l);
    expect(await s.exclusaoDoItem(t, farinha, l)).toMatchObject({ pode: true }); // saldo 0: a tela oferece excluir
    // A entrada chega primeiro na fila do insumo; a exclusão logo atrás. Antes, a exclusão conferia o saldo SEM a trava (lia 0) e só
    // parava na gravação — a entrada passava no meio e o produto saía dos ativos com 8 kg.
    const [entrada, exclusao] = await cruzar(
      farinha,
      () => s.createMovimento(t, { itemId: farinha, tipo: 'entrada', quantidade: 8, unidade: 'kg' } as any, l, ator),
      () => s.removerItem(t, farinha, l, ator),
    );
    await expect(entrada).resolves.toMatchObject({ tipo: 'entrada' });
    const e = await recusa(exclusao);
    expect(e).toBeInstanceOf(ConflictException);
    expect(String(e.message)).toMatch(/tem 8 kg em estoque/);
    expect(await excluido(farinha)).toBe(false); // antes: true
    expect(await saldo(farinha)).toBe(8);
  });

  it('EST-R1-74: a exclusão primeiro e a entrada de 8 kg logo atrás → o produto sai e a entrada é recusada (409), nunca 8 kg num produto excluído', async () => {
    const t = await empresa('Exclusão R1-74b');
    const l = await loja(t, 'Loja');
    const s = estoque();
    const farinha = await insumo(t, 'Farinha R1-74b', 'kg', l);
    const [exclusao, entrada] = await cruzar(
      farinha,
      () => s.removerItem(t, farinha, l, ator),
      () => s.createMovimento(t, { itemId: farinha, tipo: 'entrada', quantidade: 8, unidade: 'kg' } as any, l, ator),
    );
    await expect(exclusao).resolves.toEqual({ ok: true });
    const e = await recusa(entrada);
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'PRODUTO_EXCLUIDO' });
    expect(await excluido(farinha)).toBe(true);
    expect(await saldo(farinha)).toBe(0); // antes: 8 kg num produto que não aparece em lista nenhuma
  });

  it('EST-R1-74 (controle do auditor): com a entrada de 8 kg ANTES da conferência, a exclusão é recusada; sem saldo, exclui', async () => {
    const t = await empresa('Exclusão R1-74c');
    const l = await loja(t, 'Loja');
    const s = estoque();
    const farinha = await insumo(t, 'Farinha R1-74c', 'kg', l);
    await s.createMovimento(t, { itemId: farinha, tipo: 'entrada', quantidade: 8, unidade: 'kg' } as any, l, ator);
    await expect(s.removerItem(t, farinha, l, ator)).rejects.toThrow(/tem 8 kg em estoque/);
    expect(await excluido(farinha)).toBe(false);
    const sal = await insumo(t, 'Sal R1-74c', 'kg', l);
    await expect(s.removerItem(t, sal, l, ator)).resolves.toEqual({ ok: true });
    expect(await excluido(sal)).toBe(true);
  });

  // ── Decisão do dono "Categoria excluída" (PDF p.14; a recomendada) ─────────────────────────────────────────────────────────
  const categoria = async (t: string, nome: string) =>
    (await q(`insert into categoria_item (tenant_id, nome) values ($1, $2) returning id`, [t, nome]))[0].id as string;
  const naCategoria = async (itemId: string, cat: string | null) => q(`update item_estoque set categoria_item_id = $2 where id = $1`, [itemId, cat]);
  const categoriaAtiva = async (cat: string) => (await q(`select deleted_at is null as a from categoria_item where id = $1`, [cat]))[0].a as boolean;

  it('Categoria excluída: "Grãos" com o produto ATIVO "Arroz" ligado → 409 com o motivo, quantos e o nome (antes: excluída e o produto seguia mostrando "Grãos")', async () => {
    const t = await empresa('Categoria R1');
    const s = estoque();
    const graos = await categoria(t, 'Grãos');
    const arroz = await insumo(t, 'Arroz R1-cat');
    const feijaoVelho = await insumo(t, 'Feijão velho R1-cat');
    await naCategoria(arroz, graos);
    await naCategoria(feijaoVelho, graos);
    await q(`update item_estoque set deleted_at = now() where id = $1`, [feijaoVelho]); // o EXCLUÍDO não segura a categoria
    const e = await recusa(s.removerCategoria(t, graos));
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'CATEGORIA_EM_USO', details: { produtos: 1, nomes: ['Arroz R1-cat'] } });
    expect(e.message).toBe(
      'A categoria "Grãos" não pode ser excluída: está em 1 produto ativo ("Arroz R1-cat"). Mude a categoria destes produtos antes de excluir.',
    );
    expect(await categoriaAtiva(graos)).toBe(true); // antes: excluída
    // Mudada a categoria do Arroz, a exclusão passa (e some do seletor).
    const cereais = await categoria(t, 'Cereais');
    await naCategoria(arroz, cereais);
    await expect(s.removerCategoria(t, graos)).resolves.toEqual({ ok: true });
    expect(await categoriaAtiva(graos)).toBe(false);
    expect((await s.listCategorias(t)).map((c: any) => c.nome)).toEqual(['Cereais']);
    // A categoria de outra empresa: não encontrada (o filtro da empresa continua).
    await expect(s.removerCategoria(await empresa('Categoria R1 outra'), cereais)).rejects.toThrow(/Categoria não encontrada/);
  });

  it('Categoria excluída: 7 produtos ativos → o motivo diz 7 e mostra 5 nomes, sempre os mesmos, e "e mais 2"', async () => {
    const t = await empresa('Categoria R1 sete');
    const s = estoque();
    const frios = await categoria(t, 'Frios');
    for (const nome of ['Queijo G', 'Queijo A', 'Presunto', 'Mortadela', 'Salame', 'Peito de peru', 'Blanquet'])
      await naCategoria(await insumo(t, `${nome} R1-cat`), frios);
    const e = await recusa(s.removerCategoria(t, frios));
    expect(e.getResponse()).toMatchObject({
      code: 'CATEGORIA_EM_USO',
      details: { produtos: 7, nomes: ['Blanquet R1-cat', 'Mortadela R1-cat', 'Peito de peru R1-cat', 'Presunto R1-cat', 'Queijo A R1-cat'] },
    });
    expect(e.message).toMatch(/está em 7 produtos ativos \("Blanquet R1-cat", .*"Queijo A R1-cat" e mais 2\)\. Mude a categoria/);
    expect(await categoriaAtiva(frios)).toBe(true);
  });

  it('Categoria excluída: o produto sendo LIGADO à categoria agora (transação aberta) → a exclusão espera, conta o produto e recusa', async () => {
    const t = await empresa('Categoria R1 cruzada');
    const s = estoque();
    const graos = await categoria(t, 'Grãos');
    const arroz = await insumo(t, 'Arroz R1-cat-x');
    const { c, pid } = await conexaoComTransacao();
    let exclusao!: Promise<unknown>;
    try {
      await c.query(`update item_estoque set categoria_item_id = $2 where id = $1`, [arroz, graos]); // a chave estrangeira pega `for key share`
      exclusao = s.removerCategoria(t, graos);
      exclusao.catch(() => undefined);
      expect(await esperarPresas(pid, 1)).toBe(true); // antes: não esperava — excluía por baixo do produto que estava sendo ligado
      await c.query('commit');
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
    expect((await recusa(exclusao)).getResponse()).toMatchObject({ code: 'CATEGORIA_EM_USO', details: { produtos: 1 } });
    expect(await categoriaAtiva(graos)).toBe(true);
  });
});
