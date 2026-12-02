import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { Food99Service } from './food99.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria de Integrações, rodada 1 (29/11/2026) — a ORDEM dos avisos da 99, pelo caminho de verdade do aviso
// (`processarWebhook`, com a integração semeada), contra o Postgres real:
//  • INT-R1-06: o cancelamento/conclusão que chega ANTES do pedido era respondido "ok" sem achar nada, e o orderNew de
//    depois gravava um pedido "novo" que a 99 já tinha encerrado (o detalhe dela já dizia 901 ou 600);
//  • INT-R1-10: o "saiu com o pedido" (140) atrasado despachava o pedido depois da entrega cancelada (170), e o evento
//    sem horário apagava o carimbo que protege a ordem;
//  • INT-R1-23: o cancelamento parcial com o detalhe sem a quantidade de um item cancelava o pedido INTEIRO.
// O serviço de pedidos é de mentira (grava o pedido e anota o que pediram); a 99 também (o detalhe).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('food99-ordem-dos-avisos-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

const LOJA = `loja-${randomUUID().slice(0, 8)}`;
const PEDIDO = '5764607801871630999';
const aviso = (tipo: string, extra = '') =>
  `{"app_id":123,"app_shop_id":"${LOJA}","type":"${tipo}"${extra},"data":{"order_id":${PEDIDO}}}`;
const logistica = (status: number, ts: number | null) =>
  `{"app_id":123,"app_shop_id":"${LOJA}","type":"deliveryStatus"${ts != null ? `,"timestamp":${ts}` : ''},"data":{"order_id":${PEDIDO},"delivery_status":${status}}}`;

