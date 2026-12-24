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
import { CANAIS_COM_CASHBACK, canalGanhaCashback, sqlCanalGanhaCashback } from './canais-sem-cashback';
import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// REGRA DO DONO (22/12/2026): "cashback do cardápio Regem é só para compras no Regem, pedidos de outras plataformas não geram
// cashback". Antes (21/12/2026) a regra era a lista dos que NÃO ganham (o Anota AI, pela regra do dono, e o iFood, cujo telefone é o
// 0800 da central — ERR-1868); a 99, o Keeta e todo canal novo continuavam creditando. Agora é a lista dos que ganham:
//   1. só o pedido do Regem (o cardápio, o manual do painel e o totem da loja) ganha — no aceite e na alteração (`telefoneDoCashback`);
//   2. a nuvem tira o crédito que o servidor da loja de versão antiga ainda der a qualquer outro canal
//      (`tirarCreditosDosCanaisSemCashback`), pelo mesmo estorno do cancelamento — o cancelamento depois não tira de novo;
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

/** Os canais de outra plataforma que o Regem grava em `pedido_externo` (os adaptadores e a ingestão) — e um canal que ainda não existe. */
const DE_OUTRA_PLATAFORMA = ['anotaai', 'ifood', '99food', 'keeta', 'cardapio_web', 'rappi', 'canal_novo'];

