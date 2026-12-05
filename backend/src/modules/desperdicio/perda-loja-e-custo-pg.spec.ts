import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { hojeISO, somarDias } from '../../common/data';
import { ponderarCustoDaEntrada } from '../../common/custo-loja';
import { DesperdicioService } from './desperdicio.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LOJA E O CUSTO DA PERDA DE INSUMO (auditoria do Estoque, prompt único — "Rodada 1", 04/12/2026) — contra Postgres (TEST_PG_URL).
//
// EST-R1-48: empresa de duas lojas e insumo compartilhado; o presidente em "Todas as lojas" registrava a perda de 1 kg e ela
// nascia SEM loja — o registro e o movimento sem unidade, e o consumo do lote sem filtro tirava 1 kg do lote exclusivo de B (o
// que vencia primeiro). Agora: sem a loja escolhida e com mais de uma loja, 400 com o motivo e nada gravado; com a loja, a MESMA
// loja no registro, no movimento e no lote; o lote escolhido (a etiqueta "da rede") e o insumo exclusivo de uma loja dizem a
// loja; uma loja só é ela (V86).
//
// EST-R1-35: 10 kg a R$ 10/kg; a perda de 2 kg lia o custo FORA da transação e sem trava — a entrada de 10 kg a R$ 20/kg
// concluída no meio deixava o saldo em 18 com o custo médio de R$ 15 e a perda valendo R$ 20 (o custo de antes da entrada que já
// tinha contado). Agora a perda trava o insumo (`travarInsumos`) ANTES de ler o custo, na transação que grava (V114) — também
// dentro da transação de fora (a perda da etiqueta).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('perda-loja-e-custo-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

