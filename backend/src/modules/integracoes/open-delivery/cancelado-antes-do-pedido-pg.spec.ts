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
import { IfoodService } from '../ifood/ifood.service';
import { IfoodPoller } from '../ifood/ifood.poller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// INT-R2-02 (auditoria de Integrações, rodada 2, 30/11/2026; persiste na R3): o CANCELLED do Open Delivery (Delivery Direto)
// que chega ANTES do CREATED do mesmo pedido e loja. Antes os dois eram confirmados ao canal (ACK), o reflexo devolvia
// "ignorado" para o pedido ausente e o pedido criado depois terminava "novo" (com o aceite automático: venda e cozinha de
// um pedido que o canal cancelou). O ramo CAN do iFood tinha o mesmo defeito. Pelo poller de verdade, com o serviço do
// Delivery de verdade e o Postgres real; o canal é de mentira (a lista de eventos, o detalhe, a confirmação).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cancelado-antes-do-pedido-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const pedidoOD = (id: string) => ({
  id,
  displayId: '51',
  type: 'DELIVERY',
  customer: { name: 'Cliente de teste' },
  items: [{ name: 'Pizza', quantity: 1, unitPrice: { value: 40, currency: 'BRL' }, totalPrice: { value: 40, currency: 'BRL' } }],
  total: { itemsPrice: { value: 40, currency: 'BRL' }, otherFees: { value: 0, currency: 'BRL' }, discount: { value: 0, currency: 'BRL' }, orderAmount: { value: 40, currency: 'BRL' } },
  payments: { prepaid: 40, pending: 0, methods: [{ value: 40, currency: 'BRL', type: 'PREPAID', method: 'PIX' }] },
});

