import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { DeliveryService } from '../../delivery/delivery.service';
import { VendasService } from '../../vendas/vendas.service';
import { ProducaoPedidoService } from '../../producao-pedido/producao-pedido.service';
import { FiscalService } from '../../fiscal/fiscal.service';
import { CashbackService } from '../../cashback/cashback.service';
import { AnotaAiService } from './anotaai.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria de Integrações, rodada 4 (02/12/2026), Anota Aí — pelo `sincronizar` de verdade, com o serviço do Delivery de
// verdade (a venda e a cozinha) e o Postgres real; o canal é de mentira (a lista paginada de 25, o detalhe, o aceite).
//  · INT-R4-04: na retomada, o parceiro devolve os mesmos 101 pedidos do dia; os 100 primeiros já eram conhecidos e o último
//    é novo. Antes cada ciclo lia SEMPRE as páginas 1 a 4: em seis ciclos, 24 consultas, zero registros e zero aceites do 101º.
//  · INT-R4-15: a lista e o detalhe de um pedido novo já dizem cancelado (4) ou negado (5), com o aceite automático ligado.
//    Antes o Regem abria a comanda e mandava à cozinha antes de aplicar o cancelamento.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('anotaai-r4-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('Anota Aí — rodada 4 de Integrações (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: async () => undefined } as any;
  const log = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
  const empresas: string[] = [];
  const antes = process.env.EDGE_MODE;

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    // Tabela só-nuvem ausente no banco do CI (montado como servidor local) — o aceite pergunta se a loja tem servidor.
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`).catch((e: any) => {
      if (!['23505', '42P07'].includes(e?.code)) throw e; // corrida do `create table if not exists` em paralelo (ERR-128)
    });
  });
  afterAll(async () => {
    if (antes !== undefined) process.env.EDGE_MODE = antes;
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  /** Os eventos de produção (`producao.evento`) que a venda emitiu. */
  function espiao() {
    const vistos: any[] = [];
    return { vistos, emit: (nome: string, p: any) => (nome === 'producao.evento' && vistos.push(p), true) };
  }

  /** O serviço do Delivery real (a venda e a cozinha de verdade), sem os envios para fora. */
  function delivery(ev: any = { emit: () => true }): DeliveryService {
    const producao = new ProducaoPedidoService(db, auditoria, ev);
    const vendas = new VendasService(db, auditoria, ev, producao, new FiscalService(db, auditoria), {} as any);
    const cashback = new CashbackService(db);
    (cashback as any).estornarPedido = async () => undefined;
    const beneficio = new Proxy({}, { get: () => async () => undefined }) as any;
    const s = new (DeliveryService as any)(
      db, vendas, producao, cashback, beneficio, ev, { flashPedidos: () => undefined },
      undefined, undefined, undefined, undefined, undefined, undefined, auditoria,
    ) as any;
    s.logger = log;
    for (const k of ['dispararWebhook', 'avisarCodigoDeEntrega', 'statusBackCw', 'statusBackIfood', 'statusBackFood99', 'statusBackAnotaAi', 'statusBackOpenDelivery'])
      s[k] = async () => undefined;
    return s as DeliveryService;
  }

  /** Uma loja com a integração do Anota Aí; `autoAceitar` = a loja aceita os pedidos sozinha; `seen` = os já conhecidos. */
  async function loja(autoAceitar: boolean, seen: string[] = []) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste anota ai r4')`, [t]);
    empresas.push(t);
    const [{ id: u }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Centro') returning id`, [t]);
    if (autoAceitar) await q(`insert into delivery_config (tenant_id, auto_aceitar) values ($1, true)`, [t]);
    const [{ id }] = await q(
      `insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, token, config)
       values ($1,$2,'anotaai',true,'loja-1','tok',$3::jsonb) returning id`,
      [t, u, JSON.stringify({ seen })],
    );
    return { id, tenantId: t, unidadeId: u };
  }

  const pedidoAnota = (id: string, check: number) => ({
    _id: id,
    check,
    type: 'DELIVERY',
    customer: { name: 'Cliente de teste', phone: '11999990000' },
    items: [{ name: 'X-Burger', quantity: 1, price: 30, total: 30 }],
    payments: [{ name: 'PIX', online: true, value: 30 }],
    total: 30,
  });

  /**
   * O Anota Aí de mentira: `docs` = a lista (na ordem das páginas, 25 por página), `detalhe` = o check do detalhe (o mesmo
   * da lista quando não dito). O pedido aceito passa a "em produção" (1), como no parceiro. Conta as páginas lidas e os aceites.
   */
  function anota(s: DeliveryService, docs: { id: string; check: number; checkDetalhe?: number }[]) {
    const svc: any = new AnotaAiService(db, s, { emit: () => true } as any);
    svc.logger = log;
    const paginas: number[] = [];
    const aceites: string[] = [];
    const aceitos = new Set<string>();
    const checkDe = (d: { id: string; check: number }) => (aceitos.has(d.id) ? 1 : d.check);
    svc.req = async (_ig: any, path: string, init: any = {}) => {
      const resposta = (corpo: any) => ({ ok: true, status: 200, json: async () => corpo, text: async () => JSON.stringify(corpo) });
      const lista = path.match(/^\/ping\/list\?currentpage=(\d+)/);
      if (lista) {
        const p = Number(lista[1]);
        paginas.push(p);
        return resposta({ info: { docs: docs.slice((p - 1) * 25, p * 25).map((d) => ({ _id: d.id, check: checkDe(d) })) } });
      }
      const get = path.match(/^\/ping\/get\/(.+)$/);
      if (get) {
        const d = docs.find((x) => x.id === get[1]);
        return d ? resposta({ info: pedidoAnota(d.id, aceitos.has(d.id) ? 1 : (d.checkDetalhe ?? d.check)) }) : { ok: false, status: 404, json: async () => ({}), text: async () => '' };
      }
      const aceite = path.match(/^\/order\/accept\/(.+)$/);
      if (aceite && init.method === 'POST') {
        aceites.push(aceite[1]);
        aceitos.add(aceite[1]);
        return resposta({ success: true });
      }
      return resposta({ success: true });
    };
    return { svc, paginas, aceites };
  }

  const pedido = async (t: string, ext: string) =>
    (await q(`select status, comanda_id is not null as "temVenda" from pedido_externo where tenant_id = $1 and canal = 'anotaai' and external_id = $2`, [t, ext]))[0] ?? null;
  const comandas = async (t: string) => Number((await q(`select count(*) as n from comanda where tenant_id = $1`, [t]))[0].n);
  const continuacao = async (igId: string) => (await q(`select config -> 'paginaSeguinte' as p from integracao where id = $1`, [igId]))[0].p;

  describe('INT-R4-04 — o 101º pedido fica fora de todas as consultas', () => {
    it('o cenário do auditor: 100 conhecidos e o 101º novo — ele entra e é aceito UMA vez no 2º ciclo (antes: nunca, em seis)', async () => {
      const conhecidos = Array.from({ length: 100 }, (_, i) => `k${i + 1}-${randomUUID().slice(0, 8)}`);
      const novo = `novo-${randomUUID().slice(0, 8)}`;
      const ig = await loja(false, conhecidos);
      const c = anota(delivery(), [...conhecidos.map((id) => ({ id, check: 1 })), { id: novo, check: 0 }]);
      await c.svc.sincronizar(ig.tenantId);
      expect(c.paginas).toEqual([1, 2, 3, 4]);
      expect(await pedido(ig.tenantId, novo)).toBeNull();
      expect(await continuacao(ig.id)).toBe(5);
      await c.svc.sincronizar(ig.tenantId);
      expect(c.paginas.slice(4)).toEqual([1, 5]); // a página 1 sempre, e a continuação
      expect(await pedido(ig.tenantId, novo)).toEqual({ status: 'novo', temVenda: false });
      expect(c.aceites.filter((a) => a === novo)).toHaveLength(1);
      expect(await continuacao(ig.id)).toBe(2); // a lista acabou: a próxima varredura recomeça
      // Mais quatro ciclos (seis no total, como o auditor): nada se repete.
      for (let i = 0; i < 4; i++) await c.svc.sincronizar(ig.tenantId);
      expect(c.aceites.filter((a) => a === novo)).toHaveLength(1);
      expect(Number((await q(`select count(*) as n from pedido_externo where tenant_id = $1 and external_id = $2`, [ig.tenantId, novo]))[0].n)).toBe(1);
    });

    it('volume maior e reinício no meio: 260 pedidos (259 conhecidos), o último na página 11 entra no 4º ciclo — ⌈(11 − 1) / 3⌉', async () => {
      const conhecidos = Array.from({ length: 259 }, (_, i) => `v${i + 1}-${randomUUID().slice(0, 8)}`);
      const novo = `ultimo-${randomUUID().slice(0, 8)}`;
      const ig = await loja(false, conhecidos);
      const docs = [...conhecidos.map((id) => ({ id, check: 1 })), { id: novo, check: 0 }];
      let ciclos = 0;
      while (!(await pedido(ig.tenantId, novo)) && ciclos < 10) {
        // Cada ciclo numa instância NOVA do serviço (o reinício): a continuação está no banco, não na memória.
        await anota(delivery(), docs).svc.sincronizar(ig.tenantId);
        ciclos++;
      }
      expect(ciclos).toBe(4);
    });

    it('controle: o mesmo pedido novo na posição 100 entra no 1º ciclo', async () => {
      const conhecidos = Array.from({ length: 99 }, (_, i) => `c${i + 1}-${randomUUID().slice(0, 8)}`);
      const novo = `p100-${randomUUID().slice(0, 8)}`;
      const ig = await loja(false, conhecidos);
      const c = anota(delivery(), [...conhecidos.map((id) => ({ id, check: 1 })), { id: novo, check: 0 }, { id: `depois-${randomUUID().slice(0, 8)}`, check: 1 }]);
      await c.svc.sincronizar(ig.tenantId);
      expect(await pedido(ig.tenantId, novo)).toEqual({ status: 'novo', temVenda: false });
      expect(c.aceites.filter((a) => a === novo)).toHaveLength(1);
    });
  });

  describe('INT-R4-15 — pedido que já chega cancelado (4) ou negado (5)', () => {
    for (const check of [4, 5]) {
      it(`check ${check} com o aceite automático LIGADO: entra cancelado, SEM comanda, SEM produção e sem aceite na Anota Aí`, async () => {
        const ig = await loja(true);
        const ext = `t${check}-${randomUUID().slice(0, 8)}`;
        const esp = espiao();
        const c = anota(delivery(esp), [{ id: ext, check }]);
        await c.svc.sincronizar(ig.tenantId);
        expect(await pedido(ig.tenantId, ext)).toEqual({ status: 'cancelado', temVenda: false });
        expect(await comandas(ig.tenantId)).toBe(0); // antes: 1 (a venda aberta e depois desfeita)
        expect(esp.vistos.length).toBe(0); // antes: os eventos de produção do pedido cancelado
        expect(c.aceites).toEqual([]);
      });
    }

    it('a lista ainda diz 0, mas o detalhe (lido depois) diz 4: entra cancelado, sem comanda e sem aceite', async () => {
      const ig = await loja(true);
      const ext = `d4-${randomUUID().slice(0, 8)}`;
      const esp = espiao();
      const c = anota(delivery(esp), [{ id: ext, check: 0, checkDetalhe: 4 }]);
      await c.svc.sincronizar(ig.tenantId);
      expect(await pedido(ig.tenantId, ext)).toEqual({ status: 'cancelado', temVenda: false });
      expect(await comandas(ig.tenantId)).toBe(0);
      expect(esp.vistos.length).toBe(0);
      expect(c.aceites).toEqual([]);
    });

    it('controles: check 4 com o aceite DESLIGADO (cancelado, sem comanda) e check 0 com o aceite LIGADO (aceito uma vez, com a venda)', async () => {
      const desligado = await loja(false);
      const e4 = `off4-${randomUUID().slice(0, 8)}`;
      await anota(delivery(), [{ id: e4, check: 4 }]).svc.sincronizar(desligado.tenantId);
      expect(await pedido(desligado.tenantId, e4)).toEqual({ status: 'cancelado', temVenda: false });
      expect(await comandas(desligado.tenantId)).toBe(0);

      const ligado = await loja(true);
      const e0 = `on0-${randomUUID().slice(0, 8)}`;
      const esp = espiao();
      const c = anota(delivery(esp), [{ id: e0, check: 0 }]);
      await c.svc.sincronizar(ligado.tenantId);
      await c.svc.sincronizar(ligado.tenantId);
      expect(await pedido(ligado.tenantId, e0)).toEqual({ status: 'confirmado', temVenda: true });
      expect(await comandas(ligado.tenantId)).toBe(1);
      expect(esp.vistos.length).toBeGreaterThan(0);
      expect(c.aceites).toEqual([e0]);
    });
  });
});
