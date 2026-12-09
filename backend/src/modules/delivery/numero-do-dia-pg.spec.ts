import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DeliveryService } from './delivery.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// INT-R1-81 (auditoria de Integrações R1, PDF d8e23ffe, 08/12/2026): dois pedidos DIFERENTES que entravam juntos saíam com o
// mesmo número do dia (o "#284" do card, mig 052). Na produção: 107 grupos repetidos, 32 nos últimos 30 dias — 30 deles um
// pedido da Anota Aí e um do iFood da mesma loja, gravados a até 5 s um do outro. O máximo era lido fora de transação e o
// pedido gravado depois, com a procura do cliente e do pedido igual no meio.
//
// O teste FORÇA o cruzamento (V72/V98): a procura do cliente — que roda entre a leitura do número e a gravação no código antigo —
// segura cada entrada até as duas terem chegado. No código antigo as duas leram o mesmo máximo (número 1 nas duas); no novo o
// número é reservado sob a trava da linha da empresa, na transação que grava. Contra o Postgres (TEST_PG_URL).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('numero-do-dia-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('o número do dia do pedido (INT-R1-81)', () => {
  let pool: Pool;
  let db: any;
  const empresas: string[] = [];
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const antesEdge = process.env.EDGE_MODE;
  const silencio = { log() {}, warn() {}, error() {}, debug() {} };

  const servico = () => {
    const d: any = new (DeliveryService as any)(db, {}, {}, {}, {}, { emit: () => undefined }, { flashPedidos: () => undefined });
    d.logger = silencio;
    d.deferirParaEdge = async () => false;
    d.resolverCliente = async () => null;
    d.vincularCliente = async () => undefined;
    d.dispararWebhook = async () => undefined;
    d.aceitarSeAutomatico = async (_t: string, _u: string, row: any) => row;
    return d;
  };
  const empresa = async () => {
    const t = randomUUID();
    empresas.push(t);
    await q(`insert into empresa (id, nome) values ($1, 'teste número do dia')`, [t]);
    const [{ id: u }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [t]);
    return { t, u: u as string };
  };
  // O detalhe de um pedido do Cardápio Web (o canal não importa para o número; o adaptador é o mais simples).
  const raw = (id: string) => ({
    id: Number(id),
    status: 'confirmed',
    order_type: 'delivery',
    customer: { name: 'Cliente', phone: '11999990000' },
    items: [{ item_id: 1, name: 'X-Burger', quantity: 1, total_price: 30, options: [] }],
    payments: [{ payment_method: 'pix', payment_type: 'online', status: 'paid', total: 30 }],
    total: 30,
  });

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    if (antesEdge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antesEdge;
    for (const t of empresas) {
      await q(`delete from pedido_externo where tenant_id = $1`, [t]).catch(() => undefined);
      await q(`delete from unidade where tenant_id = $1`, [t]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [t]).catch(() => undefined);
    }
    await pool.end();
  });

  it('dois pedidos distintos que entram juntos saem com números diferentes; o terceiro segue; a repetição devolve o original', async () => {
    const { t, u } = await empresa();
    const d = servico();
    // A procura do cliente segura cada entrada até as DUAS terem chegado (no código antigo, as duas já tinham lido o número).
    let chegaram = 0;
    let soltar!: () => void;
    const juntas = new Promise<void>((r) => (soltar = r));
    const prazo = setTimeout(() => soltar(), 3000);
    d.resolverCliente = async () => {
      if (++chegaram >= 2) soltar();
      await juntas;
      return null;
    };
    const [a, b] = await Promise.all([
      d.ingest(t, u, 'cardapio_web', raw('8101')),
      d.ingest(t, u, 'cardapio_web', raw('8102')),
    ]);
    clearTimeout(prazo);
    expect(chegaram).toBe(2);
    expect(a.id).not.toBe(b.id);
    expect([a.numero, b.numero].sort()).toEqual([1, 2]);

    d.resolverCliente = async () => null;
    const c = await d.ingest(t, u, 'cardapio_web', raw('8103'));
    expect(c.numero).toBe(3);
    const deNovo = await d.ingest(t, u, 'cardapio_web', raw('8101'));
    expect({ id: deNovo.id, numero: deNovo.numero }).toEqual({ id: a.id, numero: a.numero });
    const gravados = await q(`select numero from pedido_externo where tenant_id = $1 order by numero`, [t]);
    expect(gravados.map((r) => r.numero)).toEqual([1, 2, 3]);
  });

  it('a numeração de cada empresa é dela: outra empresa ao mesmo tempo começa no 1 e não espera a trava da primeira', async () => {
    const x = await empresa();
    const y = await empresa();
    const d = servico();
    const [px, py] = await Promise.all([d.ingest(x.t, x.u, 'cardapio_web', raw('8111')), d.ingest(y.t, y.u, 'cardapio_web', raw('8111'))]);
    expect([px.numero, py.numero]).toEqual([1, 1]);
  });

  it('o dia é o da operação (São Paulo), em qualquer fuso da sessão: o pedido de ontem às 23:59 não conta; o de hoje às 00:01 conta', async () => {
    const { t, u } = await empresa();
    const d = servico();
    const ontem = await d.ingest(t, u, 'cardapio_web', raw('8121'));
    const hoje = await d.ingest(t, u, 'cardapio_web', raw('8122'));
    const meiaNoite = `(((now() at time zone 'America/Sao_Paulo')::date)::timestamp at time zone 'America/Sao_Paulo')`;
    await q(`update pedido_externo set criado_em = ${meiaNoite} - interval '1 minute', numero = 41 where id = $1`, [ontem.id]);
    await q(`update pedido_externo set criado_em = ${meiaNoite} + interval '1 minute', numero = 6 where id = $1`, [hoje.id]);
    const novo = await d.ingest(t, u, 'cardapio_web', raw('8123'));
    expect(novo.numero).toBe(7);
  });

  it('a trava é a linha da empresa e só segura os números: a gravação com chave para a empresa passa durante a trava', async () => {
    const { t, u } = await empresa();
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`select 1 from empresa where id = $1 for no key update`, [t]);
      // Outra gravação que aponta a empresa (chave estrangeira = `for key share`) não espera a trava.
      const outra = await pool.query(`insert into unidade (tenant_id, nome) values ($1, 'Loja 2') returning id`, [t]);
      expect(outra.rows).toHaveLength(1);
      // A entrada do pedido espera a trava (o número sai depois dela).
      const d = servico();
      const entrada = d.ingest(t, u, 'cardapio_web', raw('8131'));
      const meuPid = (await c.query('select pg_backend_pid() as pid')).rows[0].pid;
      let presa = false;
      for (let i = 0; i < 100 && !presa; i++) {
        const r = await pool.query(
          `select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid)) and query ilike '%from empresa%for no key update%'`,
          [meuPid],
        );
        presa = r.rows.length > 0;
        if (!presa) await new Promise((ok) => setTimeout(ok, 50));
      }
      expect(presa).toBe(true);
      await c.query('commit');
      expect((await entrada).numero).toBe(1);
    } finally {
      c.release();
    }
  });
});