describe('canais com cashback — a regra', () => {
  it('só os canais do Regem ganham (o cardápio, o manual do painel e o totem); as outras plataformas e o canal novo não', () => {
    expect([...CANAIS_COM_CASHBACK]).toEqual(['cardapio', 'manual', 'totem', 'gogem']);
    for (const c of ['cardapio', 'Cardapio', ' manual ', 'totem', 'gogem']) expect(canalGanhaCashback(c)).toBe(true);
    for (const c of [...DE_OUTRA_PLATAFORMA, 'iFood', ' AnotaAi ', '99', 'food99', '', null, undefined]) expect(canalGanhaCashback(c)).toBe(false);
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

  it('o aceite: só o pedido do Regem (o cardápio, o manual e o totem) credita; o da 99 (com o celular), o do Anota AI, o do iFood e os outros não', async () => {
    const t = await empresa('aceite');
    const deFora: Awaited<ReturnType<typeof pedido>>[] = [];
    for (const [i, canal] of DE_OUTRA_PLATAFORMA.entries()) deFora.push(await pedido(t, canal, `2196666110${i}`));
    // A 99 COM o celular do cliente (o caso que creditava até 21/12/2026): também não.
    const da99 = deFora[DE_OUTRA_PLATAFORMA.indexOf('99food')];
    expect(da99.clienteTelefone).toBe('21966661102');
    const card = await pedido(t, 'cardapio', '21966661201');
    const manual = await pedido(t, 'manual', '21966661202');
    const totem = await pedido(t, 'totem', '21966661203');
    for (const row of deFora) expect(await delivery.telefoneDoCashback(t, row)).toBeNull();
    expect(await delivery.telefoneDoCashback(t, card)).toBe('21966661201');
    for (const row of [...deFora, card, manual, totem]) await delivery.creditarCashbackDoPedido(t, row);
    for (const row of deFora) expect({ canal: row.canal, lancamentos: await lancamentos(t, row.id) }).toEqual({ canal: row.canal, lancamentos: [] });
    expect(await lancamentos(t, card.id)).toEqual([{ origem: 'credito', delta: 10 }]);
    expect(await lancamentos(t, manual.id)).toEqual([{ origem: 'credito', delta: 10 }]);
    expect(await lancamentos(t, totem.id)).toEqual([{ origem: 'credito', delta: 10 }]);
    expect(await saldo(t, '21966661102')).toBe(0);
  });

  it('ERR-1916: o telefone digitado com o +55 credita na conta do cadastro (no aceite e na alteração), e o saldo se lê pelas duas formas', async () => {
    const t = await empresa('o +55');
    const tel = '21966661301';
    await delivery.creditarCashbackDoPedido(t, await pedido(t, 'cardapio', '+55 (21) 96666-1301'));
    expect([await saldo(t, tel), await saldo(t, `55${tel}`)]).toEqual([10, 0]); // antes, o contrário: a conta que ninguém lê
    for (const forma of [tel, '+55 21 96666-1301']) expect((await svc.saldoCliente(t, forma)).valor).toBe(10);
    // O pedido seguinte, sem o 55, soma na mesma conta; e a alteração de um pedido que ainda não creditou também cai nela.
    await delivery.creditarCashbackDoPedido(t, await pedido(t, 'cardapio', tel));
    expect(await saldo(t, tel)).toBe(20);
    const alterado = await pedido(t, 'cardapio', '+55 (21) 96666-1301', 50);
    expect(
      await svc.ajustarPedidoAlterado(db, t, { pedidoId: alterado.id, alteracaoId: randomUUID(), total: 50, taxaEntrega: 0, telefone: alterado.clienteTelefone }),
    ).toEqual({ antes: 0, depois: 5 });
    expect(await saldo(t, tel)).toBe(25);
  });

  it('a regra em SQL é a mesma da função, linha a linha, contra o Postgres', async () => {
    const canais = ['cardapio', 'Cardapio', ' manual ', 'totem', 'gogem', ...DE_OUTRA_PLATAFORMA, 'iFood', '', null];
    for (const canal of canais) {
      const r: any = await db.execute(sql`select ${sqlCanalGanhaCashback(sql`${canal}::text`)} as ganha`);
      expect({ canal, ganha: (r.rows ?? r)[0].ganha }).toEqual({ canal, ganha: canalGanhaCashback(canal) });
    }
  });

  it('a nuvem tira o crédito que o servidor da loja ainda deu a pedido de outra plataforma (a 99 inclusive) — uma vez só, e o cancelamento depois não tira de novo', async () => {
    const t = await empresa('rotina');
    const tel = '21966661011';
    const anota = await pedido(t, 'anotaai', tel);
    const ifood = await pedido(t, 'ifood', '08007050501');
    const da99 = await pedido(t, '99food', tel, 60);
    const keeta = await pedido(t, 'keeta', tel, 30);
    const card = await pedido(t, 'cardapio', tel, 50);
    const manual = await pedido(t, 'manual', tel, 20);
    // O crédito como o servidor da loja de versão antiga grava (direto no extrato, sem a regra dos canais).
    await svc.creditarPedido(t, { telefone: tel, pedidoId: anota.id, total: 100 });
    await svc.creditarPedido(t, { telefone: '08007050501', pedidoId: ifood.id, total: 80 });
    await svc.creditarPedido(t, { telefone: tel, pedidoId: da99.id, total: 60 });
    await svc.creditarPedido(t, { telefone: tel, pedidoId: keeta.id, total: 30 });
    await svc.creditarPedido(t, { telefone: tel, pedidoId: card.id, total: 50 });
    await svc.creditarPedido(t, { telefone: tel, pedidoId: manual.id, total: 20 });
    expect(await saldo(t, tel)).toBe(26);

    // O servidor da loja nunca tira (a nuvem tira e o estorno desce pelo extrato).
    process.env.EDGE_MODE = 'true';
    try {
      expect(await svc.tirarCreditosDosCanaisSemCashback(t)).toBe(0);
    } finally {
      delete process.env.EDGE_MODE;
    }

    expect(await svc.tirarCreditosDosCanaisSemCashback(t)).toBe(4);
    expect(await svc.tirarCreditosDosCanaisSemCashback(t)).toBe(0); // de novo: nada
    expect(await lancamentos(t, anota.id)).toEqual([{ origem: 'credito', delta: 10 }, { origem: 'estorno', delta: -10 }]);
    expect(await lancamentos(t, ifood.id)).toEqual([{ origem: 'credito', delta: 8 }, { origem: 'estorno', delta: -8 }]);
    expect(await lancamentos(t, da99.id)).toEqual([{ origem: 'credito', delta: 6 }, { origem: 'estorno', delta: -6 }]);
    expect(await lancamentos(t, keeta.id)).toEqual([{ origem: 'credito', delta: 3 }, { origem: 'estorno', delta: -3 }]);
    expect(await lancamentos(t, card.id)).toEqual([{ origem: 'credito', delta: 5 }]); // o do cardápio fica
    expect(await lancamentos(t, manual.id)).toEqual([{ origem: 'credito', delta: 2 }]); // o manual do painel fica
    expect(await saldo(t, tel)).toBe(7);
    expect(await saldo(t, '08007050501')).toBe(0);
    // O estorno tem o id do cancelamento: o pedido do Anota AI cancelado depois não tira outra vez.
    const [estorno] = await q(`select id from cashback_movimento where tenant_id = $1 and pedido_id = $2 and origem = 'estorno'`, [t, anota.id]);
    expect(estorno.id).toBe(uuidDeChave('cashback-estorno', t, anota.id, 'valor'));
    await svc.estornarPedido(t, anota.id, tel, false);
    expect(await lancamentos(t, anota.id)).toEqual([{ origem: 'credito', delta: 10 }, { origem: 'estorno', delta: -10 }]);
    expect(await saldo(t, tel)).toBe(7);
  });

  it('o crédito de antes do "zerado pela loja" do mesmo telefone fica de fora da rotina (a 608 já tirou o saldo inteiro)', async () => {
    const t = await empresa('antes do zerado');
    const tel = '21966661021';
    const anota = await pedido(t, 'anotaai', tel);
    await svc.creditarPedido(t, { telefone: tel, pedidoId: anota.id, total: 100 });
    // Tudo no PASSADO (o crédito, o zerado e os créditos seguintes), em ordem: o estorno da rotina sai agora e fica depois de
    // todos, como na loja. Com os créditos gravados à frente do relógio, o estorno do 1º pedido ficava antes deles no extrato,
    // virava dívida e o crédito do 2º pagava essa dívida — a rotina tirava só o que sobrava dele (o saldo dava 8, não 5).
    await q(`update cashback_movimento set criado_em = criado_em - interval '1 minute' where tenant_id = $1`, [t]);
    await q(
      `insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, criado_em)
       values ($1, $2, 'valor', -10, 'zerado_pela_loja', clock_timestamp() - interval '50 seconds')`,
      [t, tel],
    );
    expect(await saldo(t, tel)).toBe(0);
    expect(await svc.tirarCreditosDosCanaisSemCashback(t)).toBe(0);
    expect(await lancamentos(t, anota.id)).toEqual([{ origem: 'credito', delta: 10 }]);
    // O crédito que chega DEPOIS do zerado (o servidor da loja ainda na versão antiga) sai — o da 99 também (a versão de 21/12/2026
    // ainda credita a 99); o do cardápio fica.
    const outro = await pedido(t, 'anotaai', tel);
    const da99 = await pedido(t, '99food', tel);
    const card = await pedido(t, 'cardapio', tel);
    for (const [p, delta, s] of [[outro, 4, 2], [da99, 3, 3], [card, 5, 4]] as [any, number, number][])
      await q(
        `insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, pedido_id, criado_em)
         values ($1, $2, 'valor', $3, 'credito', $4, clock_timestamp() - interval '40 seconds' + make_interval(secs => $5))`,
        [t, tel, delta, p.id, s],
      );
    expect(await saldo(t, tel)).toBe(12);
    expect(await svc.tirarCreditosDosCanaisSemCashback(t)).toBe(2);
    expect(await lancamentos(t, outro.id)).toEqual([{ origem: 'credito', delta: 4 }, { origem: 'estorno', delta: -4 }]);
    expect(await lancamentos(t, da99.id)).toEqual([{ origem: 'credito', delta: 3 }, { origem: 'estorno', delta: -3 }]);
    expect(await lancamentos(t, card.id)).toEqual([{ origem: 'credito', delta: 5 }]);
    expect(await saldo(t, tel)).toBe(5);
  });

  it('a alteração do pedido passa pela regra antes do recálculo do cashback (o pedido de outra plataforma nem recalcula)', () => {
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
