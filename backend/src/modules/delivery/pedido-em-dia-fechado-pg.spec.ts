import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { lojaDa99NaMarca, marcaDa99, PAUSA_COM_A_LOJA_FECHADA_NA_99, PAUSA_SAIU_DO_IFOOD, textoDaPausaDeForaQueCobre } from '../../common/pausa-do-canal';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { DiasEspeciaisPausaService } from '../cardapio/dias-especiais-pausa.service';
import { CashbackService } from '../cashback/cashback.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { AnotaAiService } from '../integracoes/anotaai/anotaai.service';
import { Food99Service } from '../integracoes/food99/food99.service';
import { IfoodPoller } from '../integracoes/ifood/ifood.poller';
import { IfoodService } from '../integracoes/ifood/ifood.service';
import { situacoesDoCanalPausado } from '../mister/mister-canal-pausado';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { PRAZO_NO_APLICATIVO_MS } from './canal-reaberto-no-dia';
import { CloudFallbackProcessor } from './cloud-fallback.processor';
import { DeliveryService, semRecusaSaindo } from './delivery.service';
import { EdgePedidosProcessor } from './edge-pedidos.processor';
import { PausaDoCanalService } from './pausa-do-canal.service';
import { PausaNosCanaisService } from './pausa-nos-canais.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ERR-1939 — O PEDIDO DO APLICATIVO NO DIA FECHADO. Na noite de 24/12/2026 a loja-piloto estava fechada pelo dia especial, a pausa
// do iFood ficou gravada para três horas depois e três pedidos entraram e foram aceitos sozinhos, sem ninguém na loja. O conserto da
// pausa é outro; esta é a segunda trava. A loja que LIGA a recusa (`RECUSAR_PEDIDO_EM_DIA_FECHADO` — nenhuma, de fábrica) não recebe
// mais esse pedido: ele nasce cancelado na gravação da entrada, e o aplicativo fica sabendo antes da confirmação de leitura.
//
// Contra o Postgres, com os serviços DE VERDADE: a entrada, a venda, a cozinha, a auditoria, os três canais, o ciclo do servidor da
// loja e o resgate da nuvem. Só os aplicativos são de mentira: a rede responde como eles e anota o que recebeu.

describe('a recusa do dia fechado (ERR-1939, sem banco)', () => {
  it('a rotina do canal não leva a recusa que ainda está saindo; sem nenhuma assim, recebe a própria integração', () => {
    const ig = { config: { pendingCancels: { comum: { motivo: 'x', attempts: 3 }, saindo: { motivo: 'Loja fechada', naoAntesDe: 1_000 } } } };
    expect(Object.keys(semRecusaSaindo(ig, 999).config.pendingCancels)).toEqual(['comum']);
    expect(Object.keys(ig.config.pendingCancels)).toEqual(['comum', 'saindo']); // a de quem chamou não muda
    expect(semRecusaSaindo(ig, 1_000)).toBe(ig);
    const vazia = { config: null };
    expect(semRecusaSaindo(vazia)).toBe(vazia);
  });
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pedido-em-dia-fechado-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

/** Todo dia das 18:00 às 00:30. Em 24/12/2026 (quinta) a loja marcou "Fechada". */
const SEMANA = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '18:00', fecha: '00:30', ativo: true }));
const NO_DIA_FECHADO = '2026-12-24T22:51:00.000Z'; // 19:51 na loja
const DIA_COMUM = '2026-12-10T22:51:00.000Z';
/** Mais do que a entrada tem para mandar a recusa (60 s): daí em diante quem manda é a rotina do canal. */
const PASSOU_A_ESPERA = 62_000;

const ACEITO = { status: 'confirmado', motivo: null, nasceuCancelado: false, temVenda: true };
const NOVO = { status: 'novo', motivo: null, nasceuCancelado: false, temVenda: false };
const RECUSADO = { status: 'cancelado', motivo: 'Loja fechada', nasceuCancelado: true, temVenda: false };

