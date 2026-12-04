import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { DeliveryService } from '../../delivery/delivery.service';
import { VendasService } from '../../vendas/vendas.service';
import { ProducaoPedidoService } from '../../producao-pedido/producao-pedido.service';
import { FiscalService } from '../../fiscal/fiscal.service';
import { CashbackService } from '../../cashback/cashback.service';
import { OpenDeliveryService } from './open-delivery.service';
import { OpenDeliveryPoller } from './open-delivery.poller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria de Integrações R1 do prompt único (04/12/2026), Delivery Direto, pelo poller de verdade com o serviço do Delivery de
// verdade e o Postgres real; o canal é de mentira (os eventos, o detalhe com o `lastEvent`, a confirmação de leitura e o
// `POST /confirm`).
//  · INT-R1-56 — o CREATED cujo detalhe já diz CANCELLED (o CANCELLED no mesmo lote, depois) abria a venda com o aceite automático
//    e mandava o POST de confirmação ao canal; com o aceite desligado, o POST saía assim mesmo.
//  · INT-R1-58 — confirmação 202 e o ACK falhando uma vez: o CREATED reenviado confirmava de novo (dois POSTs, dois registros).
//  · INT-R1-63 — o detalhe com 404 persistente ("ID inválido ou pedido expirado") deixava o evento em repetição para sempre.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('entrada-do-pedido-r2-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const pedidoOD = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  displayId: '71',
  type: 'DELIVERY',
  customer: { name: 'Cliente de teste' },
  items: [{ name: 'Pizza', quantity: 1, unitPrice: { value: 40, currency: 'BRL' }, totalPrice: { value: 40, currency: 'BRL' } }],
  total: { itemsPrice: { value: 40, currency: 'BRL' }, otherFees: { value: 0, currency: 'BRL' }, discount: { value: 0, currency: 'BRL' }, orderAmount: { value: 40, currency: 'BRL' } },
  payments: { prepaid: 40, pending: 0, methods: [{ value: 40, currency: 'BRL', type: 'PREPAID', method: 'PIX' }] },
  ...extra,
});
const resposta = (status: number, corpo?: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => corpo ?? {}, text: async () => JSON.stringify(corpo ?? {}) }) as any;

