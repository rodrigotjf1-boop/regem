import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { uuidDeChave } from '../../common/id-deterministico';
import { CashbackService } from './cashback.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// REGRA DO DONO (07/12/2026; ERR-1546): "os pontos ou cashback nunca ficam negativos ficam somente zerados. cliente não pode
// dever cashback nem ponto fidelidade". O saldo é a soma do extrato, nunca abaixo de zero — mas a SOMA ficava negativa (o
// estorno antigo do crédito que o cliente já tinha gastado): o saldo mostrava R$ 0 e a dívida escondida comia os próximos
// créditos. Agora a nuvem lança o "zerado" (exatamente a falta) antes do crédito e de hora em hora, e a migration 567 zera a que
// já existia — a mesma gravação (V74). O servidor da loja não zera: a nuvem zera e o lançamento desce pelo extrato.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cashback-saldo-nunca-negativo-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

/**
 * O arquivo da migration 567 recortado à empresa do teste: a migration age em TODAS as empresas e o banco do CI é dividido entre
 * as suítes — rodada inteira, ela gravava (e travava) as linhas das outras suítes que têm dívida de propósito, e uma delas
 * esperava além do prazo. O recorte só acrescenta a empresa ao `where` de cada gravação (cada ponto tem de existir uma vez).
 */
function migracao567DaEmpresa(t: string): string {
  let texto = readFileSync(join(__dirname, '../../../../database/migrations/567_saldo_nunca_negativo.sql'), 'utf8');
  const recortes: [string, string][] = [
    ['where m.tenant_id is not null', `where m.tenant_id is not null and m.tenant_id = '${t}'`],
    ['where c.plano_id is not null) x', `where c.plano_id is not null and c.tenant_id = '${t}') x`],
  ];
  for (const [de, para] of recortes) {
    expect(texto.split(de).length - 1).toBe(1);
    texto = texto.replace(de, para);
  }
  return texto;
}

