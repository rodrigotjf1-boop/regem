import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { uuidDeChave } from '../../common/id-deterministico';
import { DeliveryService } from '../delivery/delivery.service';
import { CashbackService } from './cashback.service';
import { CANAIS_SEM_CASHBACK, canalGanhaCashback } from './canais-sem-cashback';

/* eslint-disable @typescript-eslint/no-explicit-any */

// REGRA DO DONO (21/12/2026): "o Regem não pode pegar o uso de cashback dos pedidos do Anota AI, zere o cashback de todos os
// clientes que ainda têm cashback". E o defeito achado junto (ERR-1868): o crédito do pedido do iFood caía no 0800 da central.
//   1. o pedido do Anota AI e o do iFood não ganham o cashback do Regem — no aceite e na alteração (`telefoneDoCashback`);
//   2. a nuvem tira o crédito que o servidor da loja de versão antiga ainda der (`tirarCreditosDosCanaisSemCashback`), pelo mesmo
//      estorno do cancelamento — o cancelamento depois não tira de novo;
//   3. a migration 608 zera o saldo da empresa da loja-piloto (um "zerado pela loja" por telefone, uma vez só, até o corte).
// Contra o Postgres real (V6).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('canais-sem-cashback-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

/** A empresa da loja-piloto escrita na migration 608 (a única que ela zera). */
const EMPRESA_DA_608 = '4b324104-f283-4685-96c0-add58e362391';
const CORTE_DA_608 = "timestamptz '2026-12-22 12:00:00-03'";

/**
 * O arquivo da 608 recortado à empresa do teste, com o corte trocado por um instante relativo ao agora: com a data escrita, o teste
 * deixaria de zerar o que ele mesmo grava depois de 22/12/2026 (V46, ERR-1016). Cada trecho trocado tem de existir no arquivo.
 */
function migracao608(t: string, corte: string): string {
  let texto = readFileSync(join(__dirname, '../../../../database/migrations/608_cashback_zerado_pela_loja.sql'), 'utf8');
  expect(texto.split(EMPRESA_DA_608).length - 1).toBe(2); // a trava e o lançamento
  texto = texto.split(EMPRESA_DA_608).join(t);
  expect(texto.split(CORTE_DA_608).length - 1).toBe(1);
  return texto.replace(CORTE_DA_608, corte);
}

describe('canais sem cashback — a regra', () => {
  it('o Anota AI e o iFood não ganham; o cardápio, a 99, o balcão e o resto ganham', () => {
    expect([...CANAIS_SEM_CASHBACK]).toEqual(['anotaai', 'ifood']);
    for (const c of ['anotaai', 'ifood', 'iFood', ' AnotaAi ']) expect(canalGanhaCashback(c)).toBe(false);
    for (const c of ['cardapio', '99food', 'cw', 'totem', 'balcao', '', null, undefined]) expect(canalGanhaCashback(c)).toBe(true);
  });
});

