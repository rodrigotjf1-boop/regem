import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from './vendas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// FIN-R6-05 (auditoria do Financeiro, rodada 6): Manaus, 23h30 de 31/12 — a mesa recebida no PDV (fecharComanda), a mesa encerrada
// pelo garçom com a baixa do acerto (baixarAcerto) e o cancelamento (a saída do estorno) gravavam o caixa em 01/01 (o fuso da
// operação, São Paulo). A data é a do fuso da LOJA, no instante de cada recebimento: a mesa fechada antes da virada com o acerto
// recebido depois entra em dias diferentes. Contra Postgres (TEST_PG_URL); só o `Date` do Node é fixado.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('data-da-loja-r6-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('a data do caixa é a da loja — mesa, acerto do garçom e cancelamento (FIN-R6-05)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: async () => undefined } as any;
  const financeiro = new FinanceiroService(db, auditoria, { imprimirCupomCaixa: async () => ({ enfileirados: 0, aviso: null }) } as any);
  const eventos = new EventEmitter2();
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  const T = randomUUID();
  const P = 'presidente';
  let ator: string;
  let lanche: string;
  const lojas: Record<string, { loja: string; caixa: string; salao: string }> = {};
  const relogio = (iso: string) =>
    jest.useFakeTimers({
      now: new Date(iso),
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
    });
  const diasDe = async (comandaId: string, tipo: string) =>
    (await q(`select to_char(data, 'YYYY-MM-DD') as d from lancamento_caixa where comanda_id = $1 and tipo = $2 order by created_at`, [comandaId, tipo])).map((r) => r.d);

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
    await q(`insert into empresa (id, nome) values ($1, 'teste data da loja r6')`, [T]);
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Presidente', 'presidente') returning id`, [T]);
    [{ id: ator }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Ana', $2) returning id`, [T, funcao]);
    [{ id: lanche }] = await q(`insert into produto (tenant_id, codigo, nome, preco_venda) values ($1, 'M50', 'Mesa', 50) returning id`, [T]);
    for (const [nome, fuso] of [
      ['Manaus', 'America/Manaus'],
      ['Rio', 'America/Sao_Paulo'],
    ]) {
      const [{ id: loja }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, $2, $3) returning id`, [T, nome, fuso]);
      const equip = async (tipo: string, n: string, pdvMain: string | null = null) =>
        (await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, pdv_main_id, ativo) values ($1, $2, $3, $4, $5, $6, true) returning id`, [
          T, loja, tipo, n, randomUUID(), pdvMain,
        ]))[0].id as string;
      const caixa = await equip('pdv', `Caixa ${nome}`);
      const salao = await equip('salao', `Salão ${nome}`, caixa);
      await financeiro.abrirSessao(T, ator, { terminalId: caixa, valorAbertura: 0 });
      lojas[nome] = { loja, caixa, salao };
    }
  });
  afterAll(async () => {
    jest.useRealTimers();
    for (const t of ['producao_pedido', 'acerto_subpdv', 'comanda_pagamento', 'comanda_item_complemento', 'comanda_item', 'lancamento_caixa',
      'movimento_estoque', 'comanda', 'caixa_sessao', 'equipamento', 'produto', 'colaborador', 'funcao', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  const mesa = async (nome: string) => {
    const c: any = await vendas.abrirComanda(T, ator, { unidadeId: lojas[nome].loja });
    await vendas.adicionarItem(T, ator, c.id, { produtoId: lanche, quantidade: 1 }, lojas[nome].caixa);
    return c.id as string;
  };

  it.each([
    ['Manaus', '2026-12-31'],
    ['Rio', '2027-01-01'],
  ])('%s, 03h30 UTC de 01/01: a mesa recebida no PDV e o seu cancelamento entram em %s', async (nome, dia) => {
    const c = await mesa(nome);
    relogio('2027-01-01T03:30:00Z');
    try {
      await vendas.fecharComanda(T, ator, P, c, { forma: 'dinheiro' }, lojas[nome].caixa);
      await vendas.cancelar(T, ator, P, c, { motivo: 'teste da virada', reaproveitado: true }, lojas[nome].caixa);
    } finally {
      jest.useRealTimers();
    }
    expect(await diasDe(c, 'entrada')).toEqual([dia]);
    expect(await diasDe(c, 'saida')).toEqual([dia]); // a saída do estorno, no fuso da loja do movimento
  });

  it.each([
    ['Manaus', '2027-01-01'],
    ['Rio', '2027-01-01'],
  ])('%s: a mesa encerrada pelo garçom antes da virada e o acerto recebido depois — a entrada no dia da BAIXA (%s)', async (nome, dia) => {
    const c = await mesa(nome);
    relogio('2027-01-01T03:00:00Z'); // Manaus 23h00 de 31/12 · Rio 00h00 de 01/01
    try {
      await vendas.fecharComanda(T, ator, P, c, { forma: 'dinheiro' }, lojas[nome].salao);
    } finally {
      jest.useRealTimers();
    }
    const [acerto] = await q(`select id, valor_centavos from acerto_subpdv where comanda_id = $1`, [c]);
    relogio('2027-01-01T04:10:00Z'); // Manaus 00h10 de 01/01 · Rio 01h10 de 01/01
    try {
      await vendas.baixarAcerto(T, ator, P, acerto.id, { recebidoCentavos: Number(acerto.valor_centavos) }, lojas[nome].caixa);
    } finally {
      jest.useRealTimers();
    }
    expect(await diasDe(c, 'entrada')).toEqual([dia]);
  });

  it('Manaus: a mesa encerrada pelo garçom E o acerto baixados às 23h30 de 31/12 ficam em 31/12', async () => {
    const c = await mesa('Manaus');
    relogio('2027-01-01T03:30:00Z');
    try {
      await vendas.fecharComanda(T, ator, P, c, { forma: 'dinheiro' }, lojas.Manaus.salao);
      const [acerto] = await q(`select id, valor_centavos from acerto_subpdv where comanda_id = $1`, [c]);
      await vendas.baixarAcerto(T, ator, P, acerto.id, { recebidoCentavos: Number(acerto.valor_centavos) }, lojas.Manaus.caixa);
    } finally {
      jest.useRealTimers();
    }
    expect(await diasDe(c, 'entrada')).toEqual(['2026-12-31']);
  });
});
