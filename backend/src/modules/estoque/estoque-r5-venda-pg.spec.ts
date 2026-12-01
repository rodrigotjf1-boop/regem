import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { EstoqueService } from './estoque.service';
import { VendasService, unidadesQueCabem } from '../vendas/vendas.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { FiscalService } from '../fiscal/fiscal.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 5 (01/12/2026) — frente A (venda, atacado e custo), contra o Postgres (TEST_PG_URL):
//  · EST-R5-01: o atacado mandava para encomenda uma porção que cabe no saldo (0,300 kg ÷ 0,100 kg = 2,9999… → 2);
//  · EST-R4-03 (parcial): a variação de porção dupla — a prévia e a venda reservavam 1 pão por porção, a baixa levava 2.
// Cada teste cria a sua empresa (o banco do CI é dividido entre as specs); todas saem no fim.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('estoque-r5-venda-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

describe('unidadesQueCabem (EST-R5-01): o piso da divisão sem o erro do binário', () => {
  it('múltiplo exato em decimal cabe inteiro; logo abaixo, não', () => {
    expect(unidadesQueCabem(0.3, 0.1)).toBe(3); // 0,3 / 0,1 = 2,9999999999999996 no binário
    expect(unidadesQueCabem(0.6, 0.2)).toBe(3);
    expect(unidadesQueCabem(0.4, 0.1)).toBe(4);
    expect(unidadesQueCabem(0.299, 0.1)).toBe(2);
    expect(unidadesQueCabem(0.3 - 0.2, 0.1)).toBe(1); // o saldo menos o já prometido: 0,09999999999999998
    expect(unidadesQueCabem(0.0999, 0.1)).toBe(0);
    expect(unidadesQueCabem(1000, 0.0001)).toBe(10_000_000);
    expect(unidadesQueCabem(9_999_999.9999, 1)).toBe(9_999_999);
  });
});