descrever('canais sem cashback (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db: any = drizzle(pool, { schema });
  const svc = new CashbackService(db);
  const delivery: any = new DeliveryService(db, {} as any, {} as any, svc, {} as any, { emit: () => true } as any, {} as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const edge = process.env.EDGE_MODE;

  beforeAll(() => {
    delete process.env.EDGE_MODE;
  });
  afterAll(async () => {
    if (edge !== undefined) process.env.EDGE_MODE = edge;
    else delete process.env.EDGE_MODE;
    if (empresas.length) {
      for (const t of ['cashback_vale', 'cashback_movimento', 'cashback_saldo', 'cashback_produto_valor', 'cashback_plano', 'pedido_externo'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  /** Uma empresa nova com o plano de 10% sobre o total. */
  async function empresa(nome: string) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste canais sem cashback — ${nome}`]))[0].id as string;
    empresas.push(t);
    await q(`insert into cashback_plano (tenant_id, tipo, ativo, percentual, base, prazo_resgate_dias) values ($1, 'valor', true, '10', 'total', 30)`, [t]);
    return t;
  }
  /** Um pedido aceito do canal, com o telefone que o canal mandou. */
  async function pedido(t: string, canal: string, tel: string, total = 100) {
    const [p] = await q(
      `insert into pedido_externo (tenant_id, canal, external_id, status, tipo, itens, total, taxa_entrega, cliente_nome, cliente_telefone)
       values ($1, $2, $3, 'confirmado', 'entrega', '[]'::jsonb, $4, 0, 'Lia', $5) returning id`,
      [t, canal, randomUUID(), total, tel],
    );
    const [row] = await db.select().from(schema.pedidoExterno).where(eq(schema.pedidoExterno.id, p.id));
    return row;
  }
  const saldo = async (t: string, tel: string) =>
    Number((await q(`select saldo from cashback_saldo where tenant_id = $1 and telefone = $2 and tipo = 'valor'`, [t, tel]))[0]?.saldo ?? 0);
  const lancamentos = async (t: string, pedidoId: string) =>
    (await q(
      `select origem, delta::float8 as delta from cashback_movimento where tenant_id = $1 and pedido_id = $2 order by criado_em, origem`,
      [t, pedidoId],
    )) as { origem: string; delta: number }[];

  it('o aceite do pedido do Anota AI e do iFood não credita; o do cardápio e o da 99 (com o celular) creditam', async () => {
    const t = await empresa('aceite');
    const anota = await pedido(t, 'anotaai', '21966661001');
    const ifood = await pedido(t, 'ifood', '08007050500');
    const card = await pedido(t, 'cardapio', '21966661002');
    const da99 = await pedido(t, '99food', '21966661003');
    expect(await delivery.telefoneDoCashback(t, anota)).toBeNull();
    expect(await delivery.telefoneDoCashback(t, ifood)).toBeNull();
    for (const row of [anota, ifood, card, da99]) await delivery.creditarCashbackDoPedido(t, row);
    expect(await lancamentos(t, anota.id)).toEqual([]);
    expect(await lancamentos(t, ifood.id)).toEqual([]);
    expect(await lancamentos(t, card.id)).toEqual([{ origem: 'credito', delta: 10 }]);
    expect(await lancamentos(t, da99.id)).toEqual([{ origem: 'credito', delta: 10 }]);
    expect(await saldo(t, '08007050500')).toBe(0);
  });

  it('a nuvem tira o crédito que o servidor da loja ainda deu ao Anota AI e ao iFood — uma vez só, e o cancelamento depois não tira de novo', async () => {
    const t = await empresa('rotina');
    const tel = '21966661011';
    const anota = await pedido(t, 'anotaai', tel);
    const ifood = await pedido(t, 'ifood', '08007050501');
    const card = await pedido(t, 'cardapio', tel, 50);
    // O crédito como o servidor da loja de versão antiga grava (direto no extrato, sem a regra dos canais).
    await svc.creditarPedido(t, { telefone: tel, pedidoId: anota.id, total: 100 });
    await svc.creditarPedido(t, { telefone: '08007050501', pedidoId: ifood.id, total: 80 });
    await svc.creditarPedido(t, { telefone: tel, pedidoId: card.id, total: 50 });
    expect(await saldo(t, tel)).toBe(15);

    // O servidor da loja nunca tira (a nuvem tira e o estorno desce pelo extrato).
    process.env.EDGE_MODE = 'true';
    try {
      expect(await svc.tirarCreditosDosCanaisSemCashback(t)).toBe(0);
    } finally {
      delete process.env.EDGE_MODE;
    }

    expect(await svc.tirarCreditosDosCanaisSemCashback(t)).toBe(2);
    expect(await svc.tirarCreditosDosCanaisSemCashback(t)).toBe(0); // de novo: nada
    expect(await lancamentos(t, anota.id)).toEqual([{ origem: 'credito', delta: 10 }, { origem: 'estorno', delta: -10 }]);
    expect(await lancamentos(t, ifood.id)).toEqual([{ origem: 'credito', delta: 8 }, { origem: 'estorno', delta: -8 }]);
    expect(await lancamentos(t, card.id)).toEqual([{ origem: 'credito', delta: 5 }]); // o do cardápio fica
    expect(await saldo(t, tel)).toBe(5);
    expect(await saldo(t, '08007050501')).toBe(0);
    // O estorno tem o id do cancelamento: o pedido do Anota AI cancelado depois não tira outra vez.
    const [estorno] = await q(`select id from cashback_movimento where tenant_id = $1 and pedido_id = $2 and origem = 'estorno'`, [t, anota.id]);
    expect(estorno.id).toBe(uuidDeChave('cashback-estorno', t, anota.id, 'valor'));
    await svc.estornarPedido(t, anota.id, tel, false);
    expect(await lancamentos(t, anota.id)).toEqual([{ origem: 'credito', delta: 10 }, { origem: 'estorno', delta: -10 }]);
    expect(await saldo(t, tel)).toBe(5);
  });

  it('o crédito de antes do "zerado pela loja" do mesmo telefone fica de fora da rotina (a 608 já tirou o saldo inteiro)', async () => {
    const t = await empresa('antes do zerado');
    const tel = '21966661021';
    const anota = await pedido(t, 'anotaai', tel);
    await svc.creditarPedido(t, { telefone: tel, pedidoId: anota.id, total: 100 });
    await q(
      `insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, criado_em)
       values ($1, $2, 'valor', -10, 'zerado_pela_loja', clock_timestamp() + interval '1 second')`,
      [t, tel],
    );
    expect(await saldo(t, tel)).toBe(0);
    expect(await svc.tirarCreditosDosCanaisSemCashback(t)).toBe(0);
    expect(await lancamentos(t, anota.id)).toEqual([{ origem: 'credito', delta: 10 }]);
    // O crédito que chega DEPOIS do zerado (o servidor da loja ainda na versão antiga) sai.
    const outro = await pedido(t, 'anotaai', tel);
    await q(
      `insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, pedido_id, criado_em)
       values ($1, $2, 'valor', 4, 'credito', $3, clock_timestamp() + interval '2 seconds')`,
      [t, tel, outro.id],
    );
    expect(await svc.tirarCreditosDosCanaisSemCashback(t)).toBe(1);
    expect(await saldo(t, tel)).toBe(0);
  });

  it('a alteração do pedido passa pela regra antes do recálculo do cashback (o Anota AI e o iFood nem recalculam)', () => {
    // O pedido do Anota AI pode ser alterado pela equipe no Regem (`podeAlterarNoCanal`); sem a regra, o recálculo da alteração
    // creditava o pedido inteiro (o pedido não tinha crédito: "antes" 0). A linha da porta, conferida no arquivo (LIC-855).
    const fonte = readFileSync(join(__dirname, '../delivery/delivery.service.ts'), 'utf8');
    expect(fonte).toMatch(/!canalGanhaCashback\(atual\.canal\)\s*\?\s*null\s*:\s*await this\.cashback\.ajustarPedidoAlterado\(/);
    expect(fonte.split('this.cashback.ajustarPedidoAlterado(').length - 1).toBe(1);
  });

  it('migration 608: zera o saldo de cada telefone uma vez só, até o corte; quem devia e o que veio depois do corte ficam; a outra empresa não muda', async () => {
    const t = await empresa('migration 608');
    const outra = await empresa('outra empresa');
    const [comSaldo, semSaldo, devendo, depois] = ['21966661041', '21966661042', '21966661043', '21966661044'];
    const mov = (tenant: string, tel: string, delta: number, origem: string, quando = 'now()') =>
      q(`insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, criado_em) values ($1, $2, 'valor', $3, $4, ${quando})`, [
        tenant, tel, delta, origem,
      ]);
    await mov(t, comSaldo, 10, 'credito', "now() - interval '3 days'");
    await mov(t, comSaldo, -3, 'resgate', "now() - interval '2 days'");
    await mov(t, semSaldo, 5, 'credito', "now() - interval '3 days'");
    await mov(t, semSaldo, -5, 'resgate', "now() - interval '2 days'");
    await mov(t, devendo, -2, 'estorno', "now() - interval '2 days'");
    await mov(t, depois, 4, 'credito', "now() - interval '1 day'");
    await mov(t, depois, 6, 'credito', "now() + interval '2 hours'"); // depois do corte
    await mov(outra, comSaldo, 9, 'credito', "now() - interval '1 day'");
    const [ultimo] = await q(
      `select id from cashback_movimento where tenant_id = $1 and telefone = $2 order by criado_em desc, id desc limit 1`,
      [t, comSaldo],
    );

    const arquivo = migracao608(t, "now() + interval '1 hour'");
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(arquivo);
      await c.query(arquivo); // de novo: nada a mais
      const lancados = (
        await c.query(
          `select telefone, id, delta::float8 as delta from cashback_movimento where tenant_id = $1 and origem = 'zerado_pela_loja' order by telefone`,
          [t],
        )
      ).rows;
      expect(lancados).toEqual([
        { telefone: comSaldo, id: uuidDeChave('cashback-zerado-pela-loja', t, comSaldo, 'valor', ultimo.id), delta: -7 },
        { telefone: depois, id: expect.any(String), delta: -4 },
      ]);
      const saldos = (
        await c.query(`select telefone, saldo::float8 as s from cashback_saldo where tenant_id = $1 and tipo = 'valor' order by telefone`, [t])
      ).rows;
      expect(saldos).toEqual([
        { telefone: comSaldo, s: 0 },
        { telefone: semSaldo, s: 0 },
        { telefone: devendo, s: 0 },
        { telefone: depois, s: 6 }, // o crédito depois do corte fica
      ]);
      // A dívida não vira crédito (a 608 só zera saldo acima de zero; a dívida é da rotina do "zerado").
      expect((await c.query(`select count(*)::int as n from cashback_movimento where tenant_id = $1 and telefone = $2`, [t, devendo])).rows[0].n).toBe(1);
      const daOutra = (await c.query(`select saldo::float8 as s from cashback_saldo where tenant_id = $1`, [outra])).rows;
      expect(daOutra).toEqual([{ s: 9 }]);
    } finally {
      await c.query('rollback').catch(() => {});
      c.release();
    }
  });
});