descrever('o pedido do aplicativo que cai num dia fechado (ERR-1939, Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 12 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const AMBIENTE = ['RECUSAR_PEDIDO_EM_DIA_FECHADO', 'EDGE_MODE', 'EDGE_UNIDADE_ID', 'CLOUD_API', 'SYNC_TOKEN', 'FOOD99_REQUIRE_SIGN'] as const;
  const env0 = Object.fromEntries(AMBIENTE.map((k) => [k, process.env[k]]));
  const fetch0 = global.fetch;
  const empresas: string[] = [];
  /** O que foi para o log como aviso. */
  const avisos: string[] = [];

  // ── os aplicativos de mentira ──
  /** O que cada canal recebeu do Regem, na ordem. */
  const mandou: { acao: string; pedido: string; corpo?: any }[] = [];
  const inesperadas: string[] = [];
  /** Qual aplicativo o Regem leu na hora do pedido (a loja no iFood, pelo Orzuni, e a loja na 99). */
  const leituras: string[] = [];
  const app = {
    avisos: new Map<string, any[]>(), // iFood: os avisos de cada loja, até a confirmação de leitura
    pedidos: new Map<string, any>(),
    lista: new Map<string, number>(), // Anota AI: a situação de cada pedido
    cancelados: new Set<string>(),
    semResposta: false, // o cancelamento não chega lá
    listaAtrasada: false, // a lista da Anota AI ainda não mostra o cancelamento
    noGestor: [] as any[] | null, // as pausas que o iFood lista, as mesmas do Gestor de Pedidos; null = a lista não veio
    na99: 'pausada' as string | null, // como a 99 mostra a loja; null = não respondeu
    demora: 0, // quanto os dois levam para responder, em ms
  };
  const json = (corpo: any, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
  const vazio = (status: number) => new Response(null, { status });
  function cancelar(pedido: string, corpo: any, aceito: Response): Response {
    if (app.semResposta) {
      mandou.push({ acao: 'cancelar sem resposta', pedido });
      throw new TypeError('fetch failed');
    }
    mandou.push({ acao: 'cancelar', pedido, corpo });
    app.cancelados.add(pedido);
    return aceito;
  }
  async function rede(url: any, init: any = {}): Promise<Response> {
    const u = new URL(String(url));
    const corpo = String(init.body ?? '');
    if (u.hostname === 'merchant-api.ifood.com.br') {
      if (u.pathname === '/events/v1.0/events:polling') {
        const novos = app.avisos.get(new Headers(init.headers).get('x-polling-merchants') ?? '') ?? [];
        return novos.length ? json(novos) : vazio(204);
      }
      if (u.pathname === '/events/v1.0/events/acknowledgment') {
        const lidos = new Set((JSON.parse(corpo) as any[]).map((e) => e.id));
        for (const [loja, evs] of app.avisos) {
          for (const e of evs) if (lidos.has(e.id)) mandou.push({ acao: 'leitura', pedido: e.orderId });
          app.avisos.set(loja, evs.filter((e) => !lidos.has(e.id)));
        }
        return vazio(202);
      }
      const [, pedido, acao] = /^\/order\/v1\.0\/orders\/([^/]+)(?:\/(\w+))?$/.exec(u.pathname) ?? [];
      if (pedido && !acao) return json(app.pedidos.get(pedido));
      if (acao === 'cancellationReasons')
        return app.cancelados.has(pedido)
          ? vazio(204) // o pedido já cancelado não tem motivo a oferecer
          : json({ reasons: [{ code: '501', description: 'PROBLEMAS DE SISTEMA' }, { code: '508', description: 'FORA DO HORÁRIO DO DELIVERY' }] });
      if (acao === 'requestCancellation') return cancelar(pedido, JSON.parse(corpo), vazio(202));
      if (acao === 'confirm') return mandou.push({ acao: 'aceitar', pedido }), vazio(202);
    }
    if (u.hostname === 'openapi.99food.com') {
      const pedido = u.searchParams.get('order_id') ?? /"order_id":(\d+)/.exec(corpo)?.[1] ?? '';
      if (u.pathname === '/v1/order/order/detail') return json({ errno: 0, data: app.pedidos.get(pedido) });
      if (u.pathname === '/v1/order/order/cancel') return cancelar(pedido, corpo, json({ errno: 0 }));
      if (u.pathname === '/v1/order/order/confirm') return mandou.push({ acao: 'aceitar', pedido }), json({ errno: 0 });
    }
    if (u.hostname === 'api-parceiros.anota.ai') {
      const [, acao, id] = /^\/partnerauth\/(ping\/list|ping\/get|order\/accept|order\/cancel)(?:\/(\w+))?$/.exec(u.pathname) ?? [];
      if (acao === 'ping/list') {
        const docs = Number(u.searchParams.get('currentpage')) > 1 ? [] : [...app.lista].map(([_id, check]) => ({ _id, check }));
        return json({ success: true, info: { docs } });
      }
      if (acao === 'ping/get') return json({ success: true, info: { ...app.pedidos.get(id), check: app.lista.get(id) } });
      if (acao === 'order/accept') return mandou.push({ acao: 'aceitar', pedido: id }), json({ success: true });
      if (acao === 'order/cancel') {
        const repetido = app.cancelados.has(id);
        const r = cancelar(id, JSON.parse(corpo), repetido ? json({ success: false, message: 'Esse pedido já foi cancelado' }, 400) : json({ success: true }));
        if (!app.listaAtrasada) app.lista.set(id, 4);
        return r;
      }
    }
    inesperadas.push(`${init.method ?? 'GET'} ${u.hostname}${u.pathname}`);
    throw new TypeError('fetch failed');
  }

  beforeAll(async () => {
    // `edge_heartbeat` é só da nuvem; o banco do CI é de loja (ERR-128: em paralelo, "já existe" chega como 23505/42P07).
    await pool
      .query(
        `create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(), ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text,
           estado text, ultimo_sync timestamptz, disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text, recebido_em timestamptz not null default now())`,
      )
      .catch((e: any) => {
        if (!['23505', '42P07'].includes(e?.code)) throw e;
      });
    jest.spyOn(Logger.prototype, 'warn').mockImplementation((m: any) => void avisos.push(String(m)));
    for (const nivel of ['log', 'error', 'debug'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation(() => undefined);
  });
  beforeEach(() => {
    for (const k of AMBIENTE) delete process.env[k]; // a NUVEM, com a recusa como sai de fábrica
    process.env.FOOD99_REQUIRE_SIGN = 'false'; // a assinatura da 99 tem as specs dela
    global.fetch = rede as any;
    Object.assign(app, { avisos: new Map(), pedidos: new Map(), lista: new Map(), cancelados: new Set(), semResposta: false, listaAtrasada: false });
    Object.assign(app, { noGestor: [], na99: 'pausada', demora: 0 });
    mandou.length = avisos.length = leituras.length = 0;
  });
  afterEach(() => {
    expect(inesperadas.splice(0)).toEqual([]);
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    global.fetch = fetch0;
    for (const k of AMBIENTE) {
      if (env0[k] === undefined) delete process.env[k];
      else process.env[k] = env0[k];
    }
    if (empresas.length) {
      for (const t of ['pedido_envio', 'atendimento_chamado', 'impressao_job', 'producao_pedido', 'pedido_externo', 'lancamento_caixa', 'comanda', 'cliente', 'pausa_canal', 'horario_especial', 'cardapio_config', 'delivery_config', 'integracao', 'edge_status', 'equipamento', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  }, 120_000);

  // ── a loja ──
  interface Loja {
    t: string;
    u: string;
    ifood: string;
    loja99: string;
  }
  interface DiaDoTeste {
    funcionamento?: 'fechada' | 'horario';
    conjunto?: 'todos' | 'entrega' | 'retirada';
    pausar?: boolean;
    daEmpresa?: boolean;
    deOutraLoja?: boolean;
    excluido?: boolean;
    /** Quando a loja marcou o dia; sem dizer, quatro dias antes. */
    marcadoEm?: string;
  }
  /** Uma loja só da nuvem, com os três canais ligados, que aceita sozinha e marcou 24/12/2026 como "Fechada". */
  async function loja(o: { aceite?: boolean; dia?: DiaDoTeste; retirada?: any[] } = {}): Promise<Loja> {
    const [t, u] = [randomUUID(), randomUUID()];
    const l: Loja = { t, u, ifood: `loja-${t}`, loja99: `loja99-${t}` };
    await q(`insert into empresa (id, nome) values ($1, 'teste dia fechado')`, [t]);
    empresas.push(t);
    await q(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'loja-piloto')`, [u, t]);
    await q(`insert into delivery_config (tenant_id, auto_aceitar) values ($1, $2)`, [t, o.aceite ?? true]);
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, horarios, horario_unico, horarios_retirada) values ($1, $2, $3, $4::jsonb, $5, $6::jsonb)`,
      [t, u, `cardapio-${t}`, JSON.stringify(SEMANA), !o.retirada, JSON.stringify(o.retirada ?? [])],
    );
    for (const [canal, codigo] of [['ifood', l.ifood], ['99food', l.loja99], ['anotaai', null]])
      await q(
        `insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, client_id, client_secret, token, config)
         values ($1, $2, $3, true, $4, 'app', 'segredo', $5, jsonb_build_object('tokenExp', $6::bigint))`,
        [t, u, canal, codigo, `acesso-${canal}`, Date.now() + 3_600_000],
      );
    const d = o.dia ?? {};
    let onde: string | null = u;
    if (d.daEmpresa) onde = null;
    if (d.deOutraLoja) [{ id: onde }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'outra loja') returning id`, [t]);
    const horario = d.funcionamento === 'horario';
    await q(
      `insert into horario_especial (tenant_id, unidade_id, data, nome, funcionamento, abre, fecha, conjunto, pausar_canais, deleted_at, updated_at)
       values ($1, $2, '2026-12-24', 'Véspera de Natal', $3, $4, $5, $6, $7, $8, $9)`,
      [
        t, onde, d.funcionamento ?? 'fechada', horario ? '18:00' : null, horario ? '21:00' : null, d.conjunto ?? 'todos', d.pausar ?? true,
        d.excluido ? new Date() : null, d.marcadoEm ?? '2026-12-20T12:00:00Z',
      ],
    );
    return l;
  }
  const ligar = (...lojas: Loja[]) => void (process.env.RECUSAR_PEDIDO_EM_DIA_FECHADO = lojas.map((l) => l.u).join(', '));

  // ── os pedidos ──
  const pedidoIfood = (o: any = {}) => ({
    id: randomUUID(),
    displayId: '4400',
    orderType: 'DELIVERY',
    orderTiming: 'IMMEDIATE',
    customer: { id: 'cliente-1', name: 'Cliente de teste', phone: { number: '0800' } },
    items: [{ id: 'i1', uniqueId: 'i1', name: 'Lanche de teste', quantity: 1, unitPrice: 30, totalPrice: 30 }],
    total: { subTotal: 30, deliveryFee: 0, orderAmount: 30 },
    payments: { prepaid: 30, pending: 0, methods: [{ value: 30, type: 'ONLINE', method: 'CREDIT' }] },
    createdAt: NO_DIA_FECHADO,
    ...o,
  });
  function chegaNoIfood(l: Loja, p: any = pedidoIfood(), codigos = ['PLC']): string {
    app.pedidos.set(p.id, p);
    app.avisos.set(l.ifood, [...(app.avisos.get(l.ifood) ?? []), ...codigos.map((code) => ({ id: randomUUID(), code, orderId: p.id }))]);
    return p.id;
  }
  let numero99 = 5_760_000_000_000_000_000n + BigInt(Date.now()) * 1_000n;
  function chegaNa99(o: any = {}): string {
    const id = String(++numero99); // 19 algarismos: não cabe num número do JavaScript
    app.pedidos.set(id, {
      order_id: id,
      order_index: 12,
      status: 100,
      delivery_type: 2,
      fulfillment_mode: 0,
      pay_type: 1,
      price: { order_price: 3000, delivery_price: 0, customer_need_paying_money: 0 },
      receive_address: { name: 'Cliente de teste', street_name: 'Rua de teste' },
      order_items: [{ app_item_id: 'i1', name: 'Lanche de teste', amount: 1, sku_price: 3000 }],
      create_time: Date.parse(NO_DIA_FECHADO) / 1000,
      ...o,
    });
    return id;
  }
  const aviso99 = (l: Loja, id: string) => `{"app_id":123,"app_shop_id":"${l.loja99}","type":"orderNew","data":{"order_id":${id}}}`;
  function chegaNaAnota(o: any = {}, check = 0): string {
    const _id = randomUUID().replace(/-/g, '').slice(0, 24);
    app.pedidos.set(_id, {
      _id,
      type: 'DELIVERY',
      customer: { name: 'Cliente de teste', phone: '21900000101' },
      items: [{ name: 'Lanche de teste', quantity: 1, price: 30, total: 30 }],
      payments: [{ name: 'Dinheiro', online: false, value: 30 }],
      total: 30,
      createdAt: NO_DIA_FECHADO,
      ...o,
    });
    app.lista.set(_id, check);
    return _id;
  }

  // ── o Regem ──
  /** Um processo da nuvem com os serviços de verdade; `lojas` = as que o ciclo do iFood lê (as specs dividem o banco). */
  function regem(lojas: Loja | Loja[], o: { banco?: any; auditoria?: any } = {}) {
    const banco = o.banco ?? db;
    const trilha = o.auditoria ?? new AuditoriaService(banco);
    const eventos = { emit: () => true } as any;
    const producao = new ProducaoPedidoService(banco, trilha, eventos);
    const vendas = new VendasService(banco, trilha, eventos, producao, new FiscalService(banco, trilha), {} as any);
    const beneficio = new Proxy({}, { get: () => async () => undefined }) as any;
    const ifood = new IfoodService(banco, eventos);
    const lendo = async <T>(canal: string, valor: () => T): Promise<T> => {
      leituras.push(canal);
      if (app.demora) await new Promise((r) => setTimeout(r, app.demora).unref());
      return valor();
    };
    const orzuni = { situacaoAgora: (): Promise<any> => lendo('ifood', () => ({ painel: {}, pausas: app.noGestor })) };
    const entrega = new (DeliveryService as any)(
      banco, vendas, producao, new CashbackService(banco), beneficio, eventos, { flashPedidos: () => undefined }, undefined, ifood, undefined, undefined, undefined, trilha,
      undefined, undefined, undefined, undefined, undefined, orzuni,
    ) as any;
    const food99 = new Food99Service(banco, entrega, eventos, trilha);
    food99.situacaoAgora = () => lendo('99food', () => (app.na99 ? { estado: app.na99, motivo: null, ate: null, em: '', fonte: 'leitura' } : null)) as any;
    const anotaai = new AnotaAiService(banco, entrega, eventos);
    Object.assign(entrega, { food99, anotaai });
    /** As mensagens que a loja mandaria ao cliente. */
    const aoCliente: string[] = [];
    entrega.dispararWebhook = async (_t: string, p: any) => void aoCliente.push(p.status);
    entrega.avisarCodigoDeEntrega = async () => undefined;
    // O aceite avisa o canal em segundo plano: o teste espera por ele.
    const saindo: Promise<unknown>[] = [];
    const enviar = entrega.enviarAoCanal.bind(entrega);
    entrega.enviarAoCanal = (...a: any[]) => {
      const p = enviar(...a);
      saindo.push(p);
      return p;
    };
    const quieto = async () => {
      while (saindo.length) await saindo.shift();
    };
    (ifood as any).integracoesAtivas = async () => (await Promise.all([lojas].flat().map((l) => ifood.integracaoDoTenant(l.t)))).filter(Boolean);
    const poller = new IfoodPoller(ifood, entrega);
    const depois = async <T>(p: Promise<T>): Promise<T> => {
      const r = await p;
      await quieto();
      return r;
    };
    return {
      entrega, ifood, food99, anotaai, orzuni, aoCliente,
      ciclo: (agora?: number) => depois(poller.tick(agora)),
      aviso99: (l: Loja, id: string) => depois(food99.processarWebhook(aviso99(l, id))),
      reenvio99: async (l: Loja, agora: number) => depois(food99.reconciliarCancels((await food99.integracaoDoTenant(l.t))!, agora)),
      cicloDaAnota: (l: Loja, agora?: number) => depois(anotaai.sincronizar(l.t, agora)),
    };
  }

  // ── o que ficou no banco ──
  const pedido = async (l: Loja, ext: string) =>
    (
      await q(
        `select status, motivo_cancelamento as motivo, coalesce(cancelado_em = criado_em, false) as "nasceuCancelado", comanda_id is not null as "temVenda"
           from pedido_externo where tenant_id = $1 and external_id = $2`,
        [l.t, ext],
      )
    )[0] ?? null;
  const situacoes = async (l: Loja, ids: string[]) => {
    const r = new Map((await q(`select external_id, status from pedido_externo where tenant_id = $1`, [l.t])).map((x: any) => [x.external_id, x.status]));
    return ids.map((id) => r.get(id) ?? 'fora do Regem');
  };
  const movimento = async (l: Loja) =>
    (
      await q(
        `select (select count(*)::int from comanda where tenant_id = $1) as vendas,
                (select count(*)::int from producao_pedido where tenant_id = $1) as cozinha,
                (select count(*)::int from impressao_job where tenant_id = $1) as vias,
                (select count(*)::int from atendimento_chamado where tenant_id = $1) as casos,
                (select coalesce(sum(total_pedidos), 0)::int from cliente where tenant_id = $1) as compras,
                (select coalesce(sum(total_gasto), 0)::float8 from cliente where tenant_id = $1) as gasto`,
        [l.t],
      )
    )[0];
  const pendentes = async (l: Loja, canal: string) =>
    (await q(`select config -> 'pendingCancels' as p from integracao where tenant_id = $1 and canal = $2`, [l.t, canal]))[0].p ?? {};
  const envios = (l: Loja, ext: string) =>
    q(
      `select e.destino, e.acao, e.resultado from pedido_envio e join pedido_externo p on p.id = e.pedido_id
        where p.tenant_id = $1 and p.external_id = $2 order by e.criado_em`,
      [l.t, ext],
    );
  const recusas = (l: Loja) =>
    q(
      `select p.external_id as pedido, a.unidade_id as unidade, a.actor_perfil as perfil, a.actor_id as ator, a.detalhe
         from audit_log a join pedido_externo p on p.id = a.entidade_id
        where a.tenant_id = $1 and a.acao = 'recusou_pedido_de_dia_fechado' order by a.seq`,
      [l.t],
    );
  const porQueEntrou = () => avisos.filter((a) => a.startsWith('dia fechado:'));
  /** O pedido foi recusado, ou entrou — e então o log diz este porquê. */
  const conferir = async (l: Loja, id: string, entraPorque: string | null) => {
    expect(await situacoes(l, [id])).toEqual([entraPorque ? 'novo' : 'cancelado']);
    expect(porQueEntrou()).toEqual(entraPorque ? [expect.stringContaining(`entra como sempre — ${entraPorque}`)] : []);
  };
  const esquecer = () => void (mandou.length = avisos.length = 0);

  // ── LIGADA: o pedido nasce cancelado ──

  it('iFood: nasce cancelado, sem venda, cozinha nem mensagem da loja; o cancelamento sai uma vez, antes da confirmação de leitura', async () => {
    const l = await loja();
    ligar(l);
    const r = regem(l);
    // Num dia comum o mesmo cliente comprou aqui: é a prova de que a loja aceita sozinha, e a conta dele não muda com a recusa.
    const deOutroDia = chegaNoIfood(l, pedidoIfood({ createdAt: DIA_COMUM }));
    await r.ciclo();
    expect(await pedido(l, deOutroDia)).toEqual(ACEITO);
    expect(r.aoCliente).toEqual(['confirmado']);
    const antes = await movimento(l);
    expect(antes).toMatchObject({ vendas: 1, cozinha: 1, casos: 0, compras: 1, gasto: 30 });
    esquecer();
    r.aoCliente.length = 0;

    const id = chegaNoIfood(l);
    await r.ciclo();

    expect(await pedido(l, id)).toEqual(RECUSADO);
    expect(mandou).toEqual([
      { acao: 'cancelar', pedido: id, corpo: { cancellationCode: '508', reason: 'Loja fechada' } },
      { acao: 'leitura', pedido: id },
    ]);
    expect(await movimento(l)).toEqual(antes);
    expect(r.aoCliente).toEqual([]);
    expect(await envios(l, id)).toEqual([{ destino: 'ifood', acao: 'cancel', resultado: 'enviado' }]);
    expect(await pendentes(l, 'ifood')).toEqual({});
    // Quem, onde e qual dia — nada do cliente.
    expect(await recusas(l)).toEqual([
      { pedido: id, unidade: l.u, perfil: 'sistema', ator: null, detalhe: { canal: 'ifood', numero: 2, dia: '2026-12-24', nome: 'Véspera de Natal' } },
    ]);

    esquecer();
    await r.ciclo(Date.now() + PASSOU_A_ESPERA);
    expect(mandou).toEqual([]); // o iFood aceitou: não há o que mandar de novo
  });

  it('99: o aviso do pedido novo recusa com o motivo e a 99 recebe "ok"', async () => {
    const l = await loja();
    ligar(l);
    const r = regem(l);
    const id = chegaNa99();
    expect(await r.aviso99(l, id)).toEqual({ errno: 0, errmsg: 'ok' });
    expect(await pedido(l, id)).toEqual(RECUSADO);
    expect(mandou).toEqual([
      { acao: 'cancelar', pedido: id, corpo: `{"auth_token":"acesso-99food","order_id":${id},"reason_id":1020,"reason":"Loja fechada"}` },
    ]);
    expect(await envios(l, id)).toEqual([{ destino: '99food', acao: 'cancel', resultado: 'enviado' }]);
    expect(await pendentes(l, '99food')).toEqual({});
    expect((await recusas(l)).map((x: any) => x.detalhe)).toEqual([{ canal: '99food', numero: 1, dia: '2026-12-24', nome: 'Véspera de Natal' }]);
  });

  it('Anota AI: o que se paga na entrega é recusado e nenhum dos dois aceites sai; o já pago vai para a equipe', async () => {
    const l = await loja({ aceite: false });
    ligar(l);
    const r = regem(l);
    const [pago, naEntrega] = [chegaNaAnota({ payments: [{ name: 'Pix', online: true, value: 30 }] }), chegaNaAnota()];
    app.listaAtrasada = true; // a lista ainda mostra o cancelado "em análise"
    const t0 = Date.now();
    await r.cicloDaAnota(l, t0);
    expect(await pedido(l, pago)).toEqual(NOVO);
    expect(await pedido(l, naEntrega)).toEqual(RECUSADO);
    expect(mandou).toEqual([
      { acao: 'aceitar', pedido: pago },
      { acao: 'cancelar', pedido: naEntrega, corpo: { justification: 'Loja fechada' } },
    ]);

    // 30 s depois: o aceite do pago se repete, como sempre; o recusado espera a vez.
    esquecer();
    await r.cicloDaAnota(l, t0 + 30_000);
    expect(mandou).toEqual([{ acao: 'aceitar', pedido: pago }]);

    // Enquanto a lista o mostrar por aceitar, o cancelamento vai de novo — mesmo com a recusa desligada no meio.
    delete process.env.RECUSAR_PEDIDO_EM_DIA_FECHADO;
    for (const agora of [t0 + PASSOU_A_ESPERA, t0 + PASSOU_A_ESPERA + 30_000]) {
      esquecer();
      await r.cicloDaAnota(l, agora);
      expect(mandou.map((m) => [m.acao, m.pedido])).toEqual([['aceitar', pago], ['cancelar', naEntrega]]);
      expect(avisos.filter((a) => a.includes('recusa'))).toEqual([]); // "já foi cancelado" não é falha
    }

    // A lista mostra o fim: a guarda sai e não há mais o que mandar.
    app.lista.set(naEntrega, 4);
    esquecer();
    await r.cicloDaAnota(l, t0 + 2 * PASSOU_A_ESPERA);
    expect(await pendentes(l, 'anotaai')).toEqual({});
    app.lista.set(naEntrega, 4);
    await r.cicloDaAnota(l, t0 + 3 * PASSOU_A_ESPERA);
    expect(mandou.filter((m) => m.pedido === naEntrega)).toEqual([]);
    expect(await pedido(l, naEntrega)).toEqual(RECUSADO);
    expect(await recusas(l)).toHaveLength(1);
  });

  it('loja com servidor: nem o ciclo do servidor da loja nem o resgate da nuvem tocam o recusado — e os dois pegam o pedido ao lado', async () => {
    const l = await loja();
    ligar(l);
    const servidor = randomUUID();
    await q(
      `insert into equipamento (id, tenant_id, unidade_id, tipo, nome, token, ativo, last_push_ts)
       values ($1, $2, $3, 'servidor_local', 'Servidor da loja', $4, true, now() - interval '1 day')`,
      [servidor, l.t, l.u, `servidor-${servidor}`],
    );
    await q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, versao, recebido_em) values ($1, $2, $3, '1.30.23', now())`, [servidor, l.t, l.u]);
    const r = regem(l);
    const id = chegaNoIfood(l);
    await r.ciclo();
    expect(await pedido(l, id)).toEqual(RECUSADO);
    expect(mandou.map((m) => m.acao)).toEqual(['cancelar', 'leitura']);

    // Dez minutos depois — a idade em que o resgate da nuvem já procura o pedido preso.
    await q(
      `update pedido_externo set criado_em = criado_em - interval '10 minutes', cancelado_em = cancelado_em - interval '10 minutes' where tenant_id = $1 and external_id = $2`,
      [l.t, id],
    );
    const linha = () => q(`select * from pedido_externo where tenant_id = $1 and external_id = $2`, [l.t, id]);
    const antes = await linha();
    const pedidoAoLado = async () =>
      (
        await q(
          `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, cliente_nome, tipo, status, itens, total, status_pagamento, criado_em)
           values ($1, $2, 'cardapio', $3, '1234', 'Cliente de teste', 'entrega', 'novo', '[{"descricao":"Lanche de teste","quantidade":1,"precoUnitario":30}]'::jsonb, 30,
                   'na_entrega', now() - interval '10 minutes')
           returning external_id`,
          [l.t, l.u, randomUUID()],
        )
      )[0].external_id as string;

    const naLoja = await pedidoAoLado();
    process.env.EDGE_MODE = 'true';
    process.env.EDGE_UNIDADE_ID = l.u;
    try {
      await new EdgePedidosProcessor(db, regem(l).entrega).processar();
    } finally {
      delete process.env.EDGE_MODE;
      delete process.env.EDGE_UNIDADE_ID;
    }
    expect(await pedido(l, naLoja)).toEqual(ACEITO);

    const semSinal = await pedidoAoLado();
    await q(`update edge_status set recebido_em = now() - interval '10 minutes' where tenant_id = $1`, [l.t]);
    await new CloudFallbackProcessor(db, r.entrega).processar([l.t]);
    expect(await pedido(l, semSinal)).toEqual(ACEITO);

    expect(await linha()).toEqual(antes);
    expect(await movimento(l)).toMatchObject({ vendas: 2, casos: 0 });
  });

  // ── DESLIGADA: como sempre foi ──

  it.each<[string, () => string | undefined]>([
    ['ausente', () => undefined],
    ['vazia', () => ''],
    ['com o id de outra loja', () => randomUUID()],
    ['com um texto que não é loja', () => 'todas, 1'],
  ])('a variável %s: o pedido do dia fechado entra e é aceito, como sempre foi', async (_nome, valor) => {
    const l = await loja();
    const v = valor();
    if (v !== undefined) process.env.RECUSAR_PEDIDO_EM_DIA_FECHADO = v;
    const r = regem(l);
    const id = chegaNoIfood(l);
    await r.ciclo();
    expect(await pedido(l, id)).toEqual(ACEITO);
    expect(mandou).toHaveLength(2);
    expect(mandou).toEqual(expect.arrayContaining([{ acao: 'aceitar', pedido: id }, { acao: 'leitura', pedido: id }]));
    expect(await pendentes(l, 'ifood')).toEqual({});
    expect(await recusas(l)).toEqual([]);
    expect(porQueEntrou()).toEqual([]);
  });

  it('desligada não custa uma consulta; ligada, num dia comum, custa uma (a dos dias especiais)', async () => {
    const feitas: string[] = [];
    const contado = drizzle(pool, { schema, logger: { logQuery: (texto: string) => void feitas.push(texto) } });
    // Com o aceite manual nada corre em segundo plano: a lista sai sempre na mesma ordem.
    const consultas = async (valor: (l: Loja) => string | undefined, createdAt: string) => {
      const l = await loja({ aceite: false });
      const v = valor(l);
      if (v === undefined) delete process.env.RECUSAR_PEDIDO_EM_DIA_FECHADO;
      else process.env.RECUSAR_PEDIDO_EM_DIA_FECHADO = v;
      const { entrega } = regem(l, { banco: contado });
      feitas.length = 0;
      await entrega.ingest(l.t, l.u, 'ifood', pedidoIfood({ createdAt }), { taxaEntrega: 0 });
      return [...feitas];
    };
    const DO_DIA_FECHADO = /horario_especial|pausa_canal/;
    const vazia = await consultas(() => '', NO_DIA_FECHADO);
    expect(vazia.length).toBeGreaterThan(5);
    expect(vazia.filter((t) => DO_DIA_FECHADO.test(t))).toEqual([]);
    expect(await consultas(() => undefined, NO_DIA_FECHADO)).toEqual(vazia);
    expect(await consultas(() => randomUUID(), NO_DIA_FECHADO)).toEqual(vazia);

    const diaComum = await consultas((l) => l.u, DIA_COMUM);
    const aMais = diaComum.filter((t) => DO_DIA_FECHADO.test(t));
    expect(aMais).toEqual([expect.stringContaining('horario_especial')]);
    expect(diaComum.filter((t) => !aMais.includes(t))).toEqual(vazia);
    expect(leituras).toEqual([]);
  });

  // ── QUAIS PEDIDOS ──

  it('vale a hora em que o pedido nasceu no canal, e a madrugada é do dia em que a loja abriu', async () => {
    const l = await loja({ aceite: false });
    ligar(l);
    const r = regem(l);
    const horas = [
      [NO_DIA_FECHADO, 'cancelado'],
      ['2026-12-24T19:51:00', 'cancelado'], // a mesma hora sem o fuso: é a da loja
      ['2026-12-24T03:10:00.000Z', 'novo'], // 00:10 de 24/12, com a loja aberta desde a véspera, até 00:30
      ['2026-12-25T03:10:00.000Z', 'cancelado'], // 00:10 de 25/12: a madrugada que o dia fechado cortou
      ['2026-12-25T15:00:00.000Z', 'novo'], // meio-dia de 25/12: a loja só não abriu ainda
      ['2026-12-25T22:00:00.000Z', 'novo'], // 19:00 de 25/12
    ];
    const ids = horas.map(([createdAt]) => chegaNoIfood(l, pedidoIfood({ createdAt })));
    await r.ciclo();
    expect(await situacoes(l, ids)).toEqual(horas.map(([, situacao]) => situacao));
    expect(await recusas(l)).toHaveLength(3);
  });

  it('o agendado vale pelo horário marcado; sem conseguir ler o horário, entra', async () => {
    const l = await loja({ aceite: false, dia: { marcadoEm: '2026-12-01T12:00:00Z' } });
    ligar(l);
    const r = regem(l);
    const para = (deliveryDateTimeStart: string) => ({ orderTiming: 'SCHEDULED', schedule: { deliveryDateTimeStart } });
    const doIfood: [any, string][] = [
      [para('2026-12-25T23:00:00.000Z'), 'novo'], // feito no dia fechado, para 25/12 às 20:00
      [para('2026-12-25T20:00:00'), 'novo'], // o mesmo, sem o fuso
      [{ createdAt: DIA_COMUM, ...para('2026-12-24T23:00:00.000Z') }, 'cancelado'], // feito dias antes, para o dia já marcado como fechado
      [para('amanhã às 20h'), 'novo'],
    ];
    const daAnota: [any, string][] = [
      [{ schedule_order: { date: '2026-12-25T23:00:00.000Z' } }, 'novo'],
      [{ createdAt: DIA_COMUM, schedule_order: { date: '2026-12-24T23:00:00.000Z' } }, 'cancelado'],
      [{ schedule_order: { date: 'amanhã às 20h' } }, 'novo'],
    ];
    const ids = [...doIfood.map(([o]) => chegaNoIfood(l, pedidoIfood(o))), ...daAnota.map(([o]) => chegaNaAnota(o, -2))];
    await r.ciclo();
    await r.cicloDaAnota(l);
    expect(await situacoes(l, ids)).toEqual([...doIfood, ...daAnota].map(([, situacao]) => situacao));
    expect(porQueEntrou()).toHaveLength(2);
    for (const a of porQueEntrou()) expect(a).toContain('entra como sempre — é agendado e o horário marcado não deu para ler');
  });

  it('o pedido feito com a loja aberta, antes de o dia ser marcado como fechado, entra — também o agendado; o de depois, não', async () => {
    const l = await loja({ aceite: false, dia: { marcadoEm: '2026-12-24T22:52:00Z' } }); // 19:52: faltou luz, e a loja fechou o dia
    ligar(l);
    const r = regem(l);
    const agendado = { createdAt: DIA_COMUM, orderTiming: 'SCHEDULED', schedule: { deliveryDateTimeStart: '2026-12-25T00:00:00.000Z' } };
    const ids = [{}, agendado, { createdAt: '2026-12-24T22:53:00.000Z' }].map((o) => chegaNoIfood(l, pedidoIfood(o)));
    await r.ciclo();
    expect(await situacoes(l, ids)).toEqual(['novo', 'novo', 'cancelado']);
    expect(porQueEntrou()).toHaveLength(2);
    for (const a of porQueEntrou()) expect(a).toContain('entra como sempre — ele foi feito antes de o dia ser marcado como fechado');
  });

  it.each<[string, DiaDoTeste, string, string]>([
    ['fechado para tudo', {}, 'cancelado', 'cancelado'],
    ['fechado na empresa toda', { daEmpresa: true }, 'cancelado', 'cancelado'],
    ['fechado só para a entrega', { conjunto: 'entrega' }, 'cancelado', 'novo'],
    ['fechado só para a retirada (a loja está aberta, com gente)', { conjunto: 'retirada' }, 'novo', 'novo'],
    ['fechado com "Pausar o iFood e a 99" desligado', { pausar: false }, 'novo', 'novo'],
    ['com outro horário', { funcionamento: 'horario' }, 'novo', 'novo'],
    ['de outra loja da empresa', { deOutraLoja: true }, 'novo', 'novo'],
    ['que a loja excluiu', { excluido: true }, 'novo', 'novo'],
  ])('dia especial %s: a entrega e a retirada', async (_nome, dia, entrega, retirada) => {
    const l = await loja({ aceite: false, dia });
    ligar(l);
    const r = regem(l);
    const ids = [chegaNoIfood(l), chegaNoIfood(l, pedidoIfood({ orderType: 'TAKEOUT' }))];
    await r.ciclo();
    expect(await situacoes(l, ids)).toEqual([entrega, retirada]);
  });

  it('a madrugada da retirada é a do horário dela, na loja que tem um horário para cada', async () => {
    const almoco = SEMANA.map((d) => ({ ...d, abre: '11:00', fecha: '15:00' }));
    const [umHorario, dois] = [await loja({ aceite: false }), await loja({ aceite: false, retirada: almoco })];
    ligar(umHorario, dois);
    const r = regem([umHorario, dois]);
    const aMeiaNoiteEDez = () => pedidoIfood({ orderType: 'TAKEOUT', createdAt: '2026-12-25T03:10:00.000Z' });
    const [a, b] = [chegaNoIfood(umHorario, aMeiaNoiteEDez()), chegaNoIfood(dois, aMeiaNoiteEDez())];
    await r.ciclo();
    expect(await situacoes(umHorario, [a])).toEqual(['cancelado']);
    expect(await situacoes(dois, [b])).toEqual(['novo']); // às 15:00 a retirada já tinha fechado: 00:10 é de 25/12
  });

  // ── A EQUIPE REABRIU? A LINHA DA PAUSA, A NOITE E O APLICATIVO ──

  /** A pausa do dia fechado como o Regem a deixou: das 18:00 às 00:30, com o número que o iFood deu a ela. */
  const PAUSA_DO_DIA = {
    canal: 'ifood', ate: '2026-12-25T03:30:00Z', pausado_em: '2026-12-24T21:00:00Z', externo_situacao: 'aplicada', externo_id: 'int-1', externo_erro: null,
  };
  const NA_LISTA = { id: 'int-1', inicio: '2026-12-24T21:00:00.000Z', fim: '2026-12-25T03:30:00.000Z', descricao: 'Fechado hoje (pelo Regem)' };
  /** A mesma pausa na 99, com a marca que a rotina deixa (a 99 não dá número: a marca diz qual loja dela foi pausada). */
  const pausaNa99 = (l: Loja) => ({ canal: 'food99', externo_id: marcaDa99(30, lojaDa99NaMarca(l.loja99)) });
  async function gravarPausa(l: Loja, p: any = {}): Promise<string> {
    const [id, x] = [randomUUID(), { ...PAUSA_DO_DIA, ...p }];
    await q(
      `insert into pausa_canal (id, tenant_id, unidade_id, canal, ate, pausado_em, externo_situacao, externo_id, externo_erro, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [id, l.t, x.daEmpresa ? null : l.u, x.canal, x.ate, x.pausado_em, x.externo_situacao, x.externo_id, x.externo_erro, x.pausado_em],
    );
    return id;
  }
  /** O que a conferência deixa na auditoria, uma vez por pausa, quando a vê na lista do iFood. */
  const jaVista = (l: Loja, id: string) =>
    new AuditoriaService(db).registrar({
      tenantId: l.t, unidadeId: l.u, atorId: null, atorPerfil: 'sistema', tipo: 'delivery', acao: 'pausa_no_canal_conferida', entidadeTipo: 'pausa_canal', entidadeId: id,
      origem: 'ifood', detalhe: { canal: 'ifood', idNoIfood: 'int-1' },
    } as any);
  const REABRIU = 'a equipe reabriu o canal neste dia';
  const NAO_ESTA_MAIS = 'a pausa do Regem não está mais no aplicativo';
  const SEM_RESPOSTA = 'o aplicativo não respondeu se a pausa do Regem ainda está lá';

  it.each<[string, any, string | null, string[]]>([
    ['a equipe tirou a pausa do dia', { ate: null }, REABRIU, []],
    ['a equipe tirou a pausa da empresa toda', { ate: null, daEmpresa: true }, REABRIU, []],
    ['a equipe reabriu a loja no Gestor de Pedidos', { externo_erro: PAUSA_SAIU_DO_IFOOD }, REABRIU, []],
    ['a pausa está valendo', {}, null, ['ifood']],
    ['a pausa está valendo com outro problema', { externo_erro: 'Outro problema da conferência.' }, null, ['ifood']],
    ['o iFood ainda não confirmou a pausa', { externo_situacao: null, externo_id: null }, null, []],
    ['o iFood recusou a pausa', { externo_situacao: 'erro', externo_id: null, externo_erro: 'O iFood recusou.' }, null, []],
    ['a pausa só terminou', { ate: '2026-12-24T22:00:00Z' }, null, []],
    ['a pausa tirada foi a de outro dia', { ate: null, pausado_em: '2026-12-20T21:00:00Z' }, null, []],
    ['a equipe reabriu só a 99', { ate: null, canal: 'food99' }, null, []],
    ['a equipe reabriu só o cardápio', { ate: null, canal: 'cardapio' }, null, []],
  ])('%s: o que acontece com o pedido do iFood', async (_nome, p, entraPorque, leu) => {
    const l = await loja({ aceite: false });
    ligar(l);
    await gravarPausa(l, p);
    app.noGestor = [NA_LISTA];
    const r = regem(l);
    const id = chegaNoIfood(l);
    await r.ciclo();
    await conferir(l, id, entraPorque);
    expect(leituras).toEqual(leu); // ao aplicativo só vai quem recusaria uma pausa que está lá
  });

  it.each<[string, { noGestor: any[] | null; jaVista?: boolean; pausa?: any }, string | null]>([
    ['está na lista', { noGestor: [NA_LISTA], jaVista: true }, null],
    ['está na lista com outro horário', { noGestor: [{ ...NA_LISTA, inicio: '2026-12-25T00:00:00.000Z' }], jaVista: true }, null],
    ['já tinha aparecido na lista e saiu', { noGestor: [], jaVista: true }, NAO_ESTA_MAIS],
    ['já tinha aparecido, e a que está na lista é outra', { noGestor: [{ ...NA_LISTA, id: 'int-9' }], jaVista: true }, NAO_ESTA_MAIS],
    ['nunca apareceu na lista: não pegou, e é para este pedido que a recusa existe', { noGestor: [] }, null],
    ['não se sabe onde está: a lista não veio', { noGestor: null, jaVista: true }, SEM_RESPOSTA],
    ['não tem número: o iFood não o devolveu', { noGestor: [NA_LISTA], pausa: { externo_id: null } }, SEM_RESPOSTA],
  ])('a pausa do Regem vale, e no iFood ela %s', async (_nome, caso, entraPorque) => {
    const l = await loja({ aceite: false });
    ligar(l);
    const pausa = await gravarPausa(l, caso.pausa);
    if (caso.jaVista) await jaVista(l, pausa);
    app.noGestor = caso.noGestor;
    const id = chegaNoIfood(l);
    await regem(l).ciclo();
    await conferir(l, id, entraPorque);
  });

  it.each<[string | null, string | null]>([
    ['aberta', NAO_ESTA_MAIS],
    ['pausada', null],
    ['fechada', null],
    ['fora_do_horario', null],
    ['desconectada', null],
    ['bloqueada', null],
    ['sem_entregador', null],
    [null, SEM_RESPOSTA],
  ])('a pausa do Regem vale, e a 99 mostra a loja %s', async (na99, entraPorque) => {
    const l = await loja({ aceite: false });
    ligar(l);
    await gravarPausa(l, pausaNa99(l));
    app.na99 = na99;
    const id = chegaNa99();
    expect(await regem(l).aviso99(l, id)).toEqual({ errno: 0, errmsg: 'ok' });
    await conferir(l, id, entraPorque);
    expect(leituras).toEqual(['99food']);
  });

  it.each<[string, any[] | null, string | null, string | null]>([
    ['a do iFood saiu de lá e a 99 segue pausada', [], 'pausada', NAO_ESTA_MAIS],
    ['a do iFood está lá e a 99 abriu', [NA_LISTA], 'aberta', NAO_ESTA_MAIS],
    ['as duas estão lá', [NA_LISTA], 'pausada', null],
    // O pedido é da Anota AI: o iFood e a 99 calados não dizem nada dele, e a loja está fechada.
    ['nenhum dos dois respondeu', null, null, null],
  ])('a Anota AI não tem pausa no Regem, e vale a do iFood e a da 99: %s', async (_nome, noGestor, na99, entraPorque) => {
    const l = await loja({ aceite: false });
    ligar(l);
    await jaVista(l, await gravarPausa(l));
    await gravarPausa(l, pausaNa99(l));
    Object.assign(app, { noGestor, na99 });
    const id = chegaNaAnota();
    await regem(l).cicloDaAnota(l);
    await conferir(l, id, entraPorque);
    expect([...leituras].sort()).toEqual(['99food', 'ifood']);
  });

  it('o aplicativo que demora não segura o pedido: passado o prazo, ele entra', async () => {
    expect(PRAZO_NO_APLICATIVO_MS).toBeLessThan(6_000); // sem resposta em 6 s, a 99 manda o aviso de novo
    const l = await loja({ aceite: false });
    ligar(l);
    await gravarPausa(l, pausaNa99(l));
    app.demora = 90_000;
    const [id, t0] = [chegaNa99(), Date.now()];
    expect(await regem(l).aviso99(l, id)).toEqual({ errno: 0, errmsg: 'ok' });
    expect(Date.now() - t0).toBeLessThan(app.demora / 3);
    await conferir(l, id, SEM_RESPOSTA);
  });

  it('a Anota AI: a loja que reabriu a 99 naquele dia está lá, e atende', async () => {
    const [reabriu, seguiuFechada] = [await loja({ aceite: false }), await loja({ aceite: false })];
    ligar(reabriu, seguiuFechada);
    await gravarPausa(reabriu, { canal: 'food99', ate: null });
    const r = regem([]);
    const id = chegaNaAnota();
    await r.cicloDaAnota(reabriu);
    expect(await situacoes(reabriu, [id])).toEqual(['novo']);
    await r.cicloDaAnota(seguiuFechada);
    expect(await situacoes(seguiuFechada, [id])).toEqual(['cancelado']);
  });

  // ── A NOITE INTEIRA: O PAINEL, AS ROTINAS E O AVISO AO GERENTE DE VERDADE ──

  /** A hora da loja em 24/12. */
  const as = (hora: string) => new Date(`2026-12-24T${hora}:00-03:00`);
  const feitoAs = (hora: string) => pedidoIfood({ createdAt: as(hora).toISOString() });
  const gerente = (l: Loja) => ({ tenantId: l.t, colaboradorId: null, nome: 'Gerente de teste', categoria: 'gerente' }) as any;
  /** O "⏸ Pausar" e o "Reabrir agora" do painel do Delivery. */
  const painel = (l: Loja) =>
    new PausaDoCanalService(db, new AuditoriaService(db), {
      canaisExternos: async () => ({
        ifood: { disponivel: true, unidadeId: l.u, motivo: null },
        food99: { disponivel: true, unidadeId: l.u, motivo: null, lojaExterna: lojaDa99NaMarca(l.loja99) },
      }),
      acordar: () => undefined,
    } as any);
  /** A rotina que leva e confere a pausa no iFood, lendo a mesma lista que a equipe vê no Gestor de Pedidos. */
  function rotinaDaPausa(l: Loja) {
    const noIfood: any = {
      situacaoAgora: async () => ({ painel: { status: { aberta: !app.noGestor?.length } }, pausas: app.noGestor }),
      pausasDaLoja: async () => ({ ok: true, pausas: app.noGestor }),
      remover: async () => ({ ok: true }),
    };
    const processo = () => new PausaNosCanaisService(db, undefined, noIfood, new AuditoriaService(db));
    let rotina = processo();
    return {
      /** De 15 em 15 segundos, como a de verdade. */
      confere: async (de: string, ate: string) => {
        for (let t = as(de).getTime(); t <= as(ate).getTime(); t += 15_000) await rotina.conferirAplicadas({ tenantIds: [l.t], agora: new Date(t) });
      },
      encerra: (hora: string) => rotina.processar({ tenantIds: [l.t], agora: as(hora) }),
      reiniciar: () => void (rotina = processo()),
    };
  }
  const noCanal = async (l: Loja) => (await q(`select externo_situacao as situacao, externo_erro as erro from pausa_canal where tenant_id = $1`, [l.t]))[0];
  /** O que o Mister diria ao gerente desta loja, nesta hora. */
  const avisosAoGerente = async (l: Loja, hora: string) =>
    (await situacoesDoCanalPausado(db, (col) => sql`and ${sql.raw(col)} = ${l.t}::uuid`, as(hora))).map((s) => `${s.titulo} | ${s.detalhe}`);
  const FECHE = expect.stringContaining('Feche a loja agora');

  it('com a recusa desligada, o pedido entra e o gerente é avisado; com a loja reaberta pela equipe, não', async () => {
    const [ninguem, equipe] = [await loja({ aceite: false }), await loja({ aceite: false })];
    for (const l of [ninguem, equipe]) await jaVista(l, await gravarPausa(l, l === equipe ? { externo_erro: PAUSA_SAIU_DO_IFOOD } : {}));
    const ids = [chegaNoIfood(ninguem), chegaNoIfood(equipe)];
    await regem([ninguem, equipe]).ciclo();
    expect([await situacoes(ninguem, [ids[0]]), await situacoes(equipe, [ids[1]])]).toEqual([['novo'], ['novo']]);
    expect(await avisosAoGerente(ninguem, '20:00')).toEqual([FECHE]);
    expect(await avisosAoGerente(equipe, '20:00')).toEqual([]);
  });

  it('a equipe reabre no Gestor de Pedidos e o pedido chega antes de a rotina reler a lista: ele entra', async () => {
    const l = await loja({ aceite: false });
    ligar(l);
    await gravarPausa(l);
    app.noGestor = [NA_LISTA];
    const [r, rotina] = [regem(l), rotinaDaPausa(l)];
    await rotina.confere('19:30', '19:46');
    const comAPausa = chegaNoIfood(l, feitoAs('19:45'));
    await r.ciclo();
    await conferir(l, comAPausa, null);

    app.noGestor = []; // 19:46: a equipe tirou a pausa, e a rotina só relê a lista às 19:50
    await rotina.confere('19:47', '19:49');
    expect(await noCanal(l)).toEqual({ situacao: 'aplicada', erro: null });
    const logoDepois = chegaNoIfood(l, feitoAs('19:49'));
    await r.ciclo();
    await conferir(l, logoDepois, NAO_ESTA_MAIS);

    // Minutos depois a rotina escreve na linha, e ninguém mais precisa ler o aplicativo.
    await rotina.confere('19:50', '20:00');
    esquecer();
    leituras.length = 0;
    const maisTarde = chegaNoIfood(l, feitoAs('20:00'));
    await r.ciclo();
    await conferir(l, maisTarde, REABRIU);
    expect(leituras).toEqual([]);
  });

  it('a equipe reabre no Gestor de Pedidos e a API reinicia logo depois: os pedidos do resto da noite entram', async () => {
    const l = await loja({ aceite: false });
    ligar(l);
    await gravarPausa(l);
    app.noGestor = [NA_LISTA];
    const rotina = rotinaDaPausa(l);
    await rotina.confere('19:30', '19:49');
    app.noGestor = [];
    rotina.reiniciar();
    await rotina.confere('19:50', '20:30');
    const id = chegaNoIfood(l, feitoAs('20:30'));
    await regem(l).ciclo();
    await conferir(l, id, REABRIU);
  });

  it('a pausa que a equipe tirou no Gestor de Pedidos chega ao fim: a linha esquece, a noite não', async () => {
    const l = await loja({ aceite: false });
    ligar(l);
    const ate = as('20:30').toISOString();
    await gravarPausa(l, { ate });
    app.noGestor = [{ ...NA_LISTA, fim: ate }];
    const rotina = rotinaDaPausa(l);
    await rotina.confere('19:00', '19:20');
    app.noGestor = [];
    await rotina.confere('19:21', '19:35');
    expect(await noCanal(l)).toEqual({ situacao: 'aplicada', erro: PAUSA_SAIU_DO_IFOOD });
    await rotina.encerra('20:31');
    expect(await noCanal(l)).toEqual({ situacao: 'reaberta', erro: null });
    const id = chegaNoIfood(l, feitoAs('20:45'));
    await regem(l).ciclo();
    await conferir(l, id, REABRIU);
  });

  it.each(['ifood', 'food99'] as const)(
    'a rotina pausa o dia fechado às 17:00, a equipe reabre às 19:00 e pausa 30 minutos às 20:00 (%s): o pedido das 20:45 entra, sem aviso para fechar a loja',
    async (canal) => {
      const l = await loja({ aceite: false });
      ligar(l);
      const doPainel = painel(l);
      const doDia = new DiasEspeciaisPausaService(db, doPainel, new AuditoriaService(db));
      const volta = async (hora: string) => (await doDia.volta(as(hora), [l.t])).map((x) => x.resultado);
      expect(await volta('17:00')).toEqual(['pausado', 'pausado']);
      await doPainel.reabrir(gerente(l), l.u, canal, as('19:00'));
      expect(await volta('19:05')).toEqual([]); // a equipe decidiu: a rotina não fecha de novo
      const meiaHora = canal === 'ifood' ? { tempo: { minutos: 30 } } : { tempo99: { minutos: 30 } };
      await doPainel.pausar(gerente(l), l.u, { canais: [canal], motivo: 'outro', motivoTexto: 'Muito movimento', ...meiaHora } as any, as('20:00'));
      await q(`update pausa_canal set externo_situacao = 'reaberta' where tenant_id = $1 and canal = $2`, [l.t, canal]); // o que fica às 20:30
      expect(await volta('20:35')).toEqual([]);

      const r = regem(l);
      const [id, naAnota] = [canal === 'ifood' ? chegaNoIfood(l, feitoAs('20:45')) : chegaNa99({ create_time: as('20:45').getTime() / 1000 }), chegaNaAnota({ createdAt: as('20:46').toISOString() })];
      await (canal === 'ifood' ? r.ciclo() : r.aviso99(l, id));
      await conferir(l, id, REABRIU);
      esquecer();
      await r.cicloDaAnota(l);
      await conferir(l, naAnota, REABRIU);
      expect(leituras).toEqual([]);
      delete process.env.RECUSAR_PEDIDO_EM_DIA_FECHADO;
      expect(await avisosAoGerente(l, '21:00')).toEqual([]);
    },
  );

  it.each<[string, (l: Loja) => any]>([
    ['a 99 tinha aceitado a pausa', (l) => pausaNa99(l)],
    ['a 99 tinha recusado a pausa com a loja fechada no app', () => ({ canal: 'food99', externo_situacao: 'erro', externo_id: null, externo_erro: PAUSA_COM_A_LOJA_FECHADA_NA_99 })],
  ])('a equipe abre a loja no app da 99 às 19:00 (%s): o pedido entra, sem aviso para fechar a loja', async (_nome, pausa) => {
    const l = await loja({ aceite: false });
    ligar(l);
    await gravarPausa(l, pausa(l));
    const r = regem(l);
    for (const [hora, sub] of [['18:30', 3], ['19:00', 1]] as const) {
      const aviso = `{"app_id":123,"app_shop_id":"${l.loja99}","type":"shopStatus","timestamp":${as(hora).getTime() / 1000},"data":{"biz_status":${sub === 1 ? 1 : 2},"sub_biz_status":${sub}}}`;
      expect(await r.food99.processarWebhook(aviso)).toEqual({ errno: 0, errmsg: 'ok' });
    }
    const id = chegaNa99();
    await r.aviso99(l, id);
    await conferir(l, id, REABRIU);
    expect(leituras).toEqual([]);
    delete process.env.RECUSAR_PEDIDO_EM_DIA_FECHADO;
    expect(await avisosAoGerente(l, '20:00')).toEqual([]);
  });

  it('o iFood já estava pausado por fora do Regem: o pedido que chega de lá diz que a equipe o reabriu; o da Anota AI, não', async () => {
    const l = await loja({ aceite: false });
    ligar(l);
    await gravarPausa(l, { externo_situacao: 'erro', externo_id: null, externo_erro: textoDaPausaDeForaQueCobre(new Date(PAUSA_DO_DIA.ate), as('18:00')) });
    const r = regem(l);
    const id = chegaNoIfood(l);
    await r.ciclo();
    await conferir(l, id, 'a loja estava fechada no aplicativo, e alguém a abriu');
    delete process.env.RECUSAR_PEDIDO_EM_DIA_FECHADO;
    expect(await avisosAoGerente(l, '20:00')).toEqual([]);
    ligar(l);
    esquecer();
    const naAnota = chegaNaAnota();
    await r.cicloDaAnota(l);
    await conferir(l, naAnota, null);
  });

  it('o que o aplicativo já decidiu não é recusado: aceito no Gestor, aceito ou a caminho na 99, em produção na Anota AI, ou puxado à mão', async () => {
    const l = await loja({ aceite: false });
    ligar(l);
    const r = regem(l);
    // Aceito no Gestor de Pedidos: o aviso do aceite vem na mesma leitura, ou veio antes e ficou guardado.
    const juntos = chegaNoIfood(l, pedidoIfood(), ['PLC', 'CFM']);
    const p = pedidoIfood();
    const guardado = chegaNoIfood(l, p, ['CFM']);
    await r.ciclo();
    chegaNoIfood(l, p, ['PLC']);
    await r.ciclo();
    expect(await pedido(l, juntos)).toEqual(ACEITO);
    expect(await pedido(l, guardado)).toEqual(ACEITO);
    // Aceito no app da 99 (200, com a hora do aceite), já na rua, ou sem a situação; e o que alguém puxou pelo número.
    const aceitoLa = chegaNa99({ status: 200, shop_confirm_time: Date.parse(NO_DIA_FECHADO) / 1000 + 29 });
    const aCaminho = chegaNa99({ status: 400 });
    const semSituacao = chegaNa99({ status: undefined });
    for (const id of [aceitoLa, aCaminho, semSituacao]) expect(await r.aviso99(l, id)).toEqual({ errno: 0, errmsg: 'ok' });
    const aMao = chegaNa99();
    expect(await r.food99.puxarPedido(l.t, aMao)).toEqual({ ok: true });
    const emProducao = chegaNaAnota({}, 1);
    await r.cicloDaAnota(l);
    expect(await situacoes(l, [aceitoLa, aCaminho, semSituacao, aMao])).toEqual(['novo', 'novo', 'novo', 'novo']);
    expect(await pedido(l, emProducao)).toEqual(ACEITO);
    expect(mandou.filter((m) => m.acao.startsWith('cancelar'))).toEqual([]);
    expect(await recusas(l)).toEqual([]);
    expect(porQueEntrou()).toHaveLength(7);
    for (const a of porQueEntrou()) expect(a).toContain('entra como sempre — ele já foi aceito ou encerrado no aplicativo');
  });

  // ── NA DÚVIDA, NÃO RECUSA ──

  /** O banco que perde a conexão nas consultas que tocam `tabela`. */
  const semLer = (tabela: string) =>
    drizzle(
      new Proxy(pool, {
        get(alvo: any, k) {
          if (k === 'query') return (c: any, ...resto: any[]) => (String(c?.text ?? c).includes(tabela) ? Promise.reject(new Error('conexão perdida')) : alvo.query(c, ...resto));
          return typeof alvo[k] === 'function' ? alvo[k].bind(alvo) : alvo[k];
        },
      }),
      { schema },
    );
  it.each<[string, () => { pedido?: any; banco?: any; semCanal?: boolean }, string]>([
    ['o canal não disse a hora', () => ({ pedido: { createdAt: undefined } }), 'o canal não disse a hora em que ele foi feito'],
    ['os dias especiais não foram lidos', () => ({ banco: semLer('horario_especial') }), 'não deu para conferir: '],
    ['o horário da semana não foi lido', () => ({ banco: semLer('cardapio_config') }), 'não deu para conferir: '],
    ['a pausa não foi lida', () => ({ banco: semLer('pausa_canal') }), 'não deu para conferir: '],
    ['a auditoria da noite não foi lida', () => ({ banco: semLer('from audit_log') }), 'não deu para conferir: '],
    ['o canal não está ligado', () => ({ semCanal: true }), 'a loja não está ligada a este canal'],
  ])('%s: o pedido entra como sempre, com o porquê no log', async (_nome, caso, porque) => {
    const l = await loja({ aceite: false });
    ligar(l);
    const { pedido: o, banco, semCanal } = caso();
    const r = regem(l, { banco });
    if (semCanal) r.ifood.integracaoDoTenant = async () => null;
    const p = pedidoIfood(o);
    await r.entrega.ingest(l.t, l.u, 'ifood', p, { taxaEntrega: 0 });
    expect(await pedido(l, p.id)).toEqual(NOVO);
    expect(mandou).toEqual([]);
    expect(await recusas(l)).toEqual([]);
    expect(porQueEntrou()).toEqual([expect.stringContaining(`o pedido ${p.id.slice(0, 8)} (ifood) entra como sempre — ${porque}`)]);
  });

  it('99: a hora do pedido vale dentro e fora do `order_info`', async () => {
    const l = await loja({ aceite: false });
    ligar(l);
    const r = regem(l);
    const create_time = Date.parse(NO_DIA_FECHADO) / 1000;
    const ids = [chegaNa99({ create_time: undefined, order_info: { create_time } }), chegaNa99({ order_info: { status: 100 } })];
    for (const id of ids) await r.aviso99(l, id);
    expect(await situacoes(l, ids)).toEqual(['cancelado', 'cancelado']);
  });

  it('a 99 sem a hora do pedido entra, com o porquê no log', async () => {
    const l = await loja({ aceite: false });
    ligar(l);
    const id = chegaNa99({ create_time: undefined });
    expect(await regem(l).aviso99(l, id)).toEqual({ errno: 0, errmsg: 'ok' });
    expect(await pedido(l, id)).toEqual(NOVO);
    expect(porQueEntrou()).toEqual([expect.stringContaining('(99food) entra como sempre — o canal não disse a hora em que ele foi feito')]);
  });

  // ── A RECUSA QUE NÃO SAIU NA HORA ──

  type Regem = ReturnType<typeof regem>;
  it.each<[string, (l: Loja) => string, (r: Regem, l: Loja, id: string) => Promise<unknown>, (r: Regem, l: Loja, agora: number) => Promise<unknown>]>([
    ['ifood', (l) => chegaNoIfood(l), (r) => r.ciclo(), (r, _l, agora) => r.ciclo(agora)],
    ['99food', () => chegaNa99(), (r, l, id) => r.aviso99(l, id), (r, l, agora) => r.reenvio99(l, agora)],
    ['anotaai', () => chegaNaAnota(), (r, l) => r.cicloDaAnota(l), (r, l, agora) => r.cicloDaAnota(l, agora)],
  ])('%s fora do ar: o cancelamento fica guardado e sai quando o canal volta, uma vez', async (canal, chega, entra, rotina) => {
    const l = await loja();
    ligar(l);
    const r = regem(l);
    const id = chega(l);
    app.semResposta = true;
    const t0 = Date.now();
    await entra(r, l, id);
    expect(await pedido(l, id)).toEqual(RECUSADO);
    expect(mandou.filter((m) => m.acao !== 'leitura')).toEqual([{ acao: 'cancelar sem resposta', pedido: id }]);
    expect(await envios(l, id)).toEqual([{ destino: canal, acao: 'cancel', resultado: 'falhou' }]);
    expect(await pendentes(l, canal)).toEqual({ [id]: expect.objectContaining({ motivo: 'Loja fechada', reason: 'Loja fechada', naoAntesDe: expect.any(Number) }) });

    app.semResposta = false;
    esquecer();
    await rotina(r, l, t0 + 30_000);
    expect(mandou).toEqual([]); // a entrada ainda tem o tempo dela para mandar

    delete process.env.RECUSAR_PEDIDO_EM_DIA_FECHADO; // a loja desligou a recusa: o que ela já recusou não fica vivo no aplicativo
    await rotina(r, l, Date.now() + PASSOU_A_ESPERA);
    expect(mandou.map((m) => [m.acao, m.pedido])).toEqual([['cancelar', id]]);
    if (canal === '99food') expect(mandou[0].corpo).toContain('"reason_id":1020,"reason":"Loja fechada"');
    await rotina(r, l, Date.now() + 2 * PASSOU_A_ESPERA);
    await rotina(r, l, Date.now() + 3 * PASSOU_A_ESPERA);
    expect(mandou).toHaveLength(1);
    expect(await pendentes(l, canal)).toEqual({});
    expect(await pedido(l, id)).toEqual(RECUSADO);
    expect(await movimento(l)).toMatchObject({ vendas: 0, casos: 0 });
  });

  const casos = (l: Loja) =>
    q(`select c.tipo, c.canal, c.prioridade, c.status, c.mensagem, p.external_id as pedido from atendimento_chamado c join pedido_externo p on p.id = c.pedido_id where c.tenant_id = $1`, [l.t]);
  it.each(['ifood', '99food'])('%s não aceita a recusa em 20 tentativas: vira um caso na central, um só, e sai da fila', async (canal) => {
    const l = await loja();
    ligar(l);
    const r = regem(l);
    app.semResposta = true;
    const id = canal === 'ifood' ? chegaNoIfood(l) : chegaNa99();
    await (canal === 'ifood' ? r.ciclo() : r.aviso99(l, id));
    const volta = (n: number) => (canal === 'ifood' ? r.ciclo : (agora: number) => r.reenvio99(l, agora))(Date.now() + PASSOU_A_ESPERA + n * 30_000);
    // A guarda gravada com o pedido conta como a primeira, a da entrada é a segunda, e a rotina faz as outras 18.
    for (let n = 1; n <= 18; n++) await volta(n);
    expect(Object.keys(await pendentes(l, canal))).toEqual([id]);
    expect(await casos(l)).toEqual([]);
    for (let n = 19; n <= 21; n++) await volta(n);
    expect(await pendentes(l, canal)).toEqual({});
    const caso = { tipo: 'mudanca', canal, prioridade: 'urgente', status: 'aberto', pedido: id };
    expect(await casos(l)).toEqual([expect.objectContaining({ ...caso, mensagem: expect.stringMatching(/depois de 20 tentativas\.\nNo Regem o pedido está cancelado/) })]);
    expect(mandou.filter((m) => m.acao === 'cancelar sem resposta')).toHaveLength(19);
    expect(await pedido(l, id)).toEqual(RECUSADO);
  });

  it('99: a desistência que não deu para gravar fica na fila, e a volta seguinte abre o caso; o pedido que a 99 já encerrou sai sem caso', async () => {
    const l = await loja();
    ligar(l);
    const r = regem(l);
    app.semResposta = true;
    const [ativo, encerrado] = [chegaNa99(), chegaNa99()];
    for (const id of [ativo, encerrado]) await r.aviso99(l, id);
    await q(
      `update integracao set config = jsonb_set(jsonb_set(config, array['pendingCancels', $2::text, 'attempts'], '20'), array['pendingCancels', $3::text, 'attempts'], '20')
        where tenant_id = $1 and canal = '99food'`,
      [l.t, ativo, encerrado],
    );
    app.pedidos.get(encerrado).status = 930;
    esquecer();
    const agora = Date.now() + PASSOU_A_ESPERA;
    await regem(l, { banco: semLer('atendimento_chamado') }).reenvio99(l, agora);
    expect(Object.keys(await pendentes(l, '99food'))).toEqual([ativo]);
    expect(avisos).toContainEqual(expect.stringContaining('o caso da desistência não gravou'));
    await r.reenvio99(l, agora + 30_000);
    expect(await pendentes(l, '99food')).toEqual({});
    expect((await casos(l)).map((c) => c.pedido)).toEqual([ativo]);
    expect(mandou).toEqual([]);
  });

  it('a Anota AI mostra aceito o pedido que a loja recusou (a recusa não tinha chegado): não cancela, e o log manda conferir', async () => {
    const l = await loja();
    ligar(l);
    const r = regem(l);
    app.semResposta = true;
    const id = chegaNaAnota();
    await r.cicloDaAnota(l);
    app.semResposta = false;
    app.lista.set(id, 1);
    esquecer();
    await r.cicloDaAnota(l, Date.now() + PASSOU_A_ESPERA);
    expect(mandou).toEqual([]);
    expect(await pendentes(l, 'anotaai')).toEqual({});
    expect(avisos).toContainEqual(expect.stringContaining('recusado no Regem pelo dia fechado, mas a Anota Aí o mostra aceito (situação 1) — conferir com a loja'));
    expect(await pedido(l, id)).toEqual(RECUSADO);
  });

  it('o processo que cai entre gravar e mandar não perde a recusa: o aviso volta, o pedido segue um só e a rotina manda uma vez', async () => {
    const l = await loja();
    ligar(l);
    const queCaiu = regem(l);
    queCaiu.entrega.statusBackPorAcao = async () => {
      throw new Error('o processo caiu');
    };
    const id = chegaNoIfood(l);
    await queCaiu.ciclo();
    expect(await pedido(l, id)).toEqual(RECUSADO); // já gravado: o servidor da loja nunca o vê como novo
    expect(mandou).toEqual([]); // sem a confirmação de leitura

    const r = regem(l);
    await r.ciclo(); // o iFood repete o aviso; quem manda a recusa é a rotina, na vez dela
    expect(mandou).toEqual([{ acao: 'leitura', pedido: id }]);
    await r.ciclo(Date.now() + PASSOU_A_ESPERA);
    await r.ciclo(Date.now() + 2 * PASSOU_A_ESPERA);
    expect(mandou.map((m) => m.acao)).toEqual(['leitura', 'cancelar']);
    expect(await situacoes(l, [id])).toEqual(['cancelado']);
    expect(await recusas(l)).toHaveLength(1);
  });

  it('99: o código fica guardado com a recusa — a que a rotina manda depois da queda diz "loja fechada no dia", não "outro motivo"', async () => {
    const l = await loja();
    ligar(l);
    const queCaiu = regem(l);
    queCaiu.entrega.statusBackPorAcao = async () => {
      throw new Error('o processo caiu');
    };
    const id = chegaNa99();
    await queCaiu.aviso99(l, id).catch(() => undefined);
    expect(await pedido(l, id)).toEqual(RECUSADO);
    expect(mandou).toEqual([]);

    await regem(l).reenvio99(l, Date.now() + PASSOU_A_ESPERA);
    expect(mandou).toEqual([{ acao: 'cancelar', pedido: id, corpo: expect.stringContaining('"reason_id":1020,"reason":"Loja fechada"') }]);
    expect(await pendentes(l, '99food')).toEqual({});
  });

  it('o aviso repetido não recusa duas vezes: em sequência no iFood, e cinco ao mesmo tempo na 99', async () => {
    const l = await loja();
    ligar(l);
    const r = regem(l);
    const id = chegaNoIfood(l);
    const aviso = app.avisos.get(l.ifood)!;
    for (let i = 0; i < 3; i++) {
      app.avisos.set(l.ifood, aviso); // a confirmação de leitura se perdeu
      await r.ciclo();
    }
    expect(mandou.map((m) => m.acao)).toEqual(['cancelar', 'leitura', 'leitura', 'leitura']);

    const id99 = chegaNa99();
    const respostas = await Promise.all([1, 2, 3, 4, 5].map(() => r.aviso99(l, id99)));
    expect(respostas).toEqual(respostas.map(() => ({ errno: 0, errmsg: 'ok' })));
    expect(mandou.filter((m) => m.pedido === id99).map((m) => m.acao)).toEqual(['cancelar']);

    expect((await recusas(l)).map((x: any) => x.pedido)).toEqual([id, id99]);
    expect(await q(`select count(*)::int as n from pedido_externo where tenant_id = $1`, [l.t])).toEqual([{ n: 2 }]);
    expect(await pendentes(l, 'ifood')).toEqual({});
    expect(await pendentes(l, '99food')).toEqual({});
  });

  it('a recusa que não deu para guardar não fica pela metade: nada é gravado, o aviso volta e a volta seguinte recusa', async () => {
    const l = await loja();
    ligar(l);
    const semTrilha = { registrar: async () => undefined, registrarNaTransacao: async () => Promise.reject(new Error('auditoria fora do ar')) };
    const id = chegaNoIfood(l);
    await regem(l, { auditoria: semTrilha }).ciclo();
    expect(await pedido(l, id)).toBeNull();
    expect(await pendentes(l, 'ifood')).toEqual({});
    expect(mandou).toEqual([]);
    // O mesmo sem a integração na hora de gravar a pendência.
    const r = regem(l);
    r.ifood.integracaoDoTenant = async () => ({ id: randomUUID() }) as any;
    await expect(r.entrega.ingest(l.t, l.u, 'ifood', app.pedidos.get(id), {})).rejects.toThrow('não foi guardada (integração não achada)');
    expect(await pedido(l, id)).toBeNull();

    await regem(l).ciclo();
    expect(await pedido(l, id)).toEqual(RECUSADO);
    expect(mandou.map((m) => m.acao)).toEqual(['cancelar', 'leitura']);
    expect(await recusas(l)).toHaveLength(1);
  });

  it('cada empresa com a sua escolha, no mesmo ciclo', async () => {
    const [recusa, naoLigou, outroHorario] = [await loja(), await loja(), await loja({ dia: { funcionamento: 'horario' } })];
    ligar(recusa, outroHorario);
    const r = regem([recusa, naoLigou, outroHorario]);
    const ids = [chegaNoIfood(recusa), chegaNoIfood(naoLigou), chegaNoIfood(outroHorario)];
    await r.ciclo();
    expect(await pedido(recusa, ids[0])).toEqual(RECUSADO);
    expect(await pedido(naoLigou, ids[1])).toEqual(ACEITO);
    expect(await pedido(outroHorario, ids[2])).toEqual(ACEITO);
    const de = (id: string) => mandou.filter((m) => m.pedido === id).map((m) => m.acao).sort();
    expect(ids.map(de)).toEqual([['cancelar', 'leitura'], ['aceitar', 'leitura'], ['aceitar', 'leitura']]);
    expect(await recusas(recusa)).toHaveLength(1);
    for (const l of [naoLigou, outroHorario]) {
      expect(await recusas(l)).toEqual([]);
      expect(await pendentes(l, 'ifood')).toEqual({});
    }
  });
});
