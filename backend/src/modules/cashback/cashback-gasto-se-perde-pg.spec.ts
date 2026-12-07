import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { uuidDeChave } from '../../common/id-deterministico';
import { CashbackService, type LancamentoDoExtrato } from './cashback.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DECISÃO DO DONO (07/12/2026) — "o cashback é perdido": o cashback ganho num pedido que depois é cancelado (ou baixado por uma
// alteração) e que o cliente JÁ GASTOU se perde; o estorno tira só o que AINDA está no saldo, e o saldo nunca fica devendo.
// Antes o estorno tirava o crédito inteiro: R$ 10 ganhos e gastos, o pedido cancelado dava −10, a soma do extrato ficava em −10
// (o saldo mostra R$ 0, mas é dívida) e os próximos R$ 10 ganhos em outros pedidos sumiam pagando essa dívida.
// E a migration 565 (só nuvem): os pedidos cancelados antigos com o cashback que nunca saiu ("pode eliminar o cashback gerado") —
// a MESMA conta do serviço (V74), conferida aqui contra `contasDoCreditoDoPedido`.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cashback-gasto-se-perde-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const l = (delta: number, origem: string, pedidoId: string | null = null): LancamentoDoExtrato => ({ delta: String(delta), origem, pedidoId });

describe('cashback — o que resta do crédito de um pedido (a conta pura)', () => {
  it('o gasto leva o crédito mais antigo; o que resta do pedido é o que ainda está no saldo', () => {
    // ganhou 10 e gastou 10: não resta nada (antes o estorno tirava 10 → dívida)
    expect(CashbackService.contasDoCreditoDoPedido([l(10, 'credito', 'p1'), l(-10, 'resgate', 'x')], 'p1')).toEqual({ vencida: 0, resta: 0 });
    // gastou 4: restam 6
    expect(CashbackService.contasDoCreditoDoPedido([l(10, 'credito', 'p1'), l(-4, 'resgate', 'x')], 'p1')).toEqual({ vencida: 0, resta: 600 });
    // R$ 10 antigos (p0), R$ 2 do pedido, gastou 2: o gasto levou o antigo — os 2 do pedido continuam no saldo
    expect(CashbackService.contasDoCreditoDoPedido([l(10, 'credito', 'p0'), l(2, 'credito', 'p1'), l(-2, 'resgate', 'x')], 'p1').resta).toBe(200);
    // R$ 10 antigos, R$ 2 do pedido, R$ 5 depois, gastou 12: os 2 do pedido foram gastos — o saldo de 5 é do pedido seguinte
    expect(
      CashbackService.contasDoCreditoDoPedido([l(10, 'credito', 'p0'), l(2, 'credito', 'p1'), l(5, 'credito', 'p2'), l(-12, 'resgate', 'x')], 'p1').resta,
    ).toBe(0);
    // a dívida antiga (de antes desta regra) é paga pela entrada seguinte: dos 15 do pedido, 10 pagaram a dívida
    expect(
      CashbackService.contasDoCreditoDoPedido([l(10, 'credito', 'p0'), l(-10, 'resgate', 'x'), l(-10, 'estorno', 'p0'), l(15, 'credito', 'p1')], 'p1').resta,
    ).toBe(500);
    // vencido: a parte vencida não "resta"
    expect(CashbackService.contasDoCreditoDoPedido([l(10, 'credito', 'p1'), l(-10, 'expiracao')], 'p1')).toEqual({ vencida: 1000, resta: 0 });
  });
});

