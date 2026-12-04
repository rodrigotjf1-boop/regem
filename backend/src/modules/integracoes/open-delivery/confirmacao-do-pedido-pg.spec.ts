import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { fetchExterno } from '../../../common/fetch-externo';
import { DeliveryService } from '../../delivery/delivery.service';
import { VendasService } from '../../vendas/vendas.service';
import { ProducaoPedidoService } from '../../producao-pedido/producao-pedido.service';
import { FiscalService } from '../../fiscal/fiscal.service';
import { CashbackService } from '../../cashback/cashback.service';
import { CODIGOS_DO_CANCELAMENTO_OD, OpenDeliveryService } from './open-delivery.service';
import { OpenDeliveryPoller } from './open-delivery.poller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria de Integrações R1 refeita (03/12/2026), Delivery Direto (Open Delivery), pelo poller de verdade, com o serviço do
// Delivery de verdade e o Postgres real; o canal é de mentira (a lista de eventos, o detalhe, a confirmação de leitura e as
// respostas HTTP da confirmação e do cancelamento).
//  · INT-R1-41 — a confirmação que falha (503, erro de transporte) era engolida: o evento recebia ACK, nenhum aviso e nenhuma
//    2ª tentativa. Agora a obrigação fica guardada antes do ACK e é repetida até o desfecho.
//  · INT-R1-47 — o cancelamento ia sem o `mode` obrigatório (e com `code: 'OTHER'`, fora da lista).
//  · INT-R1-48 — a instrução de preparo do item (`specialInstructions`, "Sem cebola" no exemplo oficial) não chegava ao item.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('confirmacao-do-pedido-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const pedidoOD = (id: string, item: Record<string, unknown> = {}) => ({
  id,
  displayId: '61',
  type: 'DELIVERY',
  customer: { name: 'Cliente de teste' },
  items: [{ name: 'Pizza', quantity: 1, unitPrice: { value: 40, currency: 'BRL' }, totalPrice: { value: 40, currency: 'BRL' }, ...item }],
  total: { itemsPrice: { value: 40, currency: 'BRL' }, otherFees: { value: 0, currency: 'BRL' }, discount: { value: 0, currency: 'BRL' }, orderAmount: { value: 40, currency: 'BRL' } },
  payments: { prepaid: 40, pending: 0, methods: [{ value: 40, currency: 'BRL', type: 'PREPAID', method: 'PIX' }] },
});

const resposta = (status: number, corpo?: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => corpo ?? {}, text: async () => JSON.stringify(corpo ?? {}) }) as any;