descrever('a perda de insumo: a loja escolhida e o custo de depois da entrada (EST-R1-48, EST-R1-35)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const eventos = { emit: () => true } as any;
  const perdas = new DesperdicioService(db, eventos);
  const empresas: string[] = [];

  async function novaEmpresa(lojas: string[]) {
    const t = randomUUID();
    empresas.push(t);
    await q(`insert into empresa (id, nome) values ($1, 'teste perda loja e custo')`, [t]);
    const ids: string[] = [];
    for (const nome of lojas) ids.push((await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, nome]))[0].id);
    return { t, lojas: ids };
  }
  const saldoDoLote = async (lote: string) =>
    Number(
      (await q(`select l.quantidade - coalesce((select sum(ml.quantidade) from movimento_lote ml where ml.lote_id = l.id), 0) as s from lote l where l.id = $1`, [lote]))[0].s,
    );

  afterAll(async () => {
    for (const t of empresas) {
      for (const tab of ['movimento_lote', 'lote', 'desperdicio', 'movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'unidade'])
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [t]).catch(() => undefined);
    }
    await pool.end();
  });

  // O cenário do auditor: lojas A e B ativas, o insumo COMPARTILHADO (sem loja), 5 kg em cada loja, cada uma com o seu lote — o
  // de B vence primeiro.
  async function queijoNasDuasLojas() {
    const { t, lojas } = await novaEmpresa(['Loja A', 'Loja B']);
    const [a, b] = lojas;
    const [{ id: item }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Queijo', 'kg') returning id`, [t]);
    for (const loja of [a, b])
      await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'entrada', 5, 'teste', $4)`, [
        t, loja, item, hojeISO(),
      ]);
    const lote = async (loja: string, dias: number) =>
      (await q(`insert into lote (tenant_id, item_id, unidade_id, validade, quantidade, entrada) values ($1, $2, $3, $4, 5, $5) returning id`, [
        t, item, loja, somarDias(hojeISO(), dias), hojeISO(),
      ]))[0].id as string;
    const loteA = await lote(a, 10);
    const loteB = await lote(b, 2); // vence primeiro
    return { t, a, b, item, loteA, loteB };
  }

  it('EST-R1-48: em "Todas as lojas", a perda de 1 kg do insumo compartilhado é recusada (400) e nada sai do lote de B', async () => {
    const { t, item, loteA, loteB } = await queijoNasDuasLojas();
    await expect(perdas.create(t, { chave: randomUUID(), descricao: 'Queijo mofado', itemId: item, quantidade: 1, motivo: 'Validade' } as any, null)).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('Escolha a loja'),
    });
    // Antes: a perda e o movimento sem unidade, e o lote de B com 4 kg.
    const [{ n }] = await q(`select count(*)::int as n from desperdicio where tenant_id = $1`, [t]);
    const [{ m }] = await q(`select count(*)::int as m from movimento_estoque where tenant_id = $1 and ref_tipo = 'desperdicio'`, [t]);
    expect([n, m, await saldoDoLote(loteA), await saldoDoLote(loteB)]).toEqual([0, 0, 5, 5]);
  });

  it('EST-R1-48: com a loja A no topo, tudo em A — o registro, o movimento e o lote (B fica com 5)', async () => {
    const { t, a, item, loteA, loteB } = await queijoNasDuasLojas();
    const p: any = await perdas.create(t, { chave: randomUUID(), descricao: 'Queijo mofado', itemId: item, quantidade: 1, motivo: 'Validade' } as any, a);
    const [mov] = await q(`select id, unidade_id from movimento_estoque where tenant_id = $1 and ref_tipo = 'desperdicio' and ref_id = $2`, [t, p.id]);
    expect([p.unidadeId, mov.unidade_id, await saldoDoLote(loteA), await saldoDoLote(loteB)]).toEqual([a, a, 4, 5]);
  });

  it('EST-R1-48: o insumo EXCLUSIVO de B, sem loja escolhida, é de B — o registro, o movimento e o lote de B', async () => {
    const { t, b, item, loteB } = await queijoNasDuasLojas();
    await q(`update item_estoque set unidade_id = $2 where id = $1`, [item, b]);
    const p: any = await perdas.create(t, { chave: randomUUID(), descricao: 'Queijo mofado', itemId: item, quantidade: 1, motivo: 'Validade' } as any, null);
    const [mov] = await q(`select unidade_id from movimento_estoque where tenant_id = $1 and ref_tipo = 'desperdicio' and ref_id = $2`, [t, p.id]);
    expect([p.unidadeId, mov.unidade_id, await saldoDoLote(loteB)]).toEqual([b, b, 4]);
    // A mesma intenção reenviada (a resposta se perdeu): a mesma perda, sem nova baixa — a loja comparada é a do registro.
    const chave = randomUUID();
    const corpo = { chave, descricao: 'Queijo mofado', itemId: item, quantidade: 1, motivo: 'Validade' } as any;
    const um: any = await perdas.create(t, corpo, null);
    const dois: any = await perdas.create(t, corpo, null);
    expect(dois.id).toBe(um.id);
    expect(await saldoDoLote(loteB)).toBe(3);
  });

  it('EST-R1-48: a loja que vem no corpo (a da etiqueta) vale sem o topo; a loja de OUTRA empresa é recusada (V86)', async () => {
    const { t, b, item, loteA, loteB } = await queijoNasDuasLojas();
    const p: any = await perdas.create(t, { chave: randomUUID(), descricao: 'Queijo mofado', itemId: item, quantidade: 1, unidadeId: b } as any, null);
    const [mov] = await q(`select unidade_id from movimento_estoque where tenant_id = $1 and ref_tipo = 'desperdicio' and ref_id = $2`, [t, p.id]);
    expect([p.unidadeId, mov.unidade_id, await saldoDoLote(loteA), await saldoDoLote(loteB)]).toEqual([b, b, 5, 4]);
    const outra = await novaEmpresa(['Loja de fora']);
    await expect(
      perdas.create(t, { chave: randomUUID(), descricao: 'Queijo mofado', itemId: item, quantidade: 1, unidadeId: outra.lojas[0] } as any, null),
    ).rejects.toMatchObject({ status: 400 });
    expect([await saldoDoLote(loteA), await saldoDoLote(loteB)]).toEqual([5, 4]);
  });

  it('EST-R1-48: a perda do LOTE escolhido (a etiqueta "da rede" do pote do lote de B), sem loja no topo nem no corpo, é de B', async () => {
    const { t, b, item, loteA, loteB } = await queijoNasDuasLojas();
    const p: any = await perdas.create(
      t,
      { chave: randomUUID(), descricao: 'Etiqueta vencida: Queijo', itemId: item, loteId: loteB, quantidade: 1, motivo: 'Validade' } as any,
      null,
    );
    const [mov] = await q(`select unidade_id from movimento_estoque where tenant_id = $1 and ref_tipo = 'desperdicio' and ref_id = $2`, [t, p.id]);
    expect([p.unidadeId, mov.unidade_id, await saldoDoLote(loteA), await saldoDoLote(loteB)]).toEqual([b, b, 5, 4]);
    // O lote de OUTRO insumo não diz a loja deste: continua a recusa, nada gravado.
    const [{ id: outro }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Presunto', 'kg') returning id`, [t]);
    await expect(
      perdas.create(t, { chave: randomUUID(), descricao: 'Presunto', itemId: outro, loteId: loteB, quantidade: 1 } as any, null),
    ).rejects.toMatchObject({ status: 400 });
    expect([await saldoDoLote(loteA), await saldoDoLote(loteB)]).toEqual([5, 4]);
  });

  it('EST-R1-48 (V86): empresa de UMA loja, sem loja escolhida — a perda entra na loja dela', async () => {
    const { t, lojas } = await novaEmpresa(['Loja única']);
    const [{ id: item }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Queijo', 'kg') returning id`, [t]);
    const [{ id: lote }] = await q(`insert into lote (tenant_id, item_id, unidade_id, validade, quantidade, entrada) values ($1, $2, $3, $4, 5, $5) returning id`, [
      t, item, lojas[0], somarDias(hojeISO(), 3), hojeISO(),
    ]);
    const p: any = await perdas.create(t, { chave: randomUUID(), descricao: 'Queijo mofado', itemId: item, quantidade: 1 } as any, null);
    const [mov] = await q(`select unidade_id from movimento_estoque where tenant_id = $1 and ref_tipo = 'desperdicio' and ref_id = $2`, [t, p.id]);
    expect([mov.unidade_id, await saldoDoLote(lote)]).toEqual([lojas[0], 4]);
  });

  // EST-R1-35 — a entrada fica ABERTA (a trava do insumo e o custo médio de R$ 15 gravados, sem confirmar) enquanto a perda é pedida;
  // a perda que espera a entrada lê R$ 15 (R$ 30); a que leu antes, sem trava, gravava R$ 10 (R$ 20).
  async function perdaNoMeioDaEntrada(comTransacaoDeFora: boolean) {
    const { t, lojas } = await novaEmpresa(['Loja']);
    const loja = lojas[0];
    const [{ id: item }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, 'Mussarela', 'kg', 10) returning id`, [t]);
    await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, data) values ($1, $2, $3, 'entrada', 10, 10, 'teste', $4)`, [
      t, loja, item, hojeISO(),
    ]);
    const cli = await pool.connect();
    try {
      const [{ pid }] = (await cli.query('select pg_backend_pid() as pid')).rows;
      await cli.query('begin');
      const tx = drizzle(cli as any, { schema }) as any;
      const [{ id: mov }] = (
        await cli.query(
          `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, data) values ($1, $2, $3, 'entrada', 10, 20, 'compra', $4) returning id`,
          [t, loja, item, hojeISO()],
        )
      ).rows;
      await ponderarCustoDaEntrada(tx, t, mov, item, 10, 20); // trava o insumo e grava R$ 15 — ainda sem confirmar
      const dto = { chave: randomUUID(), descricao: 'Mussarela estragada', itemId: item, quantidade: 2, motivo: 'Validade' } as any;
      let pronta = false;
      const perda: Promise<any> = (comTransacaoDeFora ? db.transaction((txFora: any) => perdas.create(t, dto, loja, txFora)) : perdas.create(t, dto, loja)).finally(
        () => (pronta = true),
      );
      perda.catch(() => undefined);
      // Espera a perda terminar (o código sem trava) OU ficar presa ATRÁS da entrada (V72: pelo pid da sessão da entrada).
      for (let i = 0; i < 200 && !pronta; i++) {
        const presas = await q(`select pid from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pid]);
        if (presas.length) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await cli.query('commit');
      const p = await perda;
      const [i] = await q(`select custo_medio::float as c from item_estoque where id = $1`, [item]);
      const [{ saldo }] = await q(
        `select sum(case tipo when 'entrada' then quantidade when 'saida' then -quantidade else quantidade end)::float as saldo from movimento_estoque where item_id = $1`,
        [item],
      );
      const [m] = await q(`select custo_unitario::float as c from movimento_estoque where tenant_id = $1 and ref_tipo = 'desperdicio' and ref_id = $2`, [t, p.id]);
      return { saldo, custoMedio: i.c, custoDaPerda: Number(p.custoUnitario), custoDoMovimento: m.c, valorDaPerda: Number(p.custoUnitario) * 2 };
    } finally {
      await cli.query('rollback').catch(() => undefined);
      cli.release();
    }
  }

  it('EST-R1-35: a entrada de 10 kg a R$ 20 concluída no meio — a perda de 2 kg sai por R$ 15 (R$ 30), não pelo custo de antes', async () => {
    // Antes: { saldo 18, custo médio 15, perda R$ 20 } — o custo de antes de uma entrada que já tinha contado.
    expect(await perdaNoMeioDaEntrada(false)).toEqual({ saldo: 18, custoMedio: 15, custoDaPerda: 15, custoDoMovimento: 15, valorDaPerda: 30 });
  });

  it('EST-R1-35: a mesma disciplina dentro da transação de fora (a perda da etiqueta)', async () => {
    expect(await perdaNoMeioDaEntrada(true)).toEqual({ saldo: 18, custoMedio: 15, custoDaPerda: 15, custoDoMovimento: 15, valorDaPerda: 30 });
  });
});
