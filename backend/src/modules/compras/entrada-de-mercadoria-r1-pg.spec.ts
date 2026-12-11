import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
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
//  EST-R1-73: rede A/B, pedido de 10 un em "Todas as lojas" recebido na A → movimento e lote sem loja (o lote servia à B; o pedido
//             aparecia recebido na B); nota de 4 un em "Todas" sumia das listas das duas depois de confirmada. Agora a entrada é
//             de UMA loja física, a mesma no documento, no movimento, no lote e na conta; em "Todas" numa rede, 400.
//  EST-R1-83: em 06/12, receber o pedido previsto para 18/12 gravava movimento e lote em 18/12. Agora a data é a efetiva.
//  EST-R1-85: 10 danificadas de 10 e 12 de 10 ficavam fora de "Com divergência" (a lista contava só a falta).
//  EST-R1-86: o detalhe da nota devolvia só a data nula para "não sei" e "sem validade". Agora os dois estados, e o lote que recebeu
//             a data deixa de pedir.
//  EST-R1-87: a nota 909 salva de novo depois de a resposta se perder criava o 2º rascunho. Agora a chave da intenção dá o id. Na
//             rodada 3 (nota 915), duas tentativas que consultavam a chave antes de a nota existir: agora a criação é serializada
//             pela chave e a nota dela é lida de novo na transação, antes das conferências do rascunho novo.
//  Lateral do EST-R1-74 (achado da frente B): o produto excluído com a nota e o pedido na fila da trava recebia os 8 kg. Agora 409.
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

  // ── EST-R1-73 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const loteDe = async (itemId: string) =>
    q(`select unidade_id::text as loja, quantidade::float8 as q from lote where item_id = $1 order by created_at, id`, [itemId]);
  const fornecedorDe = async (t: string, nome: string) =>
    (await q(`insert into fornecedor (tenant_id, nome) values ($1, $2) returning id`, [t, nome]))[0].id as string;
  const contasDe = async (t: string, origemId: string) =>
    q(`select unidade_id::text as loja, valor::float8 as valor from titulo_financeiro where tenant_id = $1 and origem_id = $2`, [t, origemId]);
  /** Recebe o pedido inteiro com a quantidade pedida e uma validade (o lote nasce). */
  async function receberComValidade(t: string, listaId: string, atual: string | null) {
    const det: any = await compras().getLista(t, listaId, atual);
    return compras().receber(
      t, listaId, null,
      { itens: det.itens.map((i: any) => ({ compraItemId: i.id, qtdRecebida: Number(i.quantidade), validade: '2027-01-10' })) } as any,
      atual,
    );
  }

  it('EST-R1-73: pedido de 10 un feito em "Todas as lojas" e recebido na loja A → movimento, lote, conta e pedido da A; a B não vê o pedido (antes: tudo sem loja)', async () => {
    const t = await empresa('Loja R1-73a');
    const a = await loja(t, 'Loja A');
    const b = await loja(t, 'Loja B');
    const queijo = await insumo(t, 'Queijo R1-73a', 'un'); // insumo da rede (sem loja)
    const forn = await fornecedorDe(t, 'Laticínio R1-73a');
    const pedido: any = await compras().createLista(t, { nome: 'Pedido da rede', fornecedorId: forn, itens: [{ itemId: queijo, quantidade: 10, custoUnitario: 3 }] } as any, null);
    expect(pedido.unidadeId ?? null).toBeNull(); // feito em "Todas as lojas"
    await receberComValidade(t, pedido.id, a);
    expect((await movimentos(queijo)).map((m) => [m.tipo, m.q, m.loja])).toEqual([['entrada', 10, a]]); // antes: loja nula
    expect((await loteDe(queijo)).map((x) => [x.q, x.loja])).toEqual([[10, a]]); // antes: nula — o lote servia à B
    expect((await contasDe(t, pedido.id)).map((c) => [c.valor, c.loja])).toEqual([[30, a]]);
    expect((await q(`select unidade_id::text as loja, status from compra_lista where id = $1`, [pedido.id]))[0]).toEqual({ loja: a, status: 'recebida' });
    // A loja B não vê o pedido recebido na A (antes aparecia "recebido" na B); a A vê.
    expect((await compras().listListas(t, b)).map((l: any) => l.id)).not.toContain(pedido.id);
    expect((await compras().listListas(t, a)).map((l: any) => l.id)).toContain(pedido.id);
  });

  it('EST-R1-73: receber o pedido ou lançar a nota em "Todas as lojas" numa rede → 400 ESCOLHA_A_LOJA, nada gravado', async () => {
    const t = await empresa('Loja R1-73b');
    await loja(t, 'Loja A');
    await loja(t, 'Loja B');
    const queijo = await insumo(t, 'Queijo R1-73b', 'un');
    const pedido: any = await compras().createLista(t, { nome: 'Pedido da rede', itens: [{ itemId: queijo, quantidade: 10, custoUnitario: 3 }] } as any, null);
    const e = await recusa(receberTudo(t, pedido.id, null));
    expect(e).toBeInstanceOf(BadRequestException);
    expect(e.getResponse()).toMatchObject({ code: 'ESCOLHA_A_LOJA' });
    expect(await movimentos(queijo)).toEqual([]);
    expect((await q(`select status, unidade_id from compra_lista where id = $1`, [pedido.id]))[0]).toEqual({ status: 'aberta', unidade_id: null });
    // A nota avulsa de 4 un em "Todas" (antes: gravada sem loja, e depois de confirmada sumia das listas da A e da B).
    const e2 = await recusa(recebimentos().create(t, { notaRef: '404', itens: [{ itemId: queijo, qtdEsperada: 4, qtdRecebida: 4, custoUnitario: 2 }] } as any, null));
    expect(e2).toBeInstanceOf(BadRequestException);
    expect(e2.getResponse()).toMatchObject({ code: 'ESCOLHA_A_LOJA' });
    expect(await q(`select id from recebimento where tenant_id = $1`, [t])).toEqual([]);
  });

  it('EST-R1-73: a nota sem loja de antes aparece nas lojas enquanto é rascunho, é confirmada na A e fica da A — nota, movimento, lote e conta (antes: sumia das duas)', async () => {
    const t = await empresa('Loja R1-73c');
    const a = await loja(t, 'Loja A');
    const b = await loja(t, 'Loja B');
    const queijo = await insumo(t, 'Queijo R1-73c', 'un');
    const forn = await fornecedorDe(t, 'Laticínio R1-73c');
    // O rascunho que a versão antiga gravava em "Todas as lojas": sem loja.
    const [rec] = await q(
      `insert into recebimento (tenant_id, fornecedor_id, data, nota_ref, status) values ($1, $2, '2026-12-06', '4040', 'aberto') returning id`,
      [t, forn],
    );
    await q(
      `insert into recebimento_item (tenant_id, recebimento_id, item_id, qtd_esperada, qtd_recebida, custo_unitario, validade)
       values ($1, $2, $3, 4, 4, 2, '2027-01-10')`,
      [t, rec.id, queijo],
    );
    expect((await recebimentos().findAll(t, a)).map((r: any) => r.id)).toContain(rec.id); // antes: a A não via
    expect((await recebimentos().findAll(t, b)).map((r: any) => r.id)).toContain(rec.id);
    expect((await recebimentos().findOne(t, rec.id, a)).id).toBe(rec.id);
    await recebimentos().confirmar(t, null as any, 'gerente', rec.id, a);
    expect((await q(`select unidade_id::text as loja, status from recebimento where id = $1`, [rec.id]))[0]).toEqual({ loja: a, status: 'conferido' });
    expect((await movimentos(queijo)).map((m) => [m.q, m.loja])).toEqual([[4, a]]); // antes: loja nula
    expect((await loteDe(queijo)).map((x) => [x.q, x.loja])).toEqual([[4, a]]);
    expect((await contasDe(t, rec.id)).map((c) => [c.valor, c.loja])).toEqual([[8, a]]);
    // Confirmada, é da A: na lista da A, fora da lista da B, e a B nem abre.
    expect((await recebimentos().findAll(t, a)).map((r: any) => r.id)).toContain(rec.id);
    expect((await recebimentos().findAll(t, b)).map((r: any) => r.id)).not.toContain(rec.id);
    expect(await recusa(recebimentos().findOne(t, rec.id, b))).toBeInstanceOf(NotFoundException);
  });

  it('EST-R1-73: empresa de uma loja só — o pedido e a nota em "Todas" entram NELA: documento, movimento e lote (antes o lote do pedido e a nota ficavam sem loja)', async () => {
    const t = await empresa('Loja R1-73d');
    const u = await loja(t, 'Única');
    const queijo = await insumo(t, 'Queijo R1-73d', 'un');
    const pedido: any = await compras().createLista(t, { nome: 'Pedido', itens: [{ itemId: queijo, quantidade: 10, custoUnitario: 3 }] } as any, null);
    await receberComValidade(t, pedido.id, null);
    const nota: any = await recebimentos().create(
      t,
      { notaRef: '7', itens: [{ itemId: queijo, qtdEsperada: 4, qtdRecebida: 4, custoUnitario: 2, validade: '2027-01-11' }] } as any,
      null,
    );
    expect(nota.unidadeId).toBe(u); // antes: nula
    await recebimentos().confirmar(t, null as any, 'gerente', nota.id, null);
    expect((await movimentos(queijo)).map((m) => [m.q, m.loja])).toEqual([[10, u], [4, u]]);
    expect((await loteDe(queijo)).map((x) => [x.q, x.loja])).toEqual([[10, u], [4, u]]); // antes: o do pedido, nulo
    expect((await q(`select unidade_id::text as loja from compra_lista where id = $1`, [pedido.id]))[0].loja).toBe(u);
  });

  // ── EST-R1-83 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  /** Só o relógio é falso (o pool do Postgres precisa dos temporizadores de verdade). */
  const SO_O_RELOGIO: any[] = [
    'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
    'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
  ];
  const diasDoPedido = async (listaId: string) =>
    (
      await q(
        `select m.data::text as movimento, (select min(l.entrada)::text from lote l where l.compra_item_id = ci.id) as lote
           from movimento_estoque m join compra_item ci on ci.id = m.ref_id and m.ref_tipo = 'compra_item'
          where ci.lista_id = $1`,
        [listaId],
      )
    )[0];

  it('EST-R1-83: em 06/12, receber o pedido previsto para 18/12 → movimento e lote em 06/12 (antes: 18/12, data futura no razão); a previsão fica', async () => {
    const t = await empresa('Data R1-83');
    const l = await loja(t, 'Loja'); // America/Sao_Paulo
    const queijo = await insumo(t, 'Queijo R1-83', 'un', l);
    const pedido: any = await compras().createLista(
      t,
      { nome: 'Previsto para 18/12', dataRecebimento: '2026-12-18', itens: [{ itemId: queijo, quantidade: 10, custoUnitario: 3 }] } as any,
      l,
    );
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: new Date('2026-12-06T15:00:00Z') }); // 12h de 06/12 em São Paulo
    try {
      await receberComValidade(t, pedido.id, l);
    } finally {
      jest.useRealTimers();
    }
    expect(await diasDoPedido(pedido.id)).toEqual({ movimento: '2026-12-06', lote: '2026-12-06' }); // antes: 18/12 nos dois
    expect((await q(`select data_recebimento::text as d from compra_lista where id = $1`, [pedido.id]))[0].d).toBe('2026-12-18');
    // A nota do Mister registrada com a data dela (05/12): essa é a data efetiva, informada por quem chama.
    const viaNota = await compras().registrarPedidoRecebido(
      t,
      { nome: 'Nota do Mister', fornecedorId: null, dataRecebimento: '2026-12-05', notaRef: '55', itens: [{ itemId: queijo, quantidade: 2, custoUnitario: 3 }] },
      l,
    );
    expect((await diasDoPedido(viaNota.id)).movimento).toBe('2026-12-05');
  });

  // Frente I da auditoria do Estoque R2 (o EST-R1-83 no caminho do Mister; reincidência do EST-R4-10/ERR-1001): a data informada
  // ia CRUA ao pedido criado e ao razão — o `hojeISO()` de São Paulo que o Mister mandava, o cupom lido com dia futuro, o dia que não
  // existe (500 do Postgres). Agora vale só o dia do calendário que não passou do dia DA LOJA; o resto cai no dia da loja.
  it('EST-R1-83 no Mister: às 23h30 de Manaus (00h30 de SP), a nota com o dia de SP, o dia futuro, o inválido e sem data entram em 07/12; a de 05/12 fica', async () => {
    const t = await empresa('Data Mister R2');
    const [{ id: l }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja Manaus', 'America/Manaus') returning id`, [t]);
    const queijo = await insumo(t, 'Queijo R2-I3', 'un', l);
    const nota = (dataRecebimento: string | null, ref: string) =>
      compras().registrarPedidoRecebido(t, { nome: `NF ${ref}`, fornecedorId: null, dataRecebimento, notaRef: ref, itens: [{ itemId: queijo, quantidade: 1, custoUnitario: 3 }] }, l);
    const diaDoPedido = async (id: string) => ({
      ...(await diasDoPedido(id)),
      pedido: (await q(`select data_recebimento::text as d from compra_lista where id = $1`, [id]))[0].d,
    });
    // 03:30Z de 08/12 = 00:30 de 08/12 em São Paulo e 23:30 de 07/12 em Manaus: o dia da loja é 07/12.
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: new Date('2026-12-08T03:30:00Z') });
    try {
      const doDiaDeSp = await nota('2026-12-08', '81'); // o `hojeISO()` que o Mister mandava
      expect(await diaDoPedido(doDiaDeSp.id)).toMatchObject({ movimento: '2026-12-07', pedido: '2026-12-07' }); // antes: 08/12 nos dois
      const futura = await nota('2026-12-09', '82'); // o cupom lido com o dia errado
      expect(await diaDoPedido(futura.id)).toMatchObject({ movimento: '2026-12-07', pedido: '2026-12-07' }); // antes: 09/12
      const invalida = await nota('2026-02-31', '83');
      expect(await diaDoPedido(invalida.id)).toMatchObject({ movimento: '2026-12-07', pedido: '2026-12-07' }); // antes: 500
      const semData = await nota(null, '84');
      expect(await diaDoPedido(semData.id)).toMatchObject({ movimento: '2026-12-07', pedido: '2026-12-07' }); // antes: pedido sem data
      const passada = await nota('2026-12-05', '85'); // a data da nota, que já passou: é a data efetiva
      expect(await diaDoPedido(passada.id)).toMatchObject({ movimento: '2026-12-05', pedido: '2026-12-05' });
    } finally {
      jest.useRealTimers();
    }
  });

  // ── EST-R1-85 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  it('EST-R1-85: 10 danificadas de 10 e 12 de 10 contam como divergência (antes: 0); a falta (7 de 10) segue à parte para pedir de novo', async () => {
    const t = await empresa('Divergência R1-85');
    const l = await loja(t, 'Loja');
    const tomate = await insumo(t, 'Tomate R1-85', 'un', l);
    async function pedidoRecebido(nome: string, recebida: number, divergencia?: string) {
      const p: any = await compras().createLista(t, { nome, itens: [{ itemId: tomate, quantidade: 10, custoUnitario: 1 }] } as any, l);
      const det: any = await compras().getLista(t, p.id, l);
      await compras().receber(t, p.id, null, { itens: [{ compraItemId: det.itens[0].id, qtdRecebida: recebida, ...(divergencia ? { divergencia } : {}) }] } as any, l);
      return p.id as string;
    }
    const danificadas = await pedidoRecebido('10 danificadas', 10, 'danificado');
    const excedente = await pedidoRecebido('12 de 10', 12);
    const faltou = await pedidoRecebido('7 de 10', 7);
    const certo = await pedidoRecebido('10 de 10', 10);
    const aberto: any = await compras().createLista(t, { nome: 'Ainda não chegou', itens: [{ itemId: tomate, quantidade: 10 }] } as any, l);
    const porId = new Map((await compras().listListas(t, l)).map((x: any) => [x.id, x]));
    const contagem = (id: string) => [porId.get(id)?.itensComDivergencia, porId.get(id)?.itensComFalta];
    expect(contagem(danificadas)).toEqual([1, 0]); // antes: [undefined, 0] — a tela contava 0
    expect(contagem(excedente)).toEqual([1, 0]);
    expect(contagem(faltou)).toEqual([1, 1]); // o controle do auditor: 7 de 10 → 1
    expect(contagem(certo)).toEqual([0, 0]);
    expect(contagem(aberto.id)).toEqual([0, 0]);
  });

  // ── Lateral (achado da frente B na janela do EST-R1-74): o produto excluído enquanto a entrada esperava a trava ─────────────────
  it('produto excluído com a nota e o pedido na fila da trava → os dois 409 PRODUTO_EXCLUIDO com o nome, nada lançado (antes: 8 kg entravam no excluído)', async () => {
    const t = await empresa('Excluído na fila');
    const l = await loja(t, 'Loja');
    const queijo = await insumo(t, 'Queijo excluído', 'kg', l);
    const nota: any = await recebimentos().create(t, { notaRef: '7474', itens: [{ itemId: queijo, qtdEsperada: 8, qtdRecebida: 8, custoUnitario: 30 }] } as any, l);
    const pedido: any = await compras().createLista(t, { nome: 'Pedido do queijo', itens: [{ itemId: queijo, quantidade: 8, custoUnitario: 30 }] } as any, l);
    const det: any = await compras().getLista(t, pedido.id, l);
    // A exclusão segura a trava do insumo (como a exclusão do cadastro sob a trava) e termina com as duas entradas na fila atrás dela.
    const { c, pid } = await conexaoComTransacao();
    let pNota!: Promise<unknown>;
    let pPedido!: Promise<unknown>;
    try {
      await c.query(`select id from item_estoque where id = $1 for update`, [queijo]);
      await c.query(`update item_estoque set deleted_at = now() where id = $1`, [queijo]);
      pNota = recebimentos().confirmar(t, null as any, 'gerente', nota.id, l);
      pNota.catch(() => undefined);
      expect(await esperarPresas(pid, 1)).toBe(true);
      pPedido = compras().receber(t, pedido.id, null, { itens: [{ compraItemId: det.itens[0].id, qtdRecebida: 8 }] } as any, l);
      pPedido.catch(() => undefined);
      expect(await esperarPresas(pid, 2)).toBe(true);
      await c.query('commit');
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
    for (const p of [pNota, pPedido]) {
      const e = await recusa(p);
      expect(e).toBeInstanceOf(ConflictException);
      expect(e.getResponse()).toMatchObject({ code: 'PRODUTO_EXCLUIDO', details: { itemIds: [queijo] } });
      expect(e.message).toContain('"Queijo excluído" foi excluído');
    }
    expect(await movimentos(queijo)).toEqual([]); // antes: duas entradas de 8 kg no produto excluído
    expect(await q(`select count(*)::int as n from lote where item_id = $1`, [queijo])).toEqual([{ n: 0 }]);
    expect((await q(`select status from recebimento where id = $1`, [nota.id]))[0].status).toBe('aberto');
    expect((await q(`select status from compra_lista where id = $1`, [pedido.id]))[0].status).toBe('aberta');
  });

  // ── EST-R1-86 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  it('EST-R1-86: o detalhe da nota distingue "não sei" (validade a confirmar) de "sem validade" — no rascunho, confirmada e depois de o lote receber a data', async () => {
    const t = await empresa('Validade R1-86');
    const l = await loja(t, 'Loja');
    const leite = await insumo(t, 'Leite R1-86', 'un', l);
    const sal = await insumo(t, 'Sal R1-86', 'un', l);
    await q(`update item_estoque set validade_obrigatoria = true where id = any($1::uuid[])`, [[leite, sal]]);
    const nota: any = await recebimentos().create(
      t,
      {
        notaRef: '86',
        itens: [
          { itemId: leite, qtdEsperada: 2, qtdRecebida: 2, custoUnitario: 5, validadePendente: true },
          { itemId: sal, qtdEsperada: 1, qtdRecebida: 1, custoUnitario: 3, validadeIndefinida: true },
        ],
      } as any,
      l,
    );
    // No banco as duas são distintas (o auditor conferiu); o detalhe devolvia só a data nula das duas.
    // A coluna `date` chega como Date (meia-noite local) na consulta crua: o dia pelos campos locais.
    const diaDe = (v: any) =>
      v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10);
    const linhas = async () => {
      const det: any = await recebimentos().findOne(t, nota.id, l);
      return Object.fromEntries(
        det.itens.map((i: any) => [i.itemNome, { validade: i.validade ? diaDe(i.validade) : null, pendente: i.validadePendente, indefinida: i.validadeIndefinida }]),
      );
    };
    expect(await linhas()).toEqual({
      'Leite R1-86': { validade: null, pendente: true, indefinida: false }, // antes: pendente e indefinida ausentes
      'Sal R1-86': { validade: null, pendente: false, indefinida: true },
    });
    await recebimentos().confirmar(t, null as any, 'gerente', nota.id, l);
    expect((await linhas())['Leite R1-86']).toEqual({ validade: null, pendente: true, indefinida: false });
    // Alguém informa a data no lote (aba Validades): a nota deixa de dizer "a confirmar" e mostra a data.
    await q(`update lote set validade = '2027-02-01' where recebimento_id = $1 and item_id = $2`, [nota.id, leite]);
    expect((await linhas())['Leite R1-86']).toEqual({ validade: '2027-02-01', pendente: false, indefinida: false });
    expect((await linhas())['Sal R1-86']).toEqual({ validade: null, pendente: false, indefinida: true });
  });

  // ── EST-R1-87 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  it('EST-R1-87: a nota 909 (sem fornecedor, 80 g a R$ 0,02/g) salva de novo com a mesma chave devolve a 1ª — um rascunho só (antes: dois)', async () => {
    const t = await empresa('Nota R1-87a');
    const l = await loja(t, 'Loja');
    const sal = await insumo(t, 'Sal R1-87a', 'grama', l);
    const corpo = { chave: 'nota-avulsa-87a-0001', notaRef: '909', itens: [{ itemId: sal, qtdEsperada: 80, qtdRecebida: 80, custoUnitario: 0.02, unidade: 'grama' }] };
    const primeira: any = await recebimentos().create(t, corpo as any, l);
    // A resposta se perdeu; a gaveta manda o mesmo formulário com a mesma chave.
    const segunda: any = await recebimentos().create(t, JSON.parse(JSON.stringify(corpo)), l);
    expect(segunda.id).toBe(primeira.id);
    const notas = await q(`select id, nota_ref from recebimento where tenant_id = $1 and deleted_at is null`, [t]);
    expect(notas).toEqual([{ id: primeira.id, nota_ref: '909' }]); // antes: dois rascunhos
    expect((await q(`select count(*)::int as n from recebimento_item where recebimento_id = $1`, [primeira.id]))[0].n).toBe(1);
    // Já confirmada, a mesma chave continua devolvendo a mesma nota (não nasce outra).
    await recebimentos().confirmar(t, null as any, 'gerente', primeira.id, l);
    expect((await recebimentos().create(t, JSON.parse(JSON.stringify(corpo)), l)).id).toBe(primeira.id);
    expect((await movimentos(sal)).map((m) => [m.q, m.custo])).toEqual([[80, 0.02]]);
    // A mesma chave com outro conteúdo (90 g): 409 com o que foi gravado.
    const e = await recusa(recebimentos().create(t, { ...corpo, itens: [{ ...corpo.itens[0], qtdRecebida: 90 }] } as any, l));
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'NOTA_JA_CRIADA', nota: { id: primeira.id, notaRef: '909', itens: 1 } });
    // "Nota avulsa" de novo (outra gaveta = outra chave): é outro documento, de propósito.
    const outra: any = await recebimentos().create(t, { ...corpo, chave: 'nota-avulsa-87a-0002' } as any, l);
    expect(outra.id).not.toBe(primeira.id);
    expect((await q(`select count(*)::int as n from recebimento where tenant_id = $1`, [t]))[0].n).toBe(2);
  });

  // EST-R1-87 na rodada 2 (PDF 5c7029a2): a conferência da validade vinha ANTES da consulta da chave. A nota 910 (3 kg de um item
  // de validade opcional) tinha o reenvio idêntico recusado (400) depois que o cadastro passou a exigir a validade; a gaveta
  // liberava a chave e o envio com "sem validade" criava o 2º rascunho. Agora a chave responde primeiro.
  it('EST-R1-87 (R2): a validade passou a obrigatória depois da 1ª — o reenvio idêntico devolve a nota 910; com "sem validade", 409; um rascunho só', async () => {
    const t = await empresa('Nota R1-87c');
    const l = await loja(t, 'Loja');
    const outra = await loja(t, 'Outra loja');
    const farinha = await insumo(t, 'Farinha R1-87c', 'kg', l);
    const corpo = { chave: 'nota-avulsa-87c-0001', notaRef: '910', itens: [{ itemId: farinha, qtdEsperada: 3, qtdRecebida: 3, custoUnitario: 5, unidade: 'kg' }] };
    const primeira: any = await recebimentos().create(t, corpo as any, l);
    // O cadastro passa a exigir a validade no recebimento (outra pessoa, em Estoque › Produtos).
    await q(`update item_estoque set validade_obrigatoria = true where id = $1`, [farinha]);
    // A resposta da 1ª se perdeu; a gaveta reenvia o MESMO formulário com a mesma chave → a mesma nota (antes: 400 da validade).
    const segunda: any = await recebimentos().create(t, JSON.parse(JSON.stringify(corpo)), l);
    expect(segunda.id).toBe(primeira.id);
    // Outro conteúdo com a mesma chave ("sem validade" marcado): 409 com o gravado, nunca o 2º rascunho.
    const e = await recusa(recebimentos().create(t, { ...corpo, itens: [{ ...corpo.itens[0], validadeIndefinida: true }] } as any, l));
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'NOTA_JA_CRIADA', nota: { id: primeira.id, notaRef: '910', itens: 1 } });
    // A mesma chave em outra loja: 409 sem mostrar a nota (a loja da operação vale antes da chave).
    const deOutra = await recusa(recebimentos().create(t, JSON.parse(JSON.stringify(corpo)), outra));
    expect(deOutra).toBeInstanceOf(ConflictException);
    expect(JSON.stringify(deOutra.getResponse())).not.toContain(primeira.id);
    expect(await q(`select id, nota_ref from recebimento where tenant_id = $1 and deleted_at is null`, [t])).toEqual([{ id: primeira.id, nota_ref: '910' }]);
    expect(await movimentos(farinha)).toEqual([]); // rascunho: nada entrou no estoque
    // Uma chave NOVA com o mesmo formulário segue a regra de agora: a validade obrigatória é exigida (400) e nada é gravado.
    expect(await recusa(recebimentos().create(t, { ...corpo, chave: 'nota-avulsa-87c-0002' } as any, l))).toBeInstanceOf(BadRequestException);
    expect((await q(`select count(*)::int as n from recebimento where tenant_id = $1`, [t]))[0].n).toBe(1);
  });

  // EST-R1-87 na rodada 3 (PDF c2a85054): a consulta da chave ficava FORA da transação. Duas tentativas da nota 915 passavam por ela
  // antes de a nota existir; a 1ª gravava 3 kg, o gestor passava a exigir a validade e a 2ª conferia o produto pela regra de agora
  // (400) — a gaveta liberava a chave e o envio com "sem validade" criava o 2º rascunho. Agora a criação é serializada pela chave e a
  // nota da chave é lida de novo dentro da transação, antes das conferências do rascunho novo.
  it('EST-R1-87 (R3): a 2ª tentativa consultou a chave antes de a 1ª gravar e a validade virou obrigatória antes de ela conferir → devolve a nota 915 (antes: 400 e o 2º rascunho)', async () => {
    const t = await empresa('Nota R1-87d');
    const l = await loja(t, 'Loja');
    const farinha = await insumo(t, 'Farinha R1-87d', 'kg', l);
    const corpo = () => ({ chave: 'nota-avulsa-87d-0001', notaRef: '915', itens: [{ itemId: farinha, qtdEsperada: 3, qtdRecebida: 3, custoUnitario: 5, unidade: 'kg' }] });
    // A 2ª tentativa: a consulta da chave de fora da transação roda (a nota ainda não existe) e a tentativa para logo depois dela.
    const segundaTentativa = recebimentos();
    const original = (segundaTentativa as any).notaDaChave.bind(segundaTentativa);
    let soltar!: () => void;
    const solta = new Promise<void>((r) => (soltar = r));
    let avisar!: () => void;
    const consultou = new Promise<void>((r) => (avisar = r));
    let vezes = 0;
    jest.spyOn(segundaTentativa as any, 'notaDaChave').mockImplementation(async (...args: any[]) => {
      const achada = await original(...args);
      if (vezes++ === 0) {
        expect(achada).toBeNull(); // a nota ainda não existia quando a 2ª consultou
        avisar();
        await solta;
      }
      return achada;
    });
    const p2 = segundaTentativa.create(t, corpo() as any, l);
    p2.catch(() => undefined);
    await consultou;
    // A 1ª grava inteira (a resposta dela é a que se perde na tela).
    const primeira: any = await recebimentos().create(t, corpo() as any, l);
    // O gestor passa a exigir a validade do produto antes de a 2ª conferir o rascunho.
    await q(`update item_estoque set validade_obrigatoria = true where id = $1`, [farinha]);
    soltar();
    const segunda: any = await p2; // antes: 400 "tem validade obrigatória"
    expect(segunda.id).toBe(primeira.id);
    // A gaveta não recebeu recusa: a chave continua a mesma, e o envio com "sem validade" é outra intenção → 409, nunca o 2º rascunho.
    const e = await recusa(recebimentos().create(t, { ...corpo(), itens: [{ ...corpo().itens[0], validadeIndefinida: true }] } as any, l));
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'NOTA_JA_CRIADA', nota: { id: primeira.id, notaRef: '915', itens: 1 } });
    expect(await q(`select id, nota_ref from recebimento where tenant_id = $1`, [t])).toEqual([{ id: primeira.id, nota_ref: '915' }]);
    expect((await q(`select count(*)::int as n from recebimento_item where tenant_id = $1`, [t]))[0].n).toBe(1);
    expect(await movimentos(farinha)).toEqual([]); // rascunho: nada entrou no estoque
  });

  it('EST-R1-87 (R3): a recusa das conferências diz que nada existe com a chave — a mesma chave com a validade informada cria a nota, uma só', async () => {
    const t = await empresa('Nota R1-87e');
    const l = await loja(t, 'Loja');
    const farinha = await insumo(t, 'Farinha R1-87e', 'kg', l);
    await q(`update item_estoque set validade_obrigatoria = true where id = $1`, [farinha]);
    const corpo = { chave: 'nota-avulsa-87e-0001', notaRef: '916', itens: [{ itemId: farinha, qtdEsperada: 3, qtdRecebida: 3, custoUnitario: 5, unidade: 'kg' }] };
    // Sem a validade exigida: 400, e nada fica gravado com esta chave (nem o cabeçalho).
    expect(await recusa(recebimentos().create(t, corpo as any, l))).toBeInstanceOf(BadRequestException);
    expect((await q(`select count(*)::int as n from recebimento where tenant_id = $1`, [t]))[0].n).toBe(0);
    // A pessoa marca "sem validade" e salva: a gaveta liberou a chave depois da recusa, mas a mesma chave também serviria.
    const nota: any = await recebimentos().create(t, { ...corpo, itens: [{ ...corpo.itens[0], validadeIndefinida: true }] } as any, l);
    expect((await recebimentos().create(t, { ...corpo, itens: [{ ...corpo.itens[0], validadeIndefinida: true }] } as any, l)).id).toBe(nota.id);
    expect((await q(`select count(*)::int as n from recebimento where tenant_id = $1`, [t]))[0].n).toBe(1);
  });

  it('EST-R1-87: duas gravações da mesma chave ao mesmo tempo → uma nota só; a de outra loja ou excluída → 409', async () => {
    const t = await empresa('Nota R1-87b');
    const a = await loja(t, 'Loja A');
    const b = await loja(t, 'Loja B');
    const sal = await insumo(t, 'Sal R1-87b', 'grama');
    const corpo = () => ({ chave: 'nota-avulsa-87b-0001', notaRef: '909', itens: [{ itemId: sal, qtdEsperada: 80, qtdRecebida: 80, custoUnitario: 0.02 }] });
    const [p1, p2] = await cruzar(sal, () => recebimentos().create(t, corpo() as any, a), () => recebimentos().create(t, corpo() as any, a));
    const [r1, r2]: any[] = await Promise.all([p1, p2]);
    expect(r2.id).toBe(r1.id);
    expect((await q(`select count(*)::int as n from recebimento where tenant_id = $1`, [t]))[0].n).toBe(1);
    expect((await q(`select count(*)::int as n from recebimento_item where tenant_id = $1`, [t]))[0].n).toBe(1);
    // A mesma chave na loja B: não devolve nem mostra a nota da A (409 sem o gravado).
    const e = await recusa(recebimentos().create(t, corpo() as any, b));
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'NOTA_JA_CRIADA' });
    expect(e.getResponse().nota).toBeUndefined();
    // Excluída: 409 dizendo que foi excluída (não ressuscita).
    await q(`update recebimento set deleted_at = now() where id = $1`, [r1.id]);
    const e2 = await recusa(recebimentos().create(t, corpo() as any, a));
    expect(e2).toBeInstanceOf(ConflictException);
    expect(e2.message).toMatch(/excluída/);
  });
});