descrever('Delivery Direto — a entrada do pedido (rodada 2, Postgres, loja só na nuvem)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: async () => undefined } as any;
  const log = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
  const empresas: string[] = [];
  const antes = process.env.EDGE_MODE;

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`).catch((e: any) => {
      if (!['23505', '42P07'].includes(e?.code)) throw e; // corrida do `create table if not exists` em paralelo (ERR-128)
    });
  });
  afterEach(() => jest.restoreAllMocks());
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
    for (const k of ['dispararWebhook', 'avisarCodigoDeEntrega', 'statusBackCw', 'statusBackIfood', 'statusBackFood99', 'statusBackAnotaAi'])
      s[k] = async () => undefined;
    return s as DeliveryService;
  }
  async function loja(autoAceitar: boolean) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste entrada Delivery Direto R2')`, [t]);
    empresas.push(t);
    const [{ id: u }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Centro') returning id`, [t]);
    if (autoAceitar) await q(`insert into delivery_config (tenant_id, auto_aceitar) values ($1, true)`, [t]);
    const [{ id }] = await q(
      `insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, client_id, client_secret, config)
       values ($1,$2,'delivery_direto',true,'https://od.exemplo/v1','cli','seg','{}') returning id`,
      [t, u],
    );
    return { id, tenantId: t, unidadeId: u, canal: 'delivery_direto', baseUrl: 'https://od.exemplo/v1', clientId: 'cli', clientSecret: 'seg', token: null, config: {} };
  }
  const situacao = async (t: string, ext: string) =>
    (await q(`select status, comanda_id is not null as "temVenda" from pedido_externo where tenant_id = $1 and canal = 'delivery_direto' and external_id = $2`, [t, ext]))[0] ?? null;
  const comandas = async (t: string) => Number((await q(`select count(*) as n from comanda where tenant_id = $1`, [t]))[0].n);
  const envios = async (t: string) => q(`select acao, resultado, motivo from pedido_envio where tenant_id = $1 order by criado_em, id`, [t]);
  const config = async (igId: string) => (await q(`select config from integracao where id = $1`, [igId]))[0].config;

  /**
   * O poller com o canal de mentira. `detalhe(n)` = a n-ésima resposta do `GET /orders/{id}` (o objeto do pedido, ou o HTTP);
   * `confirmar(n)` = o HTTP do n-ésimo `POST /confirm`; `ackFalha` = quantas confirmações de leitura falham antes de passar.
   */
  function canal(ig: any, s: DeliveryService, o: { detalhe?: (n: number, id: string) => any; confirmar?: (n: number) => number; ackFalha?: number; logger?: any } = {}) {
    const od: any = new OpenDeliveryService(db);
    od.logger = log;
    const chamadas = { confirm: 0, detalhe: 0 };
    const reconhecidos: string[] = [];
    let ackFalha = o.ackFalha ?? 0;
    let lote: any[] = [];
    od.integracoesAtivas = async () => [ig];
    od.polling = async () => lote;
    od.acknowledge = async (_ig: any, evs: any[]) => {
      if (evs.length && ackFalha > 0) {
        ackFalha--;
        return { confirmados: 0, falharam: evs.length };
      }
      reconhecidos.push(...evs.map((e) => e.eventId));
      return { confirmados: evs.length, falharam: 0 };
    };
    od.req = async (_ig: any, path: string, init: any = {}) => {
      if (/\/orders\/[^/]+\/confirm$/.test(path)) return resposta((o.confirmar ?? (() => 202))(++chamadas.confirm));
      const m = /^\/orders\/([^/]+)$/.exec(path);
      if (m && (init.method ?? 'GET') === 'GET') {
        const r = (o.detalhe ?? ((_n: number, id: string) => pedidoOD(id, { lastEvent: 'CREATED' })))(++chamadas.detalhe, m[1]);
        return typeof r === 'number' ? resposta(r) : resposta(200, r);
      }
      throw new Error(`rota inesperada no teste: ${path}`);
    };
    const p = new OpenDeliveryPoller(od, s);
    (p as any).logger = o.logger ?? log;
    const volta = async (evs: any[], agora?: number) => {
      const relogio = agora != null ? jest.spyOn(Date, 'now').mockReturnValue(agora) : null;
      lote = evs;
      reconhecidos.length = 0;
      try {
        await p.tick();
      } finally {
        relogio?.mockRestore();
      }
      return [...reconhecidos];
    };
    return { od, volta, chamadas };
  }
  const ev = (eventId: string, eventType: string, orderId: string) => ({ eventId, eventType, orderId });

  describe('INT-R1-56 — o cancelado que o detalhe já mostra decide antes do aceite e da confirmação', () => {
    it('o cenário do auditor (aceite automático LIGADO): CREATED e CANCELLED no mesmo lote, detalhe CANCELLED → cancelado sem venda, sem produção e sem POST de confirmação', async () => {
      const ig = await loja(true);
      const ext = `od-${randomUUID()}`;
      const esp = espiao();
      const c = canal(ig, delivery(esp), { detalhe: (_n, id) => pedidoOD(id, { lastEvent: 'CANCELLED' }) });
      expect(await c.volta([ev('e1', 'CREATED', ext), ev('e2', 'CANCELLED', ext)])).toEqual(['e1', 'e2']);
      expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'cancelado', temVenda: false });
      expect(await comandas(ig.tenantId)).toBe(0); // antes: 1 (a venda aberta e depois desfeita)
      expect(esp.vistos.length).toBe(0); // antes: os eventos de produção do pedido cancelado
      expect(c.chamadas.confirm).toBe(0); // antes: 1 POST de confirmação de um pedido cancelado
      expect((await config(ig.id)).canceladosAntesDoPedido ?? {}).toEqual({}); // a guarda foi consumida
    });

    it('com o aceite automático DESLIGADO: nenhum POST de confirmação (antes: saía assim mesmo)', async () => {
      const ig = await loja(false);
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, delivery(), { detalhe: (_n, id) => pedidoOD(id, { lastEvent: 'CANCELLED' }) });
      expect(await c.volta([ev('e1', 'CREATED', ext), ev('e2', 'CANCELLED', ext)])).toEqual(['e1', 'e2']);
      expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'cancelado', temVenda: false });
      expect(c.chamadas.confirm).toBe(0);
    });

    it('o CREATED sozinho com o detalhe já CANCELLED (o CANCELLED ainda não chegou): entra cancelado, sem venda e sem confirmação', async () => {
      const ig = await loja(true);
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, delivery(), { detalhe: (_n, id) => pedidoOD(id, { lastEvent: 'CANCELLED' }) });
      expect(await c.volta([ev('e1', 'CREATED', ext)])).toEqual(['e1']);
      expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'cancelado', temVenda: false });
      expect(await comandas(ig.tenantId)).toBe(0);
      expect(c.chamadas.confirm).toBe(0);
    });

    it('controle (o detalhe em CREATED): aceito com a venda e confirmado no canal uma vez', async () => {
      const ig = await loja(true);
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, delivery());
      expect(await c.volta([ev('e1', 'CREATED', ext)])).toEqual(['e1']);
      expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'confirmado', temVenda: true });
      expect(c.chamadas.confirm).toBe(1);
    });
  });

  describe('INT-R1-58 — o CREATED reenviado depois do ACK que falhou não confirma de novo', () => {
    it('o cenário do auditor: 202 na confirmação, o ACK falha uma vez, o evento volta com lastEvent=CONFIRMED → UM POST e UM registro (antes: dois)', async () => {
      const ig = await loja(false);
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, delivery(), { ackFalha: 1, detalhe: (n, id) => pedidoOD(id, { lastEvent: n === 1 ? 'CREATED' : 'CONFIRMED' }) });
      expect(await c.volta([ev('e1', 'CREATED', ext)])).toEqual([]); // o ACK falhou: o evento volta
      expect(await c.volta([ev('e1', 'CREATED', ext)])).toEqual(['e1']); // só o ACK se repete
      expect(c.chamadas.confirm).toBe(1);
      expect((await envios(ig.tenantId)).filter((e: any) => e.acao === 'confirm')).toMatchObject([{ resultado: 'enviado' }]);
    });

    it('o mesmo sem o lastEvent no detalhe: o progresso guardado no Regem basta — um POST só', async () => {
      const ig = await loja(false);
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, delivery(), { ackFalha: 1, detalhe: (_n, id) => pedidoOD(id) });
      await c.volta([ev('e1', 'CREATED', ext)]);
      expect(await c.volta([ev('e1', 'CREATED', ext)])).toEqual(['e1']);
      expect(c.chamadas.confirm).toBe(1);
      expect((await envios(ig.tenantId)).filter((e: any) => e.acao === 'confirm')).toHaveLength(1);
    });

    it('o detalhe que já chega CONFIRMED (confirmado fora do Regem): nenhum POST, e o registro diz que nada saiu', async () => {
      const ig = await loja(false);
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, delivery(), { detalhe: (_n, id) => pedidoOD(id, { lastEvent: 'CONFIRMED' }) });
      expect(await c.volta([ev('e1', 'CREATED', ext)])).toEqual(['e1']);
      expect(c.chamadas.confirm).toBe(0);
      expect((await envios(ig.tenantId)).filter((e: any) => e.acao === 'confirm')).toMatchObject([{ resultado: 'nao_enviado' }]);
    });

    it('controle (o 1º ACK passa): um POST, um registro', async () => {
      const ig = await loja(false);
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, delivery());
      expect(await c.volta([ev('e1', 'CREATED', ext)])).toEqual(['e1']);
      expect(c.chamadas.confirm).toBe(1);
      expect((await envios(ig.tenantId)).filter((e: any) => e.acao === 'confirm')).toHaveLength(1);
    });
  });

  describe('INT-R1-63 — o detalhe com 404 persistente encerra o evento de forma rastreável', () => {
    it('o cenário do auditor: 404 nas consultas — sem ACK enquanto pode ser o detalhe ainda não pronto; persistente (3 consultas em 5 min) → reconhecido, com o rastro e o erro no log (antes: repetição para sempre)', async () => {
      const ig = await loja(false);
      const ext = `od-${randomUUID()}`;
      const erros: string[] = [];
      const c = canal(ig, delivery(), { detalhe: () => 404, logger: { ...log, error: (m: any) => void erros.push(String(m)) } });
      const T = Date.now();
      expect(await c.volta([ev('e1', 'CREATED', ext)], T)).toEqual([]);
      expect(await c.volta([ev('e1', 'CREATED', ext)], T + 30_000)).toEqual([]);
      expect(await c.volta([ev('e1', 'CREATED', ext)], T + 60_000)).toEqual([]); // 3 consultas, mas há só 1 min
      expect((await config(ig.id)).detalhes404[ext]).toMatchObject({ vezes: 3, evento: 'e1' });
      expect(await c.volta([ev('e1', 'CREATED', ext)], T + 5 * 60_000 + 1)).toEqual(['e1']); // persistente: reconhecido
      expect(c.chamadas.detalhe).toBe(4);
      expect(await situacao(ig.tenantId, ext)).toBeNull();
      expect((await config(ig.id)).detalhes404[ext]).toMatchObject({ vezes: 4, encerradoEmMs: expect.any(Number) }); // o rastro
      expect(erros.some((m) => m.includes(ext) && m.includes('404 em 4 consultas'))).toBe(true);
      // O canal reenvia o mesmo evento depois do ACK: reconhecido de novo, sem recontar.
      expect(await c.volta([ev('e1', 'CREATED', ext)], T + 6 * 60_000)).toEqual(['e1']);
      expect((await config(ig.id)).detalhes404[ext].vezes).toBe(4);
    });

    it('controle (503 e depois 200): a falha passageira segue sem prazo; o pedido entra e o evento é reconhecido, sem contagem de 404', async () => {
      const ig = await loja(false);
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, delivery(), { detalhe: (n, id) => (n === 1 ? 503 : pedidoOD(id, { lastEvent: 'CREATED' })) });
      expect(await c.volta([ev('e1', 'CREATED', ext)])).toEqual([]);
      expect(await c.volta([ev('e1', 'CREATED', ext)])).toEqual(['e1']);
      expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'novo', temVenda: false });
      expect((await config(ig.id)).detalhes404 ?? {}).toEqual({});
    });

    it('um 404 isolado e depois o detalhe: o pedido entra e a contagem sai', async () => {
      const ig = await loja(false);
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, delivery(), { detalhe: (n, id) => (n === 1 ? 404 : pedidoOD(id, { lastEvent: 'CREATED' })) });
      expect(await c.volta([ev('e1', 'CREATED', ext)])).toEqual([]);
      expect((await config(ig.id)).detalhes404[ext]).toMatchObject({ vezes: 1 });
      expect(await c.volta([ev('e1', 'CREATED', ext)])).toEqual(['e1']);
      expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'novo', temVenda: false });
      expect((await config(ig.id)).detalhes404 ?? {}).toEqual({});
    });
  });
});
