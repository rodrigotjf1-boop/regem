import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { DeliveryService } from './delivery.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Migrations 545 e 546 — os pedidos da 99 de antes das correções (o dono, 02/12/2026: "3 corrigir"): a forma da maquininha gravada
// "Dinheiro" (ERR-1149), o cadastro criado pelo número virtual (ERR-1148) e o cashback que caiu nele (ERR-1200). E o aceite que
// passa a creditar o cashback no celular do cliente (`telefoneDoCashback`). Contra o Postgres real (V6).
// Como a spec da 500: o período e os números aprovados são trocados pelos do cenário (março, sem dado de outra spec), e as
// migrations rodam numa transação DESFEITA no fim.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('correcao-99-545-546-pg.spec: sem TEST_PG_URL — PULADO');

const MIG = (arq: string) => join(__dirname, '..', '..', '..', '..', 'database', 'migrations', arq);
const TEXTO_545 = readFileSync(MIG('545_99_forma_e_cliente_de_antes.sql'), 'utf8');
const TEXTO_546 = readFileSync(MIG('546_99_cashback_do_numero_virtual.sql'), 'utf8');
const trocar = (s: string, pares: [string, string][]) => pares.reduce((acc, [de, para]) => acc.split(de).join(para), s);

describe('migrations 545 e 546 (arquivo)', () => {
  it('a 545 é só da nuvem e a 546 roda nos dois lados; nenhuma leva id de pedido, de cliente ou telefone; a trava é a aprovada', () => {
    expect(TEXTO_545.split('\n')[0].trim()).toBe('-- @cloud-only');
    expect(TEXTO_546).not.toMatch(/^\s*--\s*@cloud-only\b/im);
    for (const texto of [TEXTO_545, TEXTO_546]) {
      expect(texto).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
      expect(texto).not.toMatch(/\b\d{10,13}\b/); // nenhum telefone
      expect(texto).not.toMatch(/\bdrop\b|\btruncate\b/i);
    }
    for (const trava of [
      'c_pedidos constant integer := 132;',
      'c_soma constant numeric := 9122.32;',
      'c_religados constant integer := 7;',
      'c_convertidos constant integer := 4;',
      'c_removidos constant integer := 6;',
    ])
      expect(TEXTO_545).toContain(trava);
  });
});

