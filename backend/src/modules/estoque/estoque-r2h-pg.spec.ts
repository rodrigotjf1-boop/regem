import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { ConflictException } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { hojeISO } from '../../common/data';
import { lerContagem } from '../mister/mister-analises.leitura';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ComprasService } from '../compras/compras.service';
import { ContagemService } from '../contagem/contagem.service';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { FichasService } from '../fichas/fichas.service';
import { ProducaoService } from '../producao/producao.service';
import { EstoqueService } from './estoque.service';
import { MovimentacoesService } from './movimentacoes.service';
import { ProdutosPlanilhaService } from './produtos-planilha.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 2 de 07/12/2026 (IDs EST-R1-72..106) — FRENTE H, contra Postgres (TEST_PG_URL). Cada teste cria a
// sua empresa (o banco do CI é dividido entre as specs); todas saem no fim.
//  H1: o produto excluído no meio de um lançamento — a perda, o "Desfazer o recebimento inteiro" e a produção relêem o produto
//      DEPOIS da trava do insumo e recusam (409 PRODUTO_EXCLUIDO, com o nome), nada gravado. Antes: a perda de 2 kg, o estorno de
//      −8 kg e a entrada de 3 kg iam para um cadastro que não aparece mais em lista nenhuma.
//  H2: a categoria do produto — criar, editar e a planilha só aceitam a categoria ATIVA da própria empresa, lida `for share` (a
//      exclusão no meio espera); a lista junta a categoria, o fornecedor e o setor pela empresa (V130).
//  H5: o documento da contagem na gaveta das movimentações mostra o esperado do instante da leitura (`saldo_esperado`).
//  H3: as análises do Mister (`lerContagem`) leem a diferença da contagem pela mesma base.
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
  async function cruzar(
    itemId: string,
    primeira: () => Promise<unknown>,
    segunda: () => Promise<unknown>,
    tabela: 'item_estoque' | 'categoria_item' = 'item_estoque',
  ) {
    const { c, pid } = await conexaoComTransacao();
    let p1!: Promise<unknown>;
    let p2!: Promise<unknown>;
    try {
      await c.query(`select id from ${tabela} where id = $1 for update`, [itemId]);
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

  // ── H2: a categoria do produto ────────────────────────────────────────────────────────────────────────────────────────────
  const categoria = async (t: string, nome: string) =>
    (await q(`insert into categoria_item (tenant_id, nome) values ($1, $2) returning id`, [t, nome]))[0].id as string;
  const categoriaDo = async (itemId: string) => (await q(`select categoria_item_id as c from item_estoque where id = $1`, [itemId]))[0].c as string | null;
  const produtosDa = async (t: string) => (await q(`select count(*)::int as n from item_estoque where tenant_id = $1`, [t]))[0].n as number;

  it('H2 · criar e editar: a categoria EXCLUÍDA → 409 CATEGORIA_EXCLUIDA e a de OUTRA empresa → 400 CATEGORIA_INVALIDA, nada salvo (antes: gravava as duas)', async () => {
    const { t } = await empresa('H2 criar');
    const { t: outra } = await empresa('H2 outra');
    const s = estoque();
    const graos = await categoria(t, 'Grãos H2');
    const segredo = await categoria(outra, 'Segredo da outra H2');
    await s.removerCategoria(t, graos);

    const excl = await recusa(s.createItem(t, { nome: 'Arroz H2', unidadeMedida: 'kg', categoriaItemId: graos } as any, null, ator));
    expect(excl).toBeInstanceOf(ConflictException);
    expect(excl.getResponse()).toMatchObject({ code: 'CATEGORIA_EXCLUIDA' });
    expect(excl.message).toBe('A categoria "Grãos H2" foi excluída: nada foi salvo. Escolha outra categoria (ou nenhuma).');
    const alheia = await recusa(s.createItem(t, { nome: 'Arroz H2', unidadeMedida: 'kg', categoriaItemId: segredo } as any, null, ator));
    expect(alheia.getResponse()).toMatchObject({ statusCode: 400, code: 'CATEGORIA_INVALIDA' });
    expect(await produtosDa(t)).toBe(0); // antes: 2 produtos, um numa categoria excluída e outro na categoria da outra empresa

    // Editar: trocar para a excluída ou para a da outra empresa recusa e não muda nada.
    const cereais = await categoria(t, 'Cereais H2');
    const arroz: any = await s.createItem(t, { nome: 'Arroz H2', unidadeMedida: 'kg', categoriaItemId: cereais } as any, null, ator);
    expect((await recusa(s.updateItem(t, arroz.id, { categoriaItemId: graos } as any, null, ator))).getResponse()).toMatchObject({ code: 'CATEGORIA_EXCLUIDA' });
    expect((await recusa(s.updateItem(t, arroz.id, { nome: 'Arroz agulhinha H2', categoriaItemId: segredo } as any, null, ator))).getResponse()).toMatchObject({
      code: 'CATEGORIA_INVALIDA',
    });
    expect(await categoriaDo(arroz.id)).toBe(cereais);
    expect((await q(`select nome from item_estoque where id = $1`, [arroz.id]))[0].nome).toBe('Arroz H2');

    // O produto ANTIGO numa categoria já excluída segue editável: o mesmo id reenviado pela gaveta não liga nada de novo.
    const feijao = await insumo(t, 'Feijão H2');
    await q(`update item_estoque set categoria_item_id = $2 where id = $1`, [feijao, graos]);
    await expect(s.updateItem(t, feijao, { nome: 'Feijão carioca H2', categoriaItemId: graos } as any, null, ator)).resolves.toMatchObject({ nome: 'Feijão carioca H2' });
    // E sai dela para uma ativa, ou para nenhuma.
    await s.updateItem(t, feijao, { categoriaItemId: cereais } as any, null, ator);
    expect(await categoriaDo(feijao)).toBe(cereais);
    await s.updateItem(t, feijao, { categoriaItemId: '' } as any, null, ator);
    expect(await categoriaDo(feijao)).toBeNull();
  });

  it('H2 · cruzamento: a exclusão de "Grãos" na frente e o produto criado nela logo atrás → 409, nenhum produto numa categoria excluída (antes: criado em "Grãos" já excluída)', async () => {
    const { t } = await empresa('H2 cruzado');
    const s = estoque();
    const graos = await categoria(t, 'Grãos H2x');
    const [exclusao, criacao] = await cruzar(
      graos,
      () => s.removerCategoria(t, graos),
      () => s.createItem(t, { nome: 'Arroz H2x', unidadeMedida: 'kg', categoriaItemId: graos } as any, null, ator),
      'categoria_item',
    );
    await expect(exclusao).resolves.toEqual({ ok: true });
    expect((await recusa(criacao)).getResponse()).toMatchObject({ code: 'CATEGORIA_EXCLUIDA' });
    expect(await produtosDa(t)).toBe(0);
    // A ordem contrária: o produto ligado primeiro, a exclusão espera e conta (o 409 da frente B).
    const cereais = await categoria(t, 'Cereais H2x');
    const [criado, exclusao2] = await cruzar(
      cereais,
      () => s.createItem(t, { nome: 'Milho H2x', unidadeMedida: 'kg', categoriaItemId: cereais } as any, null, ator),
      () => s.removerCategoria(t, cereais),
      'categoria_item',
    );
    await expect(criado).resolves.toMatchObject({ nome: 'Milho H2x' });
    expect((await recusa(exclusao2)).getResponse()).toMatchObject({ code: 'CATEGORIA_EM_USO', details: { produtos: 1 } });
  });

  it('H2 · a lista de produtos não mostra o nome da categoria, do fornecedor nem do setor de OUTRA empresa (V130; antes: "Segredo da outra")', async () => {
    const { t } = await empresa('H2 lista');
    const { t: outra, loja: lojaOutra } = await empresa('H2 lista outra');
    const s = estoque();
    const segredo = await categoria(outra, 'Segredo da outra H2');
    const fornAlheio = (await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Fornecedor da outra H2') returning id`, [outra]))[0].id as string;
    const setorAlheio = (await q(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Setor da outra H2') returning id`, [outra, lojaOutra]))[0]
      .id as string;
    const minha = await categoria(t, 'Minha H2');
    const arroz = await insumo(t, 'Arroz H2 lista');
    const feijao = await insumo(t, 'Feijão H2 lista');
    // O vínculo antigo com o cadastro de outra empresa (a gravação não conferia antes do H2).
    await q(`update item_estoque set categoria_item_id = $2, fornecedor_id = $3, setor_id = $4 where id = $1`, [arroz, segredo, fornAlheio, setorAlheio]);
    await q(`update item_estoque set categoria_item_id = $2 where id = $1`, [feijao, minha]);
    const lista: any[] = await s.listItens(t, true, null);
    const de = (id: string) => lista.find((r) => r.id === id);
    expect(de(arroz)).toMatchObject({ categoriaNome: null, fornecedorNome: null, setorNome: null });
    expect(de(feijao)).toMatchObject({ categoriaNome: 'Minha H2' });
    expect(JSON.stringify(lista)).not.toMatch(/da outra H2/);
  });

  it('H2 · planilha: a exclusão de "Grãos" na frente e a importação de 2 produtos em "Grãos" logo atrás → os 2 entram numa "Grãos" ATIVA nova (antes: na excluída)', async () => {
    const { t } = await empresa('H2 planilha');
    const s = estoque();
    const planilha = new ProdutosPlanilhaService(db, s, auditoriaFalsa as any);
    const graos = await categoria(t, 'Grãos');
    const [exclusao, importacao] = await cruzar(
      graos,
      () => s.removerCategoria(t, graos),
      () =>
        planilha.importar(
          t,
          { itens: [{ nome: 'Arroz H2p', unidadeMedida: 'kg', categoria: 'Grãos' }, { nome: 'Feijão H2p', unidadeMedida: 'kg', categoria: 'grãos' }] },
          null,
          ator,
        ),
      'categoria_item',
    );
    await expect(exclusao).resolves.toEqual({ ok: true });
    await expect(importacao).resolves.toMatchObject({ criados: 2, categoriasCriadas: ['Grãos'] });
    const ligados = await q(
      `select i.nome, c.id::text as cat, c.deleted_at is null as ativa from item_estoque i join categoria_item c on c.id = i.categoria_item_id
        where i.tenant_id = $1 order by i.nome`,
      [t],
    );
    expect(ligados.map((x: any) => x.ativa)).toEqual([true, true]); // antes: [false, false] — os dois na "Grãos" excluída
    expect(ligados.every((x: any) => x.cat !== graos)).toBe(true);
  });

  // ── H5: o esperado da linha da contagem na gaveta do documento ────────────────────────────────────────────────────────────
  it('H5 · o documento da contagem: 10 kg abertos, saída de 2 kg antes da leitura, 8 contados → "esperado 8, contado 8" (antes: esperado 10, a base da abertura)', async () => {
    const { t, loja } = await empresa('H5 esperado');
    const quem = (await q(`insert into colaborador (tenant_id, nome) values ($1, 'Bia H5') returning id`, [t]))[0].id as string;
    const arroz = await insumo(t, 'Arroz H5');
    const feijao = await insumo(t, 'Feijão H5');
    for (const [item, qtd] of [[arroz, 10], [feijao, 5]] as [string, number][])
      await q(
        `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, created_at) values ($1, $2, $3, 'entrada', $4, 'teste', now() - interval '2 hours')`,
        [t, loja, item, qtd],
      );
    const contagem = new (ContagemService as any)(db, eventos, auditoriaFalsa) as ContagemService;
    const mv = new MovimentacoesService(db, new AuditoriaService(db), eventos as any);
    const minutosAtras = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
    const lista: any = await contagem.createLista(t, { nome: 'Grãos H5', recorrencia: 'avulsa', itemIds: [arroz, feijao] } as any, loja);
    const exec: any = await contagem.iniciarExecucao(t, lista.id, quem, loja);
    await q(`update contagem_execucao set created_at = $2::timestamptz where id = $1`, [exec.id, minutosAtras(10)]);
    await q(
      `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, created_at) values ($1, $2, $3, 'saida', 2, 'venda H5', $4::timestamptz)`,
      [t, loja, arroz, minutosAtras(5)],
    );
    const r: any = await contagem.salvarContagem(t, exec.id, quem, {
      aplicarAjuste: true,
      margemRelogioMs: 2000,
      itens: [
        { itemId: arroz, contado: 8, contadoEm: minutosAtras(1) },
        { itemId: feijao, contado: 4, contadoEm: minutosAtras(1) },
      ],
    } as any);
    expect(r).toMatchObject({ ajustados: 1, concluida: true }); // só o feijão (5 → 4); o arroz bateu com os 8 do instante da leitura
    const doc: any = await mv.lancamentosDoDocumento(t, { tipo: 'contagem', id: exec.id }, null, true);
    const de = (d: any, item: string) => d.itens.find((i: any) => i.produto?.id === item);
    expect(de(doc, arroz)).toMatchObject({ esperado: 8, contado: 8 }); // antes: esperado 10 — "faltaram 2 kg" num item que bateu
    expect(de(doc, feijao)).toMatchObject({ esperado: 5, contado: 4 });
    // A linha gravada antes da coluna (sem o saldo esperado) segue a régua de antes: o saldo da abertura.
    await q(`update contagem_item set saldo_esperado = null where execucao_id = $1 and item_id = $2`, [exec.id, arroz]);
    expect(de(await mv.lancamentosDoDocumento(t, { tipo: 'contagem', id: exec.id }, null, true), arroz)).toMatchObject({ esperado: 10 });
  });

  // ── H3: as perdas do Mister pela base do fechamento ───────────────────────────────────────────────────────────────────────
  it('H3 · a contagem nas análises do Mister (`lerContagem`): a leitura que bateu com o saldo do instante não vira falta (antes: "Arroz −2 kg")', async () => {
    const { t, loja } = await empresa('H3 perdas');
    const hoje = hojeISO();
    const arroz = await insumo(t, 'Arroz H3', 'kg', loja);
    const feijao = await insumo(t, 'Feijão H3', 'kg', loja);
    const sal = await insumo(t, 'Sal H3', 'kg', loja);
    const lista = (await q(`insert into contagem_lista (tenant_id, unidade_id, nome) values ($1, $2, 'Grãos H3') returning id`, [t, loja]))[0].id as string;
    const exec = (await q(`insert into contagem_execucao (tenant_id, lista_id, data, status) values ($1, $2, $3::date, 'concluida') returning id`, [t, lista, hoje]))[0]
      .id as string;
    // Sem ajuste lançado (a leitura registrada sem "Ajustar o estoque", ou a que bateu). Arroz: abertura 10, esperado 8, contados 8.
    // Feijão: esperado 5, contados 4. Sal: a linha antiga, sem o esperado — abertura 3, contados 2 (a régua de antes).
    await q(
      `insert into contagem_item (tenant_id, execucao_id, item_id, saldo_sistema, saldo_esperado, contado, contado_em)
       values ($1, $2, $3, 10, 8, 8, now()), ($1, $2, $4, 5, 5, 4, now()), ($1, $2, $5, 3, null, 2, now())`,
      [t, exec, arroz, feijao, sal],
    );
    const r = await lerContagem(db, { tenantId: t, atual: loja, de: hoje, ate: hoje });
    expect(r.itensContados).toBe(3);
    expect(r.linhas.map((l) => [l.item, l.diferenca]).sort()).toEqual([
      ['Feijão H3', -1],
      ['Sal H3', -1],
    ]); // antes: também ['Arroz H3', -2]
  });

  // ── Lateral da integração: o FORNECEDOR de outra empresa (V130) ───────────────────────────────────────────────────────────────
  it('Fornecedor (V130) · criar e editar recusam o fornecedor de OUTRA empresa (400 FORNECEDOR_INVALIDO, nada salvo); o já ligado segue editável', async () => {
    const { t } = await empresa('Forn V130');
    const { t: outra } = await empresa('Forn V130 outra');
    const s = estoque();
    const meu = (await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Meu fornecedor V130') returning id`, [t]))[0].id as string;
    const alheio = (await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Fornecedor da outra V130') returning id`, [outra]))[0].id as string;
    const ligados = async (item: string) =>
      (await q(`select fornecedor_id::text as f from item_fornecedor where item_id = $1 order by 1`, [item])).map((x: any) => x.f as string).sort();

    // Criar: a lista com o da outra empresa recusa inteira; o campo legado também.
    const e1 = await recusa(s.createItem(t, { nome: 'Arroz V130', unidadeMedida: 'kg', fornecedorIds: [meu, alheio] } as any, null, ator));
    expect(e1.getResponse()).toMatchObject({ statusCode: 400, code: 'FORNECEDOR_INVALIDO' }); // antes: criado, ligado ao fornecedor da outra
    const e2 = await recusa(s.createItem(t, { nome: 'Arroz V130', unidadeMedida: 'kg', fornecedorId: alheio } as any, null, ator));
    expect(e2.getResponse()).toMatchObject({ code: 'FORNECEDOR_INVALIDO' });
    expect(await q(`select 1 from item_estoque where tenant_id = $1 and nome = 'Arroz V130'`, [t])).toHaveLength(0);

    // Editar: pôr o da outra empresa recusa e não muda nada; o próprio passa.
    const feijao: any = await s.createItem(t, { nome: 'Feijão V130', unidadeMedida: 'kg', fornecedorIds: [meu] } as any, null, ator);
    const e3 = await recusa(s.updateItem(t, feijao.id, { nome: 'Feijão carioca V130', fornecedorIds: [meu, alheio] } as any, null, ator));
    expect(e3.getResponse()).toMatchObject({ code: 'FORNECEDOR_INVALIDO' });
    expect(await ligados(feijao.id)).toEqual([meu]);
    expect((await q(`select nome from item_estoque where id = $1`, [feijao.id]))[0].nome).toBe('Feijão V130');

    // O vínculo ANTIGO (gravado antes desta conferência) não trava a edição: o mesmo id reenviado pela gaveta não liga nada de novo.
    const sal = await insumo(t, 'Sal V130');
    await q(`update item_estoque set fornecedor_id = $2 where id = $1`, [sal, alheio]);
    await q(`insert into item_fornecedor (tenant_id, item_id, fornecedor_id) values ($1, $2, $3)`, [t, sal, alheio]);
    await expect(s.updateItem(t, sal, { nome: 'Sal grosso V130', fornecedorIds: [alheio] } as any, null, ator)).resolves.toMatchObject({ nome: 'Sal grosso V130' });
    await s.updateItem(t, sal, { fornecedorIds: [meu] } as any, null, ator);
    expect(await ligados(sal)).toEqual([meu]);
  });

  it('Fornecedor (V130) · a Inteligência do estoque e o documento da gaveta Movimentações não mostram o nome do fornecedor de OUTRA empresa', async () => {
    const { t, loja } = await empresa('Forn V130 telas');
    const { t: outra } = await empresa('Forn V130 telas outra');
    const s = estoque();
    const alheio = (await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Segredo da outra V130') returning id`, [outra]))[0].id as string;
    const arroz = await insumo(t, 'Arroz V130 telas');
    await mov(t, loja, arroz, 'entrada', 5);
    // O vínculo gravado antes da conferência (a chave estrangeira aceitava o id de qualquer empresa).
    await q(`update item_estoque set fornecedor_id = $2 where id = $1`, [arroz, alheio]);
    const hoje = hojeISO();
    const intel: any = await s.inteligencia(t, hoje, hoje, true, null);
    expect(JSON.stringify(intel)).not.toMatch(/Segredo da outra V130/); // antes: "fornecedorNome": "Segredo da outra V130"

    const mv = new MovimentacoesService(db, new AuditoriaService(db), eventos as any);
    const lista = (await q(`insert into compra_lista (tenant_id, unidade_id, nome, fornecedor_id) values ($1, $2, 'Pedido V130', $3) returning id`, [t, loja, alheio]))[0]
      .id as string;
    const pedido: any = await mv.lancamentosDoDocumento(t, { tipo: 'pedido', id: lista }, null, true);
    expect(pedido.documento).toMatchObject({ nome: 'Pedido V130', fornecedor: null }); // antes: "Segredo da outra V130"
    const nota = (await q(`insert into recebimento (tenant_id, unidade_id, data, status, fornecedor_id) values ($1, $2, $3, 'rascunho', $4) returning id`, [t, loja, hoje, alheio]))[0]
      .id as string;
    const doc: any = await mv.lancamentosDoDocumento(t, { tipo: 'nota', id: nota }, null, true);
    expect(doc.documento).toMatchObject({ fornecedor: null }); // antes: "Segredo da outra V130"
  });
});
