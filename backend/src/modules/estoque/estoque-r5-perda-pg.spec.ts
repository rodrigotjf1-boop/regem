import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { EstoqueService } from './estoque.service';
import { VendasService } from '../vendas/vendas.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { FiscalService } from '../fiscal/fiscal.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 5 (01/12/2026) — frente A, EST-R3-02 (reteste): a perda de PARTE da venda no cancelamento parte do
// consumo GRAVADO POR LINHA na venda (mig 536), não da composição de agora. Contra o Postgres (TEST_PG_URL); cada teste cria a sua
// empresa (o banco do CI é dividido entre as specs); todas saem no fim.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('estoque-r5-perda-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('estoque, rodada 5, frente A: a perda do cancelamento pelo consumo de cada linha (Postgres real)', () => {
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
   * O cenário do auditor: 20 latas e 10 sucos; o kit A (3 latas) e o kit B (1 suco), vendidos no balcão (a venda de verdade, que
   * baixa e grava o consumo de cada linha); o caixa aberto pelo presidente, que vai cancelar.
   */
  async function doisKits(nome: string) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, nome]);
    empresas.push(t);
    const loja = await inserir('unidade', { tenant_id: t, nome: 'Loja' });
    const funcao = await inserir('funcao', { tenant_id: t, nome: 'Presidente', categoria: 'presidente' });
    const pessoa = await inserir('colaborador', { tenant_id: t, nome: 'Ana', funcao_id: funcao });
    await inserir('caixa_sessao', { tenant_id: t, unidade_id: loja, status: 'aberta', origem: 'pdv', aberta_por_id: pessoa, valor_abertura: '0' });
    const estoque = new (EstoqueService as any)(db, auditoria, new EventEmitter2()) as EstoqueService;
    const itemLata = ((await estoque.createItem(t, { nome: `Lata ${nome}`, unidadeMedida: 'unidade' } as any, null, ator)) as any).id as string;
    const itemSuco = ((await estoque.createItem(t, { nome: `Suco ${nome}`, unidadeMedida: 'unidade' } as any, null, ator)) as any).id as string;
    await estoque.createMovimento(t, { itemId: itemLata, tipo: 'entrada', quantidade: 20 } as any, loja, ator);
    await estoque.createMovimento(t, { itemId: itemSuco, tipo: 'entrada', quantidade: 10 } as any, loja, ator);
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Kits' });
    const lata = await inserir('produto', { tenant_id: t, nome: 'Lata', categoria_id: cat, preco_venda: '6', item_id: itemLata, item_fator: '1', controla_estoque: true });
    const suco = await inserir('produto', { tenant_id: t, nome: 'Suco', categoria_id: cat, preco_venda: '6', item_id: itemSuco, item_fator: '1', controla_estoque: true });
    const kitA = await inserir('produto', { tenant_id: t, nome: 'Kit A', categoria_id: cat, preco_venda: '15', tipo: 'combo', controla_estoque: true });
    const kitB = await inserir('produto', { tenant_id: t, nome: 'Kit B', categoria_id: cat, preco_venda: '7', tipo: 'combo', controla_estoque: true });
    const aLatas = await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: kitA, componente_produto_id: lata, quantidade: 3 });
    const bSuco = await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: kitB, componente_produto_id: suco, quantidade: 1 });
    const eventos = { emit: () => true } as any;
    const producao = new ProducaoPedidoService(db, auditoria, eventos);
    const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
    (vendas as any).imprimirViaCliente = async () => undefined;
    (vendas as any).imprimirComprovanteCancelamento = async () => ({ enfileirados: 0, aviso: null });
    const r: any = await vendas.vendaBalcao(
      t, pessoa, 'presidente',
      { itens: [{ produtoId: kitA, quantidade: 1 }, { produtoId: kitB, quantidade: 1 }], forma: 'dinheiro', unidadeId: loja } as any,
      null,
    );
    const comanda = r.comandaId as string;
    const linhas = (await q(`select id::text, produto_id::text as p from comanda_item where comanda_id = $1`, [comanda])) as { id: string; p: string }[];
    const linhaA = linhas.find((l) => l.p === kitA)!.id;
    const linhaB = linhas.find((l) => l.p === kitB)!.id;
    /** Troca as duas composições inteiras, DEPOIS da venda: A passa a 1 suco, B passa a 3 latas (o total do cupom bate). */
    const trocarComposicoes = async () => {
      await q(`update produto_combo_item set deleted_at = now() where id = any($1::uuid[])`, [[aLatas, bSuco]]);
      await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: kitA, componente_produto_id: suco, quantidade: 1 });
      await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: kitB, componente_produto_id: lata, quantidade: 3 });
    };
    const cancelarComPerda = (perdaItens: { comandaItemId: string }[]) =>
      vendas.cancelar(t, pessoa, 'presidente', comanda, { motivo: 'derrubou', reaproveitado: false, perdaItens });
    const perdas = async () =>
      (await q(
        `select item_id::text as item, sum(quantidade)::float8 as q from movimento_estoque where tenant_id = $1 and ref_tipo = 'desperdicio' group by item_id order by 1`,
        [t],
      )) as { item: string; q: number }[];
    const saldo = async (item: string) =>
      Number(
        (await q(
          `select coalesce(sum(case when tipo = 'saida' then -quantidade else quantidade end), 0)::numeric as s from movimento_estoque where tenant_id = $1 and item_id = $2`,
          [t, item],
        ))[0].s,
      );
    const gravado = async (linha: string) => (await q(`select consumo_registrado as c from comanda_item where id = $1`, [linha]))[0].c;
    return { t, comanda, itemLata, itemSuco, linhaA, linhaB, trocarComposicoes, cancelarComPerda, perdas, saldo, gravado };
  }

  it('a venda grava o que CADA linha baixou (kit A: 3 latas; kit B: 1 suco)', async () => {
    const k = await doisKits('r5 r3-02 grava');
    expect(await k.gravado(k.linhaA)).toEqual({ [k.itemLata]: 3 });
    expect(await k.gravado(k.linhaB)).toEqual({ [k.itemSuco]: 1 });
    expect({ lata: await k.saldo(k.itemLata), suco: await k.saldo(k.itemSuco) }).toEqual({ lata: 17, suco: 9 });
  });

  it('EST-R3-02: as duas composições trocadas depois da venda — perder SÓ o kit A lança as 3 latas que ele levou, não 1 suco', async () => {
    const k = await doisKits('r5 r3-02 trocadas');
    await k.trocarComposicoes();
    const r: any = await k.cancelarComPerda([{ comandaItemId: k.linhaA }]);
    expect(r.perda).toMatchObject({ itens: 1 });
    expect(await k.perdas()).toEqual([{ item: k.itemLata, q: 3 }]); // antes: 1 suco, com "certo"
    // A venda voltou inteira (3 latas e 1 suco) e só as 3 latas do kit A saíram como perda.
    expect({ lata: await k.saldo(k.itemLata), suco: await k.saldo(k.itemSuco) }).toEqual({ lata: 17, suco: 10 });
  });

  it('venda ANTIGA (sem o registro por linha) segue a regra de antes: com as composições trocadas, a atribuição de agora', async () => {
    const k = await doisKits('r5 r3-02 antiga');
    await q(`update comanda_item set consumo_registrado = null where comanda_id = $1`, [k.comanda]);
    await k.trocarComposicoes();
    await k.cancelarComPerda([{ comandaItemId: k.linhaA }]);
    // Sem o registro não há como saber: é a regra de antes (o caso que o registro por linha veio corrigir).
    expect(await k.perdas()).toEqual([{ item: k.itemSuco, q: 1 }]);
  });

  it('registro que não bate com as saídas (a soma das linhas ≠ o que saiu) não vale: a regra de antes decide', async () => {
    const k = await doisKits('r5 r3-02 nao bate');
    // Uma linha diz 5 latas, mas a venda baixou 3: o que saiu do estoque manda (V143).
    await q(`update comanda_item set consumo_registrado = $2::jsonb where id = $1`, [k.linhaA, JSON.stringify({ [k.itemLata]: 5 })]);
    await k.cancelarComPerda([{ comandaItemId: k.linhaA }]);
    expect(await k.perdas()).toEqual([{ item: k.itemLata, q: 3 }]); // pela atribuição (a composição não mudou)
  });
});
