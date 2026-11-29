import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CardapioService } from './cardapio.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PIX DO SINAL DA ENCOMENDA (auditoria do Financeiro, rodada 2, 29/11/2026), no Postgres de verdade, com o Mercado Pago de
// mentira. O que se prova:
//  • FIN-R2-17 — com o estorno do sinal falhando (encomenda cancelada), o aviso REPETIDO do mesmo Pix não vira "pedido pago":
//    a cobrança de uma encomenda com sinal é o sinal; o 2º aviso caía no ramo do pagamento total e marcava pago=true;
//  • FIN-R2-18 — a consulta "Já paguei" responde o que ficou GRAVADO: com o aviso do provedor confirmando o mesmo sinal no
//    meio da consulta, ela dizia "pago, aprovado, confirmado" de um pedido com o sinal pago, R$ 70 a pagar e ainda 'novo';
//  • FIN-R2-03 — o sinal de 100% quita o pedido (`pago`), e o de 30% não.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('sinal-pagamento-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('o Pix do sinal da encomenda (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const empresas: string[] = [];
  const deliveryFalso = { aceitar: async () => undefined, notificarN8n: async () => undefined, cancelarSistema: async () => undefined } as any;
  const u = {} as any;
  const cardapio = new CardapioService(db, u, deliveryFalso, u, u, u, u, u);
  const fetchAntes = global.fetch;
  const edgeAntes = process.env.EDGE_MODE;
  const mpEnvAntes = process.env.MP_ACCESS_TOKEN;

  // ===== o Mercado Pago de mentira =====
  const aprovados = new Set<string>();
  /** O que acontece NO MEIO da consulta de um pagamento (o aviso do provedor que chega junto) — roda uma vez. */
  const aoConsultar = new Map<string, () => Promise<void>>();
  let estornoFalha = false;
  const estornos: string[] = [];
  const resp = (status: number, corpo: any) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });

  beforeAll(() => {
    delete process.env.EDGE_MODE; // como NUVEM (os avisos do provedor chegam lá)
    delete process.env.MP_ACCESS_TOKEN;
    global.fetch = (async (url: any, init: any) => {
      const caminho = new URL(String(url)).pathname;
      const metodo = init?.method ?? 'GET';
      const estorno = caminho.match(/^\/v1\/payments\/([^/]+)\/refunds$/);
      if (estorno && metodo === 'POST') {
        estornos.push(estorno[1]);
        return estornoFalha ? resp(500, { message: 'internal_error' }) : resp(201, { id: `ref-${estorno[1]}`, status: 'approved' });
      }
      const pag = caminho.match(/^\/v1\/payments\/([^/]+)$/);
      if (!pag) throw new Error(`fetch inesperado: ${url}`);
      const id = pag[1];
      const noMeio = aoConsultar.get(id);
      if (noMeio) {
        aoConsultar.delete(id);
        await noMeio();
      }
      return resp(200, { id, status: aprovados.has(id) ? 'approved' : 'pending', external_reference: null });
    }) as any;
  });
  beforeEach(() => {
    estornoFalha = false;
    estornos.length = 0;
  });
  afterAll(async () => {
    global.fetch = fetchAntes;
    for (const [k, v] of [['EDGE_MODE', edgeAntes], ['MP_ACCESS_TOKEN', mpEnvAntes]] as const)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    if (empresas.length) {
      for (const t of ['pedido_externo', 'integracao', 'cardapio_config'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  /** Empresa com o cardápio no ar (aceite MANUAL) e o Mercado Pago ligado. */
  async function loja() {
    const t = (await q(`insert into empresa (nome) values ('teste sinal pix') returning id`))[0].id as string;
    empresas.push(t);
    const token = `tk-${randomUUID()}`;
    await q(`insert into cardapio_config (tenant_id, token, ativo, auto_kds) values ($1, $2, true, false)`, [t, token]);
    await q(`insert into integracao (tenant_id, canal, ativo, token) values ($1, 'mercadopago', true, 'token-de-teste')`, [t]);
    return { t, token };
  }
  /** Encomenda com o sinal esperando o Pix (o pagamento já aprovado no Mercado Pago de mentira). */
  async function encomenda(t: string, o: { total: number; sinal: number; status?: string }) {
    const pagamento = `pay-${randomUUID()}`;
    aprovados.add(pagamento);
    const r = await q(
      `insert into pedido_externo (tenant_id, canal, tipo, itens, total, status, pago, status_pagamento, gateway_provider, gateway_payment_id,
                                   sinal_status, sinal_pct, sinal_valor, agendamento)
       values ($1, 'cardapio', 'retirada', '[]', $2, $3, false, 'aguardando', 'mercadopago', $4, 'pendente', $5, $6, now() + interval '2 days')
       returning id`,
      [t, o.total, o.status ?? 'novo', pagamento, String(Math.round((o.sinal / o.total) * 100)), o.sinal.toFixed(2)],
    );
    return { id: r[0].id as string, pagamento };
  }
  const gravado = async (id: string) =>
    (await q(`select pago, status, status_pagamento, sinal_status from pedido_externo where id = $1`, [id]))[0];

  // FIN-R2-17 (o aviso repetido do sinal de encomenda cancelada não vira "pedido pago") mudou para `estorno-pix-pg.spec.ts`
  // (FIN-R3-03, rodada 3): o sinal que chega depois do cancelamento agora entra na fila `pedido_estorno` (só da nuvem, mig 372),
  // e a spec que já aplica a 372 é aquela (ERR-451).

  it('FIN-R2-18 (rodada 3): o provedor ainda diz "pendente", mas o aviso dele JÁ gravou o sinal — a consulta responde o gravado, não "aguardando"', async () => {
    const { t, token } = await loja();
    const p = await encomenda(t, { total: 100, sinal: 30 });
    aprovados.delete(p.pagamento);
    // No meio da consulta, o aviso do provedor chega (por outra réplica) e grava o sinal; a consulta desta volta segue "pendente".
    aoConsultar.set(p.pagamento, async () => {
      aprovados.add(p.pagamento);
      await cardapio.webhookMercadoPago(p.pagamento);
      aprovados.delete(p.pagamento);
    });
    const r = await cardapio.verificarPagamentoPublico(token, p.id);
    expect(r).toEqual({ pago: false, sinalPago: true, statusPagamento: 'sinal_pago', status: 'novo' });
    expect(await gravado(p.id)).toMatchObject({ pago: false, status_pagamento: 'sinal_pago', sinal_status: 'pago' });
  });

  it('FIN-R2-18: o aviso confirma o sinal NO MEIO da consulta "Já paguei" — a resposta é o que ficou gravado (sinal pago, pedido não pago)', async () => {
    const { t, token } = await loja();
    const p = await encomenda(t, { total: 100, sinal: 30 });
    aoConsultar.set(p.pagamento, async () => {
      await cardapio.webhookMercadoPago(p.pagamento);
    });
    const r = await cardapio.verificarPagamentoPublico(token, p.id);
    expect(r).toEqual({ pago: false, sinalPago: true, statusPagamento: 'sinal_pago', status: 'novo' });
    expect(await gravado(p.id)).toMatchObject({ pago: false, status: 'novo', status_pagamento: 'sinal_pago', sinal_status: 'pago' });
  });

  it('FIN-R2-03: o sinal de 100% quita o pedido (pago); o de 30% deixa o resto a pagar', async () => {
    const { t, token } = await loja();
    const cheio = await encomenda(t, { total: 100, sinal: 100 });
    const parte = await encomenda(t, { total: 100, sinal: 30 });
    await cardapio.webhookMercadoPago(cheio.pagamento);
    await cardapio.webhookMercadoPago(parte.pagamento);
    expect(await gravado(cheio.id)).toMatchObject({ pago: true, status_pagamento: 'aprovado', sinal_status: 'pago' });
    expect(await gravado(parte.id)).toMatchObject({ pago: false, status_pagamento: 'sinal_pago', sinal_status: 'pago' });
    // A consulta pública diz o mesmo.
    expect(await cardapio.verificarPagamentoPublico(token, cheio.id)).toMatchObject({ pago: true, statusPagamento: 'aprovado' });
  });
});
