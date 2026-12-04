import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { EstoqueService } from './estoque.service';
import { FichasService } from '../fichas/fichas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE (prompt único, "Rodada 1", IDs EST-R1-21..50, 04/12/2026) — FRENTE A: o movimento à mão, o histórico e a
// exclusão do insumo, contra Postgres (TEST_PG_URL), com os números do auditor. Cada teste cria a sua empresa (o banco do CI é
// dividido entre as specs); todas saem no fim.
//  EST-R1-21: saldo 10, entrada de 2 com a resposta cortada DEPOIS da gravação e reenviada no mesmo diálogo → 14 em dois lançamentos
//             (saída: 6). Agora a chave da intenção da gaveta: a repetição igual devolve o 1º; com outro conteúdo, 409 com o gravado.
//  EST-R1-23: a gaveta aberta em kg, o cadastro trocado para g e a entrada de 2 confirmada → 2 g; a entrada de 10 kg ENTRE a conferência
//             do histórico e a gravação da troca → 10 g. Agora a troca e o movimento passam pela trava do insumo e o movimento confere a
//             unidade que a pessoa viu (409 com a de agora).
//  EST-R1-24: insumo da rede com entradas de 4 na loja A e 7 na B → o histórico de cada loja vinha vazio. Agora pela loja do movimento.
//  EST-R1-25: 23h30 de 31/12 em Manaus, entrada sem data → 01/01 (o dia de São Paulo). Agora o dia da loja.
//  EST-R1-29: o ingrediente tirado da ficha "Molho" (exclusão lógica) ainda impedia excluir o insumo sem saldo.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('estoque-movimento-r1-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

// Só o relógio (`Date`) é simulado: os temporizadores do pg seguem (a mesma lista da contagem-r6).
const SO_O_RELOGIO: any[] = [
  'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
  'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
];

