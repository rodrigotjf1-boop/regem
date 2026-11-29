import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from './vendas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O TOTAL DA VENDA É UM NÚMERO SÓ — no balcão, no salão (comanda e acerto do garçom) e no totem — contra Postgres
// (TEST_PG_URL). Auditoria do Financeiro, rodada 2 (29/11/2026):
//  • FIN-R2-07: cada caminho arredondava do seu jeito (float + `toFixed` × `Math.round`): R$ 10,95 + 10% gravava a comanda
//    do salão com R$ 12,04 e o acerto do garçom com R$ 12,05; 500 g a R$ 19,99/kg davam R$ 9,99 (o decimal é 9,995 → 10,00).
//  • FIN-R2-08: o totem aceitava até 5 centavos de diferença entre o cobrado e a venda (comanda R$ 50,00, caixa R$ 49,96).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('total-da-venda-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('o total da venda é um número só (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const trilha: any[] = [];
  const auditoria = { registrar: async (e: any) => void trilha.push(e) } as any;
  const financeiro = new FinanceiroService(db, auditoria, { imprimirCupomCaixa: async () => ({ enfileirados: 0, aviso: null }) } as any);
  const eventos = new EventEmitter2();
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  const P = 'presidente';
  let ator: string;
  let loja: string;
  let caixa: string;
  let salao: string;
  let totem: string;
  let lanche: string; // R$ 10,95 — código PDV L1095
  let queijo: string; // R$ 19,99 o quilo
  let combo: string; // R$ 50,00 — código PDV C50
  const comandaDe = async (id: string) => (await q(`select total::text as total from comanda where id = $1`, [id]))[0];
  const entradasDe = async (id: string) =>
    (await q(`select valor::text as valor from lancamento_caixa where comanda_id = $1 and tipo = 'entrada' order by valor`, [id])).map((r) => r.valor);

  beforeAll(async () => {
    const criar = (s: string) => pool.query(s).catch((e: any) => {
      if (!['23505', '42P07'].includes(e?.code)) throw e;
    });
    await criar(`create table if not exists edge_status (id uuid primary key default gen_random_uuid(), tenant_id uuid,
                   unidade_id uuid, recebido_em timestamptz not null default now())`);
    await criar(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
                   ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
                   disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
                   recebido_em timestamptz not null default now())`);
    await q(`insert into empresa (id, nome) values ($1, 'teste total da venda')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [T]);
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Presidente', 'presidente') returning id`, [T]);
    [{ id: ator }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Ana', $2) returning id`, [T, funcao]);
    [{ id: lanche }] = await q(`insert into produto (tenant_id, codigo, nome, preco_venda) values ($1, 'L1095', 'Lanche', 10.95) returning id`, [T]);
    [{ id: queijo }] = await q(`insert into produto (tenant_id, nome, preco_venda, unidade_medida) values ($1, 'Queijo', 19.99, 'kg') returning id`, [T]);
    [{ id: combo }] = await q(`insert into produto (tenant_id, codigo, nome, preco_venda) values ($1, 'C50', 'Combo', 50) returning id`, [T]);
    const equip = async (tipo: string, nome: string, pdvMain: string | null = null) =>
      (await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, pdv_main_id, ativo) values ($1, $2, $3, $4, $5, $6, true) returning id`, [
        T, loja, tipo, nome, randomUUID(), pdvMain,
      ]))[0].id as string;
    caixa = await equip('pdv', 'Caixa');
    salao = await equip('salao', 'Salão', caixa);
    totem = await equip('totem', 'Totem');
    await financeiro.abrirSessao(T, ator, { terminalId: caixa, valorAbertura: 0 });
  });
  afterAll(async () => {
    for (const t of ['producao_pedido', 'acerto_subpdv', 'comanda_pagamento', 'comanda_item_complemento', 'comanda_item', 'lancamento_caixa',
      'movimento_estoque', 'comanda', 'caixa_sessao', 'equipamento', 'produto', 'colaborador', 'funcao', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('balcão: R$ 10,95 + 10% → comanda e caixa com R$ 12,05', async () => {
    const r: any = await vendas.vendaBalcao(T, ator, P, { itens: [{ produtoId: lanche, quantidade: 1 }], taxaServicoPct: 10, forma: 'dinheiro', unidadeId: loja } as any, caixa);
    expect(r.total).toBe(12.05);
    expect(r.subtotal).toBe(10.95);
    expect((await comandaDe(r.comandaId)).total).toBe('12.05');
    expect(await entradasDe(r.comandaId)).toEqual(['12.05']);
  });

  it('balcão: 500 g a R$ 19,99/kg → R$ 10,00 (9,995 exato), não R$ 9,99', async () => {
    const r: any = await vendas.vendaBalcao(T, ator, P, { itens: [{ produtoId: queijo, quantidade: 0.5 }], forma: 'dinheiro', unidadeId: loja } as any, caixa);
    expect((await comandaDe(r.comandaId)).total).toBe('10.00');
    expect(await entradasDe(r.comandaId)).toEqual(['10.00']);
  });

  it('salão: a comanda e o acerto do garçom são o MESMO número (R$ 10,95 + 10% = R$ 12,05)', async () => {
    const c: any = await vendas.abrirComanda(T, ator, { unidadeId: loja });
    await vendas.adicionarItem(T, ator, c.id, { produtoId: lanche, quantidade: 1 }, salao);
    const r: any = await vendas.fecharComanda(T, ator, P, c.id, { forma: 'dinheiro', taxaServicoPct: 10 }, salao);
    expect(r.total).toBe(12.05);
    expect((await comandaDe(c.id)).total).toBe('12.05');
    const [acerto] = await q(`select valor_centavos from acerto_subpdv where comanda_id = $1`, [c.id]);
    expect(Number(acerto.valor_centavos)).toBe(1205);
  });

  it('salão no próprio caixa: 500 g de queijo → comanda e caixa com R$ 10,00', async () => {
    const c: any = await vendas.abrirComanda(T, ator, { unidadeId: loja });
    await vendas.adicionarItem(T, ator, c.id, { produtoId: queijo, quantidade: 0.5 }, caixa);
    await vendas.fecharComanda(T, ator, P, c.id, { forma: 'dinheiro' }, caixa);
    expect((await comandaDe(c.id)).total).toBe('10.00');
    expect(await entradasDe(c.id)).toEqual(['10.00']);
  });

  const venderNoTotem = (itens: any[], pagamentos: any[], extra: any = {}) =>
    vendas.venderTotem(T, { unidadeId: loja, equipamentoId: totem }, { idempotencyKey: randomUUID(), itens, pagamentos, plataforma: 'GoGeM Totem', ...extra } as any) as Promise<any>;

  it('totem: R$ 10,95 + 10% pago com R$ 12,05 → comanda R$ 12,05 = o que entrou', async () => {
    const r = await venderNoTotem([{ codigoPdv: 'L1095', quantidade: 1 }], [{ forma: 'pix', valor: 12.05 }], { taxaServicoPct: 10 });
    expect((await comandaDe(r.comandaId)).total).toBe('12.05');
    expect(await entradasDe(r.comandaId)).toEqual(['12.05']);
  });

  it('totem: R$ 25,00 + R$ 24,96 numa venda de R$ 50,00 é RECUSADO antes de gravar, com os valores na trilha', async () => {
    const chave = randomUUID();
    const tentativa = vendas.venderTotem(T, { unidadeId: loja, equipamentoId: totem }, {
      idempotencyKey: chave,
      itens: [{ codigoPdv: 'C50', quantidade: 1 }],
      pagamentos: [{ forma: 'pix', valor: 25 }, { forma: 'credito', valor: 24.96 }],
      plataforma: 'GoGeM Totem',
    } as any);
    await expect(tentativa).rejects.toBeInstanceOf(BadRequestException);
    await expect(tentativa).rejects.toMatchObject({ response: { code: 'TOTAL_DIFERENTE_DO_COBRADO', totalCentavos: 5000, cobradoCentavos: 4996 } });
    expect(await q(`select id from comanda where tenant_id = $1 and idempotency_key = $2`, [T, chave])).toEqual([]);
    const recusa = trilha.find((e) => e.acao === 'venda_totem_recusada_valor' && e.detalhe?.idempotencyKey === chave);
    expect(recusa?.detalhe).toMatchObject({ totalCentavos: 5000, cobradoCentavos: 4996 });
  });

  it('pedido de canal (venda externa) e a comanda alterada usam a MESMA regra: 500 g a R$ 19,99 = R$ 10,00, não R$ 9,99', async () => {
    // A venda do canal somava em ponto flutuante (9,995 → "9.99"); o recálculo da comanda alterada também.
    const r: any = await vendas.venderExterno(T, ator, {
      unidadeId: loja,
      forma: 'online',
      itens: [
        { produtoId: queijo, descricao: 'Queijo', quantidade: 0.5, precoUnitario: 19.99 },
        { produtoId: lanche, descricao: 'Lanche', quantidade: 1, precoUnitario: 10.95 },
      ],
    });
    expect((await comandaDe(r.comandaId)).total).toBe('20.95');
    expect(await entradasDe(r.comandaId)).toEqual(['20.95']);
    // Tira o lanche: sobra o queijo — R$ 10,00 na comanda e no lançamento.
    const [{ id: itemDoLanche }] = await q(`select id from comanda_item where comanda_id = $1 and produto_id = $2`, [r.comandaId, lanche]);
    const alterado: any = await db.transaction((tx: any) => vendas.alterarItensExterno(tx, T, ator, r.comandaId, { remover: [itemDoLanche] }));
    expect(alterado.total).toBe(10);
    expect((await comandaDe(r.comandaId)).total).toBe('10.00');
    expect(await entradasDe(r.comandaId)).toEqual(['10.00']);
  });

  it('totem (controle): R$ 25,00 + R$ 25,00 numa venda de R$ 50,00 entra inteira', async () => {
    const r = await venderNoTotem([{ codigoPdv: 'C50', quantidade: 1 }], [{ forma: 'pix', valor: 25 }, { forma: 'credito', valor: 25 }]);
    expect((await comandaDe(r.comandaId)).total).toBe('50.00');
    expect(await entradasDe(r.comandaId)).toEqual(['25.00', '25.00']);
  });
});
