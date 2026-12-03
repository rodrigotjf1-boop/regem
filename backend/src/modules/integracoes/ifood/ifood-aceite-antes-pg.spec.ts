import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { DeliveryService } from '../../delivery/delivery.service';
import { VendasService } from '../../vendas/vendas.service';
import { ProducaoPedidoService } from '../../producao-pedido/producao-pedido.service';
import { FiscalService } from '../../fiscal/fiscal.service';
import { CashbackService } from '../../cashback/cashback.service';
import { IfoodService } from './ifood.service';
import { IfoodPoller } from './ifood.poller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// INT-R1-44 (auditoria de Integrações R1 refeita, 03/12/2026) — o iFood reconhecia um ACEITE antes de o pedido existir no
// Regem. Loja SEM servidor local e com o aceite MANUAL: o PLC e o CFM chegam juntos e o detalhe do pedido falha na 1ª consulta
// e chega na 2ª. Antes: a 1ª volta reconhecia só o CFM (sem efeito — o pedido não existia), a 2ª gravava o pedido como NOVO e
// reconhecia o PLC — zero aceites no Regem, o iFood com o pedido aceito e o painel esperando. Agora o aceite fica guardado
// por pedido ANTES da confirmação de leitura e o PLC o aplica pelo mesmo serviço do CFM. Pelo poller de verdade, com o serviço
// do Delivery de verdade e o Postgres real; o iFood é de mentira (o lote de eventos, o detalhe, a confirmação de leitura).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ifood-aceite-antes-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const pedidoIfood = (id: string) => ({
  id,
  displayId: '4400',
  orderType: 'DELIVERY',
  customer: { name: 'Cliente de teste', phone: { number: '0800' } },
  items: [{ id: 'i1', uniqueId: 'i1', name: 'X-Burger', quantity: 1, unitPrice: 30, totalPrice: 30 }],
  total: { subTotal: 30, deliveryFee: 0, orderAmount: 30 },
  payments: { prepaid: 30, pending: 0, methods: [{ value: 30, type: 'ONLINE', method: 'CREDIT' }] },
});

