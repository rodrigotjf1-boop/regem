import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from './vendas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Migration 618 — desfaz as 8 vendas em dobro de 21/10 a 24/12/2026, aprovadas pelo dono em 24/12 (ERR-1921). Contra o Postgres real.
// O período e os números aprovados são trocados pelos do cenário (fevereiro), numa transação DESFEITA no fim.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('venda-em-dobro-618.spec: sem TEST_PG_URL — PULADO');

const ARQUIVO = join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '618_desfazer_vendas_em_dobro_sem_sinal.sql');
const MOTIVO = 'Venda em dobro: o mesmo pedido foi aceito duas vezes e virou duas vendas (ERR-1921). Desfeita pela migration 618.';

describe('migration 618 (arquivo)', () => {
  const texto = readFileSync(ARQUIVO, 'utf8');
  it('é só da nuvem, não apaga nada e não leva id de cliente ou de venda no repositório', () => {
    expect(texto.split('\n')[0].trim()).toBe('-- @cloud-only');
    expect(texto).not.toMatch(/\bdrop\b|\btruncate\b|^\s*delete\b/im);
    expect(texto).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    for (const trava of ['c_qtd constant integer := 8;', 'c_soma constant numeric := 399.00;']) expect(texto).toContain(trava);
  });
});

descrever('migration 618: desfaz as 8 vendas em dobro aprovadas (ERR-1921)', () => {
  jest.setTimeout(120_000);
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const semAuditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const fiscal = new FiscalService(db, semAuditoria);
  const producao = new ProducaoPedidoService(db, semAuditoria, eventos);
  const vendas = new VendasService(db, semAuditoria, eventos, producao, fiscal, {} as any);
  const auditoria = new AuditoriaService(db);
  // O cenário tem 4 sobras (R$ 37,40 + R$ 52,90 + R$ 41,00 + R$ 26,50), em fevereiro.
  const doCenario = readFileSync(ARQUIVO, 'utf8')
    .replace("'2026-10-21 00:00:00-03'", "'2026-02-10 00:00:00-03'")
    .replace("'2026-12-24 06:00:00-03'", "'2026-02-20 06:00:00-03'")
    .replace('c_qtd constant integer := 8;', 'c_qtd constant integer := 4;')
    .replace(/= 8\b/g, '= 4')
    .replace(/399\.00/g, '157.80');
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  let t = '';
  let u = '';
  let lanche = '';
  let outroLanche = '';
  const v: Record<string, string> = {};

  async function venda(cliente: string, preco: number, criadaEm: string, produtoId = lanche) {
    const r = await vendas.venderExterno(t, null, {
      unidadeId: u,
      cliente,
      forma: 'online',
      origem: 'delivery',
      plataforma: 'anotaai',
      senhaPlataforma: randomUUID().slice(0, 6),
      itens: [{ produtoId, descricao: 'Lanche de teste', quantidade: 1, precoUnitario: preco }],
    } as any);
    await q('update comanda set created_at = $2::timestamptz where id = $1', [r.comandaId, criadaEm]);
    await q('update producao_pedido set created_at = $2::timestamptz where comanda_id = $1', [r.comandaId, criadaEm]);
    await q('update lancamento_caixa set data = $2::date where comanda_id = $1', [r.comandaId, criadaEm.slice(0, 10)]);
    return r.comandaId as string;
  }
  async function pedido(comandaId: string, criadoEm: string, status = 'concluido') {
    const [p] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, cliente_nome, tipo, status, itens, total, comanda_id, criado_em)
       values ($1,$2,'anotaai',$3,'Cliente de teste','entrega',$4,'[]'::jsonb,0,$5,$6::timestamptz) returning id`,
      [t, u, randomUUID(), status, comandaId, criadoEm],
    );
    return p.id as string;
  }

  beforeAll(async () => {
    await pool
      .query(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
      .catch((e: any) => {
        if (!['23505', '42P07'].includes(e?.code)) throw e;
      });
    t = (await q(`insert into empresa (nome) values ('teste migration 618') returning id`))[0].id;
    u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja') returning id`, [t]))[0].id;
    const produto = async (codigo: string) =>
      (await q(`insert into produto (tenant_id, codigo, nome, preco_venda, vai_para_producao) values ($1,$2,'Lanche de teste','37.40',true) returning id`, [t, codigo]))[0].id;
    lanche = await produto('D618');
    outroLanche = await produto('E618');

    // A: a loja aceitou, e a nuvem aceitou de novo 3 minutos depois.
    v.sobraA = await venda('Ana', 37.4, '2026-02-13 19:42:47-03');
    v.gemeaA = await venda('Ana', 37.4, '2026-02-13 19:45:49-03');
    v.pedidoA = await pedido(v.gemeaA, '2026-02-13 19:38:50-03');
    // B: o pedido foi cancelado depois, com a venda dele; a sobra ficou.
    v.sobraB = await venda('Bia', 52.9, '2026-02-14 21:47:38-03');
    v.gemeaB = await venda('Bia', 52.9, '2026-02-14 22:25:49-03');
    v.pedidoB = await pedido(v.gemeaB, '2026-02-14 21:47:12-03', 'cancelado');
    await q(`update comanda set status = 'cancelada', cancelada_em = '2026-02-14 23:00:00-03', motivo_cancelamento = 'cliente desistiu' where id = $1`, [v.gemeaB]);
    // C: sem cartão na cozinha, a nuvem só aceitou de novo 4 horas depois, e o pedido entrou 1 segundo depois da sobra.
    v.sobraC = await venda('Caio', 41, '2026-02-15 21:12:45-03');
    v.gemeaC = await venda('Caio', 41, '2026-02-16 01:33:46-03');
    v.pedidoC = await pedido(v.gemeaC, '2026-02-15 21:12:46-03');
    await q('delete from producao_pedido where comanda_id = $1', [v.sobraC]);
    // D: dois aceites da nuvem, com 0,3 segundo entre eles, e nenhuma das duas com cartão.
    v.sobraD = await venda('Dora', 26.5, '2026-02-12 21:22:57.054-03');
    v.gemeaD = await venda('Dora', 26.5, '2026-02-12 21:22:57.389-03');
    v.pedidoD = await pedido(v.gemeaD, '2026-02-12 21:17:28-03');
    await q('delete from producao_pedido where comanda_id = any($1::uuid[])', [[v.sobraD, v.gemeaD]]);

    // O que NÃO pode mudar: outro cliente, outros itens com o mesmo total, pedido de 4 horas antes e venda fora do período.
    v.outroCliente = await venda('Dani', 33, '2026-02-16 20:00:00-03');
    v.gemeaCliente = await venda('Edu', 33, '2026-02-16 20:00:30-03');
    await pedido(v.gemeaCliente, '2026-02-16 19:59:50-03');
    v.outrosItens = await venda('Fabi', 34, '2026-02-17 20:00:00-03');
    v.gemeaItens = await venda('Fabi', 34, '2026-02-17 20:00:30-03', outroLanche);
    await pedido(v.gemeaItens, '2026-02-17 19:59:50-03');
    v.longe = await venda('Gil', 35, '2026-02-18 20:00:00-03');
    v.gemeaLonge = await venda('Gil', 35, '2026-02-18 15:58:00-03');
    await pedido(v.gemeaLonge, '2026-02-18 15:57:00-03');
    v.foraDoPeriodo = await venda('Hugo', 36, '2026-02-21 20:00:00-03');
    v.gemeaFora = await venda('Hugo', 36, '2026-02-21 20:03:00-03');
    await pedido(v.gemeaFora, '2026-02-21 19:59:50-03');
    await auditoria.registrar({ tenantId: t, atorId: null, atorPerfil: 'presidente', tipo: 'venda', acao: 'teste_antes', detalhe: {} } as any);
  });
  afterAll(async () => {
    for (const tb of ['producao_pedido', 'pedido_externo', 'lancamento_caixa', 'comanda_item', 'comanda', 'produto', 'unidade'])
      await pool.query(`delete from ${tb} where tenant_id = $1`, [t]).catch(() => {});
    await pool.end();
  }, 120_000);

  async function naTransacao(fn: (c: any) => Promise<void>) {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await fn(c);
    } finally {
      await c.query('rollback').catch(() => {});
      c.release();
    }
  }

  it.each([
    ['outra soma', (s: string) => s.replace(/157\.80/g, '157.81'), async () => undefined],
    ['outra quantidade', (s: string) => s.replace('c_qtd constant integer := 4;', 'c_qtd constant integer := 5;'), async () => undefined],
    ['uma sobra sem a entrada no caixa', (s: string) => s, (c: any) => c.query('delete from lancamento_caixa where comanda_id = $1', [v.sobraA])],
    [
      'uma sobra com pagamento',
      (s: string) => s,
      (c: any) => c.query(`insert into comanda_pagamento (tenant_id, comanda_id, forma, valor) values ($1, $2, 'Pix', 37.4)`, [t, v.sobraA]),
    ],
    [
      'uma sobra que casa com dois pedidos',
      (s: string) => s,
      (c: any) =>
        c.query(
          `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, cliente_nome, tipo, status, itens, total, comanda_id, criado_em)
           values ($1, $2, 'anotaai', $3, 'Cliente de teste', 'entrega', 'concluido', '[]'::jsonb, 0, $4, '2026-02-13 19:40:00-03')`,
          [t, u, randomUUID(), v.gemeaA],
        ),
    ],
  ] as [string, (s: string) => string, (c: any) => Promise<unknown>][])('%s: recusa sem gravar nada', async (_nome, muda, antes) => {
    await naTransacao(async (c) => {
      await antes(c);
      await expect(c.query(muda(doCenario))).rejects.toThrow('nada foi gravado');
    });
    expect((await q('select status from comanda where id = $1', [v.sobraA]))[0].status).toBe('fechada');
  });

  it('cancela as sobras na data da venda, estorna cada entrada, mantém o pedido e a corrente da auditoria; a 2ª vez não muda nada', async () => {
    await naTransacao(async (c) => {
      const ler = async (s: string, p: any[] = []) => (await c.query(s, p)).rows;
      const resultado: any = await c.query(doCenario);
      const conferencia = (Array.isArray(resultado) ? resultado[resultado.length - 1] : resultado).rows[0];
      expect(conferencia).toMatchObject({ ok: true, elos_quebrados: '0' });

      const situacao = async (id: string) =>
        (await ler(`select status, motivo_cancelamento, cancelada_em = created_at as na_data from comanda where id = $1`, [id]))[0];
      for (const id of [v.sobraA, v.sobraB, v.sobraC, v.sobraD])
        expect(await situacao(id)).toEqual({ status: 'cancelada', motivo_cancelamento: MOTIVO, na_data: true });
      for (const id of [v.gemeaA, v.gemeaC, v.gemeaD, v.outroCliente, v.gemeaCliente, v.outrosItens, v.gemeaItens, v.longe, v.gemeaLonge, v.foraDoPeriodo, v.gemeaFora])
        expect((await situacao(id)).status).toBe('fechada');
      expect((await situacao(v.gemeaB)).motivo_cancelamento).toBe('cliente desistiu'); // o cancelamento dela é o do pedido
      for (const [p, g] of [[v.pedidoA, v.gemeaA], [v.pedidoB, v.gemeaB], [v.pedidoC, v.gemeaC], [v.pedidoD, v.gemeaD]])
        expect((await ler('select comanda_id from pedido_externo where id = $1', [p]))[0].comanda_id).toBe(g);

      for (const [id, valor, data] of [
        [v.sobraA, '37.40', '2026-02-13'],
        [v.sobraB, '52.90', '2026-02-14'],
        [v.sobraC, '41.00', '2026-02-15'],
        [v.sobraD, '26.50', '2026-02-12'],
      ]) {
        const linhas = await ler(
          `select s.valor, to_char(s.data, 'YYYY-MM-DD') as data, s.forma = e.forma as mesma_forma, s.sessao_id
             from lancamento_caixa s join lancamento_caixa e on e.id = s.estorno_de where s.comanda_id = $1 and s.tipo = 'saida'`,
          [id],
        );
        expect(linhas).toEqual([{ valor, data, mesma_forma: true, sessao_id: null }]);
      }
      expect((await ler('select status from producao_pedido where comanda_id = $1', [v.sobraA])).map((x: any) => x.status)).toEqual(['cancelado']);
      // A corrente inteira refeita pelo serviço (o resumo de cada linha, o encadeamento e a cabeça), também com uma linha dele depois.
      const doServico = new AuditoriaService(drizzle(c, { schema }) as any);
      expect(await doServico.verificarCadeia(t)).toEqual({ ok: true, total: 5, quebras: [] });
      await doServico.registrarNaTransacao(drizzle(c, { schema }), { tenantId: t, atorPerfil: 'presidente', tipo: 'venda', acao: 'teste_depois' });
      expect(await doServico.verificarCadeia(t)).toEqual({ ok: true, total: 6, quebras: [] });

      const conta = async () => (await ler(
        `select (select count(*) from lancamento_caixa where tenant_id = $1 and tipo = 'saida')::int as estornos,
                (select count(*) from audit_log where tenant_id = $1)::int as auditoria`,
        [t],
      ))[0];
      const antes = await conta();
      await c.query(doCenario);
      expect(await conta()).toEqual(antes);
    });
  });
});
