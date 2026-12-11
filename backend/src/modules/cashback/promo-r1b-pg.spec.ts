import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CashbackService, type LancamentoDoExtrato } from './cashback.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE PROMOÇÕES, RODADA 1 — 2º PDF (06/12/2026), frente A (cashback, pontos e vales), com o serviço de verdade:
//  • R1-27: o estorno do pedido cancelado não tira de novo a parte do crédito que JÁ VENCEU — R$ 10 ganhos, vencidos sem uso e o
//    pedido cancelado davam +10, −10 (venceu), −10 (estorno): a soma em −10 comia o crédito seguinte de R$ 5 (saldo R$ 0);
//  • R1-29: o resgate de pontos por vale é UMA transação — a falha ao gravar o vale não gasta os pontos; a mesma intenção (chave)
//    repetida resgata uma vez só;
//  • R2-01 (2º PDF da R2, 11/12/2026): o plano desligado, finalizado ou removido depois do resgate não impede o reenvio da mesma
//    chave de devolver o vale da 1ª (antes, 404 com o vale já gravado e usável); a chave inédita segue recusada;
//  • R1-46: o crédito novo não encurta a validade que o saldo já tinha — o plano reduzido de 30 para 3 dias não tira 27 dias dos
//    R$ 10 já ganhos (o gatilho do extrato é o dono da validade).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('promo-r1b-pg.spec (cashback): sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

describe('cashback — a parte vencida do crédito de um pedido (PROMO-R1-27, a conta pura)', () => {
  const l = (delta: number, origem: string, pedidoId: string | null = null): LancamentoDoExtrato => ({ delta: String(delta), origem, pedidoId });
  const P1 = 'p1';
  it('o "venceu" leva o crédito inteiro que sobrou; o resgate e o "venceu" levam o mais antigo primeiro', () => {
    expect(CashbackService.parteVencidaDoCredito([l(10, 'credito', P1), l(-10, 'expiracao')], P1)).toBe(1000);
    // R$ 4 gastos antes de vencer: vencem só R$ 6 do pedido
    expect(CashbackService.parteVencidaDoCredito([l(10, 'credito', P1), l(-4, 'resgate', 'x'), l(-6, 'expiracao')], P1)).toBe(600);
    // o resgate leva primeiro o crédito mais antigo (P0): o de P1 vence inteiro
    expect(
      CashbackService.parteVencidaDoCredito([l(20, 'credito', 'p0'), l(10, 'credito', P1), l(-15, 'resgate', 'x'), l(-15, 'expiracao')], P1),
    ).toBe(1000);
    // sem vencimento depois do crédito: nada venceu
    expect(CashbackService.parteVencidaDoCredito([l(-5, 'expiracao'), l(10, 'credito', P1), l(-3, 'resgate', 'x')], P1)).toBe(0);
    // o crédito já estornado não vence (o estorno leva primeiro o crédito do próprio pedido)
    expect(CashbackService.parteVencidaDoCredito([l(5, 'credito', 'p0'), l(10, 'credito', P1), l(-10, 'estorno', P1), l(-5, 'expiracao')], P1)).toBe(0);
  });
  it('a dívida (soma negativa) é paga pela entrada seguinte antes de virar saldo; a devolução do gasto não é "do pedido"; pontos', () => {
    // P0: ganhou 10, gastou 10, o pedido foi cancelado (−10): dívida de 10. P1 ganha 15: 10 pagam a dívida, 5 viram saldo e vencem.
    expect(
      CashbackService.parteVencidaDoCredito(
        [l(10, 'credito', 'p0'), l(-10, 'resgate', 'x'), l(-10, 'estorno', 'p0'), l(15, 'credito', P1), l(-5, 'expiracao')],
        P1,
      ),
    ).toBe(500);
    // R$ 3 do saldo usados no próprio P1 e devolvidos no cancelamento: a devolução é saldo comum — do "venceu" de 10, 7 eram de P1
    expect(
      CashbackService.parteVencidaDoCredito([l(10, 'credito', P1), l(-3, 'resgate', P1), l(3, 'estorno_devolucao', P1), l(-10, 'expiracao')], P1),
    ).toBe(700);
    // pontos: centésimos de ponto
    expect(CashbackService.parteVencidaDoCredito([l(3, 'credito', P1), l(-3, 'expiracao')], P1)).toBe(300);
  });
});