descrever('a ordem dos avisos da 99 (Postgres)', () => {
  let pool: Pool;
  let food99: Food99Service;
  let loja: string;
  const T = randomUUID();
  const chamadas: string[] = [];
  let detalheDa99: any = null;
  let materializar: 'aceito' | 'falhou' | 'adiado' | 'ignorado' = 'aceito';
  // O que o reflexo responde (INT-R4-02: 'adiado' = o servidor da loja ainda vai aceitar o pedido).
  let reflexo: 'aplicado' | 'adiado' = 'aplicado';
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const sign = process.env.FOOD99_REQUIRE_SIGN;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    const db: any = drizzle(pool, { schema });
    process.env.FOOD99_REQUIRE_SIGN = 'false'; // o teste não assina o aviso (a assinatura tem os seus testes)
    const delivery: any = {
      ingest: async (tenantId: string, unidadeId: string | null, canal: string, raw: any, extra: any) => {
        chamadas.push(`ingest${extra?.naoAutoAceitar ? ':sem-aceite-automatico' : ''}`);
        await q(
          `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, numero, status, total)
           values ($1,$2,$3,$4,1,'novo',30) on conflict do nothing`,
          [tenantId, unidadeId, canal, String(raw.order_id)],
        );
      },
      refletirStatusExterno: async (_t: string, _c: string, _id: string, alvo: string) => {
        chamadas.push(`refletir:${alvo}`);
        return reflexo;
      },
      materializarSeNovoExterno: async () => {
        chamadas.push('materializar');
        return materializar;
      },
    };
    food99 = new Food99Service(db, delivery, { emit: () => undefined } as any);
    (food99 as any).pedido = async () => detalheDa99;
    await q(`insert into empresa (id, nome) values ($1, 'teste 99 ordem dos avisos')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Centro') returning id`, [T]);
    await q(
      `insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, client_id, client_secret, config) values ($1,$2,'99food',true,$3,'app','segredo','{}')`,
      [T, loja, LOJA],
    );
  });
  afterAll(async () => {
    if (sign === undefined) delete process.env.FOOD99_REQUIRE_SIGN;
    else process.env.FOOD99_REQUIRE_SIGN = sign;
    if (!pool) return;
    for (const t of ['atendimento_chamado', 'pedido_logistica', 'pedido_externo', 'integracao', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });
  beforeEach(async () => {
    chamadas.length = 0;
    materializar = 'aceito';
    reflexo = 'aplicado';
    delete process.env.EDGE_MODE;
    for (const t of ['atendimento_chamado', 'pedido_logistica', 'pedido_externo']) await q(`delete from ${t} where tenant_id = $1`, [T]);
    detalheDa99 = { order_id: PEDIDO, status: 100, order_items: [{ mdu_id: 'A1', name: 'Marmita', amount: 1 }], price: {} };
  });

  const ok = { errno: 0, errmsg: 'ok' };

  describe('INT-R1-06 — o fim que chega antes do pedido', () => {
    it('orderCancel antes do pedido: a 99 reenvia; o orderNew com o detalhe 901 entra SEM aceite automático e cancelado', async () => {
      const r1 = await food99.processarWebhook(aviso('orderCancel'));
      expect(r1.errno).not.toBe(0); // antes: errno 0 ("ok") sem achar o pedido — o cancelamento se perdia
      expect(chamadas).toEqual([]);
      detalheDa99 = { ...detalheDa99, status: 901 };
      expect(await food99.processarWebhook(aviso('orderNew'))).toEqual(ok);
      expect(chamadas).toEqual(['ingest:sem-aceite-automatico', 'refletir:cancelado']);
      chamadas.length = 0;
      // O reenvio do orderCancel acha o pedido.
      expect(await food99.processarWebhook(aviso('orderCancel'))).toEqual(ok);
      expect(chamadas).toEqual(['refletir:cancelado']);
    });

    it('orderFinish antes do pedido: a 99 reenvia; o orderNew com o detalhe 600 vira venda e conclui', async () => {
      expect((await food99.processarWebhook(aviso('orderFinish'))).errno).not.toBe(0);
      detalheDa99 = { ...detalheDa99, status: 600 };
      expect(await food99.processarWebhook(aviso('orderNew'))).toEqual(ok);
      expect(chamadas).toEqual(['ingest:sem-aceite-automatico', 'materializar', 'refletir:concluido']);
    });

    it('controle: o orderNew de pedido em andamento (100) entra como sempre, com o aceite automático', async () => {
      expect(await food99.processarWebhook(aviso('orderNew'))).toEqual(ok);
      expect(chamadas).toEqual(['ingest']);
    });

    it('orderFinish de pedido ainda "novo": a venda nasce antes de concluir; se não nasceu, a 99 reenvia', async () => {
      await food99.processarWebhook(aviso('orderNew'));
      chamadas.length = 0;
      expect(await food99.processarWebhook(aviso('orderFinish'))).toEqual(ok);
      expect(chamadas).toEqual(['materializar', 'refletir:concluido']);
      chamadas.length = 0;
      materializar = 'falhou';
      expect((await food99.processarWebhook(aviso('orderFinish'))).errno).not.toBe(0);
      expect(chamadas).toEqual(['materializar']);
    });
  });

  describe('INT-R1-10 — o evento do entregador fora de ordem', () => {
    const T0 = 1_764_000_000;
    const lido = async () => (await q(`select status, evento_em from pedido_logistica where tenant_id = $1`, [T]))[0];

    it('o 140 MAIS VELHO que o 170 (entrega cancelada) não despacha o pedido nem muda a logística', async () => {
      await food99.processarWebhook(aviso('orderNew'));
      chamadas.length = 0;
      expect(await food99.processarWebhook(logistica(170, T0))).toEqual(ok);
      expect(await food99.processarWebhook(logistica(140, T0 - 100))).toEqual(ok);
      expect(chamadas).toEqual([]); // antes: refletir:despachado — o pedido saía depois da entrega cancelada
      const l = await lido();
      expect(l.status).toBe(170);
      expect(new Date(l.evento_em).getTime()).toBe(T0 * 1000);
    });

    it('o evento SEM horário não apaga o carimbo nem passa por cima do evento com horário', async () => {
      await food99.processarWebhook(aviso('orderNew'));
      await food99.processarWebhook(logistica(170, T0));
      expect(await food99.processarWebhook(logistica(120, null))).toEqual(ok);
      const l = await lido();
      expect(l.status).toBe(170);
      expect(l.evento_em).not.toBeNull(); // antes: o carimbo virava null e o próximo evento velho passava
      expect(await food99.processarWebhook(logistica(140, T0 - 50))).toEqual(ok);
      expect((await lido()).status).toBe(170);
    });

    it('controle: o 140 mais NOVO grava e despacha o pedido (o detalhe da 99 confirma: 400)', async () => {
      await food99.processarWebhook(aviso('orderNew'));
      chamadas.length = 0;
      await food99.processarWebhook(logistica(130, T0));
      detalheDa99 = { ...detalheDa99, status: 400 };
      expect(await food99.processarWebhook(logistica(140, T0 + 60))).toEqual(ok);
      expect(chamadas).toEqual(['refletir:despachado']);
      expect((await lido()).status).toBe(140);
    });

    // INT-R1-10 (rodada 3): o 170 e o 140 com o MESMO horário (até o segundo). Antes, quem chegasse por último vencia: 170→140
    // terminava em 140 e despachava; 140→170 terminava em 170 — e o despacho saía do 140 aceito na hora. Agora o empate com
    // situações diferentes se decide pelo detalhe vigente da 99 (400/500 = saiu), e o despacho só sai com o detalhe dizendo
    // que saiu — as duas ordens terminam iguais.
    const empate = async (ordem: [number, number], statusNoDetalhe: number) => {
      await food99.processarWebhook(aviso('orderNew'));
      chamadas.length = 0;
      detalheDa99 = { ...detalheDa99, status: statusNoDetalhe };
      const respostas: { errno: number; errmsg: string }[] = [];
      for (const st of ordem) respostas.push(await food99.processarWebhook(logistica(st, T0)));
      // a 99 reenvia o que pediu reenvio (errno ≠ 0) — o reenvio do mesmo evento chega com o mesmo horário
      for (let i = 0; i < ordem.length; i++) if (respostas[i].errno !== 0) respostas[i] = await food99.processarWebhook(logistica(ordem[i], T0));
      return { respostas, logistica: (await lido()).status, despachos: chamadas.filter((c) => c === 'refletir:despachado').length };
    };

    it('mesmo segundo, a 99 diz que o pedido NÃO saiu (200): 170→140 e 140→170 terminam em 170, sem despachar', async () => {
      const a = await empate([170, 140], 200);
      await q(`delete from pedido_logistica where tenant_id = $1`, [T]);
      await q(`delete from pedido_externo where tenant_id = $1`, [T]);
      const b = await empate([140, 170], 200);
      expect(a.logistica).toBe(170); // antes: 140 (o último a chegar vencia) e o pedido despachado
      expect(b.logistica).toBe(170);
      expect(a.despachos).toBe(0);
      expect(b.despachos).toBe(0); // antes: 1 — o 140 que chegou primeiro despachava na hora
      expect(a.respostas.map((r) => r.errno)).toEqual([0, 0]);
      expect(b.respostas.map((r) => r.errno)).toEqual([0, 0]);
    });

    it('mesmo segundo, a 99 diz que SAIU (400): as duas ordens terminam em 140 e despacham', async () => {
      const a = await empate([170, 140], 400);
      await q(`delete from pedido_logistica where tenant_id = $1`, [T]);
      await q(`delete from pedido_externo where tenant_id = $1`, [T]);
      const b = await empate([140, 170], 400);
      expect([a.logistica, b.logistica]).toEqual([140, 140]); // antes: 140→170 terminava em 170
      // o reflexo é idempotente (o já despachado volta "ignorado"): vale o efeito, não quantas vezes foi pedido
      expect([a.despachos > 0, b.despachos > 0]).toEqual([true, true]);
      expect([a.respostas.map((r) => r.errno), b.respostas.map((r) => r.errno)]).toEqual([[0, 0], [0, 0]]);
    });

    it('o empate sem o detalhe da 99 agora: nada muda e a 99 reenvia; o 140 que a 99 ainda não confirma não despacha e pede reenvio', async () => {
      await food99.processarWebhook(aviso('orderNew'));
      chamadas.length = 0;
      expect(await food99.processarWebhook(logistica(170, T0))).toEqual(ok);
      detalheDa99 = null;
      expect((await food99.processarWebhook(logistica(140, T0))).errno).not.toBe(0);
      expect((await lido()).status).toBe(170);
      expect(chamadas).toEqual([]);
      // outro pedido: o 140 mais novo com o detalhe ainda em 200 grava a logística, não despacha e pede reenvio; o reenvio
      // com o detalhe em 400 despacha.
      await q(`delete from pedido_logistica where tenant_id = $1`, [T]);
      detalheDa99 = { order_id: PEDIDO, status: 200, order_items: [{ mdu_id: 'A1', name: 'Marmita', amount: 1 }], price: {} };
      expect((await food99.processarWebhook(logistica(140, T0 + 10))).errno).not.toBe(0);
      expect((await lido()).status).toBe(140);
      expect(chamadas).toEqual([]);
      detalheDa99 = { ...detalheDa99, status: 400 };
      expect(await food99.processarWebhook(logistica(140, T0 + 10))).toEqual(ok);
      expect(chamadas).toEqual(['refletir:despachado']);
    });

    // INT-R4-02 (auditoria de Integrações, rodada 4; resíduo do INT-R1-10): a 99 informa a saída do entregador (140, o detalhe
    // diz 400) enquanto o pedido ainda espera o aceite do servidor da loja — o reflexo devolve 'adiado'. Antes a resposta era
    // errno 0: a 99 dava o aviso por entregue, o 140 ficava só na logística e, depois do aceite na loja, o pedido ficava
    // "confirmado". Agora a 99 reenvia; o mesmo aviso reentregue depois do aceite despacha uma vez.
    it('INT-R4-02: o 140 com o despacho ADIADO pede reenvio; o mesmo aviso depois do aceite na loja despacha uma vez', async () => {
      await food99.processarWebhook(aviso('orderNew'));
      chamadas.length = 0;
      detalheDa99 = { ...detalheDa99, status: 400 };
      reflexo = 'adiado';
      const r1 = await food99.processarWebhook(logistica(140, T0 + 20));
      expect(r1.errno).not.toBe(0); // antes: errno 0 — a mudança se perdia
      expect((await lido()).status).toBe(140); // a logística fica gravada (a mudança guardada antes da resposta)
      expect(chamadas).toEqual(['refletir:despachado']);
      chamadas.length = 0;
      reflexo = 'aplicado'; // o servidor da loja aceitou: o pedido já não é "novo"
      expect(await food99.processarWebhook(logistica(140, T0 + 20))).toEqual(ok);
      expect(chamadas).toEqual(['refletir:despachado']);
    });

    it('INT-R4-02 no empate (mesmo segundo, a 99 diz que saiu): o despacho adiado também pede reenvio', async () => {
      await food99.processarWebhook(aviso('orderNew'));
      expect(await food99.processarWebhook(logistica(170, T0 + 30))).toEqual(ok);
      chamadas.length = 0;
      detalheDa99 = { ...detalheDa99, status: 400 };
      reflexo = 'adiado';
      expect((await food99.processarWebhook(logistica(140, T0 + 30))).errno).not.toBe(0);
      reflexo = 'aplicado';
      chamadas.length = 0;
      expect(await food99.processarWebhook(logistica(140, T0 + 30))).toEqual(ok);
      expect(chamadas).toEqual(['refletir:despachado']);
    });
  });

  describe('INT-R1-06 (rodada 3) — o parcial que tira TUDO chega antes do pedido', () => {
    // O cenário do auditor: o `orderPartialCancel` chega antes do `orderNew`, com o detalhe em 200 e TODAS as unidades
    // devolvidas. Antes: errno 0 sem pedido para cancelar; e o `orderNew` de depois (aceite manual) deixava o pedido "novo" —
    // só o reenvio forçado do parcial o cancelava.
    const tudoDevolvido = () => ({
      order_id: PEDIDO,
      status: 200,
      order_items: [
        { mdu_id: 'A1', name: 'Marmita', amount: 1, submit_refund_amount: 1 },
        { mdu_id: 'B2', name: 'Suco', amount: 2, submit_refund_amount: 2 },
      ],
      price: { refund_price: 3500 },
    });

    it('o parcial de tudo antes do pedido: a 99 reenvia; o orderNew com tudo devolvido entra SEM aceite automático e cancelado', async () => {
      detalheDa99 = tudoDevolvido();
      const r1 = await food99.processarWebhook(aviso('orderPartialCancel'));
      expect(r1.errno).not.toBe(0); // antes: errno 0 ("ok") sem pedido para cancelar
      expect(chamadas).toEqual([]);
      expect(await food99.processarWebhook(aviso('orderNew'))).toEqual(ok);
      expect(chamadas).toEqual(['ingest:sem-aceite-automatico', 'refletir:cancelado']); // antes: ['ingest'] — ficava "novo"
      chamadas.length = 0;
      // o reenvio do parcial acha o pedido e segue pelo cancelamento de sempre
      expect(await food99.processarWebhook(aviso('orderPartialCancel'))).toEqual(ok);
      expect(chamadas).toEqual(['refletir:cancelado']);
      expect(await q(`select 1 from atendimento_chamado where tenant_id = $1`, [T])).toHaveLength(0);
    });

    it('controle: sobrou um suco (2, saiu 1) — o orderNew entra como sempre e o parcial abre o caso, sem cancelar', async () => {
      detalheDa99 = tudoDevolvido();
      detalheDa99.order_items[1].submit_refund_amount = 1;
      expect(await food99.processarWebhook(aviso('orderNew'))).toEqual(ok);
      expect(chamadas).toEqual(['ingest']);
      chamadas.length = 0;
      expect(await food99.processarWebhook(aviso('orderPartialCancel'))).toEqual(ok);
      expect(chamadas).toEqual([]);
      expect(await q(`select 1 from atendimento_chamado where tenant_id = $1`, [T])).toHaveLength(1);
    });

    it('controle: tudo devolvido mas o detalhe sem a quantidade de um item (incompleto) — o orderNew NÃO cancela (INT-R1-23)', async () => {
      detalheDa99 = tudoDevolvido();
      delete detalheDa99.order_items[1].amount;
      expect(await food99.processarWebhook(aviso('orderNew'))).toEqual(ok);
      expect(chamadas).toEqual(['ingest']);
    });
  });

  describe('INT-R1-23 — o cancelamento parcial com o detalhe incompleto', () => {
    it('o suco sem a quantidade pedida: o pedido NÃO é cancelado inteiro; o caso diz que o detalhe veio incompleto', async () => {
      await food99.processarWebhook(aviso('orderNew'));
      chamadas.length = 0;
      detalheDa99 = {
        order_id: PEDIDO,
        status: 200,
        order_items: [
          { mdu_id: 'A1', name: 'Marmita', amount: 1, submit_refund_amount: 1 },
          { mdu_id: 'B2', name: 'Suco', submit_refund_amount: 0 },
        ],
        price: {},
      };
      expect(await food99.processarWebhook(aviso('orderPartialCancel'))).toEqual(ok);
      expect(chamadas).toEqual([]); // antes: refletir:cancelado — o pedido inteiro saía
      const cs = await q(`select tipo, mensagem from atendimento_chamado where tenant_id = $1`, [T]);
      expect(cs).toHaveLength(1);
      expect(cs[0].mensagem).toContain('Saiu: 1× Marmita.');
      expect(cs[0].mensagem).toContain('sem a quantidade de algum item');
    });

    it('controle: com a quantidade do suco (1), segue parcial; sem sobrar nada com o detalhe completo, cancela', async () => {
      await food99.processarWebhook(aviso('orderNew'));
      chamadas.length = 0;
      detalheDa99 = {
        order_id: PEDIDO,
        status: 200,
        order_items: [
          { mdu_id: 'A1', name: 'Marmita', amount: 1, submit_refund_amount: 1 },
          { mdu_id: 'B2', name: 'Suco', amount: 1, submit_refund_amount: 1 },
        ],
        price: {},
      };
      expect(await food99.processarWebhook(aviso('orderPartialCancel'))).toEqual(ok);
      expect(chamadas).toEqual(['refletir:cancelado']);
    });
  });
});