descrever('migrations 545 e 546 e o cashback do aceite (Postgres)', () => {
  jest.setTimeout(120_000);
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const creditos: any[] = [];
  const cashbackFalso = { creditarPedido: async (_t: string, d: any) => void creditos.push(d) } as any;
  const svc: any = new (DeliveryService as any)(db, {}, {}, cashbackFalso, {}, { emit: () => true }, { flashPedidos: () => undefined });
  let t = '';
  const v: Record<string, string> = {};

  // O cenário: março. A trava aprovada vira a do cenário (3 pedidos da maquininha, R$ 100,10; 2 religados, 1 convertido, 1 tirado).
  const DATAS_545 = trocar(TEXTO_545, [
    ["'2026-08-01 00:00:00-03'", "'2026-03-01 00:00:00-03'"],
    ["'2026-12-02 12:00:00-03'", "'2026-03-20 00:00:00-03'"],
    ["'2026-12-01 00:00:00-03'", "'2026-03-10 00:00:00-03'"],
    ["'2026-12-02 06:00:00-03'", "'2026-03-11 06:00:00-03'"],
  ]);
  const CENARIO_545 = trocar(DATAS_545, [
    ['c_pedidos constant integer := 132;', 'c_pedidos constant integer := 3;'],
    ['c_soma constant numeric := 9122.32;', 'c_soma constant numeric := 100.10;'],
    ['c_religados constant integer := 7;', 'c_religados constant integer := 2;'],
    ['c_convertidos constant integer := 4;', 'c_convertidos constant integer := 1;'],
    ['c_removidos constant integer := 6;', 'c_removidos constant integer := 1;'],
  ]);
  const CENARIO_546 = trocar(TEXTO_546, [["'2026-12-01 00:00:00-03'", "'2026-03-10 00:00:00-03'"]]);

  const celular = (fone: string, virtual: string, uid: string) => ({ calling_code: '+55', phone: fone, virtual_phone_number: virtual, uid });
  const soVirtual = (virtual: string, uid?: string) => ({ calling_code: '+55', phone: virtual, virtual_phone_number: virtual, locator: '12345678', ...(uid ? { uid } : {}) });
  async function cliente(telefone: string | null, nome = 'Cliente de teste') {
    return (await q(`insert into cliente (tenant_id, telefone, nome) values ($1,$2,$3) returning id`, [t, telefone, nome]))[0].id as string;
  }
  async function pedido(o: {
    criado: string;
    raw: any;
    tel: string;
    cliente?: string | null;
    total?: number;
    forma?: string;
    pago?: boolean;
    status?: string;
    comanda?: string | null;
    pagamentos?: any;
    canal?: string;
  }) {
    return (
      await q(
        `insert into pedido_externo (tenant_id, canal, cliente_nome, cliente_telefone, tipo, itens, total, forma_pagamento, pago, status,
                                     comanda_id, cliente_id, raw, pagamentos, criado_em)
         values ($1,$2,'Cliente de teste',$3,'entrega','[]'::jsonb,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::timestamptz) returning id`,
        [t, o.canal ?? '99food', o.tel, o.total ?? 30, o.forma ?? 'Pago online', o.pago ?? false, o.status ?? 'concluido', o.comanda ?? null,
          o.cliente ?? null, JSON.stringify(o.raw), o.pagamentos ? JSON.stringify(o.pagamentos) : null, o.criado],
      )
    )[0].id as string;
  }
  const comanda = async (forma: string, total: number, status = 'fechada') =>
    (await q(`insert into comanda (tenant_id, status, forma, total) values ($1,$2,$3,$4) returning id`, [t, status, forma, total]))[0].id as string;
  const lancamento = async (o: { comanda: string; forma: string; valor: number; sessao?: string | null; tipo?: string; categoria?: string; estornoDe?: string }) =>
    (
      await q(
        `insert into lancamento_caixa (tenant_id, tipo, valor, data, categoria, forma, comanda_id, sessao_id, estorno_de)
         values ($1,$2,$3,'2026-03-05',$4,$5,$6,$7,$8) returning id`,
        [t, o.tipo ?? 'entrada', o.valor, o.categoria ?? 'venda', o.forma, o.comanda, o.sessao ?? null, o.estornoDe ?? null],
      )
    )[0].id as string;
  const credito = (pedidoId: string, telefone: string, clienteId: string | null, delta: number) =>
    q(`insert into cashback_movimento (tenant_id, telefone, cliente_id, tipo, delta, origem, pedido_id) values ($1,$2,$3,'valor',$4,'credito',$5)`, [
      t,
      telefone,
      clienteId,
      delta,
      pedidoId,
    ]);
  const dinheiro = (valor: number) => [{ codigo: 'pay_type_2', rotulo: 'Dinheiro', valor, prepago: false, troco: null }];

  beforeAll(async () => {
    // A 545 só roda "como nuvem" (com `edge_status`); o banco do CI é o de uma loja.
    await pool
      .query(`create table if not exists edge_status (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
      .catch((e: any) => {
        if (!['23505', '42P07'].includes(e?.code)) throw e;
      });
    t = (await q(`insert into empresa (nome) values ('teste migrations 545 e 546') returning id`))[0].id;

    // ── A forma: 3 pedidos da maquininha gravados "Dinheiro" (5 de março) e 2 que não mudam ──
    const sessao = (await q(`insert into caixa_sessao (tenant_id, status, origem, valor_esperado, valor_informado, diferenca)
                             values ($1,'fechada','delivery',50,0,-50) returning id`, [t]))[0].id;
    v.sessao = sessao;
    v.c1 = await comanda('Dinheiro', 50);
    v.l1 = await lancamento({ comanda: v.c1, forma: 'dinheiro', valor: 50, sessao }); // amarrado ao turno pelo reconciliarDinheiro
    v.p1 = await pedido({ criado: '2026-03-05 20:00:00-03', raw: { pay_type: 2, pay_channel: 262 }, tel: '+55 21900000001', total: 50, forma: 'Dinheiro', comanda: v.c1, pagamentos: dinheiro(50) });
    v.c2 = await comanda('Dinheiro', 30.1);
    v.l2 = await lancamento({ comanda: v.c2, forma: 'Dinheiro', valor: 30.1 });
    v.p2 = await pedido({ criado: '2026-03-05 20:10:00-03', raw: { pay_type: 2, pay_channel: 263 }, tel: '+55 21900000002', total: 30.1, forma: 'Dinheiro', comanda: v.c2, pagamentos: dinheiro(30.1) });
    v.c3 = await comanda('Dinheiro', 20, 'cancelada');
    v.l3 = await lancamento({ comanda: v.c3, forma: 'Dinheiro', valor: 20 });
    v.l3e = await lancamento({ comanda: v.c3, forma: 'Dinheiro', valor: 20, tipo: 'saida', categoria: 'estorno', estornoDe: v.l3 });
    v.p3 = await pedido({ criado: '2026-03-05 20:20:00-03', raw: { pay_type: 2, pay_channel: 264 }, tel: '+55 21900000003', total: 20, forma: 'Dinheiro', status: 'cancelado', comanda: v.c3, pagamentos: dinheiro(20) });
    // O atendente conferiu na tela como dinheiro (pago): fica.
    v.c4 = await comanda('Dinheiro', 44);
    v.l4 = await lancamento({ comanda: v.c4, forma: 'dinheiro', valor: 44, sessao });
    v.p4 = await pedido({ criado: '2026-03-05 20:30:00-03', raw: { pay_type: 2, pay_channel: 262 }, tel: '+55 21900000004', total: 44, forma: 'dinheiro', pago: true, comanda: v.c4, pagamentos: dinheiro(44) });
    // Pago online: fica.
    v.c5 = await comanda('Pago online', 60);
    v.p5 = await pedido({ criado: '2026-03-05 20:40:00-03', raw: { pay_type: 1, pay_channel: 212 }, tel: '+55 21900000005', total: 60, pago: true, comanda: v.c5 });

    // ── O cliente: a noite de 10 de março (o número virtual no lugar do celular) ──
    // u-a: tinha cadastro pelo celular; o pedido sem o celular criou um cadastro pelo número virtual.
    v.ca = await cliente('21987654321', 'Ana Teste');
    v.pa0 = await pedido({ criado: '2026-03-01 20:00:00-03', raw: { receive_address: celular('21987654321', '02155556666', 'u-a') }, tel: '+55 21987654321', cliente: v.ca });
    v.ja = await cliente('02133334444', 'Ana Teste');
    v.pa1 = await pedido({ criado: '2026-03-10 20:00:00-03', raw: { receive_address: soVirtual('02133334444', 'u-a') }, tel: '++55 02133334444', cliente: v.ja, total: 40 });
    // u-b: o pedido sem o celular ficou sem cadastro.
    v.cb = await cliente('21911112222', 'Bia Teste');
    v.pb0 = await pedido({ criado: '2026-03-02 20:00:00-03', raw: { receive_address: celular('21911112222', '02166667777', 'u-b') }, tel: '+55 21911112222', cliente: v.cb });
    v.pb1 = await pedido({ criado: '2026-03-10 21:00:00-03', raw: { receive_address: soVirtual('02133339999', 'u-b') }, tel: '+55 2133339999', total: 25 });
    // u-c: cliente novo, só com o número virtual.
    v.jc = await cliente('02177778888', 'Caio Teste');
    v.pc1 = await pedido({ criado: '2026-03-10 22:00:00-03', raw: { receive_address: soVirtual('02177778888', 'u-c') }, tel: '++55 02177778888', cliente: v.jc });
    // u-d: já ligado ao cadastro certo (o #1599), ainda na rua — o cashback dele só passa quando concluir.
    v.cd = await cliente('21922223333', 'Duda Teste');
    v.pd0 = await pedido({ criado: '2026-03-03 20:00:00-03', raw: { receive_address: celular('21922223333', '02188889999', 'u-d') }, tel: '+55 21922223333', cliente: v.cd });
    v.pd1 = await pedido({ criado: '2026-03-10 23:00:00-03', raw: { receive_address: soVirtual('02144445555', 'u-d') }, tel: '+55 2144445555', cliente: v.cd, status: 'despachado' });

    // ── O cashback: o que o aceite creditou no número virtual (e um crédito de antes da Ana, no celular) ──
    await credito(v.pa0, '5521987654321', v.ca, 5);
    await credito(v.pa1, '5502133334444', v.ja, 1.31);
    await credito(v.pb1, '552133339999', null, 0.74);
    await credito(v.pc1, '5502177778888', v.jc, 2.66);
    await credito(v.pd1, '552144445555', v.cd, 1);
  });
  afterAll(async () => {
    if (t) {
      for (const tb of ['cashback_movimento', 'cashback_saldo', 'lancamento_caixa', 'pedido_externo', 'comanda', 'caixa_sessao', 'cliente_endereco', 'cliente'])
        await pool.query(`delete from ${tb} where tenant_id = $1`, [t]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  async function naTransacao(fn: (c: any) => Promise<void>) {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await fn(c);
    } finally {
      await c.query('rollback').catch(() => {});
      c.release();
    }
  }
  const ultimo = (r: any) => (Array.isArray(r) ? r[r.length - 1] : r).rows[0];

  it('a trava: com os números aprovados (não os do cenário), nada é gravado', async () => {
    await naTransacao(async (c) => {
      await expect(c.query(DATAS_545)).rejects.toThrow('diferente do aprovado; nada foi gravado');
    });
    // Só a parte do cliente fora do aprovado também recusa (a da forma bate).
    await naTransacao(async (c) => {
      await expect(c.query(trocar(CENARIO_545, [['c_convertidos constant integer := 1;', 'c_convertidos constant integer := 2;']]))).rejects.toThrow(
        'diferente do aprovado; nada foi gravado',
      );
    });
    expect((await q('select forma_pagamento from pedido_externo where id = $1', [v.p1]))[0].forma_pagamento).toBe('Dinheiro');
    expect((await q('select count(*)::int as n from cliente where id = $1', [v.ja]))[0].n).toBe(1);
  });

  it('o cadastro do número virtual com outra ligação (um endereço) não sai — e nada é gravado', async () => {
    await naTransacao(async (c) => {
      await c.query(`insert into cliente_endereco (tenant_id, cliente_id, logradouro) values ($1,$2,'Rua de teste')`, [t, v.ja]);
      await expect(c.query(CENARIO_545)).rejects.toThrow('tem ligação em cliente_endereco; nada foi gravado');
    });
  });

  it('545 + 546: a forma no pedido, na venda e no caixa; o cliente religado, convertido ou tirado; o cashback no celular; a 2ª vez não muda nada', async () => {
    await naTransacao(async (c) => {
      const ler = async (s: string, p: any[] = []) => (await c.query(s, p)).rows;
      expect(ultimo(await c.query(CENARIO_545)).ok).toBe(true);
      expect(ultimo(await c.query(CENARIO_546)).ok).toBe(true);

      // ── A forma ──
      const forma = async (id: string) =>
        (await ler(`select p.forma_pagamento as pedido, p.pagamentos, c.forma as venda from pedido_externo p left join comanda c on c.id = p.comanda_id where p.id = $1`, [id]))[0];
      expect(await forma(v.p1)).toEqual({
        pedido: 'Cartão de crédito',
        venda: 'Cartão de crédito',
        pagamentos: [{ codigo: 'pay_channel_262', rotulo: 'Cartão de crédito', valor: 50, prepago: false, troco: null }],
      });
      expect(await forma(v.p2)).toMatchObject({ pedido: 'Cartão de débito', venda: 'Cartão de débito' });
      expect(await forma(v.p3)).toMatchObject({ pedido: 'Vale-refeição', venda: 'Vale-refeição' });
      expect(await forma(v.p4)).toMatchObject({ pedido: 'dinheiro', venda: 'Dinheiro' }); // o que o atendente conferiu
      expect(await forma(v.p5)).toMatchObject({ pedido: 'Pago online', venda: 'Pago online' });
      const caixa = async (id: string) => (await ler(`select forma, sessao_id from lancamento_caixa where id = $1`, [id]))[0];
      expect(await caixa(v.l1)).toEqual({ forma: 'Cartão de crédito', sessao_id: v.sessao }); // o turno fica; só a forma muda
      expect((await caixa(v.l2)).forma).toBe('Cartão de débito');
      expect((await caixa(v.l3)).forma).toBe('Vale-refeição');
      expect((await caixa(v.l3e)).forma).toBe('Vale-refeição'); // o estorno leva a forma da entrada (V8)
      expect((await caixa(v.l4)).forma).toBe('dinheiro');
      const turno = (await ler(`select valor_esperado, diferenca from caixa_sessao where id = $1`, [v.sessao]))[0];
      expect([Number(turno.valor_esperado), Number(turno.diferenca)]).toEqual([50, -50]); // o fechamento gravado não muda

      // ── O cliente ──
      const doPedido = async (id: string) => (await ler(`select cliente_id from pedido_externo where id = $1`, [id]))[0].cliente_id;
      expect(await doPedido(v.pa1)).toBe(v.ca);
      expect(await doPedido(v.pb1)).toBe(v.cb);
      expect(await doPedido(v.pc1)).toBe(v.jc);
      expect(await doPedido(v.pd1)).toBe(v.cd);
      expect(await ler(`select id from cliente where id = $1`, [v.ja])).toEqual([]); // o cadastro do número virtual saiu
      expect((await ler(`select telefone, origem, origem_id from cliente where id = $1`, [v.jc]))[0]).toEqual({ telefone: null, origem: '99food', origem_id: 'u-c' });
      expect((await ler(`select total_pedidos from cliente where id = $1`, [v.ca]))[0].total_pedidos).toBe(2);
      expect((await ler(`select total_pedidos from cliente where id = $1`, [v.cb]))[0].total_pedidos).toBe(2);

      // ── O cashback ──
      const saldo = async (tel: string) =>
        Number((await ler(`select saldo from cashback_saldo where tenant_id = $1 and telefone = $2 and tipo = 'valor'`, [t, tel]))[0]?.saldo);
      expect(await saldo('5502133334444')).toBe(0);
      expect(await saldo('5521987654321')).toBe(6.31);
      expect(await saldo('552133339999')).toBe(0);
      expect(await saldo('5521911112222')).toBe(0.74);
      expect(await saldo('5502177778888')).toBe(2.66); // cliente novo: não há celular para onde passar
      expect(await saldo('552144445555')).toBe(1); // ainda na rua: passa quando concluir
      const entradas = (
        await ler(
          `select pedido_id, cliente_id, telefone, delta from cashback_movimento where tenant_id = $1 and origem = 'credito' and telefone in ('5521987654321', '5521911112222') and pedido_id in ($2, $3) order by delta`,
          [t, v.pa1, v.pb1],
        )
      ).map((m: any) => ({ ...m, delta: Number(m.delta) }));
      expect(entradas).toEqual([
        { pedido_id: v.pb1, cliente_id: v.cb, telefone: '5521911112222', delta: 0.74 },
        { pedido_id: v.pa1, cliente_id: v.ca, telefone: '5521987654321', delta: 1.31 },
      ]);

      // ── A auditoria: duas linhas, a cadeia confere ──
      const aud = await ler(`select acao, detalhe from audit_log where tenant_id = $1 order by seq`, [t]);
      expect(aud.map((a: any) => a.acao)).toEqual(['corrigiu_forma_da_99', 'corrigiu_cliente_da_99']);
      expect(aud[0].detalhe).toMatchObject({ migration: '543', pedidos: 3 }); // a marca com que a nuvem gravou (renumerada depois — ERR-526)
      expect(aud[1].detalhe).toMatchObject({ convertidos: [v.jc], removidos: [v.ja] });
      expect(await new AuditoriaService(drizzle(c, { schema }) as any).verificarCadeia(t)).toEqual({ ok: true, total: 2, quebras: [] });

      // ── A 2ª vez não muda nada ──
      const conta = async () =>
        (
          await ler(
            `select (select count(*) from cashback_movimento where tenant_id = $1)::int as extrato,
                    (select count(*) from audit_log where tenant_id = $1)::int as auditoria,
                    (select count(*) from cliente where tenant_id = $1)::int as clientes`,
            [t],
          )
        )[0];
      const antes = await conta();
      expect(ultimo(await c.query(CENARIO_545)).ok).toBe(true);
      expect(ultimo(await c.query(CENARIO_546)).ok).toBe(true);
      expect(await conta()).toEqual(antes);
    });
  });

  it('o aceite: o pedido da 99 não ganha o cashback do Regem — com ou sem o celular (regra do dono de 22/12/2026); o do cardápio ganha', async () => {
    // Até 21/12/2026 a 99 sem o celular creditava no celular do pedido anterior do mesmo uid (ERR-1200). Desde 22/12/2026 só o
    // pedido do Regem ganha o cashback (`canais-sem-cashback.ts`): a 99 não credita em nenhum caso.
    const linha = (id: string, raw: any, tel: string, canal = '99food') => ({ id, canal, raw, clienteTelefone: tel });
    // u-a tem pedido anterior com o celular: mesmo assim, nenhum.
    expect(await svc.telefoneDoCashback(t, linha(v.pa1, { receive_address: soVirtual('02133334444', 'u-a') }, '++55 02133334444'))).toBeNull();
    // u-c nunca mandou o celular: nenhum.
    expect(await svc.telefoneDoCashback(t, linha(v.pc1, { receive_address: soVirtual('02177778888', 'u-c') }, '++55 02177778888'))).toBeNull();
    // O pedido da 99 COM o celular: nenhum.
    expect(await svc.telefoneDoCashback(t, linha(v.pa0, { receive_address: celular('21987654321', '02155556666', 'u-a') }, '+55 21987654321'))).toBeNull();
    // O do cardápio: o do pedido.
    expect(await svc.telefoneDoCashback(t, linha(v.p5, {}, '21900000005', 'cardapio'))).toBe('21900000005');

    // O aceite da 99 não chama o crédito (nem com o celular); o do cardápio chama.
    creditos.length = 0;
    const camel = (r: any) => ({ id: r.id, canal: r.canal, raw: r.raw, clienteTelefone: r.cliente_telefone, clienteId: r.cliente_id, total: r.total, taxaEntrega: r.taxa_entrega });
    for (const id of [v.pa1, v.pa0, v.pc1]) await svc.creditarCashbackDoPedido(t, camel((await q(`select * from pedido_externo where id = $1`, [id]))[0]));
    expect(creditos).toEqual([]);
    await svc.creditarCashbackDoPedido(t, { ...linha(v.p5, {}, '21900000005', 'cardapio'), clienteId: null, total: '40', taxaEntrega: '0' });
    expect(creditos).toEqual([{ telefone: '21900000005', clienteId: undefined, pedidoId: v.p5, total: 40, taxaEntrega: 0, gorjeta: 0 }]); // a gorjeta fora da base (PROMO-R1-09)
  });
});