descrever('INT-R2-02 — o cancelamento que chega antes do pedido (Postgres, loja só na nuvem)', () => {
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
  function delivery(ev: any = eventos): DeliveryService {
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

  /** Uma loja com a integração do canal; `autoAceitar` = a loja aceita os pedidos sozinha. */
  async function loja(canal: string, autoAceitar: boolean) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste cancelado antes do pedido')`, [t]);
    empresas.push(t);
    const [{ id: u }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Centro') returning id`, [t]);
    if (autoAceitar) await q(`insert into delivery_config (tenant_id, auto_aceitar) values ($1, true)`, [t]);
    const [{ id }] = await q(
      `insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, client_id, client_secret, config)
       values ($1,$2,$3,true,'https://od.exemplo/v1','cli','seg','{}') returning id`,
      [t, u, canal],
    );
    return { id, tenantId: t, unidadeId: u, canal, baseUrl: 'https://od.exemplo/v1', clientId: 'cli', clientSecret: 'seg', token: null, config: {}, merchantId: 'm-1' };
  }
  const situacao = async (t: string, canal: string, ext: string) =>
    (await q(
      `select pe.status, pe.comanda_id is not null as "temVenda" from pedido_externo pe
        where pe.tenant_id = $1 and pe.canal = $2 and pe.external_id = $3`,
      [t, canal, ext],
    ))[0] ?? null;
  const guardados = async (igId: string) => (await q(`select config -> 'canceladosAntesDoPedido' as g from integracao where id = $1`, [igId]))[0].g ?? {};

  /** O poller do Open Delivery com o canal de mentira: `lotes` = o que cada volta devolve; o detalhe pode faltar. */
  function canalOD(ig: any, s: DeliveryService, o: { detalhe?: (id: string) => any } = {}) {
    const od: any = new OpenDeliveryService(db);
    const confirmados: string[] = [];
    const confirmadosNoCanal: string[] = [];
    let lote: any[] = [];
    od.integracoesAtivas = async () => [ig];
    od.polling = async () => lote;
    od.pedido = async (_ig: any, id: string) => (o.detalhe ? o.detalhe(id) : pedidoOD(id));
    od.acknowledge = async (_ig: any, evs: any[]) => (confirmados.push(...evs.map((e) => e.eventId)), { confirmados: evs.length, falharam: 0 });
    // Como o serviço real (INT-R1-41): a confirmação devolve o resultado — aqui, 202 aceito.
    od.confirmar = async (_ig: any, id: string) => (confirmadosNoCanal.push(id), { resultado: 'aceito', status: 202, motivo: null });
    const p = new OpenDeliveryPoller(od, s);
    (p as any).logger = log;
    const volta = async (evs: any[]) => {
      lote = evs;
      confirmados.length = 0;
      await p.tick();
      return [...confirmados];
    };
    return { volta, confirmadosNoCanal };
  }
  const ev = (eventId: string, eventType: string, orderId: string) => ({ eventId, eventType, orderId });

  it('o cenário do auditor: CANCELLED antes do CREATED no mesmo lote → o pedido termina CANCELADO (antes: novo), sem confirmar no canal', async () => {
    const ig = await loja('delivery_direto', false);
    const ext = `od-${randomUUID()}`;
    const c = canalOD(ig, delivery());
    expect(await c.volta([ev('e1', 'CANCELLED', ext), ev('e2', 'CREATED', ext)])).toEqual(['e1', 'e2']);
    expect(await situacao(ig.tenantId, 'delivery_direto', ext)).toEqual({ status: 'cancelado', temVenda: false });
    expect(c.confirmadosNoCanal).toEqual([]); // o pedido cancelado não é "confirmado" no Delivery Direto
    expect(await guardados(ig.id)).toEqual({}); // a guarda foi consumida
  });

  it('com o aceite automático: nada de venda nem cozinha para o pedido que o canal já cancelou', async () => {
    const ig = await loja('delivery_direto', true);
    const ext = `od-${randomUUID()}`;
    const c = canalOD(ig, delivery());
    // Voltas separadas: o CANCELLED fica guardado (e confirmado só depois de guardado); o CREATED entra cancelado.
    expect(await c.volta([ev('e1', 'CANCELLED', ext)])).toEqual(['e1']);
    expect(await situacao(ig.tenantId, 'delivery_direto', ext)).toBeNull();
    expect(Object.keys(await guardados(ig.id))).toEqual([ext]);
    expect(await c.volta([ev('e2', 'CREATED', ext)])).toEqual(['e2']);
    expect(await situacao(ig.tenantId, 'delivery_direto', ext)).toEqual({ status: 'cancelado', temVenda: false });
    expect(c.confirmadosNoCanal).toEqual([]);
  });

  it('duplicata e falha no detalhe: o CANCELLED repetido não duplica; o CREATED sem detalhe volta e, na repetição, entra cancelado', async () => {
    const ig = await loja('delivery_direto', false);
    const ext = `od-${randomUUID()}`;
    let detalheFalha = 1;
    const c = canalOD(ig, delivery(), { detalhe: (id) => (detalheFalha-- > 0 ? null : pedidoOD(id)) });
    expect(await c.volta([ev('e1', 'CANCELLED', ext), ev('e1-de-novo', 'CANCELLED', ext), ev('e2', 'CREATED', ext)])).toEqual(['e1', 'e1-de-novo']);
    expect(await situacao(ig.tenantId, 'delivery_direto', ext)).toBeNull();
    expect(Object.keys(await guardados(ig.id))).toEqual([ext]);
    expect(await c.volta([ev('e2', 'CREATED', ext)])).toEqual(['e2']);
    expect(await situacao(ig.tenantId, 'delivery_direto', ext)).toEqual({ status: 'cancelado', temVenda: false });
    // O canal repete tudo depois: nada muda.
    expect(await c.volta([ev('e2', 'CREATED', ext), ev('e1', 'CANCELLED', ext)])).toEqual(['e2', 'e1']);
    expect(await situacao(ig.tenantId, 'delivery_direto', ext)).toEqual({ status: 'cancelado', temVenda: false });
    expect(c.confirmadosNoCanal).toEqual([]);
  });

  it('a guarda que não grava (integração sumiu) NÃO confirma o CANCELLED — o canal repete', async () => {
    const ig = await loja('delivery_direto', false);
    const ext = `od-${randomUUID()}`;
    const c = canalOD({ ...ig, id: randomUUID() }, delivery());
    expect(await c.volta([ev('e1', 'CANCELLED', ext)])).toEqual([]);
  });

  it('controle (ordem normal): CREATED e depois CANCELLED → cancelado; o CREATED foi confirmado no canal', async () => {
    const ig = await loja('delivery_direto', false);
    const ext = `od-${randomUUID()}`;
    const c = canalOD(ig, delivery());
    expect(await c.volta([ev('e1', 'CREATED', ext), ev('e2', 'CANCELLED', ext)])).toEqual(['e1', 'e2']);
    expect(await situacao(ig.tenantId, 'delivery_direto', ext)).toEqual({ status: 'cancelado', temVenda: false });
    expect(c.confirmadosNoCanal).toEqual([ext]);
    expect(await guardados(ig.id)).toEqual({});
  });

  it('iFood: o CAN antes do PLC fica guardado e o PLC entra cancelado (antes: ACK sem efeito e o pedido "novo")', async () => {
    const ig = await loja('ifood', true);
    const ext = randomUUID();
    const ifood: any = new IfoodService(db, eventos);
    const confirmados: string[] = [];
    let lote: any[] = [];
    ifood.integracoesAtivas = async () => [ig];
    ifood.polling = async () => lote;
    ifood.pedido = async (_ig: any, id: string) => ({
      id,
      displayId: '1234',
      orderType: 'DELIVERY',
      customer: { name: 'Cliente de teste', phone: { number: '0800' } },
      items: [{ id: 'i1', uniqueId: 'i1', name: 'X-Burger', quantity: 1, unitPrice: 30, totalPrice: 30 }],
      total: { subTotal: 30, deliveryFee: 0, orderAmount: 30 },
      payments: { prepaid: 30, pending: 0, methods: [{ value: 30, type: 'ONLINE', method: 'CREDIT' }] },
    });
    ifood.acknowledge = async (_ig: any, evs: any[]) => (confirmados.push(...evs.map((e) => e.id)), { confirmados: evs.length, pendentes: 0, falhas: [] });
    ifood.reconciliarCancels = async () => 0;
    const p = new IfoodPoller(ifood, delivery());
    (p as any).logger = log;
    lote = [{ id: 'c1', code: 'CAN', orderId: ext }];
    await p.tick();
    expect(confirmados).toEqual(['c1']);
    expect(await situacao(ig.tenantId, 'ifood', ext)).toBeNull();
    lote = [{ id: 'p1', code: 'PLC', orderId: ext }];
    await p.tick();
    expect(confirmados).toEqual(['c1', 'p1']);
    expect(await situacao(ig.tenantId, 'ifood', ext)).toEqual({ status: 'cancelado', temVenda: false });
    expect(await guardados(ig.id)).toEqual({});
  });

  // O CON (concluído) do iFood que chega ANTES do PLC — o aviso terminal (V20, ERR-746), resíduo do INT-R2-02 apontado na
  // própria correção: antes era confirmado sem efeito e o pedido criado depois ficava "novo" para sempre. Agora o concluído fica
  // guardado e o PLC entra concluído, com a venda (o caminho do CON de pedido "novo", INT-R1-02). O cancelado vence o concluído.
  describe('iFood: o CON (concluído) antes do PLC', () => {
    /** O poller do iFood com o canal de mentira; `volta(lote)` devolve os eventos confirmados naquela volta. */
    function canalIfood(ig: any) {
      const ifood: any = new IfoodService(db, eventos);
      const confirmados: string[] = [];
      let lote: any[] = [];
      ifood.integracoesAtivas = async () => [ig];
      ifood.polling = async () => lote;
      ifood.pedido = async (_ig: any, id: string) => ({
        id,
        displayId: '4321',
        orderType: 'DELIVERY',
        customer: { name: 'Cliente de teste', phone: { number: '0800' } },
        items: [{ id: 'i1', uniqueId: 'i1', name: 'X-Burger', quantity: 1, unitPrice: 30, totalPrice: 30 }],
        total: { subTotal: 30, deliveryFee: 0, orderAmount: 30 },
        payments: { prepaid: 30, pending: 0, methods: [{ value: 30, type: 'ONLINE', method: 'CREDIT' }] },
      });
      ifood.acknowledge = async (_ig: any, evs: any[]) => (confirmados.push(...evs.map((e) => e.id)), { confirmados: evs.length, pendentes: 0, falhas: [] });
      ifood.reconciliarCancels = async () => 0;
      const p = new IfoodPoller(ifood, delivery());
      (p as any).logger = log;
      return async (evs: any[]) => {
        lote = evs;
        confirmados.length = 0;
        await p.tick();
        return [...confirmados];
      };
    }
    const vendasDoPedido = async (t: string, ext: string) =>
      Number((await q(`select count(*) as n from comanda c join pedido_externo pe on pe.comanda_id = c.id where pe.tenant_id = $1 and pe.external_id = $2`, [t, ext]))[0].n);

    it('no mesmo lote (CON e depois PLC): o pedido entra CONCLUÍDO com a venda (antes: "novo"), e a guarda é consumida', async () => {
      const ig = await loja('ifood', false);
      const ext = randomUUID();
      const volta = canalIfood(ig);
      expect(await volta([{ id: 'k1', code: 'CON', orderId: ext }, { id: 'p1', code: 'PLC', orderId: ext }])).toEqual(['k1', 'p1']);
      expect(await situacao(ig.tenantId, 'ifood', ext)).toEqual({ status: 'concluido', temVenda: true });
      expect(await guardados(ig.id)).toEqual({});
    });

    it('em voltas separadas e com duplicata: o CON fica guardado, o PLC entra concluído e as repetições não fazem outra venda', async () => {
      const ig = await loja('ifood', true);
      const ext = randomUUID();
      const volta = canalIfood(ig);
      expect(await volta([{ id: 'k1', code: 'CON', orderId: ext }, { id: 'k1-de-novo', code: 'CON', orderId: ext }])).toEqual(['k1', 'k1-de-novo']);
      expect(await situacao(ig.tenantId, 'ifood', ext)).toBeNull();
      expect(await guardados(ig.id)).toMatchObject({ [ext]: { status: 'concluido' } });
      expect(await volta([{ id: 'p1', code: 'PLC', orderId: ext }])).toEqual(['p1']);
      expect(await situacao(ig.tenantId, 'ifood', ext)).toEqual({ status: 'concluido', temVenda: true });
      // O iFood repete tudo depois: nada muda e a venda é uma só.
      expect(await volta([{ id: 'p1', code: 'PLC', orderId: ext }, { id: 'k1', code: 'CON', orderId: ext }])).toEqual(['p1', 'k1']);
      expect(await situacao(ig.tenantId, 'ifood', ext)).toEqual({ status: 'concluido', temVenda: true });
      expect(await vendasDoPedido(ig.tenantId, ext)).toBe(1);
      expect(await guardados(ig.id)).toEqual({});
    });

    it('o cancelado vence o concluído guardado, nas duas ordens: o PLC entra CANCELADO e sem venda', async () => {
      const ig = await loja('ifood', false);
      const volta = canalIfood(ig);
      const a = randomUUID();
      const b = randomUUID();
      expect(await volta([{ id: 'ka', code: 'CON', orderId: a }, { id: 'ca', code: 'CAN', orderId: a }])).toEqual(['ka', 'ca']);
      expect(await volta([{ id: 'cb', code: 'CAN', orderId: b }, { id: 'kb', code: 'CON', orderId: b }])).toEqual(['cb', 'kb']);
      expect(await guardados(ig.id)).toMatchObject({ [a]: { status: 'cancelado' }, [b]: { status: 'cancelado' } });
      expect(await volta([{ id: 'pa', code: 'PLC', orderId: a }, { id: 'pb', code: 'PLC', orderId: b }])).toEqual(['pa', 'pb']);
      expect(await situacao(ig.tenantId, 'ifood', a)).toEqual({ status: 'cancelado', temVenda: false });
      expect(await situacao(ig.tenantId, 'ifood', b)).toEqual({ status: 'cancelado', temVenda: false });
    });

    it('controle (ordem normal): PLC e depois CON → concluído com a venda, sem nada guardado', async () => {
      const ig = await loja('ifood', false);
      const ext = randomUUID();
      const volta = canalIfood(ig);
      expect(await volta([{ id: 'p1', code: 'PLC', orderId: ext }])).toEqual(['p1']);
      expect(await situacao(ig.tenantId, 'ifood', ext)).toEqual({ status: 'novo', temVenda: false });
      expect(await volta([{ id: 'k1', code: 'CON', orderId: ext }])).toEqual(['k1']);
      expect(await situacao(ig.tenantId, 'ifood', ext)).toEqual({ status: 'concluido', temVenda: true });
      expect(await guardados(ig.id)).toEqual({});
    });
  });

  // INT-R4-01 (auditoria de Integrações, rodada 4, 02/12/2026; resíduo do INT-R2-02): com o aceite automático LIGADO, o
  // cancelamento chega por OUTRA instância do poller, é guardado e confirmado ao canal ENQUANTO a primeira ainda espera o
  // detalhe do pedido. Antes a primeira tinha lido a guarda ANTES do detalhe (vazia): gravava o pedido COM o aceite automático
  // — comanda e eventos de produção — e só depois aplicava o cancelamento guardado. Agora a guarda é conferida DEPOIS de
  // gravar e ANTES do aceite (`antesDoAceite` do ingest). As três ordens, nos dois canais, contando os efeitos intermediários.
  describe('INT-R4-01 — o cancelamento confirmado enquanto o pedido esperava o detalhe', () => {
    const pedidoIfood = (id: string) => ({
      id,
      displayId: '7777',
      orderType: 'DELIVERY',
      customer: { name: 'Cliente de teste', phone: { number: '0800' } },
      items: [{ id: 'i1', uniqueId: 'i1', name: 'X-Burger', quantity: 1, unitPrice: 30, totalPrice: 30 }],
      total: { subTotal: 30, deliveryFee: 0, orderAmount: 30 },
      payments: { prepaid: 30, pending: 0, methods: [{ value: 30, type: 'ONLINE', method: 'CREDIT' }] },
    });
    /** Os eventos de produção (`producao.evento`) que a venda emitiu para esta empresa. */
    function espiao() {
      const vistos: any[] = [];
      return { vistos, emit: (nome: string, p: any) => (nome === 'producao.evento' && vistos.push(p), true) };
    }
    const comandas = async (t: string) => Number((await q(`select count(*) as n from comanda where tenant_id = $1`, [t]))[0].n);
    /** Um detalhe que só responde quando o teste solta (`soltar`); `pedido` resolve quando o detalhe foi pedido. */
    function detalheLento<T>(montar: (id: string) => T) {
      let soltar!: () => void;
      let avisar!: () => void;
      const liberado = new Promise<void>((r) => (soltar = r));
      const pedido = new Promise<void>((r) => (avisar = r));
      return { soltar, pedido, ler: async (id: string) => (avisar(), await liberado, montar(id)) };
    }
    /** Um poller do iFood (uma "instância") com o próprio lote; `lerDetalhe` = o detalhe do pedido. */
    function instanciaIfood(ig: any, s: DeliveryService, lerDetalhe: (id: string) => Promise<any>) {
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
      return { confirmados, volta: (evs: any[]) => ((lote = evs), p.tick()) };
    }
    function instanciaOD(ig: any, s: DeliveryService, lerDetalhe: (id: string) => Promise<any>) {
      const od: any = new OpenDeliveryService(db);
      const confirmados: string[] = [];
      const confirmadosNoCanal: string[] = [];
      let lote: any[] = [];
      od.integracoesAtivas = async () => [ig];
      od.polling = async () => lote;
      od.pedido = async (_ig: any, id: string) => lerDetalhe(id);
      od.acknowledge = async (_ig: any, evs: any[]) => (confirmados.push(...evs.map((e) => e.eventId)), { confirmados: evs.length, falharam: 0 });
      od.confirmar = async (_ig: any, id: string) => (confirmadosNoCanal.push(id), { resultado: 'aceito', status: 202, motivo: null });
      const p = new OpenDeliveryPoller(od, s);
      (p as any).logger = log;
      return { confirmados, confirmadosNoCanal, volta: (evs: any[]) => ((lote = evs), p.tick()) };
    }

    it('iFood (o cenário do auditor): o CAN de outra instância é confirmado durante o detalhe → cancelado SEM comanda e SEM produção', async () => {
      const ig = await loja('ifood', true);
      const ext = randomUUID();
      const esp = espiao();
      const lento = detalheLento(pedidoIfood);
      const a = instanciaIfood(ig, delivery(esp), lento.ler);
      const b = instanciaIfood(ig, delivery(esp), async (id) => pedidoIfood(id));
      const primeira = a.volta([{ id: 'p1', code: 'PLC', orderId: ext }]);
      await lento.pedido; // a 1ª instância está esperando o detalhe
      await b.volta([{ id: 'c1', code: 'CAN', orderId: ext }]);
      expect(b.confirmados).toEqual(['c1']); // o cancelamento foi guardado e confirmado ao iFood
      lento.soltar();
      await primeira;
      expect(a.confirmados).toEqual(['p1']);
      expect(await situacao(ig.tenantId, 'ifood', ext)).toEqual({ status: 'cancelado', temVenda: false });
      expect(await comandas(ig.tenantId)).toBe(0); // antes: 1 (a venda aberta e depois desfeita)
      expect(esp.vistos.length).toBe(0); // antes: os eventos de produção do pedido cancelado
      expect(await guardados(ig.id)).toEqual({});
    });

    it('Open Delivery: o CANCELLED de outra instância durante o detalhe → cancelado SEM comanda, SEM produção e sem confirmar no canal', async () => {
      const ig = await loja('delivery_direto', true);
      const ext = `od-${randomUUID()}`;
      const esp = espiao();
      const lento = detalheLento(pedidoOD);
      const a = instanciaOD(ig, delivery(esp), lento.ler);
      const b = instanciaOD(ig, delivery(esp), async (id) => pedidoOD(id));
      const primeira = a.volta([ev('e1', 'CREATED', ext)]);
      await lento.pedido;
      await b.volta([ev('e2', 'CANCELLED', ext)]);
      expect(b.confirmados).toEqual(['e2']);
      lento.soltar();
      await primeira;
      expect(a.confirmados).toEqual(['e1']);
      expect(await situacao(ig.tenantId, 'delivery_direto', ext)).toEqual({ status: 'cancelado', temVenda: false });
      expect(await comandas(ig.tenantId)).toBe(0);
      expect(esp.vistos.length).toBe(0);
      expect(a.confirmadosNoCanal).toEqual([]); // o pedido cancelado não é "confirmado" no Delivery Direto
    });

    it('controle: o CAN antes de começar a consulta, e o aceite desligado — nenhum dos dois abre venda', async () => {
      const esp = espiao();
      const ig = await loja('ifood', true);
      const ext = randomUUID();
      const c = instanciaIfood(ig, delivery(esp), async (id) => pedidoIfood(id));
      await c.volta([{ id: 'c1', code: 'CAN', orderId: ext }]);
      await c.volta([{ id: 'p1', code: 'PLC', orderId: ext }]);
      expect(await situacao(ig.tenantId, 'ifood', ext)).toEqual({ status: 'cancelado', temVenda: false });
      const ig2 = await loja('ifood', false);
      const ext2 = randomUUID();
      const lento = detalheLento(pedidoIfood);
      const a = instanciaIfood(ig2, delivery(esp), lento.ler);
      const b = instanciaIfood(ig2, delivery(esp), async (id) => pedidoIfood(id));
      const primeira = a.volta([{ id: 'p2', code: 'PLC', orderId: ext2 }]);
      await lento.pedido;
      await b.volta([{ id: 'c2', code: 'CAN', orderId: ext2 }]);
      lento.soltar();
      await primeira;
      expect(await situacao(ig2.tenantId, 'ifood', ext2)).toEqual({ status: 'cancelado', temVenda: false });
      expect(await comandas(ig.tenantId)).toBe(0);
      expect(await comandas(ig2.tenantId)).toBe(0);
      expect(esp.vistos.length).toBe(0);
    });

    it('controle (o CAN depois do aceite): o pedido aceito tem a venda, e o cancelamento a desfaz (a comanda fica cancelada)', async () => {
      const ig = await loja('ifood', true);
      const ext = randomUUID();
      const c = instanciaIfood(ig, delivery(), async (id) => pedidoIfood(id));
      await c.volta([{ id: 'p1', code: 'PLC', orderId: ext }]);
      expect(await situacao(ig.tenantId, 'ifood', ext)).toEqual({ status: 'confirmado', temVenda: true });
      await c.volta([{ id: 'c1', code: 'CAN', orderId: ext }]);
      expect(await situacao(ig.tenantId, 'ifood', ext)).toMatchObject({ status: 'cancelado' });
      expect((await q(`select status from comanda where tenant_id = $1`, [ig.tenantId])).map((r: any) => r.status)).toEqual(['cancelada']);
    });
  });
});