descrever('estoque, prompt único R1, frente A: movimento à mão, histórico e exclusão (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const eventos = { emit: jest.fn() };
  const ator = { colaboradorId: undefined, categoria: 'gerente' } as any;
  const q = (s: string, p: any[] = []) =>
    repetirNoImpasse(async () => (await pool.query(s, p)).rows, {
      aoRepetir: (n, e: any) => console.warn(`estoque-movimento-r1: impasse no banco (tentativa ${n}): ${e?.detail ?? e?.message}`),
    });
  const estoque = () => new (EstoqueService as any)(db, auditoria, eventos) as EstoqueService;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
  });
  afterEach(() => jest.useRealTimers());
  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  async function empresa(nome = 'Estoque R1-A') {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `${nome} ${t.slice(0, 6)}`]);
    empresas.push(t);
    return t;
  }
  const loja = async (t: string, nome: string, fuso: string | null = null) =>
    (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, $2, coalesce($3, 'America/Sao_Paulo')) returning id`, [t, nome, fuso]))[0].id as string;
  const insumo = async (t: string, nome: string, unidade = 'kg', unidadeId: string | null = null) =>
    (await q(`insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida) values ($1, $2, $3, $4) returning id`, [t, unidadeId, nome, unidade]))[0].id as string;
  const saldo = async (itemId: string, unidadeId: string | null = null) =>
    Number(
      (
        await q(
          `select coalesce(sum(case tipo when 'entrada' then quantidade when 'saida' then -quantidade else quantidade end), 0)::float8 as s
             from movimento_estoque where item_id = $1 and ($2::uuid is null or unidade_id = $2::uuid)`,
          [itemId, unidadeId],
        )
      )[0].s,
    );
  const movimentos = async (itemId: string) =>
    q(`select tipo, quantidade::float8 as q, data::text as data from movimento_estoque where item_id = $1 order by created_at`, [itemId]);

  // ── EST-R1-29 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  it('EST-R1-29: o ingrediente TIRADO da ficha "Molho" não impede excluir o insumo sem saldo; o ingrediente ATIVO ainda impede', async () => {
    const t = await empresa('Exclusão R1-29');
    const s = estoque();
    const fichas = new FichasService(db, auditoria as any);
    const tomate = await insumo(t, 'Tomate R1-29');
    const [ficha] = await q(`insert into ficha_tecnica (tenant_id, nome) values ($1, 'Molho') returning id`, [t]);
    const [ing] = await q(
      `insert into ficha_ingrediente (tenant_id, ficha_id, item_id, insumo_nome, quantidade) values ($1, $2, $3, 'Tomate R1-29', 0.2) returning id`,
      [t, ficha.id, tomate],
    );
    // ATIVO: impede, dizendo qual ficha (o controle — a regra continua).
    expect(await s.exclusaoDoItem(t, tomate, null)).toMatchObject({ pode: false, motivos: ['é ingrediente de uma ficha técnica (Molho)'] });
    // REMOVIDO da ficha (a exclusão lógica do `removeIngrediente`): não impede mais (antes: 409 com "Molho").
    await fichas.removeIngrediente(t, ing.id);
    expect((await q(`select deleted_at is not null as removido from ficha_ingrediente where id = $1`, [ing.id]))[0].removido).toBe(true);
    expect(await s.exclusaoDoItem(t, tomate, null)).toMatchObject({ pode: true, motivos: [] });
    await expect(s.removerItem(t, tomate, null, ator)).resolves.toEqual({ ok: true });
  });

  // ── EST-R1-24 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  it('EST-R1-24: o insumo da REDE com entradas de 4 na loja A e 7 na B — o histórico de cada loja traz a sua (antes: vazio)', async () => {
    const t = await empresa('Histórico R1-24');
    const a = await loja(t, 'Loja A');
    const b = await loja(t, 'Loja B');
    const s = estoque();
    const rede = await insumo(t, 'Óleo da rede R1-24', 'litro', null);
    await s.createMovimento(t, { itemId: rede, tipo: 'entrada', quantidade: 4 } as any, a, ator);
    await s.createMovimento(t, { itemId: rede, tipo: 'entrada', quantidade: 7 } as any, b, ator);
    const qtd = (l: any[]) => l.map((m) => Number(m.quantidade)).sort((x, y) => x - y);
    expect(qtd(await s.listMovimentos(t, rede, a))).toEqual([4]); // antes: []
    expect(qtd(await s.listMovimentos(t, rede, b))).toEqual([7]); // antes: []
    expect(qtd(await s.listMovimentos(t, rede, null))).toEqual([4, 7]); // sem filtro (presidente em "todas"): as duas
    // O exclusivo de A: aparece para A e NÃO para B (a visibilidade do insumo continua conferida).
    const soDeA = await insumo(t, 'Molho de A R1-24', 'kg', a);
    await s.createMovimento(t, { itemId: soDeA, tipo: 'entrada', quantidade: 2 } as any, a, ator);
    expect(qtd(await s.listMovimentos(t, soDeA, a))).toEqual([2]);
    expect(await s.listMovimentos(t, soDeA, b)).toEqual([]);
    // Outra empresa não lê (o filtro da empresa continua).
    const outra = await empresa('Histórico R1-24 outra');
    expect(await s.listMovimentos(outra, rede, null)).toEqual([]);
  });

  // ── EST-R1-25 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  it('EST-R1-25: 23h30 de 31/12 em Manaus, entrada sem data → 31/12 (antes: 01/01, o dia de São Paulo); a data escolhida fica', async () => {
    const t = await empresa('Dia R1-25');
    const manaus = await loja(t, 'Loja Manaus', 'America/Manaus');
    const rio = await loja(t, 'Loja Rio', 'America/Sao_Paulo');
    const s = estoque();
    const farinha = await insumo(t, 'Farinha R1-25');
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: new Date('2027-01-01T03:30:00Z') }); // 23h30 de 31/12 em Manaus; 00h30 de 01/01 no Rio
    await s.createMovimento(t, { itemId: farinha, tipo: 'entrada', quantidade: 5 } as any, manaus, ator);
    await s.createMovimento(t, { itemId: farinha, tipo: 'entrada', quantidade: 1, data: '2026-12-30' } as any, manaus, ator);
    await s.createMovimento(t, { itemId: farinha, tipo: 'entrada', quantidade: 3 } as any, rio, ator);
    expect((await movimentos(farinha)).map((m: any) => m.data)).toEqual(['2026-12-31', '2026-12-30', '2027-01-01']); // antes: 01/01 em Manaus
    // O dia que a gaveta mostra (GET /estoque/hoje): o da loja em uso.
    expect(await s.hoje(t, manaus)).toBe('2026-12-31');
    expect(await s.hoje(t, rio)).toBe('2027-01-01');
  });

  it('EST-R1-25: a filial ÚNICA de Manaus (a sessão chega sem loja) — o dia da única loja ativa', async () => {
    const t = await empresa('Dia R1-25 única');
    await loja(t, 'Loja única Manaus', 'America/Manaus');
    const s = estoque();
    const sal = await insumo(t, 'Sal R1-25');
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: new Date('2027-01-01T03:30:00Z') });
    await s.createMovimento(t, { itemId: sal, tipo: 'entrada', quantidade: 2 } as any, null, ator);
    expect((await movimentos(sal)).map((m: any) => m.data)).toEqual(['2026-12-31']);
    expect(await s.hoje(t, null)).toBe('2026-12-31');
  });

  // ── EST-R1-23 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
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
   * Segura a trava do insumo; começa a 1ª operação e espera ela ficar presa; começa a 2ª e espera as duas; solta. A ordem da fila é a
   * ordem de chegada — o cruzamento do auditor sem depender do relógio.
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
  const unidadeDe = async (itemId: string) => (await q(`select unidade_medida from item_estoque where id = $1`, [itemId]))[0].unidade_medida;

  it('EST-R1-23: a gaveta aberta em kg, o cadastro trocado para grama, a entrada de 2 confirmada → 409 com a unidade de agora (antes: 2 grama)', async () => {
    const t = await empresa('Unidade R1-23a');
    const l = await loja(t, 'Loja');
    const s = estoque();
    const queijo = await insumo(t, 'Queijo R1-23a', 'kg', l);
    await s.updateItem(t, queijo, { unidadeMedida: 'grama' } as any, l, ator); // sem histórico: a troca passa
    const e = await recusa(s.createMovimento(t, { itemId: queijo, tipo: 'entrada', quantidade: 2, unidade: 'kg' } as any, l, ator));
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'UNIDADE_MUDOU', details: { unidade: 'grama' } });
    expect(await movimentos(queijo)).toEqual([]); // antes: a entrada de 2 (lida em grama)
    // Com a unidade de agora, entra.
    await s.createMovimento(t, { itemId: queijo, tipo: 'entrada', quantidade: 2000, unidade: 'grama' } as any, l, ator);
    expect(await saldo(queijo)).toBe(2000);
    // A grafia diferente da mesma unidade ("KG" × "kg") não é troca: entra.
    const arroz = await insumo(t, 'Arroz R1-23a', 'KG', l);
    await s.createMovimento(t, { itemId: arroz, tipo: 'entrada', quantidade: 1, unidade: 'kg' } as any, l, ator);
    expect(await saldo(arroz)).toBe(1);
  });

  it('EST-R1-23: a entrada de 10 kg ENTRE a conferência do histórico e a gravação da troca para grama → a troca é recusada e ficam 10 kg (antes: 10 grama)', async () => {
    const t = await empresa('Unidade R1-23b');
    const l = await loja(t, 'Loja');
    const s = estoque();
    const queijo = await insumo(t, 'Queijo R1-23b', 'kg', l);
    // A entrada chega primeiro na fila do insumo; a troca logo atrás (antes, a troca conferia o histórico SEM a trava, achava vazio e
    // só parava na gravação — a entrada passava no meio e virava 10 grama).
    const [entrada, troca] = await cruzar(
      queijo,
      () => s.createMovimento(t, { itemId: queijo, tipo: 'entrada', quantidade: 10, unidade: 'kg' } as any, l, ator),
      () => s.updateItem(t, queijo, { unidadeMedida: 'grama' } as any, l, ator),
    );
    await expect(entrada).resolves.toMatchObject({ tipo: 'entrada' });
    expect(await recusa(troca)).toBeInstanceOf(ConflictException);
    expect(await unidadeDe(queijo)).toBe('kg'); // antes: grama
    expect(await saldo(queijo)).toBe(10);
  });

  it('EST-R1-23: a troca para grama primeiro e a entrada de 10 kg logo atrás → a entrada é recusada (409), nunca 10 grama', async () => {
    const t = await empresa('Unidade R1-23c');
    const l = await loja(t, 'Loja');
    const s = estoque();
    const queijo = await insumo(t, 'Queijo R1-23c', 'kg', l);
    const [troca, entrada] = await cruzar(
      queijo,
      () => s.updateItem(t, queijo, { unidadeMedida: 'grama' } as any, l, ator),
      () => s.createMovimento(t, { itemId: queijo, tipo: 'entrada', quantidade: 10, unidade: 'kg' } as any, l, ator),
    );
    await expect(troca).resolves.toMatchObject({ unidadeMedida: 'grama' });
    expect((await recusa(entrada)).getResponse()).toMatchObject({ code: 'UNIDADE_MUDOU', details: { unidade: 'grama' } });
    expect(await movimentos(queijo)).toEqual([]);
  });

  it('EST-R1-23 (controle do auditor): com a entrada já registrada, a troca da unidade é recusada', async () => {
    const t = await empresa('Unidade R1-23d');
    const l = await loja(t, 'Loja');
    const s = estoque();
    const queijo = await insumo(t, 'Queijo R1-23d', 'kg', l);
    await s.createMovimento(t, { itemId: queijo, tipo: 'entrada', quantidade: 10, unidade: 'kg' } as any, l, ator);
    await expect(s.updateItem(t, queijo, { unidadeMedida: 'grama' } as any, l, ator)).rejects.toThrow(ConflictException);
    expect(await unidadeDe(queijo)).toBe('kg');
  });


  // ── EST-R1-21 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  it('EST-R1-21: saldo 10, entrada de 2 com a resposta perdida DEPOIS da gravação e reenviada no mesmo diálogo → 12 em um lançamento (antes: 14 em dois)', async () => {
    const t = await empresa('Repetição R1-21a');
    const l = await loja(t, 'Loja');
    const s = estoque();
    const lata = await insumo(t, 'Lata R1-21a', 'unidade', l);
    await s.createMovimento(t, { itemId: lata, tipo: 'entrada', quantidade: 10 } as any, l, ator);
    auditoria.registrar.mockClear();
    eventos.emit.mockClear();
    const corpo = { itemId: lata, tipo: 'entrada', quantidade: 2, unidade: 'unidade', chave: randomUUID() };
    const r1: any = await s.createMovimento(t, { ...corpo } as any, l, ator); // gravou; a resposta se perdeu
    const r2: any = await s.createMovimento(t, { ...corpo } as any, l, ator); // o "Registrar movimento" de novo, no mesmo diálogo
    expect(r2).toMatchObject({ id: r1.id, tipo: 'entrada', repetido: true });
    expect(await saldo(lata)).toBe(12); // antes: 14
    expect((await movimentos(lata)).map((m: any) => m.q)).toEqual([10, 2]);
    // A repetição não audita nem avisa de novo (nada mudou).
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
    expect(eventos.emit.mock.calls.filter((c: any[]) => c[0] === 'estoque.baixado')).toHaveLength(1);
  });

  it('EST-R1-21: a saída de 2 repetida do mesmo jeito → 8 (antes: 6)', async () => {
    const t = await empresa('Repetição R1-21b');
    const l = await loja(t, 'Loja');
    const s = estoque();
    const lata = await insumo(t, 'Lata R1-21b', 'unidade', l);
    await s.createMovimento(t, { itemId: lata, tipo: 'entrada', quantidade: 10 } as any, l, ator);
    const corpo = { itemId: lata, tipo: 'saida', quantidade: 2, unidade: 'unidade', chave: randomUUID() };
    await s.createMovimento(t, { ...corpo } as any, l, ator);
    await s.createMovimento(t, { ...corpo } as any, l, ator);
    expect(await saldo(lata)).toBe(8); // antes: 6
    // Os dois envios AO MESMO TEMPO (o duplo clique com a rede lenta): um lançamento só.
    const ao: any = { itemId: lata, tipo: 'saida', quantidade: 1, unidade: 'unidade', chave: randomUUID() };
    const [a, b]: any[] = await Promise.all([s.createMovimento(t, { ...ao } as any, l, ator), s.createMovimento(t, { ...ao } as any, l, ator)]);
    expect(a.id).toBe(b.id);
    expect(await saldo(lata)).toBe(7);
  });

  it('EST-R1-21: a mesma chave com OUTRO conteúdo (quantidade, tipo, motivo, data escolhida, produto) → 409 com o gravado, sem lançar', async () => {
    const t = await empresa('Repetição R1-21c');
    const l = await loja(t, 'Loja');
    const s = estoque();
    const lata = await insumo(t, 'Lata R1-21c', 'unidade', l);
    const outra = await insumo(t, 'Outra lata R1-21c', 'unidade', l);
    await s.createMovimento(t, { itemId: lata, tipo: 'entrada', quantidade: 10 } as any, l, ator);
    const chave = randomUUID();
    const corpo = { itemId: lata, tipo: 'entrada', quantidade: 2, motivo: 'compra', data: '2026-12-03', unidade: 'unidade', chave };
    await s.createMovimento(t, { ...corpo } as any, l, ator);
    for (const mudou of [{ quantidade: 3 }, { tipo: 'saida' }, { motivo: 'doação' }, { data: '2026-12-02' }, { itemId: outra }]) {
      const e = await recusa(s.createMovimento(t, { ...corpo, ...mudou } as any, l, ator));
      expect(e).toBeInstanceOf(ConflictException);
      expect(e.getResponse()).toMatchObject({ code: 'MOVIMENTO_JA_LANCADO', details: { tipo: 'entrada', quantidade: 2, data: '2026-12-03', motivo: 'compra' } });
    }
    expect(await saldo(lata)).toBe(12);
    expect(await saldo(outra)).toBe(0);
    // Sem a data (o servidor põe o dia da loja) e com o motivo com espaços: é a mesma intenção — devolve a 1ª.
    await expect(s.createMovimento(t, { ...corpo, data: undefined, motivo: ' compra ' } as any, l, ator)).resolves.toMatchObject({ repetido: true });
    expect(await saldo(lata)).toBe(12);
  });

  it('EST-R1-21: o ajuste pelo saldo contado repetido → 12 com um movimento (o controle do auditor); com OUTRO saldo contado → 409', async () => {
    const t = await empresa('Repetição R1-21d');
    const l = await loja(t, 'Loja');
    const s = estoque();
    const lata = await insumo(t, 'Lata R1-21d', 'unidade', l);
    await s.createMovimento(t, { itemId: lata, tipo: 'entrada', quantidade: 10 } as any, l, ator);
    const corpo = { itemId: lata, tipo: 'ajuste', saldoContado: 12, unidade: 'unidade', chave: randomUUID() };
    const r1: any = await s.createMovimento(t, { ...corpo } as any, l, ator);
    const r2: any = await s.createMovimento(t, { ...corpo } as any, l, ator);
    expect(r2).toMatchObject({ id: r1.id, repetido: true });
    expect(await saldo(lata)).toBe(12);
    expect(await q(`select count(*)::int as n from movimento_estoque where item_id = $1 and tipo = 'ajuste'`, [lata])).toEqual([{ n: 1 }]);
    const e = await recusa(s.createMovimento(t, { ...corpo, saldoContado: 11 } as any, l, ator));
    expect(e.getResponse()).toMatchObject({ code: 'MOVIMENTO_JA_LANCADO', details: { tipo: 'ajuste', quantidade: 2 } });
    expect(await saldo(lata)).toBe(12);
    // A conferência SEM diferença repetida (EST-R1-22): a mesma conferência, uma linha só.
    const conf = { itemId: lata, tipo: 'ajuste', saldoContado: 12, unidade: 'unidade', chave: randomUUID() };
    const c1: any = await s.createMovimento(t, { ...conf } as any, l, ator);
    const c2: any = await s.createMovimento(t, { ...conf } as any, l, ator);
    expect(c1).toMatchObject({ semMudanca: true });
    expect(c2).toMatchObject({ id: c1.id, semMudanca: true, repetido: true });
    expect(await q(`select count(*)::int as n from movimento_estoque where item_id = $1 and tipo = 'ajuste'`, [lata])).toEqual([{ n: 2 }]);
  });

  it('EST-R1-21: a 1ª tentativa recusada (4xx) não gasta a chave; a chave de outra loja do topo → 409', async () => {
    const t = await empresa('Repetição R1-21e');
    const a = await loja(t, 'Loja A');
    const b = await loja(t, 'Loja B');
    const s = estoque();
    const rede = await insumo(t, 'Lata da rede R1-21e', 'unidade', null);
    const corpo = { itemId: rede, tipo: 'entrada', quantidade: 2, unidade: 'unidade', chave: randomUUID() };
    // "todas as lojas" numa empresa de duas: recusado antes de gravar; a mesma chave depois, com a loja, grava.
    await expect(s.createMovimento(t, { ...corpo } as any, null, ator)).rejects.toThrow(/Escolha a loja/);
    await s.createMovimento(t, { ...corpo } as any, a, ator);
    expect(await saldo(rede, a)).toBe(2);
    // A mesma intenção reenviada com a loja do topo trocada: não é a mesma (409), e a B não ganha nada.
    expect((await recusa(s.createMovimento(t, { ...corpo } as any, b, ator))).getResponse()).toMatchObject({ code: 'MOVIMENTO_JA_LANCADO' });
    expect(await saldo(rede, b)).toBe(0);
  });
});