descrever('Delivery Direto — confirmação, cancelamento e item (Postgres, loja só na nuvem)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const log = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
  const empresas: string[] = [];
  const antes = process.env.EDGE_MODE;
  const fetchAntes = global.fetch;

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`).catch((e: any) => {
      if (!['23505', '42P07'].includes(e?.code)) throw e; // corrida do `create table if not exists` em paralelo (ERR-128)
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    global.fetch = fetchAntes;
  });
  afterAll(async () => {
    if (antes !== undefined) process.env.EDGE_MODE = antes;
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  function delivery(od?: any): DeliveryService {
    const producao = new ProducaoPedidoService(db, auditoria, eventos);
    const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
    const cashback = new CashbackService(db);
    (cashback as any).estornarPedido = async () => undefined;
    const beneficio = new Proxy({}, { get: () => async () => undefined }) as any;
    const s = new (DeliveryService as any)(
      db, vendas, producao, cashback, beneficio, eventos, { flashPedidos: () => undefined },
      od, undefined, undefined, undefined, undefined, undefined, auditoria,
    ) as any;
    s.logger = log;
    for (const k of ['dispararWebhook', 'avisarCodigoDeEntrega', 'statusBackCw', 'statusBackIfood', 'statusBackFood99', 'statusBackAnotaAi'])
      s[k] = async () => undefined;
    return s as DeliveryService;
  }

  async function loja() {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste confirmação Delivery Direto')`, [t]);
    empresas.push(t);
    const [{ id: u }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Centro') returning id`, [t]);
    const [{ id }] = await q(
      `insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, client_id, client_secret, config)
       values ($1,$2,'delivery_direto',true,'https://od.exemplo/v1','cli','seg','{}') returning id`,
      [t, u],
    );
    return { id, tenantId: t, unidadeId: u, canal: 'delivery_direto', baseUrl: 'https://od.exemplo/v1', clientId: 'cli', clientSecret: 'seg', token: null, config: {} };
  }
  const pedidoDe = async (t: string, ext: string) =>
    (await q(`select id, status, itens from pedido_externo where tenant_id = $1 and canal = 'delivery_direto' and external_id = $2`, [t, ext]))[0] ?? null;
  // As obrigações AINDA pendentes: a encerrada fica guardada com `encerradaEmMs` (o progresso conhecido — INT-R1-58) e não conta.
  const pendentes = async (igId: string) => {
    const g = (await q(`select config -> 'confirmacoesPendentes' as g from integracao where id = $1`, [igId]))[0]?.g ?? {};
    return Object.fromEntries(Object.entries(g).filter(([, v]: [string, any]) => typeof v?.encerradaEmMs !== 'number'));
  };
  const envios = async (pedidoId: string) =>
    q(`select acao, resultado, motivo, http_status as "httpStatus" from pedido_envio where pedido_id = $1 order by criado_em, id`, [pedidoId]);

  /**
   * O poller com o canal de mentira. `confirmar(n)` = a resposta da n-ésima confirmação ('rede' = sem resposta);
   * `detalhe(n)` = o `lastEvent` da n-ésima consulta do estado (404 = o canal não tem o pedido; 500 = não leu).
   */
  function canal(ig: any, o: { confirmar?: (n: number) => number | 'rede'; detalhe?: (n: number) => string | 404 | 500; pedido?: (id: string) => any } = {}) {
    const od: any = new OpenDeliveryService(db);
    od.logger = log;
    const chamadas = { confirm: 0, detalhe: 0 };
    const reconhecidos: string[] = [];
    let lote: any[] = [];
    od.integracoesAtivas = async () => [ig];
    od.polling = async () => lote;
    od.pedido = async (_ig: any, id: string) => (o.pedido ? o.pedido(id) : pedidoOD(id));
    od.acknowledge = async (_ig: any, evs: any[]) => (reconhecidos.push(...evs.map((e) => e.eventId)), { confirmados: evs.length, falharam: 0 });
    od.req = async (_ig: any, path: string, init: any = {}) => {
      if (/\/orders\/[^/]+\/confirm$/.test(path)) {
        const r = (o.confirmar ?? (() => 202))(++chamadas.confirm);
        if (r === 'rede') throw Object.assign(new TypeError('fetch failed'), {});
        return resposta(r);
      }
      if (/^\/orders\/[^/]+$/.test(path) && init.method === 'GET') {
        const r = (o.detalhe ?? (() => 'CREATED'))(++chamadas.detalhe);
        return r === 404 || r === 500 ? resposta(r) : resposta(200, { lastEvent: r });
      }
      throw new Error(`rota inesperada no teste: ${path}`);
    };
    const p = new OpenDeliveryPoller(od, delivery());
    (p as any).logger = log;
    const volta = async (evs: any[], agora?: number) => {
      if (agora != null) jest.spyOn(Date, 'now').mockReturnValue(agora);
      lote = evs;
      reconhecidos.length = 0;
      try {
        await p.tick();
      } finally {
        (Date.now as any).mockRestore?.();
      }
      return [...reconhecidos];
    };
    return { od, volta, chamadas };
  }
  const criado = (eventId: string, orderId: string) => ({ eventId, eventType: 'CREATED', orderId });

  describe('INT-R1-41 — a confirmação que falha fica guardada e é repetida', () => {
    it('o cenário do auditor (503): o evento é reconhecido COM a obrigação guardada, a falha vai ao registro e a volta seguinte confirma (antes: uma tentativa só, sem aviso)', async () => {
      const ig = await loja();
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, { confirmar: (n) => (n === 1 ? 503 : 202) });
      const T = Date.now();
      expect(await c.volta([criado('e1', ext)], T)).toEqual(['e1']);
      const ped = await pedidoDe(ig.tenantId, ext);
      expect(ped.status).toBe('novo');
      expect(c.chamadas.confirm).toBe(1);
      expect(await pendentes(ig.id)).toMatchObject({ [ext]: { tentativas: 1, codigo: '61' } });
      expect(await envios(ped.id)).toMatchObject([{ acao: 'confirm', resultado: 'falhou', httpStatus: 503 }]);
      // Antes da espera (30 s), nada sai de novo.
      await c.volta([], T + 10_000);
      expect(c.chamadas.confirm).toBe(1);
      // Passada a espera, a rotina confere o estado no canal (ainda CREATED) e confirma.
      await c.volta([], T + 31_000);
      expect(c.chamadas).toEqual({ confirm: 2, detalhe: 1 });
      expect(await pendentes(ig.id)).toEqual({});
      expect((await envios(ped.id)).map((e: any) => `${e.resultado}:${e.httpStatus}`)).toEqual(['falhou:503', 'enviado:202']);
    });

    it('erro de transporte, mas a confirmação CHEGOU ao canal: a volta seguinte vê o lastEvent CONFIRMED e não manda de novo', async () => {
      const ig = await loja();
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, { confirmar: () => 'rede', detalhe: () => 'CONFIRMED' });
      const T = Date.now();
      expect(await c.volta([criado('e1', ext)], T)).toEqual(['e1']);
      await c.volta([], T + 31_000);
      expect(c.chamadas).toEqual({ confirm: 1, detalhe: 1 });
      expect(await pendentes(ig.id)).toEqual({});
      const ped = await pedidoDe(ig.tenantId, ext);
      expect((await envios(ped.id)).map((e: any) => e.resultado)).toEqual(['falhou', 'enviado']);
      expect((await envios(ped.id))[1].motivo).toBe('o canal já mostra o pedido confirmado');
    });

    it('a resposta incerta (estado não lido, depois 422): o lastEvent é conferido na hora e fecha a obrigação', async () => {
      const ig = await loja();
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, { confirmar: (n) => (n === 1 ? 503 : 422), detalhe: (n) => (n === 1 ? 500 : 'CONFIRMED') });
      const T = Date.now();
      await c.volta([criado('e1', ext)], T);
      await c.volta([], T + 31_000);
      expect(c.chamadas).toEqual({ confirm: 2, detalhe: 2 });
      expect(await pendentes(ig.id)).toEqual({});
    });

    it('a falha que continua: a obrigação NÃO some — cada volta devida tenta de novo, com espera crescente', async () => {
      const ig = await loja();
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, { confirmar: () => 503, detalhe: () => 'CREATED' });
      const T = Date.now();
      await c.volta([criado('e1', ext)], T);
      await c.volta([], T + 31_000); // 2ª (espera de 30 s cumprida)
      await c.volta([], T + 31_000 + 30_000); // a próxima espera é de 60 s: ainda não
      expect(c.chamadas.confirm).toBe(2);
      await c.volta([], T + 31_000 + 61_000); // 3ª
      expect(c.chamadas.confirm).toBe(3);
      expect(await pendentes(ig.id)).toMatchObject({ [ext]: { tentativas: 3 } });
    });

    it('404 (o canal não tem mais o pedido): a obrigação sai com a falha registrada', async () => {
      const ig = await loja();
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, { confirmar: () => 404 });
      await c.volta([criado('e1', ext)]);
      expect(await pendentes(ig.id)).toEqual({});
      const ped = await pedidoDe(ig.tenantId, ext);
      expect(await envios(ped.id)).toMatchObject([{ resultado: 'falhou', httpStatus: 404 }]);
    });

    it('o pedido cancelado no Regem antes da nova tentativa: a obrigação sai SEM chamar o canal', async () => {
      const ig = await loja();
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, { confirmar: () => 503 });
      const T = Date.now();
      await c.volta([criado('e1', ext)], T);
      await q(`update pedido_externo set status = 'cancelado' where tenant_id = $1 and external_id = $2`, [ig.tenantId, ext]);
      await c.volta([], T + 31_000);
      expect(c.chamadas).toEqual({ confirm: 1, detalhe: 0 });
      expect(await pendentes(ig.id)).toEqual({});
    });

    it('duas instâncias na mesma vez: só UMA chama o canal (a vez é reservada no banco)', async () => {
      const ig = await loja();
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, { confirmar: (n) => (n === 1 ? 503 : 202) });
      const T = Date.now();
      await c.volta([criado('e1', ext)], T);
      const ped = await pedidoDe(ig.tenantId, ext);
      const outra: any = new OpenDeliveryService(db);
      outra.logger = log;
      outra.req = c.od.req;
      const dados = { id: ped.id, status: ped.status, codigo: '61' };
      const r = await Promise.all([c.od.tentarConfirmar(ig, ext, dados, T + 31_000), outra.tentarConfirmar(ig, ext, dados, T + 31_000)]);
      expect(r.sort()).toEqual(['confirmado', 'ocupado']);
      expect(c.chamadas.confirm).toBe(2);
    });

    it('a obrigação que não grava (integração sumiu) NÃO reconhece o CREATED — o canal repete', async () => {
      const ig = await loja();
      const ext = `od-${randomUUID()}`;
      const c = canal({ ...ig, id: randomUUID() });
      expect(await c.volta([criado('e1', ext)])).toEqual([]);
      expect(c.chamadas.confirm).toBe(0);
    });

    it('controle (202 de primeira): uma chamada, nada guardado, "enviado" no registro', async () => {
      const ig = await loja();
      const ext = `od-${randomUUID()}`;
      const c = canal(ig);
      expect(await c.volta([criado('e1', ext)])).toEqual(['e1']);
      expect(c.chamadas).toEqual({ confirm: 1, detalhe: 0 });
      expect(await pendentes(ig.id)).toEqual({});
      const ped = await pedidoDe(ig.tenantId, ext);
      expect(await envios(ped.id)).toMatchObject([{ acao: 'confirm', resultado: 'enviado', httpStatus: 202 }]);
    });
  });

  describe('INT-R1-48 — a instrução de preparo do item chega ao item GRAVADO', () => {
    it('o exemplo oficial (`specialInstructions: "Sem cebola"`) fica na observação do item; a da opção entra com o nome dela', async () => {
      const ig = await loja();
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, {
        pedido: (id) =>
          pedidoOD(id, {
            specialInstructions: 'Sem cebola',
            options: [{ name: 'Bacon', quantity: 1, unitPrice: { value: 0, currency: 'BRL' }, specialInstructions: 'bem passado' }],
          }),
      });
      await c.volta([criado('e1', ext)]);
      const ped = await pedidoDe(ig.tenantId, ext);
      expect(ped.itens[0].observacao).toBe('Sem cebola · Bacon: bem passado'); // antes: vazia
    });

    it('controle: o campo `observation` (já aceito) continua chegando', async () => {
      const ig = await loja();
      const ext = `od-${randomUUID()}`;
      const c = canal(ig, { pedido: (id) => pedidoOD(id, { observation: 'Bem passado' }) });
      await c.volta([criado('e1', ext)]);
      expect((await pedidoDe(ig.tenantId, ext)).itens[0].observacao).toBe('Bem passado');
    });
  });

  describe('INT-R1-47 — o cancelamento leva o `mode` obrigatório e um `code` da lista', () => {
    /** O canal que valida o corpo como a spec: `reason`, `code` (lista oficial) e `mode` (AUTO|MANUAL) obrigatórios → 202; senão 400. */
    const validador = (corpos: any[]) => async (url: any, init: any) => {
      const corpo = JSON.parse(String(init?.body ?? '{}'));
      corpos.push(corpo);
      const valido =
        typeof corpo.reason === 'string' && corpo.reason.length > 0 &&
        (CODIGOS_DO_CANCELAMENTO_OD as readonly string[]).includes(corpo.code) &&
        ['AUTO', 'MANUAL'].includes(corpo.mode);
      return valido ? new Response('', { status: 202 }) : new Response('{"title":"mode is required"}', { status: 400 });
    };

    it('pelo cancelamento do painel: "Loja fechada" vai com MANUAL e OUTSIDE_DELIVERY_HOURS, o canal aceita e o registro diz "enviado" (antes: 400 sem `mode`)', async () => {
      const ig = await loja();
      const ext = `od-${randomUUID()}`;
      await canal(ig).volta([criado('e1', ext)]);
      const ped = await pedidoDe(ig.tenantId, ext);
      const corpos: any[] = [];
      global.fetch = jest.fn(validador(corpos)) as any;
      const od: any = new OpenDeliveryService(db);
      od.logger = log;
      od.integracaoDoTenant = async () => ig;
      // A rede de verdade do `fetchExterno` (observada pelo registro de envios), sem token nem a trava de endereço público.
      od.req = (_ig: any, path: string, init: any = {}) => fetchExterno(`${ig.baseUrl}${path}`, init);
      const s: any = delivery(od);
      const row = { id: ped.id, canal: 'delivery_direto', externalId: ext, motivoCancelamento: 'Loja fechada (autorizado por Gerente)' };
      const r = await s.statusBack(ig.tenantId, row, 'cancel');
      expect(corpos).toEqual([{ reason: 'Loja fechada (autorizado por Gerente)', code: 'OUTSIDE_DELIVERY_HOURS', mode: 'MANUAL' }]);
      expect(r).toMatchObject({ resultado: 'enviado', httpStatus: 202 });
      expect((await envios(ped.id)).filter((e: any) => e.acao === 'cancel')).toMatchObject([{ resultado: 'enviado', httpStatus: 202 }]);
    });

    it('a recusa do canal volta ao fluxo: `cancelar` devolve false e o registro diz "falhou" com o HTTP', async () => {
      const ig = await loja();
      const ext = `od-${randomUUID()}`;
      await canal(ig).volta([criado('e1', ext)]);
      const ped = await pedidoDe(ig.tenantId, ext);
      global.fetch = jest.fn(async () => new Response('{"title":"Order already dispatched"}', { status: 422 })) as any;
      const od: any = new OpenDeliveryService(db);
      od.logger = log;
      od.integracaoDoTenant = async () => ig;
      od.req = (_ig: any, path: string, init: any = {}) => fetchExterno(`${ig.baseUrl}${path}`, init);
      expect(await od.cancelar(ig, ext, 'Cliente desistiu', 'MANUAL')).toBe(false);
      const r = await (delivery(od) as any).statusBack(ig.tenantId, { id: ped.id, canal: 'delivery_direto', externalId: ext, motivoCancelamento: 'x' }, 'cancel');
      expect(r).toMatchObject({ resultado: 'falhou', httpStatus: 422 });
    });
  });
});
