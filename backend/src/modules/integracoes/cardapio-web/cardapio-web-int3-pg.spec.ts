import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq, sql } from 'drizzle-orm';
import * as schema from '../../../db/schema';
import { DeliveryService } from '../../delivery/delivery.service';
import { adaptarCardapioWeb } from '../../delivery/adapters';
import { sqlEsperaOPagamentoOnline } from '../../delivery/deve-materializar';
import { NaoEnviado } from '../../delivery/pedido-envio';
import { juntarNaGravacao } from '../../../common/juntar-na-gravacao';
import { CardapioWebService } from './cardapio-web.service';
import { acoesDoCardapioWeb, agendadoNoCardapioWeb, operacaoDoCardapioWeb } from './acoes-do-status';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE INTEGRAÇÕES R1 (PDF d8e23ffe, 08/12/2026) — frente A: o Cardápio Web e a entrada do pedido.
//  · INT-R1-70: o Pix automático ainda pendente (`pending_online_payment`) entrava `pago` + `aprovado` e ia ao aceite;
//  · INT-R1-71: o "pedido preparado" saía como `POST /orders/{id}/ready` — a operação da API é `prepared`;
//  · INT-R1-78: o agendado (em `scheduled_confirmed`) nunca recebia o `start_preparation` e o `prepared` era recusado;
//  · INT-R1-79: a observação geral do pedido (`observation`) ficava só no bruto.
// Contrato: docs.cardapioweb.com › Pedidos (Consultar detalhes do pedido, Aceitar pedido, Iniciar preparação (agendamento),
// Pedido preparado, Despachar pedido, Pedido entregue, Finalizar pedido, Cancelar pedido), lido em 09/12/2026.
// O serviço de pedidos é o DE VERDADE (`ingest`, `aceitarSeAutomatico`, `statusBackCwEmOrdem` gravam no banco), com o aceite
// trocado por um registro (a venda e a cozinha ficam de fora); o Cardápio Web é de mentira: o detalhe de cada pedido e, nos
// testes do envio, um transporte que só aceita as operações e as transições publicadas na documentação.