descrever('INT-R1-44 — iFood: o aceite (CFM) que chega antes de o pedido estar no Regem (Postgres, loja só na nuvem)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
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

  /** O serviço do Delivery real (a venda e a cozinha de verdade), sem os envios para fora. */
  function delivery(): DeliveryService {
    const producao = new ProducaoPedidoService(db, auditoria, eventos);
    const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
    const cashback = new CashbackService(db);
    (cashback as any).estornarPedido = async () => undefined;
    const beneficio = new Proxy({}, { get: () => async () => undefined }) as any;
    const s = new (DeliveryService as any)(
      db, vendas, producao, cashback, beneficio, eventos, { flashPedidos: () => undefined },
      undefined, undefined, undefined, undefined, undefined, undefined, auditoria,
    ) as any;
    s.logger = log;
    for (const k of ['dispararWebhook', 'avisarCodigoDeEntrega', 'statusBackCw', 'statusBackIfood', 'statusBackFood99', 'statusBackAnotaAi', 'statusBackOpenDelivery'])
      s[k] = async () => undefined;
    return s as DeliveryService;
  }

  /** Uma loja com a integração do iFood e o aceite MANUAL (o cenário do auditor), ou automático. */
  async function loja(autoAceitar = false) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste aceite antes do pedido')`, [t]);
    empresas.push(t);
    const [{ id: u }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Centro') returning id`, [t]);
    if (autoAceitar) await q(`insert into delivery_config (tenant_id, auto_aceitar) values ($1, true)`, [t]);
    const [{ id }] = await q(
      `insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, config) values ($1,$2,'ifood',true,'m-1','{}') returning id`,
      [t, u],
    );
    return { id, tenantId: t, unidadeId: u, merchantId: 'm-1', config: {} };
  }
  const situacao = async (t: string, ext: string) =>
    (await q(
      `select pe.status, pe.comanda_id is not null as "temVenda" from pedido_externo pe
        where pe.tenant_id = $1 and pe.canal = 'ifood' and pe.external_id = $2`,
      [t, ext],
    ))[0] ?? null;
  const vendas = async (t: string) => Number((await q(`select count(*) as n from comanda where tenant_id = $1`, [t]))[0].n);
  const aceitesGuardados = async (igId: string) => (await q(`select config -> 'aceitesAntesDoPedido' as g from integracao where id = $1`, [igId]))[0]?.g ?? {};

  /** Uma "instância" do poller do iFood; `lerDetalhe` = o detalhe do pedido; `volta(lote)` devolve os eventos confirmados nela. */
  function instancia(ig: any, s: DeliveryService, lerDetalhe: (id: string) => Promise<any> = async (id) => pedidoIfood(id)) {
    const ifood: any = new IfoodService(db, eventos);
    const confirmados: string[] = [];
    let lote: any[] = [];
    ifood.integracoesAtivas = async () => [ig];
    ifood.polling = async () => lote;
    ifood.pedido = async (_ig: any, id: string) => lerDetalhe(id);
    ifood.acknowledge = async (_ig: any, evs: any[]) => (confirmados.push(...evs.map((e) => e.id)), { confirmados: evs.length, pendentes: 0, falhas: [] });
    ifood.reconciliarCancels = async () => 0;
    const p = new IfoodPoller(ifood, s);
    (p as any).logger = log;
    const volta = async (evs: any[]) => {
      lote = evs;
      confirmados.length = 0;
      await p.tick();
      return [...confirmados];
    };
    return { volta };
  }

  it('o cenário do auditor: PLC e CFM juntos, detalhe falha na 1ª consulta → o pedido termina ACEITO com uma venda (antes: "novo", zero aceites)', async () => {
    const ig = await loja(false);
    const ext = randomUUID();
    let consultas = 0;
    const c = instancia(ig, delivery(), async (id) => (++consultas === 1 ? null : pedidoIfood(id)));
    // 1ª volta: o PLC fica sem confirmação de leitura (o detalhe não veio); o CFM só é confirmado DEPOIS de guardado.
    expect(await c.volta([{ id: 'p1', code: 'PLC', orderId: ext }, { id: 'c1', code: 'CFM', orderId: ext }])).toEqual(['c1']);
    expect(await situacao(ig.tenantId, ext)).toBeNull();
    expect(Object.keys(await aceitesGuardados(ig.id))).toEqual([ext]);
    // 2ª volta: o iFood repete o PLC (sem ACK) — o pedido entra e recebe o aceite guardado pelo mesmo serviço do CFM.
    expect(await c.volta([{ id: 'p1', code: 'PLC', orderId: ext }])).toEqual(['p1']);
    expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'confirmado', temVenda: true });
    expect(await vendas(ig.tenantId)).toBe(1);
    expect(await aceitesGuardados(ig.id)).toEqual({}); // a guarda foi consumida
    // O iFood repete tudo depois: nada muda e a venda é uma só.
    expect(await c.volta([{ id: 'p1', code: 'PLC', orderId: ext }, { id: 'c1', code: 'CFM', orderId: ext }])).toEqual(['p1', 'c1']);
    expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'confirmado', temVenda: true });
    expect(await vendas(ig.tenantId)).toBe(1);
  });

  it('controle (o detalhe desde a 1ª consulta): PLC e CFM no mesmo lote → aceito com uma venda, nada guardado', async () => {
    const ig = await loja(false);
    const ext = randomUUID();
    const c = instancia(ig, delivery());
    expect(await c.volta([{ id: 'p1', code: 'PLC', orderId: ext }, { id: 'c1', code: 'CFM', orderId: ext }])).toEqual(['p1', 'c1']);
    expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'confirmado', temVenda: true });
    expect(await vendas(ig.tenantId)).toBe(1);
    expect(await aceitesGuardados(ig.id)).toEqual({});
  });

  it('o CFM antes do PLC em voltas separadas (e repetido): guardado uma vez, o PLC entra aceito', async () => {
    const ig = await loja(false);
    const ext = randomUUID();
    const c = instancia(ig, delivery());
    expect(await c.volta([{ id: 'c1', code: 'CFM', orderId: ext }, { id: 'c1-de-novo', code: 'CFM', orderId: ext }])).toEqual(['c1', 'c1-de-novo']);
    expect(Object.keys(await aceitesGuardados(ig.id))).toEqual([ext]);
    expect(await c.volta([{ id: 'p1', code: 'PLC', orderId: ext }])).toEqual(['p1']);
    expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'confirmado', temVenda: true });
    expect(await vendas(ig.tenantId)).toBe(1);
  });

  it('o cancelado vence: CFM e depois CAN antes do PLC → o pedido entra CANCELADO e sem venda; as duas guardas saem', async () => {
    const ig = await loja(false);
    const ext = randomUUID();
    const c = instancia(ig, delivery());
    expect(await c.volta([{ id: 'c1', code: 'CFM', orderId: ext }, { id: 'x1', code: 'CAN', orderId: ext }])).toEqual(['c1', 'x1']);
    expect(await c.volta([{ id: 'p1', code: 'PLC', orderId: ext }])).toEqual(['p1']);
    expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'cancelado', temVenda: false });
    expect(await vendas(ig.tenantId)).toBe(0);
    expect(await aceitesGuardados(ig.id)).toEqual({});
  });

  it('a guarda que não grava (integração sumiu) NÃO confirma o CFM — o iFood repete', async () => {
    const ig = await loja(false);
    const c = instancia({ ...ig, id: randomUUID() }, delivery());
    expect(await c.volta([{ id: 'c1', code: 'CFM', orderId: randomUUID() }])).toEqual([]);
  });

  it('duas instâncias: o CFM guardado e confirmado ENQUANTO o PLC espera o detalhe → aceito com uma venda', async () => {
    const ig = await loja(false);
    const ext = randomUUID();
    let soltar!: () => void;
    let avisar!: () => void;
    const liberado = new Promise<void>((r) => (soltar = r));
    const pedido = new Promise<void>((r) => (avisar = r));
    const a = instancia(ig, delivery(), async (id) => (avisar(), await liberado, pedidoIfood(id)));
    const b = instancia(ig, delivery());
    const primeira = a.volta([{ id: 'p1', code: 'PLC', orderId: ext }]);
    await pedido; // a 1ª instância espera o detalhe
    expect(await b.volta([{ id: 'c1', code: 'CFM', orderId: ext }])).toEqual(['c1']);
    soltar();
    expect(await primeira).toEqual(['p1']);
    expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'confirmado', temVenda: true });
    expect(await vendas(ig.tenantId)).toBe(1);
    expect(await aceitesGuardados(ig.id)).toEqual({});
  });

  it('com o aceite automático: o aceite guardado não faz outra venda (uma só)', async () => {
    const ig = await loja(true);
    const ext = randomUUID();
    const c = instancia(ig, delivery());
    expect(await c.volta([{ id: 'c1', code: 'CFM', orderId: ext }])).toEqual(['c1']);
    expect(await c.volta([{ id: 'p1', code: 'PLC', orderId: ext }])).toEqual(['p1']);
    expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'confirmado', temVenda: true });
    expect(await vendas(ig.tenantId)).toBe(1);
    expect(await aceitesGuardados(ig.id)).toEqual({});
  });
});
