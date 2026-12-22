import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Pool } from 'pg';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { gorjetaDoDetalhe } from '../../common/faturamento';
import { DeliveryService } from '../delivery/delivery.service';
import { CashbackService } from './cashback.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE PROMOÇÕES, RODADA 1 (04/12/2026) — os achados do CASHBACK, contra o Postgres e com o serviço de verdade:
//  • R1-07: o crédito novo não reativa o saldo que já venceu (o "venceu" entra antes, sob a trava do saldo) — R$ 10 com o
//    crédito antes ou depois da rotina; o saldo AINDA válido continua renovando a data (decisão 2B);
//  • R1-08: pontos por gasto em centavos — 23,69 / 23,70 / 23,71 na faixa de R$ 7,90 dão 2 / 3 / 3 (antes 23,70 dava 2);
//  • R1-09: a base do cashback é sem a gorjeta — R$ 100 + frete R$ 10 + gorjeta R$ 20 num plano de 10% dão R$ 11 (R$ 10 sem
//    o frete), no crédito do pedido aceito e no recálculo do pedido alterado;
//  • R1-10: um plano por tipo, o de MAIOR percentual, o mesmo na previsão e no crédito; o segundo plano ativo do mesmo tipo
//    é recusado no servidor (409);
//  • R1-12: o período do extrato de resgates é de dias da operação (Brasília), com o banco em UTC, fim exclusivo.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('promo-r1-pg.spec (cashback): sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('cashback — achados da auditoria de Promoções R1 (Postgres real)', () => {
  // A sessão em UTC (V46): o servidor da nuvem roda assim; o período do relatório não pode depender do fuso da sessão.
  const pool = new Pool({ connectionString: URL_PG, options: '-c timezone=UTC' });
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
      for (const t of ['cashback_movimento', 'cashback_saldo', 'cashback_produto_valor', 'cashback_plano', 'pedido_externo'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  /** Uma empresa nova (cada teste com a sua: a regra de "um plano por tipo" vale por empresa). */
  async function empresa(nome: string) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste promo R1 — ${nome}`]))[0].id as string;
    empresas.push(t);
    return t;
  }
  async function planoValor(t: string, percentual: number, extra: { base?: string; prazo?: number | null; criadoHaDias?: number } = {}) {
    return (
      await q(
        `insert into cashback_plano (tenant_id, tipo, ativo, percentual, base, prazo_resgate_dias, criado_em)
         values ($1, 'valor', true, $2, $3, $4, now() - make_interval(days => $5::int)) returning id`,
        [t, String(percentual), extra.base ?? 'total', extra.prazo === undefined ? 30 : extra.prazo, extra.criadoHaDias ?? 0],
      )
    )[0].id as string;
  }
  const saldo = async (t: string, tel: string, tipo = 'valor') =>
    Number((await q(`select saldo from cashback_saldo where tenant_id = $1 and telefone = $2 and tipo = $3`, [t, tel, tipo]))[0]?.saldo ?? 0);
  const creditosDoPedido = async (t: string, pedidoId: string) =>
    (await q(
      `select tipo, delta::float8 as delta from cashback_movimento where tenant_id = $1 and pedido_id = $2 and origem = 'credito' order by tipo`,
      [t, pedidoId],
    )) as { tipo: string; delta: number }[];

  it('PROMO-R1-07: o crédito novo não reativa o saldo vencido — R$ 10 com o crédito antes ou depois da rotina; o saldo válido renova', async () => {
    const t = await empresa('R1-07');
    const plano = await planoValor(t, 10, { prazo: 30 });
    /** R$ 20 de um crédito antigo, com a data do saldo já passada (a rotina ainda não rodou). */
    const comVinteVencidos = async (tel: string) => {
      await q(
        `insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, plano_id, criado_em)
         values ($1, $2, 'valor', 20, 'credito', $3, now() - interval '40 days')`,
        [t, tel, plano],
      );
      await q(`update cashback_saldo set expira_em = now() - interval '1 day' where tenant_id = $1 and telefone = $2`, [t, tel]);
    };
    // A: o crédito chega ANTES da rotina (antes: o crédito renovava a data e os R$ 20 vencidos voltavam — R$ 30).
    await comVinteVencidos('21966660001');
    await svc.creditarPedido(t, { telefone: '21966660001', pedidoId: randomUUID(), total: 100 });
    expect(await saldo(t, '21966660001')).toBe(10);
    expect((await svc.saldoCliente(t, '21966660001')).valor).toBe(10);
    // B: a rotina primeiro, depois o crédito — o mesmo resultado.
    await comVinteVencidos('21966660002');
    await svc.expirarVencidos(t);
    await svc.creditarPedido(t, { telefone: '21966660002', pedidoId: randomUUID(), total: 100 });
    expect(await saldo(t, '21966660002')).toBe(10);
    // O "venceu" de A é o MESMO da rotina (a rotina depois não lança outro).
    expect(await svc.expirarVencidos(t)).toBe(0);
    const [{ n }] = await q(`select count(*)::int n from cashback_movimento where tenant_id = $1 and telefone = '21966660001' and origem = 'expiracao'`, [t]);
    expect(n).toBe(1);
    // C: saldo AINDA válido (vence amanhã) — o crédito soma e renova a data (decisão 2B: cada crédito renova).
    await q(
      `insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, plano_id) values ($1, '21966660003', 'valor', 20, 'credito', $2)`,
      [t, plano],
    );
    await q(`update cashback_saldo set expira_em = now() + interval '1 day' where tenant_id = $1 and telefone = '21966660003'`, [t]);
    await svc.creditarPedido(t, { telefone: '21966660003', pedidoId: randomUUID(), total: 100 });
    expect(await saldo(t, '21966660003')).toBe(30);
    const [{ dias }] = await q(
      `select extract(epoch from (expira_em - now())) / 86400 as dias from cashback_saldo where tenant_id = $1 and telefone = '21966660003'`,
      [t],
    );
    expect(Number(dias)).toBeGreaterThan(29);
  });

  it('PROMO-R1-08: pontos em centavos — 23,69 / 23,70 / 23,71 na faixa de R$ 7,90 dão 2 / 3 / 3, na previsão e no extrato', async () => {
    const t = await empresa('R1-08');
    await q(`insert into cashback_plano (tenant_id, tipo, ativo, regras) values ($1, 'pontos', true, $2::jsonb)`, [
      t,
      JSON.stringify([{ reais: 7.9, pontos: 1 }]),
    ]);
    expect((await svc.previsaoDoCredito(t, 23.69)).pontos).toBe(2);
    expect((await svc.previsaoDoCredito(t, 23.7)).pontos).toBe(3); // antes 2 (23,70 ÷ 7,90 = 2,9999… em float)
    expect((await svc.previsaoDoCredito(t, 23.71)).pontos).toBe(3);
    expect(CashbackService.pontosPorGasto([{ reais: 7.9, pontos: 1 }], 23.7)).toBe(3);
    const pedidos: Record<string, string> = { '23.69': randomUUID(), '23.70': randomUUID(), '23.71': randomUUID() };
    for (const [total, pedidoId] of Object.entries(pedidos))
      await svc.creditarPedido(t, { telefone: '21966660010', pedidoId, total: Number(total) });
    expect(await creditosDoPedido(t, pedidos['23.69'])).toEqual([{ tipo: 'pontos', delta: 2 }]);
    expect(await creditosDoPedido(t, pedidos['23.70'])).toEqual([{ tipo: 'pontos', delta: 3 }]);
    expect(await creditosDoPedido(t, pedidos['23.71'])).toEqual([{ tipo: 'pontos', delta: 3 }]);
    expect(await saldo(t, '21966660010', 'pontos')).toBe(8);
  });

  it('PROMO-R1-09: a gorjeta fica fora da base — R$ 100 + frete R$ 10 (+ gorjeta R$ 20) num plano de 10% dão R$ 11, e R$ 10 sem o frete', async () => {
    // O detalhe das taxas como o adaptador do Anota Aí grava (`waiter_tip`, a gorjeta do garçom).
    const detalhe = [{ tipo: 'waiter_tip', rotulo: 'Taxa do garçom', valor: 20 }];
    expect(gorjetaDoDetalhe(detalhe)).toBe(20);
    expect(gorjetaDoDetalhe([{ tipo: 'TIP', valor: 1.1 }, { tipo: 'service_fee', valor: 3 }, { tipo: 'gorjeta', valor: 2.2 }])).toBe(3.3);
    expect(gorjetaDoDetalhe(null)).toBe(0);
    for (const [base, esperado] of [['total', 11], ['sem_frete', 10]] as const) {
      const t = await empresa(`R1-09 ${base}`);
      await planoValor(t, 10, { base });
      // sem gorjeta (R$ 110) e com R$ 20 de gorjeta (R$ 130): o mesmo cashback
      expect((await svc.previsaoDoCredito(t, 110, 10)).valor).toBe(esperado);
      expect((await svc.previsaoDoCredito(t, 130, 10, 20)).valor).toBe(esperado);
      // O CRÉDITO do pedido aceito, pelo caminho do delivery (a gorjeta sai do `taxas_extras_detalhe` gravado). O canal é o
      // cardápio: o pedido do Anota AI não ganha o cashback do Regem desde 21/12/2026 (`canais-sem-cashback.ts`).
      const [ped] = await q(
        `insert into pedido_externo (tenant_id, canal, external_id, status, tipo, itens, total, taxa_entrega, taxas_extras_detalhe, cliente_nome, cliente_telefone)
         values ($1, 'cardapio', $2, 'confirmado', 'entrega', '[]'::jsonb, 130, 10, $3::jsonb, 'Bia', '21966660020') returning id`,
        [t, randomUUID(), JSON.stringify(detalhe)],
      );
      const [row] = await db.select().from(schema.pedidoExterno).where(eq(schema.pedidoExterno.id, ped.id));
      const delivery: any = new DeliveryService(db, {} as any, {} as any, svc, {} as any, { emit: () => true } as any, {} as any);
      await delivery.creditarCashbackDoPedido(t, row);
      expect(await creditosDoPedido(t, ped.id)).toEqual([{ tipo: 'valor', delta: esperado }]); // antes R$ 13 / R$ 12
      // O RECÁLCULO do pedido alterado (o total segue com a gorjeta): nada muda.
      const alterado = await db.transaction((tx: any) =>
        svc.ajustarPedidoAlterado(tx, t, { pedidoId: ped.id, alteracaoId: randomUUID(), total: 130, taxaEntrega: 10, gorjeta: 20, telefone: '21966660020' }),
      );
      expect(alterado).toEqual({ antes: esperado, depois: esperado });
    }
  });

  it('PROMO-R1-10: um plano por tipo — o de MAIOR percentual, o mesmo na previsão e no crédito; o segundo ativo do mesmo tipo é recusado (409)', async () => {
    const t = await empresa('R1-10');
    // Dois planos em valor já valendo (o cadastro antigo ou a cópia que chegou pelo sincronismo): 5% (mais antigo) e 10%.
    await planoValor(t, 5, { criadoHaDias: 10 });
    await planoValor(t, 10, { criadoHaDias: 1 });
    expect(await svc.previsaoDoCredito(t, 100)).toEqual({ valor: 10, pontos: 0 }); // antes R$ 15 (somava)
    const pedidoId = randomUUID();
    await svc.creditarPedido(t, { telefone: '21966660030', pedidoId, total: 100 });
    await svc.creditarPedido(t, { telefone: '21966660030', pedidoId, total: 100 }); // repetido: nada a mais
    expect(await creditosDoPedido(t, pedidoId)).toEqual([{ tipo: 'valor', delta: 10 }]); // antes o primeiro do banco (5 ou 10)
    // Empate no percentual: vale o mais antigo (o crédito e a previsão escolhem o mesmo).
    const planos = [
      { id: 'b', tipo: 'valor', percentual: '8', criadoEm: new Date('2026-12-02') },
      { id: 'a', tipo: 'valor', percentual: '8', criadoEm: new Date('2026-12-01') },
      { id: 'p', tipo: 'pontos', regras: [{ reais: 10, pontos: 1 }], criadoEm: new Date('2026-12-03') },
    ];
    expect(CashbackService.planosQueValem(planos, 100).map((p: any) => p.id)).toEqual(['a', 'p']);

    // O SERVIDOR recusa o segundo plano valendo do mesmo tipo (a tela avisa antes, com o mesmo texto).
    const t2 = await empresa('R1-10 cadastro');
    const primeiro = await svc.salvarPlano(t2, null, { tipo: 'valor', percentual: 5 });
    const segundo = svc.salvarPlano(t2, null, { tipo: 'valor', percentual: 10 });
    await expect(segundo).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.salvarPlano(t2, null, { tipo: 'valor', percentual: 10 })).rejects.toThrow(CashbackService.mensagemDoSegundoPlano('valor'));
    // desligado pode; ligá-lo com o outro valendo, não; o outro tipo (pontos) pode
    const desligado = await svc.salvarPlano(t2, null, { tipo: 'valor', percentual: 10, ativo: false });
    await expect(svc.salvarPlano(t2, null, { id: desligado.id, tipo: 'valor', percentual: 10, ativo: true })).rejects.toBeInstanceOf(ConflictException);
    await svc.salvarPlano(t2, null, { tipo: 'pontos', regras: [{ reais: 10, pontos: 1 }] });
    // editar o próprio plano valendo não é "segundo plano"
    await svc.salvarPlano(t2, null, { id: primeiro.id, tipo: 'valor', percentual: 6 });
    // finalizado o primeiro, o outro liga
    await svc.finalizarPlano(t2, primeiro.id);
    await svc.salvarPlano(t2, null, { id: desligado.id, tipo: 'valor', percentual: 10, ativo: true });
    const [{ n }] = await q(`select count(*)::int n from cashback_plano where tenant_id = $1 and tipo = 'valor' and ativo and status = 'ativo'`, [t2]);
    expect(n).toBe(1);
  });

  it('PROMO-R1-12: o extrato de resgates de 04/12, com o banco em UTC, traz o resgate das 23h30 do dia 04 e não o das 23h30 do dia 03 (Brasília)', async () => {
    const t = await empresa('R1-12');
    const resgate = (quando: string) =>
      q(
        `insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, criado_em) values ($1, '21966660040', 'valor', -5, 'resgate', $2::timestamptz) returning id`,
        [t, quando],
      ).then((r) => r[0].id as string);
    const noDia03 = await resgate('2026-12-03 23:30:00-03');
    const noDia04 = await resgate('2026-12-04 23:30:00-03');
    const noDia05 = await resgate('2026-12-05 00:00:00-03'); // a meia-noite do dia seguinte fica FORA (fim exclusivo)
    expect((await svc.relatorioResgates(t, '2026-12-04', '2026-12-04')).map((m) => m.id)).toEqual([noDia04]);
    expect((await svc.relatorioResgates(t, '2026-12-03', '2026-12-04')).map((m) => m.id)).toEqual([noDia04, noDia03]);
    expect((await svc.relatorioResgates(t, '2026-12-05', undefined)).map((m) => m.id)).toEqual([noDia05]);
    // data impossível ou período invertido: 400 com o motivo, nunca "Invalid Date" no banco
    await expect(svc.relatorioResgates(t, '2026-13-01', '2026-12-04')).rejects.toThrow('AAAA-MM-DD');
    await expect(svc.relatorioResgates(t, '2026-12-05', '2026-12-04')).rejects.toThrow('depois do fim');
  });
});