// ── Sem banco ────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('Cardápio Web — o que o adaptador e a sequência dizem (sem banco)', () => {
  const pedido = (status: string, payments: any[], extra: any = {}) => ({
    id: 1,
    status,
    order_type: 'delivery',
    items: [{ item_id: 1, name: 'X-Burger', quantity: 1, total_price: 30, options: [] }],
    payments,
    total: 30,
    ...extra,
  });

  it('INT-R1-70: Pix automático em pending_online_payment espera; o controle offline pendente segue a cobrar; o pago vale pago', () => {
    const pendente = adaptarCardapioWeb(
      pedido('pending_online_payment', [{ payment_method: 'pix_auto', payment_type: 'online', status: 'pending', total: 30 }]),
    );
    expect(pendente).toMatchObject({ pago: false, aguardaPagamentoOnline: true });
    // O meio continua online (não se cobra na porta).
    expect(pendente.pagamentos?.[0]).toMatchObject({ prepago: true });

    const pago = adaptarCardapioWeb(
      pedido('waiting_confirmation', [{ payment_method: 'pix_auto', payment_type: 'online', status: 'paid', total: 30 }]),
    );
    expect(pago).toMatchObject({ pago: true, aguardaPagamentoOnline: false });

    const offline = adaptarCardapioWeb(
      pedido('waiting_confirmation', [{ payment_method: 'pix', payment_type: 'offline', status: 'pending', total: 30 }]),
    );
    expect(offline).toMatchObject({ pago: false, aguardaPagamentoOnline: false });

    // O Pix automático que venceu sem pagar (e o pedido cancelado) nunca vale pago.
    for (const st of ['abandoned', 'refunded', 'cancelled']) {
      const r = adaptarCardapioWeb(pedido('canceled', [{ payment_method: 'pix_auto', payment_type: 'online', status: st, total: 30 }]));
      expect({ st, pago: r.pago }).toEqual({ st, pago: false });
    }
    // Parcelas em qualquer ordem (ERR-720): uma online paga + uma offline pendente = não está pago.
    const misto = (a: any, b: any) => adaptarCardapioWeb(pedido('waiting_confirmation', [a, b])).pago;
    const on = { payment_method: 'pix_auto', payment_type: 'online', status: 'paid', total: 20 };
    const off = { payment_method: 'money', payment_type: 'offline', status: 'pending', total: 10 };
    expect([misto(on, off), misto(off, on)]).toEqual([false, false]);
  });

  it('INT-R1-79: a observação geral do pedido vai ao campo do pedido; a do item fica no item', () => {
    const n = adaptarCardapioWeb(
      pedido('confirmed', [{ payment_type: 'online', status: 'paid', total: 30 }], {
        observation: 'Entregar na portaria',
        items: [{ item_id: 1, name: 'X-Burger', quantity: 1, total_price: 30, observation: 'Sem cebola', options: [] }],
      }),
    );
    expect(n.observacao).toBe('Entregar na portaria');
    expect(n.itens[0].observacao).toBe('Sem cebola');
    expect(adaptarCardapioWeb(pedido('confirmed', [], { observation: null })).observacao).toBeUndefined();
  });

  it('INT-R1-71: cada ação do Regem sai pela operação da documentação — o "pronto" é `prepared`', () => {
    expect(
      ['confirm', 'start_preparation', 'ready', 'dispatch', 'delivered', 'finalize', 'cancel'].map((a) => operacaoDoCardapioWeb(a)),
    ).toEqual(['confirm', 'start_preparation', 'prepared', 'dispatch', 'delivered', 'finalize', 'cancel']);
    expect(operacaoDoCardapioWeb('readyToPickup')).toBeNull();
    expect(operacaoDoCardapioWeb('toString')).toBeNull();
  });

  it('INT-R1-78: o agendado leva o `start_preparation` antes do primeiro preparado, e só ele', () => {
    expect(acoesDoCardapioWeb('entrega', 'confirmado', 'pronto', true)).toEqual(['start_preparation', 'ready']);
    expect(acoesDoCardapioWeb('entrega', 'confirmado', 'despachado', true)).toEqual(['start_preparation', 'ready', 'dispatch']);
    expect(acoesDoCardapioWeb('entrega', 'confirmado', 'concluido', true)).toEqual(['start_preparation', 'ready', 'dispatch', 'delivered']);
    expect(acoesDoCardapioWeb('retirada', 'confirmado', 'pronto', true)).toEqual(['start_preparation', 'ready', 'dispatch']);
    // Já preparado ou já saiu: nada de começar de novo.
    expect(acoesDoCardapioWeb('entrega', 'pronto', 'despachado', true)).toEqual(['dispatch']);
    expect(acoesDoCardapioWeb('retirada', 'pronto', 'concluido', true)).toEqual(['finalize']);
    // O imediato não muda (INT-R1-13).
    expect(acoesDoCardapioWeb('entrega', 'confirmado', 'pronto')).toEqual(['ready']);
    expect(agendadoNoCardapioWeb({ agendamento: new Date(), raw: {} })).toBe(true);
    expect(agendadoNoCardapioWeb({ agendamento: null, raw: { order_timing: 'scheduled' } })).toBe(true);
    expect(agendadoNoCardapioWeb({ agendamento: null, raw: { order_timing: 'immediate' } })).toBe(false);
  });
});

// ── Postgres ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cardapio-web-int3-pg.spec: sem TEST_PG_URL — blocos de banco PULADOS');
jest.setTimeout(120_000);