descrever('cashback — o gasto se perde, o saldo nunca fica devendo (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db: any = drizzle(pool, { schema });
  const svc = new CashbackService(db);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const edge = process.env.EDGE_MODE;

  beforeAll(() => {
    delete process.env.EDGE_MODE;
  });
  afterAll(async () => {
    if (edge !== undefined) process.env.EDGE_MODE = edge;
    if (empresas.length) {
      for (const t of ['cashback_vale', 'cashback_movimento', 'cashback_saldo', 'cashback_produto_valor', 'cashback_plano', 'pedido_externo'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  async function empresa(nome: string) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste cashback gasto se perde — ${nome}`]))[0].id as string;
    empresas.push(t);
    await q(`insert into cashback_plano (tenant_id, tipo, ativo, percentual, base, prazo_resgate_dias) values ($1, 'valor', true, '10', 'total', 30)`, [t]);
    return t;
  }
  const somaDoExtrato = async (t: string, tel: string) =>
    Number((await q(`select coalesce(sum(delta), 0) as s from cashback_movimento where tenant_id = $1 and telefone = $2 and tipo = 'valor'`, [t, tel]))[0].s);
  const saldo = async (t: string, tel: string) =>
    Number((await q(`select saldo from cashback_saldo where tenant_id = $1 and telefone = $2 and tipo = 'valor'`, [t, tel]))[0]?.saldo ?? 0);
  const estornos = async (t: string, pedidoId: string) =>
    (await q(`select delta::float8 as d from cashback_movimento where tenant_id = $1 and pedido_id = $2 and origem = 'estorno' order by criado_em`, [t, pedidoId])).map(
      (r: any) => r.d,
    );
  const gastar = (t: string, tel: string, valor: number) => svc.consumir(t, tel, randomUUID(), valor, []);

  it('cancelado depois de gasto: nada sai, a soma não fica negativa e o crédito seguinte fica inteiro', async () => {
    const t = await empresa('gasto inteiro');
    const tel = '21966660701';
    const p1 = randomUUID();
    await svc.creditarPedido(t, { telefone: tel, pedidoId: p1, total: 100 }); // + R$ 10
    expect(await gastar(t, tel, 10)).toBe(true);
    await svc.estornarPedido(t, p1, undefined, true);
    expect(await estornos(t, p1)).toEqual([]); // antes: [−10] → dívida de 10
    expect(await somaDoExtrato(t, tel)).toBe(0);
    await svc.creditarPedido(t, { telefone: tel, pedidoId: randomUUID(), total: 50 }); // + R$ 5
    expect(await saldo(t, tel)).toBe(5); // antes: 0 (os 5 pagavam a dívida)
  });

  it('cancelado depois de gasto EM PARTE: sai só o que resta; repetir não tira de novo', async () => {
    const t = await empresa('gasto em parte');
    const tel = '21966660702';
    const p1 = randomUUID();
    await svc.creditarPedido(t, { telefone: tel, pedidoId: p1, total: 100 }); // + R$ 10
    expect(await gastar(t, tel, 4)).toBe(true);
    await svc.estornarPedido(t, p1, undefined, true);
    await svc.estornarPedido(t, p1, undefined, true);
    expect(await estornos(t, p1)).toEqual([-6]);
    expect(await saldo(t, tel)).toBe(0);
    expect(await somaDoExtrato(t, tel)).toBe(0);
  });

  it('o gasto leva o crédito mais antigo: o cashback do pedido cancelado que ficou no saldo sai; o que foi gasto, não', async () => {
    const t = await empresa('mais antigo');
    const tel = '21966660703';
    const p0 = randomUUID();
    const p1 = randomUUID();
    const p2 = randomUUID();
    await svc.creditarPedido(t, { telefone: tel, pedidoId: p0, total: 100 }); // + 10
    await svc.creditarPedido(t, { telefone: tel, pedidoId: p1, total: 20 }); // + 2
    await svc.creditarPedido(t, { telefone: tel, pedidoId: p2, total: 50 }); // + 5
    expect(await gastar(t, tel, 12)).toBe(true); // leva os 10 de p0 e os 2 de p1
    await svc.estornarPedido(t, p1, undefined, true);
    expect(await estornos(t, p1)).toEqual([]);
    expect(await saldo(t, tel)).toBe(5); // os 5 de p2 ficam (antes: 3 — p2 pagava a dívida de p1)
    await svc.estornarPedido(t, p2, undefined, true);
    expect(await estornos(t, p2)).toEqual([-5]); // o de p2 ainda estava no saldo
    expect(await saldo(t, tel)).toBe(0);
  });

  it('a alteração que baixa o pedido tira só o que resta do crédito dele — o gasto se perde ali também', async () => {
    const t = await empresa('alteração');
    const tel = '21966660704';
    const p1 = randomUUID();
    await svc.creditarPedido(t, { telefone: tel, pedidoId: p1, total: 100 }); // + 10
    expect(await gastar(t, tel, 7)).toBe(true); // restam 3 do pedido
    // o pedido cai para R$ 40 (o crédito certo seria 4: −6), mas só restam 3
    const r = await svc.ajustarPedidoAlterado(db, t, { pedidoId: p1, alteracaoId: randomUUID(), total: 40, taxaEntrega: 0, telefone: tel });
    expect(r).toEqual({ antes: 10, depois: 7 });
    expect(await saldo(t, tel)).toBe(0);
    expect(await somaDoExtrato(t, tel)).toBe(0);
    // e o cancelamento depois não tira mais nada
    await svc.estornarPedido(t, p1, undefined, true);
    expect(await somaDoExtrato(t, tel)).toBe(0);
    // a alteração com o crédito ainda no saldo tira tudo o que pede
    const tel2 = '21966660705';
    const p2 = randomUUID();
    await svc.creditarPedido(t, { telefone: tel2, pedidoId: p2, total: 100 });
    const r2 = await svc.ajustarPedidoAlterado(db, t, { pedidoId: p2, alteracaoId: randomUUID(), total: 40, taxaEntrega: 0, telefone: tel2 });
    expect(r2).toEqual({ antes: 10, depois: 4 });
    expect(await saldo(t, tel2)).toBe(4);
  });

  it('migration 565: os pedidos cancelados antigos perdem só o que resta no saldo — a mesma conta do serviço (V74), uma vez só', async () => {
    const t = await empresa('migration 565');
    const pedido = async (status: string) =>
      (await q(`insert into pedido_externo (tenant_id, canal, tipo, status, total, itens) values ($1, 'cardapio', 'entrega', $2, 100, '[]'::jsonb) returning id`, [
        t,
        status,
      ]))[0].id as string;
    // Os lançamentos direto no extrato, como o cancelamento antigo deixava (sem estorno); o gatilho refaz o saldo.
    let seq = 0;
    const lancar = async (tel: string, delta: number, origem: string, pedidoId: string | null = null) =>
      q(
        `insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, pedido_id, criado_em)
         values ($1, $2, 'valor', $3, $4, $5, now() - make_interval(secs => $6::int))`,
        [t, tel, String(delta), origem, pedidoId, 1000 - ++seq],
      );
    const [inteiro, gasto, parte, vencido, concluido, jaEstornado, vencePendente] = [
      await pedido('cancelado'),
      await pedido('cancelado'),
      await pedido('cancelado'),
      await pedido('cancelado'),
      await pedido('concluido'),
      await pedido('cancelado'),
      await pedido('cancelado'),
    ];
    const A = '21966660711'; // um cancelado intacto e um concluído
    const B = '21966660712'; // cancelado gasto inteiro + cancelado gasto em parte
    const C = '21966660713'; // cancelado vencido + o já estornado
    const D = '21966660714'; // cancelado com a data do saldo passada e a rotina sem passar
    await lancar(A, 5, 'credito', inteiro);
    await lancar(A, 6, 'credito', concluido);
    await lancar(B, 4, 'credito', gasto);
    await lancar(B, -4, 'resgate');
    await lancar(B, 10, 'credito', parte);
    await lancar(B, -3, 'resgate');
    await lancar(C, 8, 'credito', vencido);
    await lancar(C, -8, 'expiracao');
    await lancar(C, 2, 'credito', jaEstornado);
    await q(
      `insert into cashback_movimento (id, tenant_id, telefone, tipo, delta, origem, pedido_id) values ($1, $2, $3, 'valor', '-2', 'estorno', $4)`,
      [uuidDeChave('cashback-estorno', t, jaEstornado, 'valor'), t, C, jaEstornado],
    );
    await lancar(D, 9, 'credito', vencePendente);
    await q(`update cashback_saldo set expira_em = now() - interval '1 day' where tenant_id = $1 and telefone = $2`, [t, D]);

    // O que o serviço tiraria de cada pedido, pela conta dele sobre o extrato de antes (D: com o "venceu" que a rotina lançaria).
    const extrato = async (tel: string): Promise<LancamentoDoExtrato[]> =>
      (await q(`select delta, origem, pedido_id from cashback_movimento where tenant_id = $1 and telefone = $2 order by criado_em, id`, [t, tel])).map(
        (r: any) => ({ delta: r.delta, origem: r.origem, pedidoId: r.pedido_id }),
      );
    const esperado = async (tel: string, p: string, credito: number, comVenceu = 0) => {
      const ext = [...(await extrato(tel)), ...(comVenceu ? [l(-comVenceu, 'expiracao')] : [])];
      const c = CashbackService.contasDoCreditoDoPedido(ext, p);
      return Math.max(0, Math.min(credito - c.vencida, c.resta)) / 100;
    };
    const conta = {
      inteiro: await esperado(A, inteiro, 500),
      gasto: await esperado(B, gasto, 400),
      parte: await esperado(B, parte, 1000),
      vencido: await esperado(C, vencido, 800),
      vencePendente: await esperado(D, vencePendente, 900, 9),
    };
    expect(conta).toEqual({ inteiro: 5, gasto: 0, parte: 7, vencido: 0, vencePendente: 0 });

    // A migration age em TODAS as empresas: numa transação desfeita no fim (o banco do CI é dividido entre as suítes).
    const arquivo = readFileSync(join(__dirname, '../../../../database/migrations/565_cashback_pedidos_cancelados.sql'), 'utf8');
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(arquivo);
      await c.query(arquivo); // de novo: nada a mais
      const lidos = async (p: string) =>
        (await c.query(`select id, delta::float8 as d from cashback_movimento where tenant_id = $1 and pedido_id = $2 and origem = 'estorno'`, [t, p])).rows;
      const [ei, eg, ep, ev, ec, ej, ed] = [
        await lidos(inteiro),
        await lidos(gasto),
        await lidos(parte),
        await lidos(vencido),
        await lidos(concluido),
        await lidos(jaEstornado),
        await lidos(vencePendente),
      ];
      expect(ei).toEqual([{ id: uuidDeChave('cashback-estorno', t, inteiro, 'valor'), d: -conta.inteiro }]);
      expect(eg).toEqual([]);
      expect(ep).toEqual([{ id: uuidDeChave('cashback-estorno', t, parte, 'valor'), d: -conta.parte }]);
      expect(ev).toEqual([]);
      expect(ec).toEqual([]); // o concluído não se toca
      expect(ej.map((x: any) => x.d)).toEqual([-2]); // o já estornado não ganha outro
      expect(ed).toEqual([]);
      // D: o "venceu" que a rotina lançaria entrou, com o id dela; o saldo foi a zero
      const [venceu] = (await c.query(`select count(*)::int as n from cashback_movimento where tenant_id = $1 and telefone = $2 and origem = 'expiracao'`, [t, D])).rows;
      expect(venceu.n).toBe(1);
      // Nenhum telefone da empresa ficou devendo, e os saldos são os do extrato
      const somas = (
        await c.query(
          `select telefone, sum(delta)::float8 as s from cashback_movimento where tenant_id = $1 group by telefone order by telefone`,
          [t],
        )
      ).rows;
      expect(somas).toEqual([
        { telefone: A, s: 6 },
        { telefone: B, s: 0 },
        { telefone: C, s: 0 },
        { telefone: D, s: 0 },
      ]);
    } finally {
      await c.query('rollback').catch(() => {});
      c.release();
    }
  });
});