descrever('cashback — o saldo nunca fica devendo (Postgres real)', () => {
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
    else delete process.env.EDGE_MODE;
    if (empresas.length) {
      for (const t of ['cashback_vale', 'cashback_movimento', 'cashback_saldo', 'cashback_produto_valor', 'cashback_plano'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  async function empresa(nome: string) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste cashback nunca negativo — ${nome}`]))[0].id as string;
    empresas.push(t);
    await q(`insert into cashback_plano (tenant_id, tipo, ativo, percentual, base) values ($1, 'valor', true, '10', 'total')`, [t]);
    return t;
  }
  /** A dívida de antes da regra: ganhou R$ 10, gastou R$ 10 e o pedido foi cancelado com o estorno antigo (o crédito inteiro). */
  async function comDivida(t: string, tel: string) {
    const p0 = randomUUID();
    await q(
      `insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, pedido_id, criado_em) values
         ($1, $2, 'valor', 10, 'credito', $3, now() - interval '3 minutes'),
         ($1, $2, 'valor', -10, 'resgate', null, now() - interval '2 minutes')`,
      [t, tel, p0],
    );
    const [ultimo] = await q(
      `insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, pedido_id, criado_em)
       values ($1, $2, 'valor', -10, 'estorno', $3, now() - interval '1 minute') returning id`,
      [t, tel, p0],
    );
    expect(await somaDoExtrato(t, tel)).toBe(-10);
    expect(await saldo(t, tel)).toBe(0); // o saldo mostra zero — a dívida fica escondida
    return ultimo.id as string;
  }
  const somaDoExtrato = async (t: string, tel: string) =>
    Number((await q(`select coalesce(sum(delta), 0) as s from cashback_movimento where tenant_id = $1 and telefone = $2 and tipo = 'valor'`, [t, tel]))[0].s);
  const saldo = async (t: string, tel: string) =>
    Number((await q(`select saldo from cashback_saldo where tenant_id = $1 and telefone = $2 and tipo = 'valor'`, [t, tel]))[0]?.saldo ?? 0);
  const zerados = (t: string, tel: string) =>
    q(`select id, delta::float8 as delta from cashback_movimento where tenant_id = $1 and telefone = $2 and origem = 'zerado'`, [t, tel]);

  it('na nuvem, o crédito novo zera a dívida antes de entrar: os R$ 5 ganhos ficam com o cliente', async () => {
    const t = await empresa('crédito');
    const tel = '21966660801';
    const ultimo = await comDivida(t, tel);
    await svc.creditarPedido(t, { telefone: tel, pedidoId: randomUUID(), total: 50 }); // + R$ 5
    expect(await saldo(t, tel)).toBe(5); // antes: 0 — os R$ 5 pagavam a dívida
    expect(await zerados(t, tel)).toEqual([{ id: uuidDeChave('cashback-zerado', t, tel, 'valor', ultimo), delta: 10 }]);
    expect(await somaDoExtrato(t, tel)).toBe(5);
  });

  it('o pedido que creditou logo depois do "zerado" é cancelado: o estorno tira o crédito INTEIRO (o "zerado" vem antes no empate)', async () => {
    const t = await empresa('estorno depois do zerado');
    const tel = '21966660802';
    await comDivida(t, tel);
    const p1 = randomUUID();
    await svc.creditarPedido(t, { telefone: tel, pedidoId: p1, total: 150 }); // + R$ 15, na mesma transação do "zerado" (+10)
    expect(await saldo(t, tel)).toBe(15);
    // O crédito e o "zerado" têm o mesmo `criado_em` (o `now()` da transação). Força o crédito a vir antes no desempate pelo id:
    // lido nessa ordem, o crédito pagaria a dívida e o estorno tiraria só R$ 5 — o cliente ficaria com R$ 10 do pedido cancelado.
    await q(
      `update cashback_movimento set id = '00000000-0000-0000-0000-000000000000'
        where tenant_id = $1 and pedido_id = $2 and origem = 'credito'`,
      [t, p1],
    );
    await svc.estornarPedido(t, p1, tel, false);
    const estorno = await q(`select delta::float8 as d from cashback_movimento where tenant_id = $1 and pedido_id = $2 and origem = 'estorno'`, [t, p1]);
    expect(estorno.map((r: any) => r.d)).toEqual([-15]);
    expect(await somaDoExtrato(t, tel)).toBe(0);
    expect(await saldo(t, tel)).toBe(0);
  });

  it('a rotina da nuvem zera a dívida uma vez só (o id do último lançamento) e o crédito seguinte entra inteiro', async () => {
    const t = await empresa('rotina');
    const tel = '21966660803';
    const ultimo = await comDivida(t, tel);
    expect(await svc.zerarDividas(t)).toBe(1);
    expect(await svc.zerarDividas(t)).toBe(0); // de novo: nada
    expect(await zerados(t, tel)).toEqual([{ id: uuidDeChave('cashback-zerado', t, tel, 'valor', ultimo), delta: 10 }]);
    expect(await somaDoExtrato(t, tel)).toBe(0);
    await svc.creditarPedido(t, { telefone: tel, pedidoId: randomUUID(), total: 30 }); // + R$ 3
    expect(await saldo(t, tel)).toBe(3);
    expect(await zerados(t, tel)).toHaveLength(1);
  });

  it('o servidor da loja nunca zera: nem a rotina, nem o crédito (a nuvem zera e o "zerado" desce pelo extrato)', async () => {
    const t = await empresa('loja');
    const tel = '21966660804';
    await comDivida(t, tel);
    process.env.EDGE_MODE = 'true';
    try {
      expect(await svc.zerarDividas(t)).toBe(0);
      await svc.creditarPedido(t, { telefone: tel, pedidoId: randomUUID(), total: 50 });
    } finally {
      delete process.env.EDGE_MODE;
    }
    expect(await zerados(t, tel)).toEqual([]);
  });

  it('migration 567: zera a dívida que já existia — a MESMA gravação da rotina (V74), uma vez só; quem não deve fica como está', async () => {
    const t = await empresa('migration 567');
    const [devendo, emDia] = ['21966660805', '21966660806'];
    const ultimo = await comDivida(t, devendo);
    await svc.creditarPedido(t, { telefone: emDia, pedidoId: randomUUID(), total: 20 });

    const arquivo = migracao567DaEmpresa(t);
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(arquivo);
      await c.query(arquivo); // de novo: nada a mais
      const lancados = (await c.query(`select telefone, id, delta::float8 as delta from cashback_movimento where tenant_id = $1 and origem = 'zerado'`, [t]))
        .rows;
      // O id da rotina e do crédito: o que rodar depois não lança outro.
      expect(lancados).toEqual([{ telefone: devendo, id: uuidDeChave('cashback-zerado', t, devendo, 'valor', ultimo), delta: 10 }]);
      const somas = (
        await c.query(
          `select telefone, sum(delta)::float8 as s from cashback_movimento where tenant_id = $1 and tipo = 'valor' group by telefone order by telefone`,
          [t],
        )
      ).rows;
      expect(somas).toEqual([
        { telefone: devendo, s: 0 },
        { telefone: emDia, s: 2 },
      ]);
    } finally {
      await c.query('rollback').catch(() => {});
      c.release();
    }
  });
});
