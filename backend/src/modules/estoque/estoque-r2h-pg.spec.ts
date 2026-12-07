import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { ConflictException } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ComprasService } from '../compras/compras.service';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { FichasService } from '../fichas/fichas.service';
import { ProducaoService } from '../producao/producao.service';
import { EstoqueService } from './estoque.service';
import { MovimentacoesService } from './movimentacoes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 2 de 07/12/2026 (IDs EST-R1-72..106) — FRENTE H, contra Postgres (TEST_PG_URL). Cada teste cria a
// sua empresa (o banco do CI é dividido entre as specs); todas saem no fim.
//  H1: o produto excluído no meio de um lançamento — a perda, o "Desfazer o recebimento inteiro" e a produção relêem o produto
//      DEPOIS da trava do insumo e recusam (409 PRODUTO_EXCLUIDO, com o nome), nada gravado. Antes: a perda de 2 kg, o estorno de
//      −8 kg e a entrada de 3 kg iam para um cadastro que não aparece mais em lista nenhuma.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('estoque-r2h-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

descrever('estoque, auditoria R2 de 07/12, frente H: o produto excluído no meio, a categoria e o esperado da contagem (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const eventos = { emit: jest.fn() };
  const auditoriaFalsa = { registrar: jest.fn().mockResolvedValue(undefined) };
  const ator = { colaboradorId: undefined, categoria: 'gerente' } as any;
  const q = (s: string, p: any[] = []) =>
    repetirNoImpasse(async () => (await pool.query(s, p)).rows, {
      aoRepetir: (n, e: any) => console.warn(`estoque-r2h: impasse no banco (tentativa ${n}): ${e?.detail ?? e?.message}`),
    });
  const estoque = () => new (EstoqueService as any)(db, auditoriaFalsa, eventos) as EstoqueService;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  async function empresa(nome = 'Estoque R2-H') {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `${nome} ${t.slice(0, 6)}`]);
    empresas.push(t);
    const loja = (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja 1', 'America/Sao_Paulo') returning id`, [t]))[0].id as string;
    return { t, loja };
  }
  const insumo = async (t: string, nome: string, unidade = 'kg', unidadeId: string | null = null) =>
    (await q(`insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida) values ($1, $2, $3, $4) returning id`, [t, unidadeId, nome, unidade]))[0].id as string;
  /** Um lançamento direto no razão (o que veio antes do caso). */
  const mov = async (t: string, loja: string, item: string, tipo: 'entrada' | 'saida', qtd: number) =>
    q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, $4, $5, 'teste', current_date)`, [
      t,
      loja,
      item,
      tipo,
      qtd,
    ]);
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
   * Segura a linha do produto; começa a 1ª operação e espera ela ficar presa; começa a 2ª e espera as duas; solta. A ordem da fila é
   * a ordem de chegada — o cruzamento sem depender do relógio (o padrão do EST-R1-74).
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

  // ── H1: a perda ───────────────────────────────────────────────────────────────────────────────────────────────────────────
  it('H1 · perda: a exclusão do "Arroz" na frente e a perda de 2 kg logo atrás → 409 PRODUTO_EXCLUIDO com o nome, nada gravado (antes: a perda e a saída de 2 kg no produto excluído)', async () => {
    const { t, loja } = await empresa('H1 perda');
    const s = estoque();
    const perdas = new DesperdicioService(db, eventos as any);
    const arroz = await insumo(t, 'Arroz H1', 'kg', loja);
    const [exclusao, perda] = await cruzar(
      arroz,
      () => s.removerItem(t, arroz, loja, ator),
      () => perdas.create(t, { itemId: arroz, quantidade: 2, descricao: 'Caiu no chão', motivo: 'quebra', chave: `perda-${randomUUID()}` } as any, loja),
    );
    await expect(exclusao).resolves.toEqual({ ok: true });
    const e = await recusa(perda);
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'PRODUTO_EXCLUIDO', details: { itemIds: [arroz] } });
    expect(e.message).toMatch(/^"Arroz H1" foi excluído enquanto você ia registrar esta perda: nada foi lançado no estoque\./);
    expect(await excluido(arroz)).toBe(true);
    expect(await saldo(arroz)).toBe(0); // antes: −2 kg num produto que não aparece em lista nenhuma
    expect((await q(`select count(*)::int as n from desperdicio where tenant_id = $1`, [t]))[0].n).toBe(0);
  });

  it('H1 · perda (V149): a MESMA perda reenviada depois da exclusão devolve a primeira, sem baixar de novo; a perda nova recusa', async () => {
    const { t, loja } = await empresa('H1 perda repetida');
    const s = estoque();
    const perdas = new DesperdicioService(db, eventos as any);
    const feijao = await insumo(t, 'Feijão H1', 'kg', loja);
    await mov(t, loja, feijao, 'entrada', 2);
    const corpo = { itemId: feijao, quantidade: 2, descricao: 'Mofou', motivo: 'validade', chave: `perda-${randomUUID()}` } as any;
    const primeira: any = await perdas.create(t, corpo, loja);
    expect(await saldo(feijao)).toBe(0);
    await expect(s.removerItem(t, feijao, loja, ator)).resolves.toEqual({ ok: true });
    // A resposta da 1ª se perdeu e o "Registrar" foi de novo: a mesma perda (antes: 404 "Item de estoque não encontrado").
    const reenvio: any = await perdas.create(t, corpo, loja);
    expect(reenvio.id).toBe(primeira.id);
    expect(await saldo(feijao)).toBe(0);
    expect((await q(`select count(*)::int as n from desperdicio where tenant_id = $1`, [t]))[0].n).toBe(1);
    // Outra perda (outra chave) num produto já excluído: recusada antes de tudo.
    await expect(perdas.create(t, { ...corpo, chave: `perda-${randomUUID()}` }, loja)).rejects.toMatchObject({ status: 404 });
    expect(await saldo(feijao)).toBe(0);
  });

  // ── H1: desfazer o recebimento inteiro ────────────────────────────────────────────────────────────────────────────────────
  it('H1 · desfazer o pedido recebido: 8 kg recebidos, saíram, o produto foi excluído → a prévia e o desfazer recusam com 409 e o nome (antes: estorno de −8 kg no excluído)', async () => {
    const { t, loja } = await empresa('H1 desfazer');
    const funcao = (await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Gerente', 'gerente') returning id`, [t]))[0].id;
    const gerente = (
      await q(`insert into colaborador (tenant_id, nome, funcao_id, senha_hash) values ($1, 'Ana gerente', $2, $3) returning id`, [
        t,
        funcao,
        await bcrypt.hash('senha-gerente', 4),
      ])
    )[0].id as string;
    const s = estoque();
    const mv = new MovimentacoesService(db, new AuditoriaService(db), eventos as any);
    const compras = new ComprasService(db, eventos as any, new AuditoriaService(db));
    const forn = (await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Atacado H1') returning id`, [t]))[0].id as string;
    const arroz = await insumo(t, 'Arroz H1 pedido', 'kg', loja);
    const lista = (await q(`insert into compra_lista (tenant_id, unidade_id, nome, fornecedor_id) values ($1, $2, 'Compras H1', $3) returning id`, [t, loja, forn]))[0]
      .id as string;
    const linha = (await q(`insert into compra_item (tenant_id, lista_id, item_id, quantidade, custo_unitario) values ($1, $2, $3, 8, 5) returning id`, [t, lista, arroz]))[0]
      .id as string;
    await compras.receber(t, lista, gerente, { itens: [{ compraItemId: linha, qtdRecebida: 8 }] } as any, loja);
    expect(await saldo(arroz)).toBe(8);
    await mov(t, loja, arroz, 'saida', 8); // usado na cozinha
    await expect(s.removerItem(t, arroz, loja, ator)).resolves.toEqual({ ok: true });

    const doc = { tipo: 'pedido' as const, id: lista };
    const quem = { colaboradorId: gerente, categoria: 'gerente', permissoes: { ver_financeiro: true } };
    const previa = await recusa(mv.desfazerRecebimento(t, doc, { motivo: 'embalagem errada', previa: true }, loja, quem as any));
    expect(previa.getResponse()).toMatchObject({ code: 'PRODUTO_EXCLUIDO', details: { itemIds: [arroz] } });
    const e = await recusa(
      mv.desfazerRecebimento(t, doc, { motivo: 'embalagem errada', senha: 'senha-gerente', chave: `chave-${randomUUID()}` }, loja, quem as any),
    );
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'PRODUTO_EXCLUIDO' });
    expect(e.message).toMatch(/^"Arroz H1 pedido" foi excluído enquanto você ia desfazer este recebimento: nada foi lançado no estoque\./);
    expect(await saldo(arroz)).toBe(0); // antes: −8 kg no produto excluído
    expect((await q(`select count(*)::int as n from movimento_estoque where tenant_id = $1 and ref_tipo = 'correcao_estorno'`, [t]))[0].n).toBe(0);
    expect((await q(`select status from compra_lista where id = $1`, [lista]))[0].status).toBe('recebida'); // antes: reaberto com o produto excluído
  });

  // ── H1: a produção ────────────────────────────────────────────────────────────────────────────────────────────────────────
  it('H1 · produção: a exclusão do "Pesto pronto" na frente e a produção de 3 kg logo atrás → 409 com o nome, nenhum insumo baixado (antes: entrada de 3 kg no excluído)', async () => {
    const { t, loja } = await empresa('H1 produção');
    const s = estoque();
    const fichas = new FichasService(db, auditoriaFalsa as any);
    const producao = new ProducaoService(db, auditoriaFalsa as any, eventos as any);
    const manjericao = await insumo(t, 'Manjericão H1', 'kg', loja);
    const pestoPronto = await insumo(t, 'Pesto pronto H1', 'kg', loja);
    const ficha = ((await fichas.create(t, {
      nome: 'Pesto H1',
      rendimento: 1,
      rendimentoUnidade: 'kg',
      ingredientes: [{ insumoNome: 'Manjericão H1', itemId: manjericao, quantidade: 1, unidade: 'kg', fatorCorrecao: 1, custoUnitario: 4 } as any],
    } as any)) as any).id as string;
    const [exclusao, producaoFeita] = await cruzar(
      pestoPronto,
      () => s.removerItem(t, pestoPronto, loja, ator),
      () => producao.produzir(t, null as any, 'gerente', { fichaId: ficha, quantidade: 3, itemSaidaId: pestoPronto } as any, undefined, loja),
    );
    await expect(exclusao).resolves.toEqual({ ok: true });
    const e = await recusa(producaoFeita);
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'PRODUTO_EXCLUIDO', details: { itemIds: [pestoPronto] } });
    expect(e.message).toMatch(/^"Pesto pronto H1" foi excluído enquanto você ia dar entrada desta produção: nada foi lançado no estoque\./);
    expect(await saldo(pestoPronto)).toBe(0); // antes: +3 kg no produto excluído
    expect(await saldo(manjericao)).toBe(0); // e o manjericão baixado
    // Sem produto de saída, a produção segue (só baixa os insumos).
    await producao.produzir(t, null as any, 'gerente', { fichaId: ficha, quantidade: 1 } as any, undefined, loja);
    expect(await saldo(manjericao)).toBe(-1);
  });
});
