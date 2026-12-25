import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CashbackService } from '../cashback/cashback.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { CardapioService } from './cardapio.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PRECIFICAÇÃO DO PEDIDO DO CARDÁPIO — DES-R1-08 (auditoria de DESEMPENHO, rodada 1, 05/12/2026), contra o Postgres.
//
// O pedido do cardápio (e a mesa pelo QR) relia, POR LINHA, as cinco relações da precificação — a variação, as etapas do
// produto, as opções das etapas, a regra de cada etapa e a opção de origem (esgotada?). 24 linhas = 120 consultas; agora 5 em
// lote (empresa, ids do pedido), com as conferências reaplicadas linha a linha.
// · contagem: as consultas do `precificarItensDoPedido`, pelo `logger` do drizzle (o antigo dá 120 e reprova);
// · equivalência: preço, descrição, quantidade, observação e escolhas iguais, e as MESMAS recusas na MESMA linha (variação de
//   outro produto, apagada, de outra empresa, fora do formato; opção de outro produto; adicional esgotado; etapa obrigatória;
//   máximo; repetição só onde a etapa deixa) — passa no código antigo e no novo.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('precificacao-em-lote-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

descrever('a precificação do pedido lê as relações de todas as linhas de uma vez (DES-R1-08, Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  // As consultas: o `logger` do drizzle registra cada uma (inclusive o `execute`).
  let contandoConsultas = false;
  let consultas = 0;
  const db = drizzle(pool, { schema, logger: { logQuery: () => { if (contandoConsultas) consultas += 1; } } }) as any;

  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const cardapio = new CardapioService(db, vendas, {} as any, {} as any, new FidelidadeService(db), new CashbackService(db), eventos, {} as any, auditoria);
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0];
  const empresas: string[] = [];
  const edgeOriginal = process.env.EDGE_MODE;

  beforeAll(() => {
    delete process.env.EDGE_MODE; // como a NUVEM (o jest do CI roda sem EDGE_MODE — V44)
  });
  afterAll(async () => {
    if (edgeOriginal !== undefined) process.env.EDGE_MODE = edgeOriginal;
    if (empresas.length) {
      for (const t of ['cardapio_config', 'complemento_opcao', 'complemento_grupo', 'complemento', 'opcao', 'produto_variacao', 'produto',
        'categoria_produto', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  async function contarConsultas<T>(fn: () => Promise<T>) {
    consultas = 0;
    contandoConsultas = true;
    try {
      return { r: await fn(), n: consultas };
    } finally {
      contandoConsultas = false;
    }
  }

  async function empresaNova(nome: string) {
    const t = (await um(`insert into empresa (nome) values ($1) returning id`, [nome])).id as string;
    empresas.push(t);
    const u = (await um(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t])).id as string;
    const categoria = (await um(`insert into categoria_produto (tenant_id, nome) values ($1,'Categoria de teste') returning id`, [t])).id as string;
    const produto = async (nome: string, preco: number) =>
      (await um(
        `insert into produto (tenant_id, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque) values ($1,$2,$3,$4,false,false) returning id`,
        [t, nome, categoria, preco],
      )).id as string;
    const variacao = async (produtoId: string, nome: string, preco: number, extra: { ativo?: boolean; apagada?: boolean } = {}) =>
      (await um(
        `insert into produto_variacao (tenant_id, produto_id, nome, preco_venda, ativo, deleted_at) values ($1,$2,$3,$4,$5, case when $6 then now() end) returning id`,
        [t, produtoId, nome, preco, extra.ativo !== false, extra.apagada === true],
      )).id as string;
    // A opção do catálogo (a ORIGEM: esgotada, desativada, imagem) e o complemento reutilizável (a regra da etapa).
    const origem = async (nome: string, extra: { codigo?: string | null; esgotado?: boolean; ativo?: boolean; imagem?: string | null } = {}) =>
      (await um(
        `insert into opcao (tenant_id, nome, codigo_pdv, esgotado, ativo, imagem_ref) values ($1,$2,$3,$4,$5,$6) returning id`,
        [t, nome, extra.codigo ?? null, extra.esgotado === true, extra.ativo !== false, extra.imagem ?? null],
      )).id as string;
    const complemento = async (nome: string, regra: string) =>
      (await um(`insert into complemento (tenant_id, nome, regra) values ($1,$2,$3) returning id`, [t, nome, regra])).id as string;
    // A etapa e a opção MATERIALIZADAS no produto (o que o cardápio e o pedido leem).
    const etapa = async (
      produtoId: string,
      nome: string,
      e: { origem?: string | null; min?: number; max?: number | null; obrigatorio?: boolean; ordem?: number; apagada?: boolean } = {},
    ) =>
      (await um(
        `insert into complemento_grupo (tenant_id, produto_id, nome, tipo, min, max, obrigatorio, ordem, origem_complemento_id, deleted_at)
         values ($1,$2,$3,'adicionar',$4,$5,$6,$7,$8, case when $9 then now() end) returning id`,
        [t, produtoId, nome, e.min ?? 0, e.max ?? null, e.obrigatorio === true, e.ordem ?? 0, e.origem ?? null, e.apagada === true],
      )).id as string;
    const opcaoNa = async (
      grupoId: string,
      nome: string,
      e: { origem?: string | null; codigo?: string | null; preco?: number; ordem?: number; apagada?: boolean; padrao?: boolean } = {},
    ) =>
      (await um(
        `insert into complemento_opcao (tenant_id, grupo_id, nome, preco_delta, codigo_pdv, ordem, origem_opcao_id, padrao_marcada, deleted_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8, case when $9 then now() end) returning id`,
        [t, grupoId, nome, e.preco ?? 0, e.codigo ?? null, e.ordem ?? 0, e.origem ?? null, e.padrao === true, e.apagada === true],
      )).id as string;
    const token = `tk-${randomUUID()}`;
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo) values ($1,$2,$3,true,'retirada')`, [t, u, token]);
    return { t, u, categoria, token, produto, variacao, origem, complemento, etapa, opcaoNa };
  }

  // ── DES-R1-08: a loja da precificação ──────────────────────────────────────────────────────────────────────────────
  // Lanche (R$ 20; Simples R$ 20, Duplo R$ 28, Velha apagada) com Ponto (obrigatória, uma), Adicionais (com repetição, até 5)
  // e Molhos (sem repetição, até 2). Suco (R$ 8; Pequeno R$ 8, Grande R$ 12) com Gelo. Combo (R$ 15; Único) com Extras, onde o
  // Cheddar está ESGOTADO na origem. Água (R$ 5) sem variação nem etapa. E 24 produtos "Distinto NN", cada um com uma
  // variação e uma etapa de uma opção.
  async function lojaDaPrecificacao() {
    const l = await empresaNova('teste precificação em lote');
    const lanche = await l.produto('Lanche de teste', 20);
    const suco = await l.produto('Suco de teste', 8);
    const combo = await l.produto('Combo de teste', 15);
    const agua = await l.produto('Água de teste', 5);
    const v = {
      simples: await l.variacao(lanche, 'Simples', 20),
      duplo: await l.variacao(lanche, 'Duplo', 28),
      velha: await l.variacao(lanche, 'Velha', 1, { apagada: true }),
      pequeno: await l.variacao(suco, 'Pequeno', 8),
      grande: await l.variacao(suco, 'Grande', 12),
      unico: await l.variacao(combo, 'Único', 15),
    };
    const o = {
      mal: await l.origem('Mal passado de teste'),
      bem: await l.origem('Bem passado de teste'),
      bacon: await l.origem('Bacon de teste', { codigo: 'A1' }),
      queijo: await l.origem('Queijo de teste', { codigo: 'A2' }),
      ketchup: await l.origem('Ketchup de teste', { codigo: 'A4' }),
      mostarda: await l.origem('Mostarda de teste', { codigo: 'A5' }),
      maionese: await l.origem('Maionese de teste', { codigo: 'A7' }),
      semGelo: await l.origem('Sem gelo de teste'),
      cheddar: await l.origem('Cheddar de teste', { codigo: 'A6', esgotado: true }),
    };
    const c = {
      ponto: await l.complemento('Ponto de teste', 'uma'),
      adicionais: await l.complemento('Adicionais de teste', 'varias_com_repeticao'),
      molhos: await l.complemento('Molhos de teste', 'varias_sem_repeticao'),
      gelo: await l.complemento('Gelo de teste', 'uma'),
      extras: await l.complemento('Extras de teste', 'varias_sem_repeticao'),
    };
    const gPonto = await l.etapa(lanche, 'Ponto de teste', { origem: c.ponto, min: 1, max: 1, obrigatorio: true, ordem: 0 });
    const gAdic = await l.etapa(lanche, 'Adicionais de teste', { origem: c.adicionais, max: 5, ordem: 1 });
    const gMolhos = await l.etapa(lanche, 'Molhos de teste', { origem: c.molhos, max: 2, ordem: 2 });
    const gGelo = await l.etapa(suco, 'Gelo de teste', { origem: c.gelo, max: 1, ordem: 0 });
    const gExtras = await l.etapa(combo, 'Extras de teste', { origem: c.extras, max: 3, ordem: 0 });
    const op = {
      mal: await l.opcaoNa(gPonto, 'Mal passado de teste', { origem: o.mal }),
      bem: await l.opcaoNa(gPonto, 'Bem passado de teste', { origem: o.bem, ordem: 1 }),
      bacon: await l.opcaoNa(gAdic, 'Bacon de teste', { origem: o.bacon, codigo: 'A1', preco: 3 }),
      queijo: await l.opcaoNa(gAdic, 'Queijo de teste', { origem: o.queijo, codigo: 'A2', preco: 2, ordem: 1 }),
      ketchup: await l.opcaoNa(gMolhos, 'Ketchup de teste', { origem: o.ketchup, codigo: 'A4', preco: 1 }),
      mostarda: await l.opcaoNa(gMolhos, 'Mostarda de teste', { origem: o.mostarda, codigo: 'A5', preco: 1, ordem: 1 }),
      maionese: await l.opcaoNa(gMolhos, 'Maionese de teste', { origem: o.maionese, codigo: 'A7', preco: 1, ordem: 2 }),
      semGelo: await l.opcaoNa(gGelo, 'Sem gelo de teste', { origem: o.semGelo }),
      cheddar: await l.opcaoNa(gExtras, 'Cheddar de teste', { origem: o.cheddar, codigo: 'A6', preco: 4 }),
      baconDoCombo: await l.opcaoNa(gExtras, 'Bacon de teste', { origem: o.bacon, codigo: 'A1', preco: 3, ordem: 1 }),
    };
    const distintos = await q(
      `with p as (
         insert into produto (tenant_id, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque)
         select $1, 'Distinto ' || lpad(i::text, 2, '0'), $2, 10 + i, false, false from generate_series(1, 24) i
         returning id, nome, preco_venda
       ), v as (
         insert into produto_variacao (tenant_id, produto_id, nome, preco_venda) select $1, p.id, 'Grande', p.preco_venda + 2 from p
         returning id, produto_id
       ), g as (
         insert into complemento_grupo (tenant_id, produto_id, nome, tipo, min, max, obrigatorio, ordem, origem_complemento_id)
         select $1, p.id, 'Molhos de teste', 'adicionar', 0, 2, false, 0, $3 from p
         returning id, produto_id
       ), o as (
         insert into complemento_opcao (tenant_id, grupo_id, nome, preco_delta, codigo_pdv, ordem, origem_opcao_id)
         select $1, g.id, 'Ketchup de teste', 1, 'A4', 0, $4 from g
         returning id, grupo_id
       )
       select p.id as "produtoId", p.preco_venda::float8 as preco, v.id as "variacaoId", o.id as "opcaoId"
         from p join v on v.produto_id = p.id join g on g.produto_id = p.id join o on o.grupo_id = g.id order by p.nome`,
      [l.t, l.categoria, c.molhos, o.ketchup],
    );
    return { ...l, lanche, suco, combo, agua, v, o, op, distintos, cfg: { tenantId: l.t, unidadeId: l.u } };
  }
  type Loja = Awaited<ReturnType<typeof lojaDaPrecificacao>>;

  const combos = (l: Loja) => ({
    // Duplo + Mal (informativa) + 3× Bacon (a etapa repete) + Ketchup = 28 + 0 + 9 + 1 = 38
    c1: { produtoId: l.lanche, variacaoId: l.v.duplo, quantidade: 2, complementos: [l.op.mal, l.op.bacon, l.op.bacon, l.op.ketchup, l.op.bacon], observacao: 'sem cebola' },
    // Grande + Sem gelo (informativa) = 12
    c2: { produtoId: l.suco, variacaoId: l.v.grande, quantidade: 1, complementos: [l.op.semGelo] },
    // Simples + Bem + Queijo + Mostarda + Ketchup 2× (Molhos não repete: conta 1) = 20 + 2 + 1 + 1 = 24
    c3: { produtoId: l.lanche, variacaoId: l.v.simples, quantidade: 3, complementos: [l.op.bem, l.op.queijo, l.op.mostarda, l.op.ketchup, l.op.ketchup] },
  });
  const precificar = async (l: Loja, itens: any[]) => {
    const { porId, faixasAtacado } = await cardapio.conferirProdutosDoPedido(l.cfg, itens);
    return cardapio.precificarItensDoPedido(l.cfg, itens, porId, faixasAtacado);
  };
  const precificarContando = async (l: Loja, itens: any[]) => {
    const { porId, faixasAtacado } = await cardapio.conferirProdutosDoPedido(l.cfg, itens);
    return contarConsultas(() => cardapio.precificarItensDoPedido(l.cfg, itens, porId, faixasAtacado));
  };

  it('DES-R1-08 contagem: 24 linhas = 5 consultas nas relações da precificação (eram 120), com 3 combinações ou 24 produtos', async () => {
    const l = await lojaDaPrecificacao();
    const { c1, c2, c3 } = combos(l);
    const repetidas = Array.from({ length: 24 }, (_, i) => [c1, c2, c3][i % 3]);
    const a = await precificarContando(l, repetidas);
    expect(a.r.itensOut).toHaveLength(24);
    expect(a.n).toBe(5);

    const distintas = l.distintos.map((d: any) => ({ produtoId: d.produtoId, variacaoId: d.variacaoId, quantidade: 1, complementos: [d.opcaoId] }));
    expect(distintas).toHaveLength(24);
    const b = await precificarContando(l, distintas);
    expect(b.r.itensOut).toHaveLength(24);
    expect(b.n).toBe(5);

    // Uma linha: as mesmas cinco de sempre.
    expect((await precificarContando(l, [c1])).n).toBe(5);
  });

  it('DES-R1-08 equivalência: preço, descrição, quantidade, observação e escolhas iguais linha a linha', async () => {
    const l = await lojaDaPrecificacao();
    const { c1, c2, c3 } = combos(l);
    const linha1 = {
      produtoId: l.lanche, variacaoId: l.v.duplo, quantidade: 2, precoUnitario: 38, precoSemExtras: 28, observacao: 'sem cebola',
      descricao: 'Lanche de teste · Duplo (Mal passado de teste, 3x Bacon de teste, Ketchup de teste)',
      opcaoIds: [l.op.mal, l.op.bacon, l.op.bacon, l.op.ketchup, l.op.bacon],
    };
    const linha2 = {
      produtoId: l.suco, variacaoId: l.v.grande, quantidade: 1, precoUnitario: 12, precoSemExtras: 12, observacao: undefined,
      descricao: 'Suco de teste · Grande (Sem gelo de teste)', opcaoIds: [l.op.semGelo],
    };
    const linha3 = {
      produtoId: l.lanche, variacaoId: l.v.simples, quantidade: 3, precoUnitario: 24, precoSemExtras: 20, observacao: undefined,
      descricao: 'Lanche de teste · Simples (Bem passado de teste, Queijo de teste, Mostarda de teste, Ketchup de teste)',
      opcaoIds: [l.op.bem, l.op.queijo, l.op.mostarda, l.op.ketchup, l.op.ketchup],
    };
    const r = await precificar(l, Array.from({ length: 24 }, (_, i) => [c1, c2, c3][i % 3]));
    expect(r.itensOut).toEqual(Array.from({ length: 24 }, (_, i) => [linha1, linha2, linha3][i % 3]));
    expect(r.totalCent).toBe(8 * (2 * 3800 + 1200 + 3 * 2400)); // R$ 1.280,00

    // Sem variação nem etapa; e a variação em MAIÚSCULAS (o banco aceita: a linha lê sozinha, como antes).
    const r2 = await precificar(l, [
      { produtoId: l.agua, quantidade: 1 },
      { produtoId: l.suco, variacaoId: l.v.grande.toUpperCase(), quantidade: 1, complementos: [l.op.semGelo] },
    ]);
    expect(r2.itensOut.map((i: any) => [i.descricao, i.precoUnitario, i.variacaoId])).toEqual([
      ['Água de teste', 5, undefined],
      ['Suco de teste · Grande (Sem gelo de teste)', 12, l.v.grande.toUpperCase()],
    ]);
    expect(r2.totalCent).toBe(1700);

    // Os 24 produtos distintos: variação + R$ 1 do Ketchup.
    const r3 = await precificar(l, l.distintos.map((d: any) => ({ produtoId: d.produtoId, variacaoId: d.variacaoId, quantidade: 1, complementos: [d.opcaoId] })));
    expect(r3.itensOut.map((i: any) => i.precoUnitario)).toEqual(l.distintos.map((d: any) => d.preco + 2 + 1));
  });

  it('DES-R1-08 equivalência: as mesmas recusas, com a mesma mensagem e na mesma linha', async () => {
    const l = await lojaDaPrecificacao();
    const { c2 } = combos(l);
    const outra = await empresaNova('teste precificação — outra empresa');
    const daOutra = await outra.variacao(await outra.produto('Lanche da outra', 1), 'Mini', 1);
    const recusa = (itens: any[]) => precificar(l, itens).then(() => 'aceito', (e: any) => e?.message ?? String(e));
    const VAR = 'Variação inválida para este produto.';
    const OPC = 'Opção inválida para este produto.';

    expect(await recusa([{ produtoId: l.lanche, variacaoId: l.v.grande, quantidade: 1, complementos: [l.op.mal] }])).toBe(VAR); // de outro produto
    expect(await recusa([{ produtoId: l.lanche, variacaoId: l.v.velha, quantidade: 1, complementos: [l.op.mal] }])).toBe(VAR); // apagada
    expect(await recusa([{ produtoId: l.lanche, variacaoId: daOutra, quantidade: 1, complementos: [l.op.mal] }])).toBe(VAR); // de outra empresa
    expect(await recusa([{ produtoId: l.lanche, variacaoId: l.v.simples, quantidade: 1, complementos: [l.op.mal, l.op.semGelo] }])).toBe(OPC);
    expect(await recusa([{ produtoId: l.combo, variacaoId: l.v.unico, quantidade: 1, complementos: [l.op.cheddar] }])).toBe(
      'O adicional "Cheddar de teste" está esgotado agora. Tire do pedido para continuar.',
    );
    // O Bacon do combo (mesma origem, à venda) passa.
    expect(await recusa([{ produtoId: l.combo, variacaoId: l.v.unico, quantidade: 1, complementos: [l.op.baconDoCombo] }])).toBe('aceito');
    expect(await recusa([{ produtoId: l.lanche, variacaoId: l.v.simples, quantidade: 1, complementos: [l.op.bacon] }])).toBe(
      'Escolha uma opção em "Ponto de teste".',
    );
    expect(await recusa([{ produtoId: l.lanche, variacaoId: l.v.simples, quantidade: 1, complementos: [l.op.mal, l.op.ketchup, l.op.mostarda, l.op.maionese] }])).toBe(
      'Escolha no máximo 2 em "Molhos de teste".',
    );
    // A ordem: a 1ª linha que falha decide (a 2ª, opção de outro produto; a 3ª, variação de outro produto).
    expect(await recusa([
      c2,
      { produtoId: l.lanche, variacaoId: l.v.simples, quantidade: 1, complementos: [l.op.mal, l.op.semGelo] },
      { produtoId: l.lanche, variacaoId: l.v.grande, quantidade: 1, complementos: [l.op.mal] },
    ])).toBe(OPC);
    // Na mesma linha, a variação é conferida antes das escolhas.
    expect(await recusa([{ produtoId: l.lanche, variacaoId: l.v.grande, quantidade: 1, complementos: [l.op.semGelo] }])).toBe(VAR);
    // Id fora do formato: o banco recusa NA LINHA dele (22P02), e a linha anterior com erro continua decidindo.
    const formato = await precificar(l, [{ produtoId: l.suco, variacaoId: 'abc', quantidade: 1, complementos: [l.op.semGelo] }]).catch((e: any) => e);
    expect(formato?.code).toBe('22P02');
    expect(await recusa([
      { produtoId: l.lanche, variacaoId: l.v.simples, quantidade: 1, complementos: [l.op.mal, l.op.semGelo] },
      { produtoId: l.suco, variacaoId: 'abc', quantidade: 1, complementos: [l.op.semGelo] },
    ])).toBe(OPC);
  });
});