/** O banco com a gravação do VALE recusada (a falha do PDF) — direto ou dentro da transação. */
function comFalhaNoVale(base: any): any {
  const embrulhar = (alvo: any): any =>
    new Proxy(alvo, {
      get(o, k) {
        if (k === 'insert')
          return (tabela: any) => {
            if (tabela === schema.cashbackVale) throw new Error('falha simulada ao gravar o vale');
            return o.insert(tabela);
          };
        if (k === 'transaction') return (fn: any, ...resto: any[]) => o.transaction((tx: any) => fn(embrulhar(tx)), ...resto);
        const v = o[k];
        return typeof v === 'function' ? v.bind(o) : v;
      },
    });
  return embrulhar(base);
}

/** O resgate com a chave da intenção (o 4º argumento) — chamado sem o tipo para rodar também contra o código antigo (V137). */
const resgatar = (s: CashbackService, ...a: unknown[]): Promise<any> => (s.resgatarProduto as (...x: unknown[]) => Promise<any>).apply(s, a);

descrever('cashback — achados da auditoria de Promoções R1b, frente A (Postgres real)', () => {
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
      for (const t of ['cashback_vale', 'cashback_movimento', 'cashback_saldo', 'cashback_produto_valor', 'cashback_plano', 'produto'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  async function empresa(nome: string) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste promo R1b A — ${nome}`]))[0].id as string;
    empresas.push(t);
    return t;
  }
  async function planoValor(t: string, percentual: number, prazo: number | null) {
    return (
      await q(`insert into cashback_plano (tenant_id, tipo, ativo, percentual, base, prazo_resgate_dias) values ($1, 'valor', true, $2, 'total', $3) returning id`, [
        t,
        String(percentual),
        prazo,
      ])
    )[0].id as string;
  }
  const saldo = async (t: string, tel: string, tipo = 'valor') =>
    Number((await q(`select saldo from cashback_saldo where tenant_id = $1 and telefone = $2 and tipo = $3`, [t, tel, tipo]))[0]?.saldo ?? 0);
  const somaDoExtrato = async (t: string, tel: string, tipo = 'valor') =>
    Number((await q(`select coalesce(sum(delta), 0) as s from cashback_movimento where tenant_id = $1 and telefone = $2 and tipo = $3`, [t, tel, tipo]))[0].s);
  const lancamentos = async (t: string, tel: string) =>
    (await q(`select origem, delta::float8 as delta from cashback_movimento where tenant_id = $1 and telefone = $2 order by criado_em, origem`, [t, tel])).map(
      (m: any) => `${m.origem} ${m.delta > 0 ? '+' : ''}${m.delta}`,
    );
  /** Dias de validade que o saldo ainda tem. */
  const diasDeValidade = async (t: string, tel: string) =>
    Number((await q(`select extract(epoch from (expira_em - now())) / 86400 as d from cashback_saldo where tenant_id = $1 and telefone = $2 and tipo = 'valor'`, [t, tel]))[0].d);
  /** Leva os lançamentos do pedido para `dias` atrás e deixa a data do saldo vencida (a rotina ainda não passou). */
  async function envelhecer(t: string, tel: string, pedidoId: string, dias: number) {
    await q(`update cashback_movimento set criado_em = now() - make_interval(days => $3::int) where tenant_id = $1 and pedido_id = $2`, [t, pedidoId, dias]);
    await q(`update cashback_saldo set expira_em = now() - interval '1 day' where tenant_id = $1 and telefone = $2`, [t, tel]);
  }

  it('PROMO-R1-27: o cancelamento não desconta de novo o cashback que já venceu — o crédito seguinte de R$ 5 fica inteiro', async () => {
    const t = await empresa('R1-27');
    await planoValor(t, 10, 30);

    // A — o cenário do PDF: R$ 10 ganhos, vencidos sem uso (a rotina passou), o pedido cancelado (duas vezes), um crédito de R$ 5.
    const telA = '21966662701';
    const p1 = randomUUID();
    await svc.creditarPedido(t, { telefone: telA, pedidoId: p1, total: 100 });
    await envelhecer(t, telA, p1, 40);
    expect(await svc.expirarVencidos(t)).toBe(1);
    await svc.estornarPedido(t, p1, undefined, true);
    await svc.estornarPedido(t, p1, undefined, true); // repetido: nada
    await svc.creditarPedido(t, { telefone: telA, pedidoId: randomUUID(), total: 50 });
    expect(await lancamentos(t, telA)).toEqual(['credito +10', 'expiracao -10', 'credito +5']); // antes: + 'estorno -10'
    expect(await somaDoExtrato(t, telA)).toBe(5); // antes −5
    expect(await saldo(t, telA)).toBe(5); // antes 0
    expect((await svc.saldoCliente(t, telA)).valor).toBe(5);

    // B — o cancelamento chega ANTES da rotina (a data do saldo já passou): o estorno lança o "venceu" primeiro (o mesmo id da
    // rotina) e não tira nada; a rotina depois não lança outro.
    const telB = '21966662702';
    const p2 = randomUUID();
    await svc.creditarPedido(t, { telefone: telB, pedidoId: p2, total: 100 });
    await envelhecer(t, telB, p2, 40);
    await svc.estornarPedido(t, p2, undefined, true);
    expect(await svc.expirarVencidos(t)).toBe(0);
    await svc.creditarPedido(t, { telefone: telB, pedidoId: randomUUID(), total: 50 });
    expect(await saldo(t, telB)).toBe(5);
    expect(await somaDoExtrato(t, telB)).toBe(5);

    // C — vencido em PARTE: R$ 4 gastos (em outro pedido) antes de vencer, R$ 6 vencidos. O estorno não tira NADA: o vencido já
    // saiu e o gasto se perde (regra do dono, 07/12/2026 — ERR-1539). Antes da R1b: os R$ 10 inteiros; na R1b: os R$ 4 gastos,
    // que deixavam a soma do extrato em −4 (dívida escondida pelo saldo zero).
    const telC = '21966662703';
    const p3 = randomUUID();
    await svc.creditarPedido(t, { telefone: telC, pedidoId: p3, total: 100 });
    await q(`insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, pedido_id) values ($1, $2, 'valor', -4, 'resgate', $3)`, [t, telC, randomUUID()]);
    await q(`update cashback_movimento set criado_em = now() - interval '39 days' where tenant_id = $1 and telefone = $2 and origem = 'resgate'`, [t, telC]);
    await envelhecer(t, telC, p3, 40);
    await svc.expirarVencidos(t);
    await svc.estornarPedido(t, p3, undefined, true);
    expect(await q(`select delta::float8 as delta from cashback_movimento where tenant_id = $1 and pedido_id = $2 and origem = 'estorno'`, [t, p3])).toEqual([]);
    expect(await somaDoExtrato(t, telC)).toBe(0); // 10 − 4 gastos − 6 vencidos; nunca negativa

    // D — dois créditos vencidos juntos (R$ 10 e R$ 5) e os dois pedidos cancelados: nada sai de novo; o crédito seguinte fica.
    const telD = '21966662704';
    const [d1, d2] = [randomUUID(), randomUUID()];
    await svc.creditarPedido(t, { telefone: telD, pedidoId: d1, total: 100 });
    await svc.creditarPedido(t, { telefone: telD, pedidoId: d2, total: 50 });
    await envelhecer(t, telD, d1, 40);
    await envelhecer(t, telD, d2, 35);
    await svc.expirarVencidos(t);
    await svc.estornarPedido(t, d1, undefined, true);
    await svc.estornarPedido(t, d2, undefined, true);
    await svc.creditarPedido(t, { telefone: telD, pedidoId: randomUUID(), total: 50 });
    expect(await saldo(t, telD)).toBe(5); // antes 0
    expect(await somaDoExtrato(t, telD)).toBe(5); // antes −10

    // E — o controle: o crédito ainda VÁLIDO sai inteiro no cancelamento, uma vez só.
    const telE = '21966662705';
    const p5 = randomUUID();
    await svc.creditarPedido(t, { telefone: telE, pedidoId: p5, total: 100 });
    await svc.estornarPedido(t, p5, undefined, true);
    await svc.estornarPedido(t, p5, undefined, true);
    expect(await lancamentos(t, telE)).toEqual(['credito +10', 'estorno -10']);
    expect(await saldo(t, telE)).toBe(0);
  });

  it('PROMO-R1-29: a falha ao gravar o vale não gasta os pontos; a mesma intenção repetida resgata uma vez só', async () => {
    const t = await empresa('R1-29');
    const [{ id: prod }] = await q(`insert into produto (tenant_id, nome, preco_venda) values ($1, 'Batata média', 12) returning id`, [t]);
    const [{ id: outro }] = await q(`insert into produto (tenant_id, nome, preco_venda) values ($1, 'Refrigerante', 6) returning id`, [t]);
    const [{ id: plano }] = await q(`insert into cashback_plano (tenant_id, tipo, ativo, regras) values ($1, 'pontos', true, '[]'::jsonb) returning id`, [t]);
    await q(`insert into cashback_produto_valor (tenant_id, plano_id, produto_id, pontos) values ($1, $2, $3, 10), ($1, $2, $4, 5)`, [t, plano, prod, outro]);
    const comDezPontos = (tel: string) =>
      q(`insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, plano_id) values ($1, $2, 'pontos', 10, 'credito', $3)`, [t, tel, plano]);
    const vales = async (tel: string) => (await q(`select id, produto_id from cashback_vale where tenant_id = $1 and telefone = $2`, [t, tel])) as any[];
    const resgates = async (tel: string) =>
      (await q(`select delta::float8 as delta from cashback_movimento where tenant_id = $1 and telefone = $2 and origem = 'resgate'`, [t, tel])) as any[];

    // A — o cenário do PDF: 10 pontos, vale de custo 10, a gravação do vale falha → o erro volta e NADA foi gasto.
    const tel = '21966662901';
    await comDezPontos(tel);
    await expect(resgatar(new CashbackService(comFalhaNoVale(db)), t, tel, prod)).rejects.toThrow('falha simulada');
    expect(await saldo(t, tel, 'pontos')).toBe(10); // antes 0
    expect(await resgates(tel)).toEqual([]);
    expect(await vales(tel)).toEqual([]);

    // B — a mesma intenção (chave) mandada duas vezes (a resposta da 1ª se perdeu): um vale, 10 pontos gastos uma vez.
    const chave = `resgate-${randomUUID()}`;
    const a = await resgatar(svc, t, tel, prod, chave);
    const b = await resgatar(svc, t, tel, prod, chave); // antes: "Pontos insuficientes." (ou um 2º vale com mais pontos)
    expect(b).toEqual(a);
    expect((await vales(tel)).map((v) => v.id)).toEqual([a.valeId]);
    expect(await resgates(tel)).toEqual([{ delta: -10 }]);
    expect(await saldo(t, tel, 'pontos')).toBe(0);
    // a mesma chave com OUTRO produto: 409 com o gravado, nada gasto
    const conflito = await resgatar(svc, t, tel, outro, chave).catch((e) => e);
    expect(conflito).toBeInstanceOf(ConflictException);
    expect((conflito.getResponse() as any).details).toMatchObject({ valeId: a.valeId, produtoId: prod });
    // chave fora do formato: 400 antes de gravar
    await expect(resgatar(svc, t, tel, prod, 'curta')).rejects.toBeInstanceOf(BadRequestException);
    await expect(resgatar(svc, t, tel, prod, { chave })).rejects.toBeInstanceOf(BadRequestException);
    expect(await vales(tel)).toHaveLength(1);

    // C — as duas tentativas da mesma intenção JUNTAS: a trava do saldo põe uma atrás da outra — um vale, um débito.
    const tel2 = '21966662902';
    await comDezPontos(tel2);
    const chave2 = `resgate-${randomUUID()}`;
    const [r1, r2] = await Promise.all([resgatar(svc, t, tel2, prod, chave2), resgatar(svc, t, tel2, prod, chave2)]);
    expect(r1).toEqual(r2);
    expect(await vales(tel2)).toHaveLength(1);
    expect(await resgates(tel2)).toEqual([{ delta: -10 }]);

    // D — sem chave, cada toque é um resgate (o controle): 10 pontos dão um vale de 5 e outro de 5; o terceiro é recusado.
    const tel3 = '21966662903';
    await comDezPontos(tel3);
    await resgatar(svc, t, tel3, outro);
    await resgatar(svc, t, tel3, outro);
    await expect(resgatar(svc, t, tel3, outro)).rejects.toThrow('Pontos insuficientes.');
    expect(await vales(tel3)).toHaveLength(2);
    expect(await saldo(t, tel3, 'pontos')).toBe(0);
  });

  it('PROMO-R2-01: o plano desligado depois do resgate não impede recuperar o vale pela mesma chave; a chave nova é recusada', async () => {
    const t = await empresa('R2-01');
    const [{ id: prod }] = await q(`insert into produto (tenant_id, nome, preco_venda) values ($1, 'Batata média', 12) returning id`, [t]);
    const [{ id: outro }] = await q(`insert into produto (tenant_id, nome, preco_venda) values ($1, 'Refrigerante', 6) returning id`, [t]);
    const produtos = [
      { produtoId: prod, pontos: 10 },
      { produtoId: outro, pontos: 5 },
    ];
    // O plano pelo serviço da gestão (Delivery › Marketing › Cashback), como a loja o cria.
    const { id: plano } = await svc.salvarPlano(t, null, { tipo: 'pontos', ativo: true, produtos });
    const comDezPontos = (tel: string) =>
      q(`insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, plano_id) values ($1, $2, 'pontos', 10, 'credito', $3)`, [t, tel, plano]);
    const vales = async (tel: string) =>
      (await q(`select id, produto_id, valor::float8 as valor, status from cashback_vale where tenant_id = $1 and telefone = $2`, [t, tel])) as any[];
    const resgates = async (tel: string) =>
      (await q(`select delta::float8 as delta from cashback_movimento where tenant_id = $1 and telefone = $2 and origem = 'resgate'`, [t, tel])) as any[];

    // O cenário do PDF: 10 pontos, o resgate do produto de 10 com a chave — a resposta se perde depois do commit.
    const tel = '21966663001';
    await comDezPontos(tel);
    const chave = `resgate-${randomUUID()}`;
    const a = await resgatar(svc, t, tel, prod, chave);
    expect(await vales(tel)).toEqual([{ id: a.valeId, produto_id: prod, valor: 12, status: 'disponivel' }]);

    // A loja desliga o plano pela gestão (outra conexão) e o cliente reenvia a MESMA chave.
    await svc.salvarPlano(t, null, { id: plano, tipo: 'pontos', ativo: false, produtos });
    const b = await resgatar(svc, t, tel, prod, chave); // antes: 404 "Produto não disponível para resgate."
    expect(b).toEqual(a);
    expect(await vales(tel)).toEqual([{ id: a.valeId, produto_id: prod, valor: 12, status: 'disponivel' }]);
    expect(await resgates(tel)).toEqual([{ delta: -10 }]); // nenhum débito novo
    expect(await saldo(t, tel, 'pontos')).toBe(0);

    // A mesma chave com OUTRO produto, o plano desligado: 409 com o gravado (não 404), nada gasto.
    const conflito = await resgatar(svc, t, tel, outro, chave).catch((e) => e);
    expect(conflito).toBeInstanceOf(ConflictException);
    expect((conflito.getResponse() as any).details).toMatchObject({ valeId: a.valeId, produtoId: prod });

    // Uma chave INÉDITA com o plano desligado continua recusada — mesmo com pontos para pagar.
    const tel2 = '21966663002';
    await comDezPontos(tel2);
    await expect(resgatar(svc, t, tel2, prod, `resgate-${randomUUID()}`)).rejects.toBeInstanceOf(NotFoundException);
    await expect(resgatar(svc, t, tel2, prod)).rejects.toBeInstanceOf(NotFoundException);
    expect(await vales(tel2)).toEqual([]);
    expect(await resgates(tel2)).toEqual([]);
    expect(await saldo(t, tel2, 'pontos')).toBe(10);

    // O plano finalizado e depois removido pela gestão: a mesma chave segue devolvendo o vale da 1ª, sem débito novo.
    await svc.finalizarPlano(t, plano);
    expect(await resgatar(svc, t, tel, prod, chave)).toEqual(a);
    await svc.removerPlano(t, plano);
    expect(await resgatar(svc, t, tel, prod, chave)).toEqual(a);
    expect(await vales(tel)).toHaveLength(1);
    expect(await resgates(tel)).toEqual([{ delta: -10 }]);

    // A chave é do cliente: a mesma chave por OUTRO telefone não acha o vale deste (é outra intenção) — recusada pelo plano.
    await expect(resgatar(svc, t, tel2, prod, chave)).rejects.toBeInstanceOf(NotFoundException);
    expect(await vales(tel2)).toEqual([]);
  });

  it('PROMO-R1-46: o crédito novo não encurta a validade que o saldo já tinha (plano reduzido de 30 para 3 dias)', async () => {
    const t = await empresa('R1-46');
    const plano = await planoValor(t, 10, 30);
    const tel = '21966664601';
    await svc.creditarPedido(t, { telefone: tel, pedidoId: randomUUID(), total: 100 }); // R$ 10, vence em 30 dias
    expect(await diasDeValidade(t, tel)).toBeGreaterThan(29.9);
    await q(`update cashback_plano set prazo_resgate_dias = 3 where id = $1`, [plano]);
    await svc.creditarPedido(t, { telefone: tel, pedidoId: randomUUID(), total: 50 }); // mais R$ 5, na mesma data
    expect(await saldo(t, tel)).toBe(15);
    expect(await diasDeValidade(t, tel)).toBeGreaterThan(29.9); // antes 3 dias (27 a menos)
    // o controle do PDF: o mesmo crédito pelo extrato (a linha que chega pelo sincronismo) mantém os 30 dias — os dois iguais
    const tel2 = '21966664602';
    await q(`update cashback_plano set prazo_resgate_dias = 30 where id = $1`, [plano]);
    await q(`insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, plano_id) values ($1, $2, 'valor', 10, 'credito', $3)`, [t, tel2, plano]);
    await q(`update cashback_plano set prazo_resgate_dias = 3 where id = $1`, [plano]);
    await q(`insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, plano_id) values ($1, $2, 'valor', 5, 'credito', $3)`, [t, tel2, plano]);
    expect(await diasDeValidade(t, tel2)).toBeGreaterThan(29.9);
    // o prazo MAIOR continua renovando (decisão 2B): 60 dias estendem
    await q(`update cashback_plano set prazo_resgate_dias = 60 where id = $1`, [plano]);
    await svc.creditarPedido(t, { telefone: tel, pedidoId: randomUUID(), total: 20 });
    expect(await diasDeValidade(t, tel)).toBeGreaterThan(59.9);
    // o recálculo do pedido alterado (crédito a mais) também não encurta
    const ped = randomUUID();
    await svc.creditarPedido(t, { telefone: tel, pedidoId: ped, total: 10 });
    await q(`update cashback_plano set prazo_resgate_dias = 3 where id = $1`, [plano]);
    const alt = await db.transaction((tx: any) =>
      svc.ajustarPedidoAlterado(tx, t, { pedidoId: ped, alteracaoId: randomUUID(), total: 30, taxaEntrega: 0, telefone: tel }),
    );
    expect(alt).toEqual({ antes: 1, depois: 3 });
    expect(await diasDeValidade(t, tel)).toBeGreaterThan(59.9);
  });
});
