import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { TefService } from './tef.service';
import { TefController } from './tef.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO FINANCEIRO, RODADA 4 (29/11/2026) — a aprovação da maquininha e a venda, contra Postgres (TEST_PG_URL):
//  • FIN-R4-01: o pedido guardado (F8) durante a espera da maquininha virava uma SEGUNDA venda com a mesma aprovação — o vínculo
//    da segunda apagava o da primeira (R$ 91,80 em duas comandas com um cartão de R$ 45,90).
//  • FIN-R4-03: a cobrança do balcão nascia sem loja e a maquininha de OUTRA filial, consultando antes, a levava.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('tef-venda-filial-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('a aprovação da maquininha, a venda e a filial (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: async () => undefined } as any;
  const financeiro = new FinanceiroService(db, auditoria, { imprimirCupomCaixa: async () => ({ enfileirados: 0, aviso: null }) } as any);
  const eventos = new EventEmitter2();
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  const tef = new TefService(db, auditoria);
  const ctrl = new TefController(tef) as any; // `as any`: a spec também roda contra o código antigo (a prova de que falhava)
  const T = randomUUID(); // a rede: duas filiais
  const U = randomUUID(); // a empresa de uma loja só
  let ator: string;
  let lojaA: string;
  let lojaB: string;
  let caixaA: string;
  let lanche: string;
  let lojaU: string;
  const P = 'presidente';
  const usuario = () => ({ tenantId: T, colaboradorId: ator, categoria: P }) as any;
  const agente = (tenantId: string, unidadeId: string | null) => ({ tenantId, unidadeId, equipamentoId: randomUUID(), token: 'x' }) as any;
  const aprovar = async (id: string, nsu: string) => tef.resultado(T, id, { status: 'aprovado', nsu });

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
    await q(`insert into empresa (id, nome) values ($1, 'teste tef filial'), ($2, 'teste tef loja única')`, [T, U]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Filial A') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Filial B') returning id`, [T]);
    [{ id: lojaU }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Única') returning id`, [U]);
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Presidente', 'presidente') returning id`, [T]);
    [{ id: ator }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Ana', $2) returning id`, [T, funcao]);
    [{ id: lanche }] = await q(`insert into produto (tenant_id, codigo, nome, preco_venda) values ($1, 'L4590', 'Lanche', 45.90) returning id`, [T]);
    [{ id: caixaA }] = await q(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo) values ($1, $2, 'pdv', 'Caixa A', $3, true) returning id`,
      [T, lojaA, randomUUID()],
    );
    await financeiro.abrirSessao(T, ator, { terminalId: caixaA, valorAbertura: 0 });
    // A maquininha LIGADA na rede (a cobrança nova só nasce com ela ligada — FIN-R5-03, rodada 6).
    await q(`insert into tef_config (tenant_id, unidade_id, ativo, provedor) values ($1, null, true, 'mock')`, [T]);
  });
  afterAll(async () => {
    for (const t of ['pagamento_tef', 'producao_pedido', 'comanda_pagamento', 'comanda_item_complemento', 'comanda_item', 'lancamento_caixa',
      'movimento_estoque', 'comanda', 'caixa_sessao', 'equipamento', 'produto', 'colaborador', 'funcao', 'unidade'])
      for (const e of [T, U]) await q(`delete from ${t} where tenant_id = $1`, [e]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [[T, U]]).catch(() => undefined);
    await pool.end();
  });

  const venda = (chave: string, tefPagamentoIds?: string[]) =>
    vendas.vendaBalcao(
      T,
      ator,
      P,
      { itens: [{ produtoId: lanche, quantidade: 1 }], pagamentos: [{ forma: 'debito', valor: 45.9 }], idempotencyKey: chave, tefPagamentoIds } as any,
      caixaA,
    );

  it('FIN-R4-01: a 2ª venda com a MESMA aprovação (o pedido guardado durante a espera) é recusada — uma venda, uma aprovação', async () => {
    // A venda fecha com a MESMA chave com que cobrou (o PDV — rodada 11: a aprovação é da venda da chave dela).
    const chave1 = randomUUID();
    const pag: any = await ctrl.criar(usuario(), caixaA, { valor: 45.9, forma: 'debito', chave: `${chave1}:p0:aaaa1111` });
    await aprovar(pag.id, '4001');
    const r1: any = await venda(chave1, [pag.id]);
    expect(r1.comandaId).toBeTruthy();
    // A repetição da MESMA venda (mesma chave, a resposta se perdeu) segue idempotente.
    expect(await venda(chave1, [pag.id])).toMatchObject({ comandaId: r1.comandaId, idempotente: true });
    // O pedido retomado da espera vem com OUTRA chave de venda e a mesma aprovação.
    const erro: any = await venda(randomUUID(), [pag.id]).catch((e: any) => e);
    expect(erro?.getStatus?.()).toBe(409);
    expect(erro.getResponse()).toMatchObject({ code: 'TEF_JA_VINCULADO' });
    const vendasFeitas = await q(`select count(*)::int as n from comanda where tenant_id = $1`, [T]);
    expect(vendasFeitas[0].n).toBe(1);
    expect((await q(`select comanda_id from pagamento_tef where id = $1`, [pag.id]))[0].comanda_id).toBe(r1.comandaId);
  });

  it('FIN-R4-01: o vínculo depois da venda não move uma aprovação já ligada a outra venda (409); ligar de novo à mesma vale', async () => {
    // A cobrança nasce com a venda (rodada 12: sem a venda e a parcela na chave, nenhuma nasce); a venda a liga; o vínculo depois (o do
    // servidor antigo, `POST …/vincular`) repetido na MESMA venda vale, em outra venda não.
    const k1 = randomUUID();
    const pag: any = await ctrl.criar(usuario(), caixaA, { valor: 45.9, forma: 'debito', chave: `${k1}:p0:bbbb2222` });
    await aprovar(pag.id, '4002');
    const r1: any = await venda(k1, [pag.id]);
    const r2: any = await venda(randomUUID());
    await expect(ctrl.vincular(usuario(), pag.id, { comandaId: r1.comandaId })).resolves.toEqual({ ok: true });
    await expect(ctrl.vincular(usuario(), pag.id, { comandaId: r1.comandaId })).resolves.toEqual({ ok: true });
    const erro: any = await ctrl.vincular(usuario(), pag.id, { comandaId: r2.comandaId }).catch((e: any) => e);
    expect(erro?.getStatus?.()).toBe(409);
    expect((await q(`select comanda_id from pagamento_tef where id = $1`, [pag.id]))[0].comanda_id).toBe(r1.comandaId);
  });

  it.each([
    ['o agente da filial B consulta primeiro', 'B'],
    ['o agente da filial A consulta primeiro', 'A'],
  ])('FIN-R4-03: a cobrança do PDV da filial A só vai à maquininha da A (%s)', async (_n, primeiro) => {
    const pag: any = await ctrl.criar(usuario(), caixaA, { valor: 45.9, forma: 'debito', chave: `${randomUUID()}:p0:${primeiro}cccc333` });
    expect((await q(`select unidade_id from pagamento_tef where id = $1`, [pag.id]))[0].unidade_id).toBe(lojaA);
    const ordem = primeiro === 'B' ? [lojaB, lojaA] : [lojaA, lojaB];
    const recebeu: Record<string, boolean> = {};
    for (const loja of ordem) recebeu[loja] = ((await ctrl.pendentes(agente(T, loja))) as any[]).some((p) => p.id === pag.id);
    expect(recebeu).toEqual({ [lojaA]: true, [lojaB]: false });
  });

  it('FIN-R4-03: a cobrança antiga SEM loja numa rede de várias lojas não vai a nenhuma maquininha (fica para conferência)', async () => {
    // (com a venda gravada: o assunto aqui é a LOJA — a cobrança sem venda gravada para a loja, rodada 12, e tem o teste dela)
    const [{ id }] = await q(
      `insert into pagamento_tef (tenant_id, valor, forma, status, chave_venda, parcela) values ($1, 10, 'debito', 'pendente', gen_random_uuid()::text, 0) returning id`,
      [T],
    );
    for (const loja of [lojaB, lojaA, null]) expect(((await ctrl.pendentes(agente(T, loja))) as any[]).some((p) => p.id === id)).toBe(false);
    expect((await q(`select status from pagamento_tef where id = $1`, [id]))[0].status).toBe('pendente');
  });

  it('FIN-R4-03: na empresa de UMA loja, a cobrança antiga sem loja ainda vai ao agente dela', async () => {
    const [{ id }] = await q(
      `insert into pagamento_tef (tenant_id, valor, forma, status, chave_venda, parcela) values ($1, 10, 'debito', 'pendente', gen_random_uuid()::text, 0) returning id`,
      [U],
    );
    expect(((await ctrl.pendentes(agente(U, lojaU))) as any[]).some((p) => p.id === id)).toBe(true);
  });

  // RODADA 8 — FIN-R4-03 (condição vizinha): o lote é do disco do agente. O estado recuperado no PC da filial B (a cópia do disco,
  // a restauração) pede o MESMO lote: a releitura do lote filtrava só empresa, situação e lote — a B recebia a cobrança reservada
  // da A e a confirmava para o pinpad dela. Agora a releitura e a confirmação levam o mesmo filtro da loja da 1ª reserva.
  it('FIN-R4-03 (rodada 8): o estado do agente da filial A restaurado na B pede o mesmo lote — a B não recebe nem confirma a cobrança da A', async () => {
    const pag: any = await ctrl.criar(usuario(), caixaA, { valor: 45.9, forma: 'debito', chave: `${randomUUID()}:p0:lote8aaa` });
    const lote = `lote-${randomUUID()}`;
    const daA: any[] = await ctrl.pendentes(agente(T, lojaA), lote); // a resposta à A se perdeu; o disco da A foi restaurado na B
    expect(daA.map((p) => p.id)).toContain(pag.id);
    const naB: any[] = await ctrl.pendentes(agente(T, lojaB), lote);
    expect(naB.some((p) => p.id === pag.id)).toBe(false);
    expect(await ctrl.recebido(agente(T, lojaB), lote, { ids: [pag.id] })).toEqual({ confirmadas: [] });
    expect((await q(`select reserva_confirmada_em from pagamento_tef where id = $1`, [pag.id]))[0].reserva_confirmada_em).toBeNull();
    // A filial A, com o mesmo lote, recebe a dela de novo e confirma.
    expect(((await ctrl.pendentes(agente(T, lojaA), lote)) as any[]).map((p) => p.id)).toContain(pag.id);
    expect(await ctrl.recebido(agente(T, lojaA), lote, { ids: [pag.id] })).toEqual({ confirmadas: [pag.id] });
    await q(`update pagamento_tef set status = 'cancelado' where id = $1`, [pag.id]);
  });

  it('FIN-R4-03 (rodada 8): na empresa de UMA loja, a releitura do lote e a confirmação seguem valendo (com e sem a loja na cobrança)', async () => {
    const [{ id: semLoja }] = await q(
      `insert into pagamento_tef (tenant_id, valor, forma, status, criado_em, chave_venda, parcela) values ($1, 10, 'debito', 'pendente', now() - interval '2 seconds', gen_random_uuid()::text, 0) returning id`,
      [U],
    );
    const [{ id: daLoja }] = await q(`insert into pagamento_tef (tenant_id, unidade_id, valor, forma, status, chave_venda, parcela) values ($1, $2, 12, 'debito', 'pendente', gen_random_uuid()::text, 0) returning id`, [
      U,
      lojaU,
    ]);
    const lote = `lote-${randomUUID()}`;
    const ids = (l: any[]) => l.map((p) => p.id).sort();
    const primeira: any[] = await ctrl.pendentes(agente(U, lojaU), lote);
    expect(ids(primeira)).toEqual([semLoja, daLoja].sort());
    expect(ids(await ctrl.pendentes(agente(U, lojaU), lote))).toEqual(ids(primeira)); // a repetição: as mesmas
    expect((await ctrl.recebido(agente(U, lojaU), lote, { ids: [semLoja, daLoja] })).confirmadas.sort()).toEqual([semLoja, daLoja].sort());
  });
});