descrever('Cardápio Web — frente A da auditoria de Integrações R1 (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let delivery: any;
  let svc: CardapioWebService; // o detalhe do pedido de mentira (entrada)
  let rede: CardapioWebService; // o envio pela rede de mentira (statusBack de verdade)
  let loja: string;
  const T = randomUUID();
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const antesEdge = process.env.EDGE_MODE;
  const fetchOriginal = global.fetch;
  const silencio = { log() {}, warn() {}, error() {}, debug() {} };

  const detalhes: Record<string, any> = {};
  const aceites: string[] = [];
  const agoraIso = () => new Date().toISOString();
  const pedidoCw = (id: string, status: string, extra: any = {}) => {
    detalhes[id] = {
      id: Number(id),
      display_id: 7,
      status,
      order_type: 'delivery',
      order_timing: 'immediate',
      sales_channel: 'catalog',
      created_at: agoraIso(),
      updated_at: agoraIso(),
      customer: { name: 'Cliente da frente A', phone: '11999990000' },
      items: [{ item_id: 1, name: 'X-Burger', quantity: 1, unit_price: 30, total_price: 30, options: [] }],
      payments: [{ payment_method: 'pix', payment_type: 'online', status: 'paid', total: 30 }],
      delivery_fee: 0,
      total: 30,
      schedule: null,
      ...extra,
    };
    return detalhes[id];
  };
  const linha = async (id: string) =>
    (
      await q(
        `select id, status, pago, status_pagamento, observacao, itens, numero from pedido_externo
          where tenant_id = $1 and canal = 'cardapio_web' and external_id = $2`,
        [T, id],
      )
    );
  const esperaOPagamento = async (pedidoId: string) => {
    const r: any = await db.execute(sql`select ${sqlEsperaOPagamentoOnline()} as espera from pedido_externo where id = ${pedidoId}::uuid`);
    return (r.rows ?? r)[0].espera;
  };

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    await q(`insert into empresa (id, nome) values ($1, 'teste frente A Cardápio Web')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja do Cardápio Web') returning id`, [T]);
    await q(
      `insert into integracao (tenant_id, unidade_id, canal, ativo, token, config) values ($1, $2, 'cardapio_web', true, 'tk', $3::jsonb)`,
      [T, loja, JSON.stringify({ env: 'sandbox', webhookToken: `wh-${randomUUID()}` })],
    );

    delivery = new (DeliveryService as any)(db, {}, {}, {}, {}, { emit: () => undefined }, { flashPedidos: () => undefined });
    delivery.logger = silencio;
    delivery.deferirParaEdge = async () => false; // a loja sem servidor ligado: a nuvem aceita
    delivery.resolverCliente = async () => null;
    delivery.vincularCliente = async () => undefined;
    delivery.dispararWebhook = async () => undefined;
    delivery.configRaw = async () => ({ autoAceitar: true }); // a loja com o aceite automático LIGADO
    // O aceite: registra e reserva como o de verdade ('novo' → 'confirmado'); a venda e a cozinha ficam de fora.
    delivery.aceitar = async (_t: string, _u: any, pedidoId: string) => {
      aceites.push(pedidoId);
      const [r] = await q(`update pedido_externo set status = 'confirmado', confirmado_em = now() where id = $1 and status = 'novo' returning *`, [
        pedidoId,
      ]);
      return r;
    };

    svc = new CardapioWebService(db, delivery, { emit: () => undefined } as any);
    (svc as any).logger = silencio;
    (svc as any).pedido = async (_t: string, id: string) => (detalhes[id] ? JSON.parse(JSON.stringify(detalhes[id])) : null);

    rede = new CardapioWebService(db, delivery, { emit: () => undefined } as any);
    (rede as any).logger = silencio;
    delivery.cardapioWeb = rede;
  });

  afterAll(async () => {
    global.fetch = fetchOriginal;
    if (antesEdge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antesEdge;
    await q(`delete from pedido_envio where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from atendimento_chamado where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from pedido_externo where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from integracao where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from unidade where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  // ── INT-R1-70 ──
  it('INT-R1-70: o Pix automático pendente entra ESPERANDO o pagamento, fora do painel e sem aceite; a repetição não muda nada', async () => {
    pedidoCw('97001', 'pending_online_payment', {
      payments: [{ payment_method: 'pix_auto', payment_type: 'online', status: 'pending', total: 30 }],
    });
    await (svc as any).ingerirUm(T, loja, { id: '97001' });
    let [p] = await linha('97001');
    expect(p).toMatchObject({ status: 'novo', pago: false, status_pagamento: 'aguardando' });
    expect(aceites).not.toContain(p.id); // a loja com aceite automático NÃO aceitou antes do Pix
    expect(await esperaOPagamento(p.id)).toBe(true); // a régua do painel (V170): ainda não chegou à loja

    await (svc as any).ingerirUm(T, loja, { id: '97001' }); // o mesmo aviso de novo
    expect(await linha('97001')).toHaveLength(1);
    [p] = await linha('97001');
    expect(p).toMatchObject({ status: 'novo', pago: false, status_pagamento: 'aguardando' });
    expect(aceites).not.toContain(p.id);
  });

  it('INT-R1-70: a confirmação do MESMO pedido libera o aceite UMA vez — mesmo com duas chegadas ao mesmo tempo', async () => {
    pedidoCw('97002', 'pending_online_payment', {
      payments: [{ payment_method: 'pix_auto', payment_type: 'online', status: 'pending', total: 30 }],
    });
    await (svc as any).ingerirUm(T, loja, { id: '97002' });
    const [antes] = await linha('97002');
    expect(antes).toMatchObject({ pago: false, status_pagamento: 'aguardando' });

    // O Pix caiu: o Cardápio Web tira o pedido da espera e o pagamento fica `paid`.
    Object.assign(detalhes['97002'], {
      status: 'waiting_confirmation',
      updated_at: agoraIso(),
      payments: [{ payment_method: 'pix_auto', payment_type: 'online', status: 'paid', total: 30 }],
    });
    // O aviso e a consulta chegam juntos: as duas gravações da confirmação saem ao mesmo tempo (V98).
    const soltar = juntarNaGravacao(pool, 'pedido_externo', 2);
    try {
      await Promise.all([(svc as any).ingerirUm(T, loja, { id: '97002' }), (svc as any).ingerirUm(T, loja, { id: '97002' })]);
    } finally {
      soltar();
    }
    const [depois] = await linha('97002');
    expect(depois).toMatchObject({ pago: true, status_pagamento: 'aprovado', status: 'confirmado' });
    expect(aceites.filter((x) => x === antes.id)).toHaveLength(1);
    expect(await esperaOPagamento(antes.id)).toBe(false);

    await (svc as any).ingerirUm(T, loja, { id: '97002' }); // a repetição depois
    expect(aceites.filter((x) => x === antes.id)).toHaveLength(1);
  });

  it('INT-R1-70: o Pix que venceu sem pagar (cancelado lá) nunca vira pago nem vai ao aceite', async () => {
    pedidoCw('97003', 'pending_online_payment', {
      payments: [{ payment_method: 'pix_auto', payment_type: 'online', status: 'pending', total: 30 }],
    });
    await (svc as any).ingerirUm(T, loja, { id: '97003' });
    const [p] = await linha('97003');
    // A entrada pelo serviço de pedidos com o detalhe do cancelamento, como o `ingerirUm` faz (sem o aceite automático).
    const raw = {
      ...detalhes['97003'],
      status: 'canceled',
      payments: [{ payment_method: 'pix_auto', payment_type: 'online', status: 'abandoned', total: 30 }],
    };
    await delivery.ingest(T, loja, 'cardapio_web', raw, { naoAutoAceitar: true });
    const [depois] = await linha('97003');
    expect(depois).toMatchObject({ pago: false, status_pagamento: 'aguardando' });
    expect(aceites).not.toContain(p.id);
  });

  it('INT-R1-70 (controle): o Pix offline pendente entra a cobrar na entrega e vai ao aceite como sempre', async () => {
    pedidoCw('97004', 'waiting_confirmation', {
      payments: [{ payment_method: 'pix', payment_type: 'offline', status: 'pending', total: 30 }],
    });
    await (svc as any).ingerirUm(T, loja, { id: '97004' });
    const [p] = await linha('97004');
    expect(p).toMatchObject({ pago: false, status_pagamento: 'na_entrega', status: 'confirmado' });
    expect(aceites).toContain(p.id);
  });

  // ── INT-R1-79 ──
  it('INT-R1-79: a observação geral chega ao `pedido_externo.observacao`; a do item fica no item', async () => {
    pedidoCw('97901', 'confirmed', {
      observation: 'Entregar na portaria',
      items: [{ item_id: 1, name: 'X-Burger', quantity: 1, unit_price: 30, total_price: 30, observation: 'Sem cebola', options: [] }],
    });
    await (svc as any).ingerirUm(T, loja, { id: '97901' });
    const [p] = await linha('97901');
    expect(p.observacao).toBe('Entregar na portaria');
    expect(p.itens[0].observacao).toBe('Sem cebola');
  });

  // ── INT-R1-71 e INT-R1-78: o envio pela rede, contra as operações e transições publicadas ──
  describe('o envio ao Cardápio Web (transporte que só aceita o que a documentação publica)', () => {
    // Estado de cada pedido no canal e as chamadas que saíram.
    const noCanal: Record<string, { status: string; tipo: 'delivery' | 'takeout'; agendado: boolean }> = {};
    let chamadas: { metodo: string; caminho: string; corpo: string | null }[] = [];
    const TRANSICOES: Record<string, (p: { status: string; tipo: string; agendado: boolean }) => { de: string[]; para: string }> = {
      confirm: (p) => ({ de: ['waiting_confirmation'], para: p.agendado ? 'scheduled_confirmed' : 'confirmed' }),
      start_preparation: () => ({ de: ['scheduled_confirmed'], para: 'confirmed' }),
      prepared: () => ({ de: ['confirmed'], para: 'ready' }),
      dispatch: (p) => ({ de: ['ready'], para: p.tipo === 'delivery' ? 'released' : 'waiting_to_catch' }),
      delivered: () => ({ de: ['released'], para: 'delivered' }),
      finalize: () => ({ de: ['waiting_to_catch', 'delivered', 'ready', 'released'], para: 'closed' }),
      cancel: () => ({ de: ['waiting_confirmation', 'scheduled_confirmed', 'confirmed', 'ready'], para: 'canceled' }),
    };
    beforeAll(() => {
      global.fetch = (async (url: any, init: any = {}) => {
        const u = new URL(String(url));
        const metodo = String(init.method ?? 'GET').toUpperCase();
        chamadas.push({ metodo, caminho: u.pathname, corpo: init.body ?? null });
        const m = /^\/api\/partner\/v1\/orders\/(\d+)(?:\/([a-z_]+))?$/.exec(u.pathname);
        const p = m ? noCanal[m[1]] : undefined;
        if (!m || !p) return new Response(JSON.stringify({ code: 404, message: 'Pedido não encontrado.' }), { status: 404 });
        if (!m[2] && metodo === 'GET') return new Response(JSON.stringify({ id: Number(m[1]), status: p.status }), { status: 200 });
        const regra = metodo === 'POST' && Object.prototype.hasOwnProperty.call(TRANSICOES, m[2]) ? TRANSICOES[m[2]](p) : null;
        if (!regra) return new Response(JSON.stringify({ code: 404, message: 'Not Found' }), { status: 404 });
        if (!regra.de.includes(p.status))
          return new Response(JSON.stringify({ code: 4003, message: 'Essa transição de status não é permitida para esse pedido.' }), { status: 400 });
        p.status = regra.para;
        return new Response(null, { status: 204 });
      }) as any;
    });
    beforeEach(() => {
      chamadas = [];
    });
    const envios = async (pedidoId: string) =>
      (await q(`select acao, resultado, http_status from pedido_envio where pedido_id = $1 order by criado_em, id`, [pedidoId])).map(
        (r) => `${r.acao}/${r.resultado}/${r.http_status ?? '-'}`,
      );
    const noRegem = async (externalId: string, raw: any, extra: any = {}) => {
      const row = await delivery.ingest(T, loja, 'cardapio_web', raw, { naoAutoAceitar: true, ...extra });
      await q(`update pedido_externo set status = 'confirmado' where id = $1`, [row.id]);
      const [r] = await db.select().from(schema.pedidoExterno).where(eq(schema.pedidoExterno.id, row.id));
      return r;
    };

    it('INT-R1-71: marcar pronto manda `POST …/orders/{id}/prepared` (sem corpo de cancelamento) e o pedido chega a ready lá', async () => {
      noCanal['481'] = { status: 'confirmed', tipo: 'delivery', agendado: false };
      const row = await noRegem('481', pedidoCw('481', 'confirmed'));
      await delivery.statusBackCwEmOrdem(T, row, acoesDoCardapioWeb(row.tipo, 'confirmado', 'pronto', agendadoNoCardapioWeb(row)));
      expect(chamadas).toEqual([{ metodo: 'POST', caminho: '/api/partner/v1/orders/481/prepared', corpo: '{}' }]);
      expect(noCanal['481'].status).toBe('ready');
      expect(await envios(row.id)).toEqual(['ready/enviado/204']);
    });

    it('INT-R1-71: a retirada pronta é `prepared` e depois `dispatch` — fica esperando o cliente (waiting_to_catch)', async () => {
      noCanal['482'] = { status: 'confirmed', tipo: 'takeout', agendado: false };
      const row = await noRegem('482', pedidoCw('482', 'confirmed', { order_type: 'takeout' }));
      expect(row.tipo).toBe('retirada');
      await delivery.statusBackCwEmOrdem(T, row, acoesDoCardapioWeb(row.tipo, 'confirmado', 'pronto', agendadoNoCardapioWeb(row)));
      expect(chamadas.map((c) => `${c.metodo} ${c.caminho}`)).toEqual([
        'POST /api/partner/v1/orders/482/prepared',
        'POST /api/partner/v1/orders/482/dispatch',
      ]);
      expect(noCanal['482'].status).toBe('waiting_to_catch');
      expect(await envios(row.id)).toEqual(['ready/enviado/204', 'dispatch/enviado/204']);
    });

    it('INT-R1-78: o agendado em scheduled_confirmed recebe `start_preparation` e depois `prepared` — chega a ready', async () => {
      noCanal['483'] = { status: 'scheduled_confirmed', tipo: 'delivery', agendado: true };
      const inicio = new Date(Date.now() + 60 * 60_000).toISOString();
      const raw = pedidoCw('483', 'scheduled_confirmed', {
        order_timing: 'scheduled',
        schedule: { scheduled_date_time_start: inicio, scheduled_date_time_end: inicio },
      });
      const row = await noRegem('483', raw, { agendamento: new Date(inicio) });
      expect(agendadoNoCardapioWeb(row)).toBe(true);
      await delivery.statusBackCwEmOrdem(T, row, acoesDoCardapioWeb(row.tipo, 'confirmado', 'pronto', agendadoNoCardapioWeb(row)));
      expect(chamadas.map((c) => `${c.metodo} ${c.caminho}`)).toEqual([
        'GET /api/partner/v1/orders/483', // conferiu que ainda está agendado lá
        'POST /api/partner/v1/orders/483/start_preparation',
        'POST /api/partner/v1/orders/483/prepared',
      ]);
      expect(noCanal['483'].status).toBe('ready');
      expect(await envios(row.id)).toEqual(['start_preparation/enviado/204', 'ready/enviado/204']);
    });

    it('INT-R1-78: o agendado que já começou lá (confirmed) não recebe a operação de novo nem aparece como falha', async () => {
      noCanal['484'] = { status: 'confirmed', tipo: 'delivery', agendado: true };
      const inicio = new Date(Date.now() + 60 * 60_000).toISOString();
      const raw = pedidoCw('484', 'scheduled_confirmed', {
        order_timing: 'scheduled',
        schedule: { scheduled_date_time_start: inicio, scheduled_date_time_end: inicio },
      });
      const row = await noRegem('484', raw, { agendamento: new Date(inicio) });
      expect(await rede.statusBack(T, '484', 'start_preparation')).toBeInstanceOf(NaoEnviado);
      chamadas = [];
      await delivery.statusBackCwEmOrdem(T, row, acoesDoCardapioWeb(row.tipo, 'confirmado', 'pronto', agendadoNoCardapioWeb(row)));
      expect(chamadas.map((c) => `${c.metodo} ${c.caminho}`)).toEqual([
        'GET /api/partner/v1/orders/484',
        'POST /api/partner/v1/orders/484/prepared',
      ]);
      expect(noCanal['484'].status).toBe('ready');
      expect(await envios(row.id)).toEqual(['ready/enviado/204']);
    });

    it('INT-R1-71: as outras operações saem pelo caminho da documentação; o cancelamento leva `cancellation_reason`', async () => {
      noCanal['485'] = { status: 'waiting_confirmation', tipo: 'delivery', agendado: false };
      for (const acao of ['confirm', 'ready', 'dispatch', 'delivered'] as const) await rede.statusBack(T, '485', acao);
      noCanal['486'] = { status: 'confirmed', tipo: 'delivery', agendado: false };
      await rede.statusBack(T, '486', 'cancel', 'Dificuldades internas do estabelecimento');
      expect(chamadas).toEqual([
        { metodo: 'POST', caminho: '/api/partner/v1/orders/485/confirm', corpo: '{}' },
        { metodo: 'POST', caminho: '/api/partner/v1/orders/485/prepared', corpo: '{}' },
        { metodo: 'POST', caminho: '/api/partner/v1/orders/485/dispatch', corpo: '{}' },
        { metodo: 'POST', caminho: '/api/partner/v1/orders/485/delivered', corpo: '{}' },
        {
          metodo: 'POST',
          caminho: '/api/partner/v1/orders/486/cancel',
          corpo: JSON.stringify({ cancellation_reason: 'Dificuldades internas do estabelecimento' }),
        },
      ]);
      expect([noCanal['485'].status, noCanal['486'].status]).toEqual(['delivered', 'canceled']);
    });
  });
});
