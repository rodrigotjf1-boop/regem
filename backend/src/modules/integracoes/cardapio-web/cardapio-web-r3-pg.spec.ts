import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Global, INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import * as schema from '../../../db/schema';
import { DRIZZLE } from '../../../db/drizzle.module';
import { TelemetriaExceptionFilter } from '../../../common/telemetria-exception.filter';
import { DeliveryService } from '../../delivery/delivery.service';
import { ProducaoPedidoService } from '../../producao-pedido/producao-pedido.service';
import { CardapioWebController } from './cardapio-web.controller';
import { CardapioWebService } from './cardapio-web.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE INTEGRAÇÕES, RODADA 3 (01/12/2026) — Cardápio Web, contra o Postgres (TEST_PG_URL) e pela rota HTTP de verdade
// (o controller montado no Nest, com o prefixo, o ValidationPipe e o filtro de erros do `main.ts`):
//  · INT-R3-01: o aviso (webhook) devolvia `{ok:true}` depois de a gravação da situação falhar — o pedido ficava
//    "confirmado" e o aviso morria;
//  · INT-R3-04: a rota respondia 201 (o padrão do Nest para POST); o Cardápio Web só aceita 200 — 201 entra nas 15
//    retentativas e pausa o webhook;
//  · INT-R2-01: `canceling` (solicitação reversível) cancelava o pedido — terminal, com o estorno — e o retorno era barrado;
//  · INT-R2-03: o agendado entrava sem `agendamento` (a produção lê o campo gravado);
//  · INT-R1-14: com o cursor 3 h atrasado, o pedido de 75 min atrás que falhava no 1º detalhe nunca era gravado.
// O serviço de pedidos é o DE VERDADE (`ingest` e `refletirStatusExterno` gravam no banco), com as pontas de fora desligadas
// (servidor da loja, cliente, aceite automático, webhook de saída); o estorno da venda conta as chamadas e cancela a comanda.
// O Cardápio Web é de mentira: o detalhe de cada pedido e a lista da consulta.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cardapio-web-r3-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('Cardápio Web — rodada 3 da auditoria de Integrações (Postgres e HTTP)', () => {
  let pool: Pool;
  let db: any;
  let app: INestApplication;
  let base = '';
  let svc: CardapioWebService;
  let delivery: any;
  let loja: string;
  let igId: string;
  const T = randomUUID();
  const T2 = randomUUID();
  const WH = `wh-${randomUUID()}`;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const antesEdge = process.env.EDGE_MODE;

  // O Cardápio Web de mentira.
  const detalhes: Record<string, any> = {};
  const detalheFalha: Record<string, number> = {}; // quantas vezes o detalhe do pedido ainda volta vazio
  const chamadasDetalhe: string[] = [];
  let lista: any[] | null = [];
  const estornos: string[] = [];
  const eventos: string[] = [];

  const agoraIso = (deslocMin = 0) => new Date(Date.now() + deslocMin * 60_000).toISOString();
  const pedidoCw = (id: string, status: string, extra: any = {}) => {
    detalhes[id] = {
      id: Number(id),
      display_id: 7,
      status,
      order_type: 'delivery',
      order_timing: 'immediate',
      sales_channel: 'catalog',
      created_at: agoraIso(-5),
      updated_at: agoraIso(),
      customer: { name: 'Cliente da rodada 3', phone: '11999990000' },
      items: [{ item_id: 1, name: 'X-Burger', quantity: 1, unit_price: 30, total_price: 30, options: [] }],
      payments: [{ payment_method: 'pix', payment_type: 'online', status: 'paid', total: 30 }],
      delivery_fee: 0,
      total: 30,
      schedule: null,
      ...extra,
    };
    return detalhes[id];
  };
  const mudar = (id: string, status: string) => Object.assign(detalhes[id], { status, updated_at: agoraIso() });
  const linha = async (id: string) =>
    (await q(`select id, status, agendamento, comanda_id from pedido_externo where tenant_id = $1 and canal = 'cardapio_web' and external_id = $2`, [T, id]));
  const situacao = async (id: string) => (await linha(id))[0]?.status;
  const config = async () => (await q(`select config from integracao where id = $1`, [igId]))[0].config;
  const pendentes = async () => (await config()).pendentesDetalhe ?? {};
  const casos = async (id: string) =>
    q(
      `select c.tipo, c.status, c.canal, c.externo_id from atendimento_chamado c join pedido_externo p on p.id = c.pedido_id
        where c.tenant_id = $1 and p.external_id = $2 order by c.externo_id`,
      [T, id],
    );
  /** O pedido já no Regem, na situação dada e com a venda (comanda fechada) — como depois do aceite. */
  const comVenda = async (id: string, status: string) => {
    const [{ id: comanda }] = await q(`insert into comanda (tenant_id, unidade_id, status) values ($1, $2, 'fechada') returning id`, [T, loja]);
    await q(`update pedido_externo set status = $3, comanda_id = $4 where tenant_id = $1 and canal = 'cardapio_web' and external_id = $2`, [T, id, status, comanda]);
    return comanda as string;
  };
  /** O aviso do Cardápio Web, como a documentação mostra (Webhooks › Eventos de webhook). */
  const avisar = async (orderId: any, token: string | null = WH) => {
    const r = await fetch(`${base}/api/v1/integracoes/cardapio-web/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Webhook-Token': token } : {}) },
      body: JSON.stringify({
        event_id: randomUUID().replace(/-/g, '').slice(0, 24),
        event_type: 'ORDER_STATUS_UPDATED',
        merchant_id: 2413,
        ...(orderId != null ? { order_id: Number(orderId) } : {}),
        order_status: orderId != null ? detalhes[String(orderId)]?.status : undefined,
        created_at: agoraIso(),
      }),
    });
    const texto = await r.text();
    let json: any = null;
    try {
      json = texto ? JSON.parse(texto) : null;
    } catch {
      json = texto;
    }
    return { status: r.status, json };
  };
  const cursor = (msAtras: number) =>
    q(`update integracao set config = config || jsonb_build_object('lastPollAt', $2::text) where id = $1`, [igId, new Date(Date.now() - msAtras).toISOString()]);
  /** O tempo passa para a pendência: a próxima tentativa já venceu. */
  const pendenciaVencida = (id: string) =>
    q(`update integracao set config = jsonb_set(config, array['pendentesDetalhe', $2::text, 'proximaMs'], '0'::jsonb) where id = $1`, [igId, id]);

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    await q(`insert into empresa (id, nome) values ($1, 'teste rodada 3 Cardápio Web'), ($2, 'outra empresa com Cardápio Web')`, [T, T2]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja do Cardápio Web') returning id`, [T]);
    [{ id: igId }] = await q(
      `insert into integracao (tenant_id, unidade_id, canal, ativo, token, config) values ($1, $2, 'cardapio_web', true, 'tk', $3::jsonb) returning id`,
      [T, loja, JSON.stringify({ webhookToken: WH, env: 'sandbox' })],
    );
    // Uma SEGUNDA empresa com o Cardápio Web ligado: o aviso com o token errado nunca cai no "só há uma loja ativa".
    await q(`insert into integracao (tenant_id, canal, ativo, token, config) values ($1, 'cardapio_web', true, 'tk2', $2::jsonb)`, [
      T2,
      JSON.stringify({ webhookToken: `outro-${randomUUID()}`, env: 'sandbox' }),
    ]);

    const vendas = {
      estornarVendaExterna: async (_t: string, _a: any, _o: string, comandaId: string) => {
        estornos.push(comandaId);
        await q(`update comanda set status = 'cancelada' where id = $1`, [comandaId]);
        return {};
      },
    };
    delivery = new (DeliveryService as any)(db, vendas, {}, {}, {}, { emit: () => undefined }, { flashPedidos: () => undefined });
    delivery.logger = { log() {}, warn() {}, error() {}, debug() {} };
    delivery.deferirParaEdge = async () => false; // a loja sem servidor ligado: a nuvem aceita e reflete
    delivery.resolverCliente = async () => null;
    delivery.vincularCliente = async () => undefined;
    delivery.aceitarSeAutomatico = async (_t: string, _u: string, row: any) => row;
    delivery.dispararWebhook = async () => undefined;
    delivery.estornarBeneficiosDoCancelado = async () => undefined;

    svc = new CardapioWebService(db, delivery, { emit: (e: string) => void eventos.push(e) } as any);
    (svc as any).logger = { log() {}, warn() {}, error() {}, debug() {} };
    (svc as any).pedido = async (_t: string, id: string) => {
      chamadasDetalhe.push(id);
      if ((detalheFalha[id] ?? 0) > 0) {
        detalheFalha[id]--;
        return null;
      }
      return detalhes[id] ? JSON.parse(JSON.stringify(detalhes[id])) : null;
    };
    (svc as any).listarDesde = async () => lista;

    @Global()
    @Module({ providers: [{ provide: DRIZZLE, useValue: db }], exports: [DRIZZLE] })
    class InfraTeste {}

    @Module({
      imports: [InfraTeste, JwtModule.register({ secret: 'segredo-do-teste-do-cardapio-web' })],
      controllers: [CardapioWebController],
      providers: [{ provide: CardapioWebService, useValue: svc }],
    })
    class AppTeste {}

    app = await NestFactory.create(AppTeste, { logger: false });
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalFilters(new TelemetriaExceptionFilter(app.get(HttpAdapterHost).httpAdapter));
    await app.listen(0, '127.0.0.1');
    const end: any = app.getHttpServer().address();
    base = `http://127.0.0.1:${end.port}`;
  });

  afterAll(async () => {
    if (antesEdge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antesEdge;
    await app?.close();
    if (!pool) return;
    for (const t of [T, T2]) {
      for (const tab of ['atendimento_chamado', 'pedido_externo', 'comanda', 'integracao', 'unidade'])
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [t]).catch(() => undefined);
    }
    await pool.end();
  });

  beforeEach(() => {
    jest.restoreAllMocks();
    estornos.length = 0;
    eventos.length = 0;
    chamadasDetalhe.length = 0;
    lista = [];
  });

  describe('INT-R3-01 e INT-R3-04 — o aviso só responde 200 com o pedido aplicado ou guardado', () => {
    it('INT-R3-01: pronto com a gravação da situação falhando — o sucesso só sai com a pendência gravada; a repetição aplica uma vez', async () => {
      pedidoCw('9101', 'confirmed');
      await avisar('9101'); // o pedido entra
      await comVenda('9101', 'confirmado');
      mudar('9101', 'ready');
      // A gravação da mudança de situação encontra uma falha passageira (o cenário do auditor).
      jest.spyOn(delivery, 'refletirStatusExterno').mockImplementationOnce(async () => {
        throw new Error('could not serialize access due to concurrent update');
      });
      const r1 = await avisar('9101');
      expect(await situacao('9101')).toBe('confirmado');
      // Antes: {ok:true} com nada aplicado e nada guardado — o aviso morria. Agora o sucesso diz que ficou PENDENTE, e está.
      expect(r1.json).toEqual({ ok: true, situacao: 'pendente' });
      expect(await pendentes()).toEqual({ '9101': expect.objectContaining({ origem: 'aviso', tentativas: 1 }) });
      expect(r1.status).toBe(200);
      // O Cardápio Web repete o mesmo aviso (duplicata), com a gravação saudável: aplica, e a pendência sai.
      const r2 = await avisar('9101');
      expect(await situacao('9101')).toBe('pronto');
      expect(r2).toEqual({ status: 200, json: { ok: true, situacao: 'aplicado' } });
      expect(await pendentes()).toEqual({});
      // E de novo: idempotente — o mesmo pedido, a mesma situação.
      expect((await avisar('9101')).status).toBe(200);
      expect(await situacao('9101')).toBe('pronto');
      expect(await linha('9101')).toHaveLength(1);
    });

    it('INT-R3-04: o aviso tratado responde 200 — o Cardápio Web só aceita 200 (antes: 201, o padrão do Nest para POST); a repetição também', async () => {
      pedidoCw('9106', 'confirmed');
      const r = await avisar('9106');
      expect(await linha('9106')).toHaveLength(1); // o pedido entrou: o caminho de sucesso
      expect(r.status).toBe(200);
      expect(r.json).toEqual({ ok: true, situacao: 'aplicado' });
      const de = await avisar('9106'); // o mesmo aviso repetido (o `event_id` muda; o pedido é o mesmo)
      expect(de.status).toBe(200);
      expect(await linha('9106')).toHaveLength(1);
    });

    it('o aviso guardado é retomado pelo ciclo seguinte da consulta, pelo id — sem esperar o Cardápio Web repetir', async () => {
      pedidoCw('9102', 'confirmed');
      await avisar('9102');
      await comVenda('9102', 'confirmado');
      mudar('9102', 'ready');
      jest.spyOn(delivery, 'refletirStatusExterno').mockImplementationOnce(async () => {
        throw new Error('conexão perdida');
      });
      expect((await avisar('9102')).json).toEqual({ ok: true, situacao: 'pendente' });
      await cursor(60_000);
      await pendenciaVencida('9102');
      lista = []; // a janela da consulta nem traz o pedido
      await svc.sincronizar(T);
      expect(await situacao('9102')).toBe('pronto');
      expect(await pendentes()).toEqual({});
    });

    it('nem aplicado nem guardado: 503 (o Cardápio Web repete) — antes 201 com {ok:true}', async () => {
      pedidoCw('9103', 'confirmed');
      await avisar('9103');
      await comVenda('9103', 'confirmado');
      mudar('9103', 'ready');
      jest.spyOn(delivery, 'refletirStatusExterno').mockImplementationOnce(async () => {
        throw new Error('conexão perdida');
      });
      jest.spyOn(svc as any, 'marcarPendente').mockImplementationOnce(async () => {
        throw new Error('banco fora');
      });
      const r = await avisar('9103');
      expect(r.status).toBe(503);
      expect(r.json?.ok).toBeUndefined();
      expect(await situacao('9103')).toBe('confirmado');
      // A repetição do Cardápio Web, com tudo saudável, aplica.
      expect(await avisar('9103')).toEqual({ status: 200, json: { ok: true, situacao: 'aplicado' } });
      expect(await situacao('9103')).toBe('pronto');
    });

    it('o detalhe que não vem vira pendência (200) e entra no ciclo seguinte', async () => {
      pedidoCw('9104', 'confirmed');
      detalheFalha['9104'] = 1;
      expect((await avisar('9104')).json).toEqual({ ok: true, situacao: 'pendente' });
      expect(await linha('9104')).toHaveLength(0);
      await cursor(60_000);
      await pendenciaVencida('9104');
      await svc.sincronizar(T);
      expect(await linha('9104')).toHaveLength(1);
      expect(await pendentes()).toEqual({});
    });

    it('token que não é de nenhuma integração: 401; aviso sem order_id: 400 (antes: 201 com {ok:false})', async () => {
      expect((await avisar('9105', 'token-que-nao-existe')).status).toBe(401);
      expect((await avisar(null)).status).toBe(400);
    });
  });

  describe('INT-R2-01 — `canceling` é solicitação reversível; o cancelamento e o estorno só com `canceled`', () => {
    it('ready → canceling → ready: o pedido fica pronto, a solicitação abre UM caso e ele fecha na volta; nenhum estorno', async () => {
      pedidoCw('9201', 'confirmed');
      await avisar('9201');
      await comVenda('9201', 'pronto');
      mudar('9201', 'canceling');
      const a = await avisar('9201');
      const b = await avisar('9201'); // o mesmo aviso de novo: um caso só
      expect(await situacao('9201')).toBe('pronto'); // antes: cancelado
      expect(estornos).toEqual([]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(await casos('9201')).toEqual([{ tipo: 'cancelamento', status: 'aberto', canal: 'cardapio_web', externo_id: 'cancelamento:9201:0' }]);
      expect(eventos).toContain('atendimento.novo');
      mudar('9201', 'ready'); // o Cardápio Web devolveu o pedido à situação anterior
      const c = await avisar('9201');
      expect(await situacao('9201')).toBe('pronto');
      expect(c.status).toBe(200);
      expect((await casos('9201')).map((c: any) => c.status)).toEqual(['resolvido']);
      expect(eventos).toContain('atendimento.mudou');
      expect(estornos).toEqual([]);
    });

    it('ready → canceling → canceled → canceled: cancela, estorna UMA vez e fecha o caso', async () => {
      pedidoCw('9202', 'confirmed');
      await avisar('9202');
      const comanda = await comVenda('9202', 'pronto');
      mudar('9202', 'canceling');
      await avisar('9202');
      expect(await situacao('9202')).toBe('pronto');
      expect(estornos).toEqual([]);
      mudar('9202', 'canceled');
      expect((await avisar('9202')).status).toBe(200);
      expect((await avisar('9202')).status).toBe(200);
      expect(await situacao('9202')).toBe('cancelado');
      expect(estornos).toEqual([comanda]);
      expect((await casos('9202')).map((c: any) => c.status)).toEqual(['resolvido']);
    });

    it('pela consulta também; e uma nova solicitação depois da volta abre o caso seguinte (o resolvido não reabre)', async () => {
      pedidoCw('9203', 'confirmed');
      await avisar('9203');
      await comVenda('9203', 'pronto');
      await cursor(60_000);
      for (const st of ['canceling', 'ready', 'canceling']) {
        mudar('9203', st);
        lista = [{ id: 9203, status: st, updated_at: detalhes['9203'].updated_at }];
        await svc.sincronizar(T);
      }
      expect(await situacao('9203')).toBe('pronto');
      expect(await casos('9203')).toEqual([
        { tipo: 'cancelamento', status: 'resolvido', canal: 'cardapio_web', externo_id: 'cancelamento:9203:0' },
        { tipo: 'cancelamento', status: 'aberto', canal: 'cardapio_web', externo_id: 'cancelamento:9203:1' },
      ]);
      expect(estornos).toEqual([]);
    });
  });

  describe('INT-R2-03 — o agendado grava o início da janela, pela consulta e pelo aviso; a produção o seleciona', () => {
    it('o mesmo pedido futuro pela consulta e pelo aviso: agendamento = início da janela; o imediato fica sem', async () => {
      const janela = { scheduled_date_time_start: '2026-12-27T19:40:00-03:00', scheduled_date_time_end: '2026-12-27T19:50:00-03:00' };
      pedidoCw('9301', 'scheduled_confirmed', { order_timing: 'scheduled', schedule: janela });
      pedidoCw('9302', 'scheduled_confirmed', { order_timing: 'scheduled', schedule: janela });
      pedidoCw('9303', 'confirmed');
      await cursor(60_000);
      lista = [
        { id: 9301, status: 'scheduled_confirmed', order_timing: 'scheduled', updated_at: detalhes['9301'].updated_at },
        { id: 9303, status: 'confirmed', order_timing: 'immediate', updated_at: detalhes['9303'].updated_at },
      ];
      await svc.sincronizar(T);
      const r = await avisar('9302');
      const quando = async (id: string) => {
        const a = (await linha(id))[0]?.agendamento;
        return a ? new Date(a).toISOString() : null;
      };
      expect(await linha('9301')).toHaveLength(1);
      expect(await linha('9302')).toHaveLength(1);
      expect(await quando('9301')).toBe('2026-12-27T22:40:00.000Z'); // antes: null (a janela ficava só no bruto)
      expect(await quando('9302')).toBe('2026-12-27T22:40:00.000Z');
      expect(await quando('9303')).toBeNull();
      expect(r.status).toBe(200);
      // A seleção da produção (o horário marcado de cada comanda) lê o campo gravado.
      const c1 = await comVenda('9301', 'confirmado');
      const c3 = await comVenda('9303', 'confirmado');
      const producao: any = new (ProducaoPedidoService as any)(db, {}, { emit: () => undefined });
      const m: Map<string, any> = await producao.encomendaDasComandas(T, [c1, c3]);
      expect(m.get(c1)?.para).toBe('2026-12-27T22:40:00.000Z');
      expect(m.has(c3)).toBe(false);
    });
  });

  describe('INT-R1-14 — o detalhe que falha num pedido antigo vira pendência e é retomado fora da janela', () => {
    it('cursor 3 h atrasado, pedido de 75 min atrás falha no 1º detalhe: a 2ª volta grava (antes: nunca)', async () => {
      const ha75 = agoraIso(-75);
      pedidoCw('9401', 'confirmed', { updated_at: ha75 });
      await cursor(3 * 3_600_000);
      detalheFalha['9401'] = 1;
      lista = [{ id: 9401, status: 'confirmed', updated_at: ha75 }];
      await svc.sincronizar(T);
      expect(await linha('9401')).toHaveLength(0);
      const depoisDa1a = await config();
      // 2ª volta: a janela nova já não traz o pedido de 75 min atrás.
      lista = [];
      await pendenciaVencida('9401');
      await svc.sincronizar(T);
      // Antes: um detalhe só nas duas voltas e zero pedidos gravados (o cursor tinha passado do pedido).
      expect(chamadasDetalhe.filter((x) => x === '9401')).toHaveLength(2);
      expect(await linha('9401')).toHaveLength(1);
      // O que a 1ª volta deixou: o cursor andou SÓ com a pendência guardada (o id e o `updated_at` do Cardápio Web).
      expect(depoisDa1a.pendentesDetalhe?.['9401']).toEqual(expect.objectContaining({ origem: 'consulta', atualizadoEm: ha75, tentativas: 1 }));
      expect(Date.now() - Date.parse(depoisDa1a.lastPollAt)).toBeLessThan(120_000);
      expect(await pendentes()).toEqual({});
    });

    it('a pendência que falha de novo soma a tentativa e espera mais (a próxima fica no futuro); antes de vencer, nem tenta', async () => {
      pedidoCw('9402', 'confirmed');
      await cursor(3 * 3_600_000);
      detalheFalha['9402'] = 2;
      lista = [{ id: 9402, status: 'confirmed', updated_at: detalhes['9402'].updated_at }];
      await svc.sincronizar(T);
      lista = [];
      await svc.sincronizar(T); // não venceu: não tenta
      expect(chamadasDetalhe.filter((x) => x === '9402')).toHaveLength(1);
      await pendenciaVencida('9402');
      await svc.sincronizar(T); // venceu, falha de novo
      const p = (await pendentes())['9402'];
      expect(p.tentativas).toBe(2);
      expect(p.proximaMs).toBeGreaterThan(Date.now() + 30_000); // a espera dobrou (60 s)
      await pendenciaVencida('9402');
      await svc.sincronizar(T);
      expect(await linha('9402')).toHaveLength(1);
      expect(await pendentes()).toEqual({});
    });

    it('controle: cursor 30 min atrasado — a falha segura o cursor e a 2ª volta relê a janela, sem pendência', async () => {
      pedidoCw('9403', 'confirmed');
      await cursor(30 * 60_000);
      const antes = (await config()).lastPollAt;
      detalheFalha['9403'] = 1;
      lista = [{ id: 9403, status: 'confirmed', updated_at: detalhes['9403'].updated_at }];
      await svc.sincronizar(T);
      expect((await config()).lastPollAt).toBe(antes);
      expect(await pendentes()).toEqual({});
      await svc.sincronizar(T);
      expect(await linha('9403')).toHaveLength(1);
    });
  });

  // ===== 2ª PARTE: o aviso forjado não vira pendência; o teto das pendências (V98) =====
  // O detalhe passa pelo `pedido()` DE VERDADE (a resposta HTTP do Cardápio Web é simulada no `fetch`), para valer a
  // classificação "não existe" × "passageiro". As chamadas do próprio teste à rota local passam direto.
  describe('2ª parte — o aviso forjado e o teto das pendências', () => {
    const fetchOriginal = global.fetch;
    let pedidoDeMentira: any;
    const respostas: Record<string, () => Response> = {};
    beforeAll(() => {
      pedidoDeMentira = (svc as any).pedido;
    });
    beforeEach(async () => {
      for (const k of Object.keys(respostas)) delete respostas[k];
      (svc as any).pedido = CardapioWebService.prototype.pedido;
      global.fetch = jest.fn(async (url: any, init: any) => {
        const u = String(url);
        if (u.startsWith(base)) return fetchOriginal(url, init);
        const id = /\/orders\/([^/?]+)$/.exec(u)?.[1] ?? '';
        if (respostas[id]) return respostas[id]();
        return new Response(JSON.stringify(detalhes[id] ?? null), { status: detalhes[id] ? 200 : 404 });
      }) as any;
      await q(`update integracao set config = config - 'pendentesDetalhe' where id = $1`, [igId]);
    });
    afterEach(() => {
      global.fetch = fetchOriginal;
      (svc as any).pedido = pedidoDeMentira;
    });
    afterAll(async () => {
      await q(`update integracao set config = config - 'pendentesDetalhe' where id = $1`, [igId]);
    });
    const naoExiste = () => new Response('{"code":4041,"message":"Recurso não encontrado"}', { status: 404 });
    const fora = () => new Response('indisponível', { status: 503 });
    const quantasPendentes = async () => Object.keys(await pendentes()).length;
    /** As pendências já guardadas: `n` pedidos com a próxima tentativa longe (nenhuma é retomada no meio do teste). */
    const encher = (n: number) =>
      q(
        `update integracao set config = jsonb_set(config, '{pendentesDetalhe}',
           (select jsonb_object_agg((800000 + g)::text, jsonb_build_object('tentativas', 1, 'proximaMs', 9999999999999)) from generate_series(1, $2::int) g))
         where id = $1`,
        [igId, n],
      );

    it('aviso forjado com order_id que não existe: 200 "ignorado", nada guardado, nenhum pedido (antes: pendência para sempre)', async () => {
      respostas['9501'] = naoExiste;
      const r = await avisar('9501');
      expect(await pendentes()).toEqual({});
      expect(r).toEqual({ status: 200, json: { ok: true, situacao: 'ignorado' } });
      expect(await linha('9501')).toHaveLength(0);
    });

    it('falha passageira (503 no detalhe): pendência, como antes', async () => {
      respostas['9502'] = fora;
      expect((await avisar('9502')).json).toEqual({ ok: true, situacao: 'pendente' });
      expect(Object.keys(await pendentes())).toEqual(['9502']);
    });

    it('a pendência guardada que o Cardápio Web passa a dizer que não existe SAI na retomada', async () => {
      respostas['9503'] = fora;
      await avisar('9503');
      expect(Object.keys(await pendentes())).toEqual(['9503']);
      respostas['9503'] = naoExiste;
      await cursor(60_000);
      await pendenciaVencida('9503');
      lista = [];
      await svc.sincronizar(T);
      expect(await pendentes()).toEqual({});
      expect(await linha('9503')).toHaveLength(0);
    });

    it('no teto (200 guardadas) a nova não entra: 503 e nada gravado; a que já está lá segue somando', async () => {
      await encher(200);
      respostas['9504'] = fora;
      const r = await avisar('9504');
      expect(await quantasPendentes()).toBe(200);
      expect((await pendentes())['9504']).toBeUndefined();
      expect(r.status).toBe(503);
      // A que já está guardada ainda soma a tentativa no teto (não é pendência nova).
      respostas['800001'] = fora;
      expect((await avisar('800001')).json).toEqual({ ok: true, situacao: 'pendente' });
      expect((await pendentes())['800001'].tentativas).toBe(2);
    });

    it('duas chamadas juntas com 199 guardadas: só uma entra (o teto e o acréscimo na mesma gravação — V98)', async () => {
      await encher(199);
      respostas['9505'] = fora;
      respostas['9506'] = fora;
      // Força o cruzamento: as gravações em `integracao` esperam as duas chegarem e saem juntas (como `juntarNaGravacao`).
      const original = pool.query;
      let chegaram = 0;
      let soltar!: () => void;
      const solta = new Promise<void>((ok) => (soltar = ok));
      const prazo = setTimeout(() => soltar(), 5_000);
      (pool as any).query = async function (...args: any[]) {
        const texto = typeof args[0] === 'string' ? args[0] : String(args[0]?.text ?? '');
        if (/^\s*update\s+integracao\b/i.test(texto)) {
          if (++chegaram >= 2) soltar();
          await solta;
        }
        return (original as any).apply(pool, args);
      };
      let rs: { status: number }[] = [];
      try {
        rs = await Promise.all([avisar('9505'), avisar('9506')]);
      } finally {
        clearTimeout(prazo);
        (pool as any).query = original;
      }
      expect(chegaram).toBe(2);
      expect(await quantasPendentes()).toBe(200);
      expect(rs.map((x) => x.status).sort()).toEqual([200, 503]);
    });
  });

  // ===== RODADA 4 (02/12/2026) =====
  describe('rodada 4 — o adiado, a revisão do parceiro e o prazo do aviso', () => {
    const esperarAte = async (cond: () => Promise<boolean>, ms = 15_000) => {
      const ate = Date.now() + ms;
      while (!(await cond())) {
        if (Date.now() > ate) throw new Error('a condição não chegou no prazo');
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    let pedidoAntes: any;
    beforeEach(async () => {
      pedidoAntes = (svc as any).pedido;
      await q(`update integracao set config = config - 'pendentesDetalhe' - 'revisaoDoPedidoCw' where id = $1`, [igId]);
    });
    afterEach(() => {
      (svc as any).pedido = pedidoAntes;
      (svc as any).prazoDoAvisoMs = 3_000;
      delivery.deferirParaEdge = async () => false;
    });
    const prontoEm = async (id: string) =>
      (await q(`select pronto_em from pedido_externo where tenant_id = $1 and canal = 'cardapio_web' and external_id = $2`, [T, id]))[0]?.pronto_em;

    // INT-R4-02 (resíduo do INT-R3-01): o Cardápio Web informa "pronto" enquanto o pedido ainda espera o aceite do servidor da
    // loja — o reflexo devolve 'adiado'. Antes: 200, o cursor andou, zero pendências, e depois do aceite na loja o pedido ficou
    // só "confirmado".
    it('INT-R4-02 pelo aviso: o adiado guarda a pendência (200 pendente); depois do aceite na loja, o ciclo com a lista VAZIA aplica UMA vez', async () => {
      pedidoCw('9601', 'confirmed');
      await avisar('9601');
      expect(await situacao('9601')).toBe('novo');
      delivery.deferirParaEdge = async () => true; // a loja com o servidor ligado: o pedido 'novo' espera o aceite de lá
      mudar('9601', 'ready');
      const r = await avisar('9601');
      expect(r.status).toBe(200);
      expect(await situacao('9601')).toBe('novo');
      expect(r.json).toEqual({ ok: true, situacao: 'pendente' }); // antes: "aplicado", e nada guardado
      expect(await pendentes()).toEqual({ '9601': expect.objectContaining({ origem: 'aviso' }) });
      // O servidor da loja aceita (o pedido sobe confirmado, com a venda) e o ciclo seguinte roda com a lista vazia.
      await comVenda('9601', 'confirmado');
      await cursor(60_000);
      await pendenciaVencida('9601');
      lista = [];
      await svc.sincronizar(T);
      expect(await situacao('9601')).toBe('pronto');
      expect(await pendentes()).toEqual({});
      // O mesmo aviso reentregue: aplicado uma vez só (o "pronto" não é regravado).
      const quando = await prontoEm('9601');
      expect(await avisar('9601')).toEqual({ status: 200, json: { ok: true, situacao: 'aplicado' } });
      expect(await prontoEm('9601')).toEqual(quando);
    });

    it('INT-R4-02 pela consulta: o adiado vira pendência e o cursor ANDA; depois do aceite, a lista vazia aplica', async () => {
      pedidoCw('9602', 'confirmed');
      await avisar('9602');
      delivery.deferirParaEdge = async () => true;
      mudar('9602', 'ready');
      await cursor(60_000);
      const antes = (await config()).lastPollAt;
      lista = [{ id: 9602, status: 'ready', updated_at: detalhes['9602'].updated_at }];
      await svc.sincronizar(T);
      expect(await situacao('9602')).toBe('novo');
      expect((await config()).lastPollAt).not.toBe(antes);
      expect(await pendentes()).toEqual({ '9602': expect.objectContaining({ origem: 'consulta' }) }); // antes: {}
      await comVenda('9602', 'confirmado');
      await pendenciaVencida('9602');
      lista = [];
      await svc.sincronizar(T);
      expect(await situacao('9602')).toBe('pronto'); // antes: "confirmado" para sempre
      expect(await pendentes()).toEqual({});
    });

    it('controle do INT-R4-02: sem o adiamento, o pronto aplica na hora e nada fica guardado', async () => {
      pedidoCw('9603', 'confirmed');
      await avisar('9603');
      await comVenda('9603', 'confirmado');
      mudar('9603', 'ready');
      expect(await avisar('9603')).toEqual({ status: 200, json: { ok: true, situacao: 'aplicado' } });
      expect(await situacao('9603')).toBe('pronto');
      expect(await pendentes()).toEqual({});
    });

    /**
     * Dois avisos do mesmo pedido: o PRIMEIRO lê o retrato `velho` do detalhe e só termina depois que o SEGUNDO (com o retrato
     * `novo`) terminou — a gravação do aviso mais antigo termina por último (INT-R4-03).
     */
    async function doisAvisosCruzados(id: string, velho: any, novo: any) {
      (svc as any).prazoDoAvisoMs = 60_000;
      let soltar!: () => void;
      const solto = new Promise<void>((ok) => (soltar = ok));
      let leituras = 0;
      (svc as any).pedido = async (t: string, x: string) => {
        if (x !== id) return pedidoAntes(t, x);
        leituras++;
        if (leituras === 1) {
          await solto;
          return JSON.parse(JSON.stringify(velho));
        }
        return JSON.parse(JSON.stringify(novo));
      };
      const primeiro = avisar(id);
      await esperarAte(async () => leituras >= 1);
      const segundo = await avisar(id);
      soltar();
      const r1 = await primeiro;
      (svc as any).pedido = pedidoAntes;
      return [r1, segundo];
    }
    const retrato = (id: string, status: string, ms: number) => ({ ...detalhes[id], status, updated_at: new Date(ms).toISOString() });

    it('INT-R4-03: "cancelamento em análise" às 18h00 e "liberado" às 18h01, o das 18h00 termina por último → o caso NÃO reabre', async () => {
      pedidoCw('9611', 'confirmed');
      await avisar('9611');
      await comVenda('9611', 'pronto');
      // Os dois retratos são MAIS NOVOS que o do primeiro aviso (o `confirmed` de agora): só a ordem entre eles importa.
      const t0 = Date.now() + 60_000;
      const [r1, r2] = await doisAvisosCruzados('9611', retrato('9611', 'canceling', t0), retrato('9611', 'released', t0 + 60_000));
      expect([r1.status, r2.status]).toEqual([200, 200]);
      expect(await situacao('9611')).toBe('despachado'); // `released` de entrega = liberado para a saída
      // Antes: o caso abria depois do "liberado" e mandava a equipe não despachar.
      expect((await casos('9611')).filter((c: any) => c.status === 'aberto')).toEqual([]);
      // As notificações repetidas (o detalhe de agora é o das 18h01): nada muda.
      detalhes['9611'] = retrato('9611', 'released', t0 + 60_000);
      await avisar('9611');
      await avisar('9611');
      expect((await casos('9611')).filter((c: any) => c.status === 'aberto')).toEqual([]);
    });

    it('INT-R4-03 (a inversão): "liberado" às 18h00 e "cancelamento em análise" às 18h01, o das 18h00 por último → o caso FICA aberto', async () => {
      pedidoCw('9612', 'confirmed');
      await avisar('9612');
      await comVenda('9612', 'pronto');
      const t0 = Date.now() + 60_000;
      await doisAvisosCruzados('9612', retrato('9612', 'released', t0), retrato('9612', 'canceling', t0 + 60_000));
      // Antes: o "liberado" mais velho fechava o caso que a solicitação mais nova tinha aberto.
      expect((await casos('9612')).map((c: any) => c.status)).toEqual(['aberto']);
      detalhes['9612'] = retrato('9612', 'canceling', t0 + 60_000);
      await avisar('9612');
      expect((await casos('9612')).map((c: any) => c.status)).toEqual(['aberto']);
      // O Cardápio Web decide depois (volta à situação anterior, mais nova): o caso fecha.
      detalhes['9612'] = retrato('9612', 'released', t0 + 90_000);
      await avisar('9612');
      expect((await casos('9612')).map((c: any) => c.status)).toEqual(['resolvido']);
    });

    it('o irmão do INT-R4-15: o pedido que JÁ chega `canceled` entra sem o aceite automático e cancelado; o `confirmed` passa pelo aceite', async () => {
      const aceite = jest.spyOn(delivery, 'aceitarSeAutomatico');
      pedidoCw('9631', 'canceled');
      expect((await avisar('9631')).status).toBe(200);
      expect(await situacao('9631')).toBe('cancelado');
      expect(aceite).not.toHaveBeenCalled(); // antes: o aceite automático rodava antes do cancelamento
      pedidoCw('9632', 'confirmed');
      await avisar('9632');
      expect(aceite).toHaveBeenCalledTimes(1);
    });

    it('controle do INT-R4-03: em ordem cronológica, abre e fecha', async () => {
      pedidoCw('9613', 'confirmed');
      await avisar('9613');
      await comVenda('9613', 'pronto');
      mudar('9613', 'canceling');
      await avisar('9613');
      expect((await casos('9613')).map((c: any) => c.status)).toEqual(['aberto']);
      mudar('9613', 'released');
      await avisar('9613');
      expect((await casos('9613')).map((c: any) => c.status)).toEqual(['resolvido']);
    });

    // INT-R4-08: o detalhe demora 6 s, dentro do tempo de espera do Regem; o Cardápio Web exige o 200 em até 5 s. Antes o 200 saía
    // aos 6,2 s.
    it('INT-R4-08: o detalhe leva 6 s → o 200 sai ANTES de 5 s (pendente) e o pedido entra em segundo plano; o reenvio mantém UM pedido', async () => {
      pedidoCw('9621', 'confirmed');
      (svc as any).pedido = async (t: string, x: string) => {
        if (x === '9621') await new Promise((ok) => setTimeout(ok, 6_000));
        return pedidoAntes(t, x);
      };
      const ini = Date.now();
      const r = await avisar('9621');
      const levou = Date.now() - ini;
      expect(levou).toBeLessThan(5_000); // antes: ~6 s
      expect(r).toEqual({ status: 200, json: { ok: true, situacao: 'pendente' } });
      expect(Object.keys(await pendentes())).toEqual(['9621']);
      // O tratamento termina em segundo plano: o pedido entra e a pendência sai.
      await esperarAte(async () => (await linha('9621')).length === 1 && !(await pendentes())['9621']);
      (svc as any).pedido = pedidoAntes;
      expect(await avisar('9621')).toEqual({ status: 200, json: { ok: true, situacao: 'aplicado' } });
      expect(await linha('9621')).toHaveLength(1);
    });

    it('INT-R4-08: passou do prazo e a pendência não grava → 503 (o Cardápio Web repete); controle rápido → 200 aplicado, sem pendência', async () => {
      pedidoCw('9622', 'confirmed');
      (svc as any).prazoDoAvisoMs = 200;
      (svc as any).pedido = async (t: string, x: string) => {
        if (x === '9622') await new Promise((ok) => setTimeout(ok, 1_000));
        return pedidoAntes(t, x);
      };
      jest.spyOn(svc as any, 'marcarPendente').mockImplementationOnce(async () => {
        throw new Error('banco fora');
      });
      expect((await avisar('9622')).status).toBe(503);
      (svc as any).pedido = pedidoAntes;
      (svc as any).prazoDoAvisoMs = 3_000;
      pedidoCw('9623', 'confirmed');
      const ini = Date.now();
      expect(await avisar('9623')).toEqual({ status: 200, json: { ok: true, situacao: 'aplicado' } });
      expect(Date.now() - ini).toBeLessThan(5_000);
      expect((await pendentes())['9623']).toBeUndefined();
    });
  });
});