descrever('estoque, rodada 5, frente A: atacado na prévia e na venda (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const empresas: string[] = [];
  const auditoria = { registrar: async () => undefined } as any;
  const ator = { colaboradorId: undefined, categoria: 'gerente' } as any;
  const edgeAntes = process.env.EDGE_MODE;

  async function inserir(tabela: string, valores: Record<string, unknown>): Promise<string> {
    const ks = Object.keys(valores);
    const r = await q(`insert into ${tabela} (${ks.join(',')}) values (${ks.map((_, i) => `$${i + 1}`).join(',')}) returning id::text as id`, ks.map((k) => valores[k]));
    return r[0].id;
  }

  beforeAll(() => {
    delete process.env.EDGE_MODE; // a nuvem, loja sem servidor local
  });
  afterAll(async () => {
    if (edgeAntes !== undefined) process.env.EDGE_MODE = edgeAntes;
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  }, 120_000);

  /**
   * Uma loja com UM insumo (`unidade`, saldo `saldo`) e o caixa aberto (sem terminal) pelo presidente. `produto(nome, porcao)` =
   * um produto de atacado com a sua ficha (`porcao` do insumo por porção). `ordens` = as ordens de produção que a venda pediu.
   */
  async function loja(nome: string, unidade: string, saldo: number) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, nome]);
    empresas.push(t);
    const unidadeId = await inserir('unidade', { tenant_id: t, nome: 'Loja' });
    const funcao = await inserir('funcao', { tenant_id: t, nome: 'Presidente', categoria: 'presidente' });
    const pessoa = await inserir('colaborador', { tenant_id: t, nome: 'Ana', funcao_id: funcao });
    await inserir('caixa_sessao', { tenant_id: t, unidade_id: unidadeId, status: 'aberta', origem: 'pdv', aberta_por_id: pessoa, valor_abertura: '0' });
    const estoque = new (EstoqueService as any)(db, auditoria, new EventEmitter2()) as EstoqueService;
    const insumo = ((await estoque.createItem(t, { nome: `Insumo ${nome}`, unidadeMedida: unidade } as any, null, ator)) as any).id as string;
    await estoque.createMovimento(t, { itemId: insumo, tipo: 'entrada', quantidade: saldo } as any, unidadeId, ator);
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Atacado' });
    const produto = async (n: string, porcao: string) => {
      const ficha = await inserir('ficha_tecnica', { tenant_id: t, nome: n });
      await inserir('ficha_ingrediente', { tenant_id: t, ficha_id: ficha, item_id: insumo, insumo_nome: 'Insumo', quantidade: porcao });
      const prod = await inserir('produto', {
        tenant_id: t, nome: n, categoria_id: cat, preco_venda: '4', ficha_id: ficha, controla_estoque: true, atacado_ativo: true,
      });
      return { ficha, prod };
    };
    const ordens: any[] = [];
    const eventos = { emit: () => true } as any;
    const producao = new ProducaoPedidoService(db, auditoria, eventos);
    const ordemProducao = { criar: async (_t: string, _a: string, d: any) => { ordens.push(d); return { id: randomUUID() }; } } as any;
    const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), ordemProducao);
    (vendas as any).imprimirViaCliente = async () => undefined;
    const saldoAgora = async () =>
      Number(
        (await q(
          `select coalesce(sum(case when tipo = 'saida' then -quantidade else quantidade end), 0)::numeric as s from movimento_estoque where tenant_id = $1 and item_id = $2`,
          [t, insumo],
        ))[0].s,
      );
    const prever = (itens: any[]) => vendas.preverEncomendaAtacado(t, itens, unidadeId);
    const vender = (itens: any[]) =>
      vendas.vendaBalcao(t, pessoa, 'presidente', { itens, forma: 'dinheiro', unidadeId, encomendaDataEntrega: '2026-12-05' } as any, null);
    const linhas = async (comandaId: string) =>
      (await q(`select produto_id::text as p, quantidade::float8 as q from comanda_item where comanda_id = $1`, [comandaId])) as { p: string; q: number }[];
    const resumo = (r: any[]) => r.map((x: any) => ({ imediato: x.imediato, encomenda: x.encomenda }));
    return { t, unidadeId, insumo, cat, produto, ordens, vendas, saldoAgora, prever, vender, linhas, resumo };
  }

  it('EST-R5-01: 0,300 kg e 0,100 kg por porção — a prévia dá 3 imediatas, a venda vende 3 sem ordem e o saldo fica em 0', async () => {
    const l = await loja('r5-01 exato', 'kg', 0.3);
    const a = await l.produto('Massa', '0.100');
    expect(l.resumo(await l.prever([{ produtoId: a.prod, quantidade: 3 }]))).toEqual([{ imediato: 3, encomenda: 0 }]); // antes: 2 e 1
    const r: any = await l.vender([{ produtoId: a.prod, quantidade: 3 }]);
    expect(await l.linhas(r.comandaId)).toEqual([{ p: a.prod, q: 3 }]); // antes: 2
    expect(r.total).toBe(12);
    expect(l.ordens).toEqual([]); // antes: a ordem de 1 porção que cabia no saldo
    expect(await l.saldoAgora()).toBe(0);
  });

  it('EST-R5-01: 0,600/0,200 também dá 3; 0,400/0,100 dá 4; 0,299 kg dá só 2 (+1 encomenda)', async () => {
    const seis = await loja('r5-01 0,6', 'kg', 0.6);
    const b = await seis.produto('Massa', '0.200');
    expect(seis.resumo(await seis.prever([{ produtoId: b.prod, quantidade: 3 }]))).toEqual([{ imediato: 3, encomenda: 0 }]);
    const quatro = await loja('r5-01 0,4', 'kg', 0.4);
    const c = await quatro.produto('Massa', '0.100');
    expect(quatro.resumo(await quatro.prever([{ produtoId: c.prod, quantidade: 4 }]))).toEqual([{ imediato: 4, encomenda: 0 }]);
    const abaixo = await loja('r5-01 0,299', 'kg', 0.299);
    const d = await abaixo.produto('Massa', '0.100');
    expect(abaixo.resumo(await abaixo.prever([{ produtoId: d.prod, quantidade: 3 }]))).toEqual([{ imediato: 2, encomenda: 1 }]);
    const r: any = await abaixo.vender([{ produtoId: d.prod, quantidade: 3 }]);
    expect(await abaixo.linhas(r.comandaId)).toEqual([{ p: d.prod, q: 2 }]);
    expect(abaixo.ordens.map((o) => ({ ficha: o.fichaId, q: o.quantidadePlanejada }))).toEqual([{ ficha: d.ficha, q: 1 }]);
    expect(await abaixo.saldoAgora()).toBeCloseTo(0.099, 9);
  });

  it('EST-R5-01: com o já prometido — 0,300 kg, 2 de um produto e 1 de outro do mesmo insumo: as 3 imediatas, nenhuma ordem', async () => {
    const l = await loja('r5-01 prometido', 'kg', 0.3);
    const a = await l.produto('Massa A', '0.100');
    const b = await l.produto('Massa B', '0.100');
    const itens = [{ produtoId: a.prod, quantidade: 2 }, { produtoId: b.prod, quantidade: 1 }];
    expect(l.resumo(await l.prever(itens))).toEqual([{ imediato: 2, encomenda: 0 }, { imediato: 1, encomenda: 0 }]); // antes: B 0 e 1
    const r: any = await l.vender(itens);
    expect(Object.fromEntries((await l.linhas(r.comandaId)).map((x) => [x.p, x.q]))).toEqual({ [a.prod]: 2, [b.prod]: 1 });
    expect(l.ordens).toEqual([]);
    expect(await l.saldoAgora()).toBe(0);
  });

  /** A variação de porção DUPLA (fator de ficha 2) de um sanduíche de 1 pão, com 6 pães na loja. */
  async function porcaoDupla(nome: string) {
    const l = await loja(nome, 'unidade', 6);
    const s = await l.produto('Sanduíche', '1');
    const dupla = await inserir('produto_variacao', { tenant_id: l.t, produto_id: s.prod, nome: 'Dupla', preco_venda: '7', fator_ficha: '2' });
    return { ...l, s, dupla };
  }

  it('EST-R4-03: a PRÉVIA da porção dupla (fator 2), 6 pães e pedido de 5 — 3 agora e 2 encomenda, não 5 agora', async () => {
    const l = await porcaoDupla('r4-03 dupla previa');
    expect(l.resumo(await l.prever([{ produtoId: l.s.prod, quantidade: 5, variacaoId: l.dupla }]))).toEqual([
      { imediato: 3, encomenda: 2 }, // antes: 5 e 0 — a baixa pedia 10 pães
    ]);
    // A porção simples segue a conta de 1 pão.
    expect(l.resumo(await l.prever([{ produtoId: l.s.prod, quantidade: 5 }]))).toEqual([{ imediato: 5, encomenda: 0 }]);
  });

  it('EST-R4-03: a VENDA da porção dupla vende 3 (6 pães), pede a ordem das 2 que faltam e o saldo fica em 0, não −4', async () => {
    const l = await porcaoDupla('r4-03 dupla venda');
    const r: any = await l.vender([{ produtoId: l.s.prod, quantidade: 5, variacaoId: l.dupla }]);
    expect(await l.linhas(r.comandaId)).toEqual([{ p: l.s.prod, q: 3 }]); // antes: 5
    expect(r.total).toBe(21);
    // A ordem produz a ficha: 2 porções duplas = 4 fichas (antes: nenhuma ordem).
    expect(l.ordens.map((o) => ({ ficha: o.fichaId, q: o.quantidadePlanejada, obs: o.obs }))).toEqual([
      { ficha: l.s.ficha, q: 4, obs: 'Encomenda de atacado: 2× Sanduíche · Dupla' },
    ]);
    expect(await l.saldoAgora()).toBe(0); // antes: −4
  });
});
