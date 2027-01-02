import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CardapioService } from '../cardapio/cardapio.service';
import { CashbackService } from '../cashback/cashback.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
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
  const antes = { edge: process.env.EDGE_MODE, segredo: process.env.CLIENTE_TOKEN_SECRET };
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
    // O fechamento do cardápio assina o token do cliente (o CI não tem JWT_SECRET) — um valor de teste.
    if (!process.env.JWT_SECRET && !antes.segredo) process.env.CLIENTE_TOKEN_SECRET = `teste-${randomUUID()}`;
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    // As tabelas só da nuvem que o fechamento lê, no banco de loja do CI (V44).
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  afterAll(async () => {
    for (const [nome, valor] of [['EDGE_MODE', antes.edge], ['CLIENTE_TOKEN_SECRET', antes.segredo]] as const) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
    for (const t of empresas) {
      for (const tabela of ['pedido_externo', 'cardapio_senha_seq', 'cardapio_config', 'produto', 'unidade'])
        await q(`delete from ${tabela} where tenant_id = $1`, [t]).catch(() => undefined);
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

  // Pedido do dono (24/12/2026): "no delivery o NUMERO DO PEDIDO … ja se torna a SENHA DO DELIVERY como pedidos nao tem numeros
  // iguais nao tem logica ter dois numeros". O cliente do cardápio recebia um terceiro número, de um contador só do cardápio.
  it('o pedido feito no Regem tem um número só: o código gravado é o número do dia; o de outra plataforma continua com o de lá', async () => {
    const { t, u } = await empresa();
    const d = servico();
    const doRegem = () => ({
      id: randomUUID(),
      clienteNome: 'Cliente',
      itens: [{ descricao: 'X-Burger', quantidade: 1, precoUnitario: 30 }],
      total: 30,
      formaPagamento: 'pix',
    });
    const entradas: [string, any][] = [
      ['cardapio', doRegem()],
      ['manual', doRegem()],
      ['cardapio_web', raw('8141')],
      ['cardapio_web', { ...raw('8142'), display_id: 1570 }],
    ];
    for (const [canal, pedido] of entradas) await d.ingest(t, u, canal, pedido);
    expect(await q(`select canal, numero, display_id as codigo from pedido_externo where tenant_id = $1 order by numero`, [t])).toEqual([
      { canal: 'cardapio', numero: 1, codigo: '1' },
      { canal: 'manual', numero: 2, codigo: '2' },
      { canal: 'cardapio_web', numero: 3, codigo: '#3' }, // a plataforma não mandou o código dela: o "#" diz que o número é nosso
      { canal: 'cardapio_web', numero: 4, codigo: '1570' },
    ]);
  });

  it('o fechamento do cardápio devolve ao cliente o número do pedido; o contador que era só do cardápio fica sem uso', async () => {
    const { t, u } = await empresa();
    const d = servico();
    const eventos = { emit: () => true } as any;
    const auditoria = { registrar: async () => undefined } as any;
    const vendas = new VendasService(db, auditoria, eventos, new ProducaoPedidoService(db, auditoria, eventos), new FiscalService(db, auditoria), {} as any);
    const cardapio = new CardapioService(db, vendas, d, {} as any, new FidelidadeService(db), new CashbackService(db), eventos, {} as any);
    const token = `tk-${randomUUID()}`;
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo, pagamentos) values ($1,$2,$3,true,'retirada','["entrega"]'::jsonb)`,
      [t, u, token],
    );
    const [{ id: produtoId }] = await q(
      `insert into produto (tenant_id, nome, preco_venda, vai_para_producao, controla_estoque) values ($1,'X-Burger',30,false,false) returning id`,
      [t],
    );
    await d.ingest(t, u, 'cardapio_web', raw('8151')); // o nº 1 do dia é de outro canal
    const pedir = (clientRef: string): Promise<any> =>
      cardapio.receberPedido(token, {
        tipo: 'retirada',
        cliente: 'Cliente de teste',
        telefone: '21999990000',
        formaPagamento: 'entrega',
        confirmarRepetido: true,
        clientRef,
        itens: [{ produtoId, quantidade: 1 }],
      } as any);
    const ref = randomUUID();
    const r = await pedir(ref);
    const [p] = await q(`select numero, display_id as codigo from pedido_externo where tenant_id = $1 and canal = 'cardapio'`, [t]);
    expect({ oCliente: r.displayId, ...p }).toEqual({ oCliente: '2', numero: 2, codigo: '2' });
    // O mesmo envio de novo (a internet caiu na volta): o mesmo pedido, com o mesmo número.
    expect(await pedir(ref)).toMatchObject({ pedidoId: r.pedidoId, displayId: '2' });
    expect(await pedir(randomUUID())).toMatchObject({ displayId: '3' });
    expect(await q(`select ultimo from cardapio_senha_seq where tenant_id = $1`, [t])).toEqual([]);
  });

  it('a numeração de cada empresa é dela: outra empresa ao mesmo tempo começa no 1 e não espera a trava da primeira', async () => {
    const x = await empresa();
    const y = await empresa();
    const d = servico();
    const [px, py] = await Promise.all([d.ingest(x.t, x.u, 'cardapio_web', raw('8111')), d.ingest(y.t, y.u, 'cardapio_web', raw('8111'))]);
    expect([px.numero, py.numero]).toEqual([1, 1]);
  });

  // Pedido do dono (02/01/2027): "ao passar de meia noite nao resetar a senha do delivery, tem momentos que ficam mais de um pedido
  // com a mesma senha". O número do pedido é a senha D: ele recomeça às 6h da manhã, no fuso da operação, nunca à meia-noite.
  it('o dia é o expediente da operação (São Paulo, das 6h às 6h), em qualquer fuso da sessão: o pedido das 05:59 não conta; o das 06:01 conta', async () => {
    const { t, u } = await empresa();
    const d = servico();
    const ontem = await d.ingest(t, u, 'cardapio_web', raw('8121'));
    const hoje = await d.ingest(t, u, 'cardapio_web', raw('8122'));
    const comeco = new Date((await q(`select ((((now() at time zone 'America/Sao_Paulo') - interval '6 hours')::date + time '06:00') at time zone 'America/Sao_Paulo') as c`))[0].c);
    const minutos = (n: number) => new Date(comeco.getTime() + n * 60_000);
    await q(`update pedido_externo set criado_em = $2, numero = 41 where id = $1`, [ontem.id, minutos(-1)]);
    await q(`update pedido_externo set criado_em = $2, numero = 6 where id = $1`, [hoje.id, minutos(1)]);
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
