import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { EstoqueService } from '../estoque/estoque.service';
import { RecebimentoService } from '../recebimento/recebimento.service';
import { ComprasService } from './compras.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, "Rodada 1" de 06/12/2026 (EST-R1-72..106) — FRENTE A: compras e recebimento, contra Postgres (TEST_PG_URL),
// com os números do auditor. Cada teste cria a sua empresa (o banco do CI é dividido entre as specs); todas saem no fim.
//  EST-R1-72: pedido e nota avulsa abertos com 2 kg a R$ 20/kg, a unidade do insumo trocada para grama e os dois confirmados → 2 g a
//             R$ 20/g cada. Agora a troca é recusada (409) enquanto houver documento aberto, em fila com a confirmação e a criação
//             pela trava do insumo; a criação confere a unidade que a pessoa viu na gaveta.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('entrada-de-mercadoria-r1-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

descrever('estoque R1 (06/12), frente A: compras e recebimento (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const eventos = { emit: jest.fn() };
  const ator = { colaboradorId: undefined, categoria: 'gerente' } as any;
  const q = (s: string, p: any[] = []) =>
    repetirNoImpasse(async () => (await pool.query(s, p)).rows, {
      aoRepetir: (n, e: any) => console.warn(`entrada-de-mercadoria-r1: impasse no banco (tentativa ${n}): ${e?.detail ?? e?.message}`),
    });
  const estoque = () => new (EstoqueService as any)(db, auditoria, eventos) as EstoqueService;
  const compras = () => new ComprasService(db, eventos as any, auditoria as any);
  const recebimentos = () => new RecebimentoService(db, auditoria as any, eventos as any);

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  async function empresa(nome: string) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `${nome} ${t.slice(0, 6)}`]);
    empresas.push(t);
    return t;
  }
  const loja = async (t: string, nome: string) =>
    (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, $2, 'America/Sao_Paulo') returning id`, [t, nome]))[0].id as string;
  const insumo = async (t: string, nome: string, unidade = 'kg', unidadeId: string | null = null) =>
    (await q(`insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida) values ($1, $2, $3, $4) returning id`, [t, unidadeId, nome, unidade]))[0].id as string;
  const movimentos = async (itemId: string) =>
    q(
      `select tipo, quantidade::float8 as q, custo_unitario::float8 as custo, unidade_id::text as loja, ref_tipo
         from movimento_estoque where item_id = $1 order by created_at, id`,
      [itemId],
    );
  const unidadeDe = async (itemId: string) => (await q(`select unidade_medida from item_estoque where id = $1`, [itemId]))[0].unidade_medida;
  const recusa = async (p: Promise<unknown>): Promise<any> => {
    try {
      await p;
    } catch (e) {
      return e;
    }
    throw new Error('não recusou');
  };
  /** Recebe o pedido inteiro com a quantidade pedida (o pré-preenchido da conferência). */
  async function receberTudo(t: string, listaId: string, atual: string | null) {
    const det: any = await compras().getLista(t, listaId, atual);
    return compras().receber(t, listaId, null, { itens: det.itens.map((i: any) => ({ compraItemId: i.id, qtdRecebida: Number(i.quantidade) })) } as any, atual);
  }

  // ── trava do insumo forçada (o cruzamento do auditor sem depender do relógio — V72) ───────────────────────────────────────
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
  /** Segura a trava do insumo; a 1ª operação entra na fila, a 2ª logo atrás; solta. A ordem da fila é a de chegada. */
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

  // ── EST-R1-72 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  it('EST-R1-72: pedido e nota avulsa abertos com 2 kg a R$ 20/kg, a troca para grama → 409 dizendo quais; os dois entram 2 kg a R$ 20 (antes: 2 g a R$ 20/g)', async () => {
    const t = await empresa('Unidade R1-72a');
    const l = await loja(t, 'Loja');
    const farinha = await insumo(t, 'Farinha R1-72a', 'kg', l);
    const pedido: any = await compras().createLista(t, { nome: 'Compra da semana', itens: [{ itemId: farinha, quantidade: 2, custoUnitario: 20 }] } as any, l);
    const nota: any = await recebimentos().create(t, { notaRef: '909', itens: [{ itemId: farinha, qtdEsperada: 2, qtdRecebida: 2, custoUnitario: 20 }] } as any, l);
    const e = await recusa(estoque().updateItem(t, farinha, { unidadeMedida: 'grama' } as any, l, ator));
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({
      code: 'UNIDADE_COM_DOCUMENTO_ABERTO',
      details: { total: 2, documentos: [{ tipo: 'pedido', nome: 'pedido "Compra da semana"' }, { tipo: 'nota', nome: 'nota 909' }] },
    });
    expect(e.message).toMatch(/pedido "Compra da semana", nota 909/);
    expect(await unidadeDe(farinha)).toBe('kg'); // antes: grama
    await receberTudo(t, pedido.id, l);
    await recebimentos().confirmar(t, null as any, 'gerente', nota.id, l);
    // Os dois entram como foram comprados: 2 kg a R$ 20/kg cada (no código antigo, 2 "grama" a R$ 20 cada).
    expect((await movimentos(farinha)).map((m: any) => [m.tipo, m.q, m.custo])).toEqual([['entrada', 2, 20], ['entrada', 2, 20]]);
    expect(await unidadeDe(farinha)).toBe('kg');
  });

  it('EST-R1-72: a troca primeiro na fila do insumo e a confirmação do pedido logo atrás → a troca é recusada e entram 2 kg (antes: 2 g)', async () => {
    const t = await empresa('Unidade R1-72b');
    const l = await loja(t, 'Loja');
    const farinha = await insumo(t, 'Farinha R1-72b', 'kg', l);
    const pedido: any = await compras().createLista(t, { nome: 'Pedido do cruzamento', itens: [{ itemId: farinha, quantidade: 2, custoUnitario: 20 }] } as any, l);
    const det: any = await compras().getLista(t, pedido.id, l);
    const [troca, recebe] = await cruzar(
      farinha,
      () => estoque().updateItem(t, farinha, { unidadeMedida: 'grama' } as any, l, ator),
      () => compras().receber(t, pedido.id, null, { itens: [{ compraItemId: det.itens[0].id, qtdRecebida: 2 }] } as any, l),
    );
    expect((await recusa(troca)).getResponse()).toMatchObject({ code: 'UNIDADE_COM_DOCUMENTO_ABERTO' });
    await expect(recebe).resolves.toMatchObject({ ok: true });
    expect(await unidadeDe(farinha)).toBe('kg');
    expect((await movimentos(farinha)).map((m: any) => [m.q, m.custo])).toEqual([[2, 20]]);
  });

  it('EST-R1-72: a confirmação da nota primeiro e a troca logo atrás → a troca acha o histórico e é recusada (o controle)', async () => {
    const t = await empresa('Unidade R1-72c');
    const l = await loja(t, 'Loja');
    const farinha = await insumo(t, 'Farinha R1-72c', 'kg', l);
    const nota: any = await recebimentos().create(t, { itens: [{ itemId: farinha, qtdRecebida: 2, custoUnitario: 20 }] } as any, l);
    const [confirma, troca] = await cruzar(
      farinha,
      () => recebimentos().confirmar(t, null as any, 'gerente', nota.id, l),
      () => estoque().updateItem(t, farinha, { unidadeMedida: 'grama' } as any, l, ator),
    );
    await expect(confirma).resolves.toMatchObject({ ok: true, entradas: 1 });
    expect(await recusa(troca)).toBeInstanceOf(ConflictException);
    expect(await unidadeDe(farinha)).toBe('kg');
  });

  it('EST-R1-72: a gaveta aberta em kg, a unidade trocada para grama e a nota/pedido salvos depois → 409 UNIDADE_MUDOU, nada criado', async () => {
    const t = await empresa('Unidade R1-72d');
    const l = await loja(t, 'Loja');
    const farinha = await insumo(t, 'Farinha R1-72d', 'kg', l);
    // Sem documento aberto, a troca passa (o produto é novo).
    await estoque().updateItem(t, farinha, { unidadeMedida: 'grama' } as any, l, ator);
    const e1 = await recusa(recebimentos().create(t, { itens: [{ itemId: farinha, qtdRecebida: 2, custoUnitario: 20, unidade: 'kg' }] } as any, l));
    expect(e1.getResponse()).toMatchObject({ code: 'UNIDADE_MUDOU', details: { unidade: 'grama' } });
    const e2 = await recusa(compras().createLista(t, { nome: 'Pedido velho', itens: [{ itemId: farinha, quantidade: 2, custoUnitario: 20, unidade: 'kg' }] } as any, l));
    expect(e2.getResponse()).toMatchObject({ code: 'UNIDADE_MUDOU', details: { unidade: 'grama' } });
    expect(await q(`select count(*)::int as n from recebimento where tenant_id = $1`, [t])).toEqual([{ n: 0 }]);
    expect(await q(`select count(*)::int as n from compra_lista where tenant_id = $1`, [t])).toEqual([{ n: 0 }]);
    // Com a unidade de agora (e a mesma unidade escrita de outro jeito), cria.
    await expect(recebimentos().create(t, { itens: [{ itemId: farinha, qtdRecebida: 2000, custoUnitario: 0.02, unidade: 'grama' }] } as any, l)).resolves.toMatchObject({ status: 'aberto' });
    await expect(compras().createLista(t, { nome: 'Pedido novo', itens: [{ itemId: farinha, quantidade: 2000, unidade: 'GRAMA' }] } as any, l)).resolves.toMatchObject({ nome: 'Pedido novo' });
  });

  it('EST-R1-72: a troca primeiro e a criação da nota (vista em kg) logo atrás → a nota é recusada; a criação primeiro → a troca é recusada', async () => {
    const t = await empresa('Unidade R1-72e');
    const l = await loja(t, 'Loja');
    const a = await insumo(t, 'Farinha R1-72e', 'kg', l);
    const [troca, cria] = await cruzar(
      a,
      () => estoque().updateItem(t, a, { unidadeMedida: 'grama' } as any, l, ator),
      () => recebimentos().create(t, { itens: [{ itemId: a, qtdRecebida: 2, custoUnitario: 20, unidade: 'kg' }] } as any, l),
    );
    await expect(troca).resolves.toMatchObject({ unidadeMedida: 'grama' });
    expect((await recusa(cria)).getResponse()).toMatchObject({ code: 'UNIDADE_MUDOU' });
    const b = await insumo(t, 'Açúcar R1-72e', 'kg', l);
    const [cria2, troca2] = await cruzar(
      b,
      () => compras().createLista(t, { nome: 'Pedido antes da troca', itens: [{ itemId: b, quantidade: 2, custoUnitario: 20, unidade: 'kg' }] } as any, l),
      () => estoque().updateItem(t, b, { unidadeMedida: 'grama' } as any, l, ator),
    );
    await expect(cria2).resolves.toMatchObject({ nome: 'Pedido antes da troca' });
    expect((await recusa(troca2)).getResponse()).toMatchObject({ code: 'UNIDADE_COM_DOCUMENTO_ABERTO' });
    expect(await unidadeDe(b)).toBe('kg');
  });

  it('EST-R1-72: a grafia da mesma unidade passa com documento aberto; o pedido excluído e o já recebido não seguram', async () => {
    const t = await empresa('Unidade R1-72f');
    const l = await loja(t, 'Loja');
    const s = estoque();
    const arroz = await insumo(t, 'Arroz R1-72f', 'KG', l);
    await compras().createLista(t, { nome: 'Aberto', itens: [{ itemId: arroz, quantidade: 1 }] } as any, l);
    await expect(s.updateItem(t, arroz, { unidadeMedida: 'kg' } as any, l, ator)).resolves.toMatchObject({ unidadeMedida: 'kg' });
    const sal = await insumo(t, 'Sal R1-72f', 'kg', l);
    const excluido: any = await compras().createLista(t, { nome: 'Excluído', itens: [{ itemId: sal, quantidade: 1 }] } as any, l);
    await compras().removerLista(t, excluido.id, l);
    await expect(s.updateItem(t, sal, { unidadeMedida: 'grama' } as any, l, ator)).resolves.toMatchObject({ unidadeMedida: 'grama' });
    // Nota de OUTRA empresa com o mesmo produto não existe — e a de outro produto não segura este.
    const outro = await insumo(t, 'Óleo R1-72f', 'litro', l);
    await recebimentos().create(t, { itens: [{ itemId: outro, qtdRecebida: 1 }] } as any, l);
    const acucar = await insumo(t, 'Açúcar R1-72f', 'kg', l);
    await expect(s.updateItem(t, acucar, { unidadeMedida: 'grama' } as any, l, ator)).resolves.toMatchObject({ unidadeMedida: 'grama' });
  });
});
