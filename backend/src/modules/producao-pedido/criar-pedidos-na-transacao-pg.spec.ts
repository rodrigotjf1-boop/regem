import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq, sql } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VENDA LÊ TUDO PELA TRANSAÇÃO DELA — achado lateral da auditoria de DESEMPENHO, rodada 2 (05/12/2026); V136 / ERR-927.
//
// Dentro de `criarPedidos(tx, …)` — a transação da venda, que já segura uma conexão do pool — duas leituras iam pelo banco do
// serviço, isto é, por OUTRA conexão: `edgeAtivo(this.db, …)` (a loja tem servidor ligado?) e o módulo KDS da loja
// (`kdsLigadoNaLoja` → `ModuloService.ativo`, pelo `this.db` dele). Com o pool tomado por vendas, cada uma esperava uma conexão
// que só outra venda devolveria: travava até o tempo de espera do pool e a venda caía. Agora as duas vão pelo `tx` — o módulo
// num SAVEPOINT, para a falha da leitura desfazer só ele e a venda seguir com o "vale ligado" de sempre — e o módulo é lido UMA
// vez por venda (as estações, a reserva do item com setor e o "adiar" decidem pela mesma leitura; eram até três).
// · sem depender de tempo: o pool que anota o que é pedido a ele (consulta solta ou conexão nova) enquanto a venda roda — nada
//   (no código antigo: a leitura do servidor da loja e as do módulo KDS, pelo pool); e as leituras do módulo pelo `logger` do
//   drizzle — uma (no antigo, três na loja comum);
// · o efeito: duas vendas que seguram as 2 conexões de um pool de 2 terminam (no antigo, "timeout exceeded when trying to
//   connect"); e 6 vendas em paralelo no mesmo pool também;
// · a falha da leitura do módulo não derruba a venda: o savepoint segura a transação.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('criar-pedidos-na-transacao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

// Um pool de verdade que ANOTA o que é pedido a ele enquanto `naVenda` vale: consulta solta (`pool.query`, o que o drizzle faz
// fora de uma transação) ou conexão nova (`pool.connect`, uma transação nova). A transação da venda pega a conexão dela antes.
function poolQueAnota(max: number, connectionTimeoutMillis?: number) {
  const pool = new Pool({ connectionString: URL_PG, max, connectionTimeoutMillis });
  const estado = { naVenda: false, fora: [] as string[] };
  const query0 = pool.query.bind(pool) as (...a: any[]) => any;
  const connect0 = pool.connect.bind(pool) as (...a: any[]) => any;
  let dentroDoQuery = false; // o `pool.query` pede a conexão dele ao `connect`: conta uma vez só
  (pool as any).query = (...a: any[]) => {
    if (estado.naVenda) estado.fora.push(String(typeof a[0] === 'string' ? a[0] : a[0]?.text ?? a[0]).replace(/\s+/g, ' ').trim().slice(0, 90));
    dentroDoQuery = true;
    try {
      return query0(...a);
    } finally {
      dentroDoQuery = false;
    }
  };
  (pool as any).connect = (...a: any[]) => {
    if (estado.naVenda && !dentroDoQuery) estado.fora.push('connect: outra conexão');
    return connect0(...a);
  };
  return { pool, estado };
}

descrever('criarPedidos lê tudo pela transação da venda (V136, Postgres real)', () => {
  const principal = poolQueAnota(4);
  const pool = principal.pool;
  // As consultas da venda pelo `logger` do drizzle (as da transação e as soltas), para contar as leituras do módulo.
  const daVenda: string[] = [];
  const db = drizzle(pool, {
    schema,
    logger: { logQuery: (texto: string) => { if (principal.estado.naVenda) daVenda.push(texto); } },
  }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const svc: any = new ProducaoPedidoService(db, auditoria, eventos);
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r: any) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;
  const empresas: string[] = [];
  const antes = process.env.EDGE_MODE;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // o caminho da NUVEM: o `edgeAtivo` consulta de verdade
    // As tabelas só da nuvem que o `edgeAtivo` lê (o banco do CI é de loja), no formato das outras specs; sem corrida entre
    // arquivos que criam a mesma tabela (23505/42P07 = outra já criou).
    const criar = (s: string) =>
      q(s).catch((e: any) => {
        if (!['23505', '42P07'].includes(e?.code)) throw e;
      });
    await criar(`create table if not exists edge_status (id uuid primary key default gen_random_uuid(), tenant_id uuid,
                   unidade_id uuid, recebido_em timestamptz not null default now())`);
    await criar(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
                   ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
                   disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
                   recebido_em timestamptz not null default now())`);
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (empresas.length) {
      for (const t of [
        'impressao_job', 'producao_pedido_item', 'producao_pedido', 'comanda', 'delivery_config', 'modulo_ativacao',
        'produto_destino_producao', 'produto', 'equipamento', 'setor', 'unidade',
      ])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  const empresa = async (nome: string) => {
    const t = await um(`insert into empresa (nome) values ($1) returning id`, [nome]);
    empresas.push(t);
    return t;
  };
  const equip = (t: string, u: string, nome: string, tipo: 'kds' | 'impressora', o: { padrao?: boolean } = {}) =>
    um(
      `insert into equipamento (tenant_id, unidade_id, nome, token, tipo, ativo, faz_producao, padrao, conexao, host)
       values ($1,$2,$3,$4,$5,true,true,$6,'rede','10.0.0.9') returning id`,
      [t, u, nome, 'tok-' + randomUUID(), tipo, !!o.padrao],
    );
  const produtoDe = async (t: string, nome: string, setor: string | null = null) =>
    (await db.select().from(schema.produto).where(eq(schema.produto.id, await um(
      `insert into produto (tenant_id, nome, vai_para_producao, setor_producao_id) values ($1,$2,true,$3) returning id`, [t, nome, setor],
    ))))[0];
  const novaComanda = (t: string, u: string) => um(`insert into comanda (tenant_id, unidade_id, status) values ($1,$2,'fechada') returning id`, [t, u]);
  const item = (p: any) => ({ produto: p, descricao: p.nome, quantidade: 1, opcaoIds: [] });

  // A loja SEM estações, com o módulo KDS DESLIGADO na empresa e a via "adiar até o KDS" ligada: a venda passa pelas três
  // leituras do módulo (as estações, a reserva do item com setor e o adiar) e pela do servidor da loja.
  async function lojaComum() {
    const t = await empresa('teste venda na transacao comum');
    const u = await um(`insert into unidade (tenant_id, nome) values ($1,'Loja') returning id`, [t]);
    const padrao = await equip(t, u, 'Padrão', 'impressora', { padrao: true });
    const cozinha = await um(`insert into setor (tenant_id, unidade_id, nome) values ($1,$2,'Cozinha') returning id`, [t, u]);
    await q(`insert into modulo_ativacao (tenant_id, modulo, ativo) values ($1,'kds',false)`, [t]);
    await q(`insert into delivery_config (tenant_id, unidade_id, adiar_producao_ate_kds) values ($1,$2,true)`, [t, u]);
    const itens = [item(await produtoDe(t, 'Prato', cozinha)), item(await produtoDe(t, 'Suco'))];
    return { t, u, padrao, itens };
  }
  // A loja EM estações (um KDS com produto marcado; o módulo KDS no padrão, ligado).
  async function lojaEmEstacoes() {
    const t = await empresa('teste venda na transacao estacoes');
    const u = await um(`insert into unidade (tenant_id, nome) values ($1,'Loja') returning id`, [t]);
    const padrao = await equip(t, u, 'Padrão', 'impressora', { padrao: true });
    const chapa = await equip(t, u, 'Chapa', 'kds');
    const burger = await produtoDe(t, 'Burger');
    await q(`insert into produto_destino_producao (tenant_id, produto_id, equipamento_id) values ($1,$2,$3)`, [t, burger.id, chapa]);
    const itens = [item(burger), item(await produtoDe(t, 'Batata'))];
    return { t, u, padrao, chapa, itens };
  }
  const vias = async (comandaId: string) =>
    (await q(`select equipamento_id, via from impressao_job where comanda_id = $1 order by criado_em, id`, [comandaId])).map(
      (j: any) => `${j.via}:${j.equipamento_id}`,
    );

  it('sem depender de tempo: nada é pedido ao pool fora da transação enquanto a venda roda, e o módulo é lido uma vez', async () => {
    const venda = async (s: any, d: any, l: { t: string; u: string; itens: any[] }) => {
      const comandaId = await novaComanda(l.t, l.u);
      principal.estado.fora = [];
      daVenda.length = 0;
      const cartoes = await d.transaction(async (tx: any) => {
        principal.estado.naVenda = true;
        try {
          return await s.criarPedidos(tx, { tenantId: l.t, unidadeId: l.u, comandaId, origem: 'balcao' }, l.itens);
        } finally {
          principal.estado.naVenda = false;
        }
      });
      // Cada leitura do módulo (`ModuloService.ativo`) começa pelo plano contratado — a consulta à `ativacao`.
      const modulo = daVenda.filter((texto) => /\bfrom ativacao\b/.test(texto)).length;
      return { comandaId, cartoes, fora: [...principal.estado.fora], modulo };
    };
    const comum = await lojaComum();
    const a = await venda(svc, db, comum);
    // O módulo KDS foi lido (pela transação): desligado, o Prato (setor sem KDS) cai na padrão e a via sai na venda.
    expect(await vias(a.comandaId)).toEqual([`producao:${comum.padrao}`]);
    expect(a.cartoes).toHaveLength(1);
    const estacoes = await lojaEmEstacoes();
    const b = await venda(svc, db, estacoes);
    // Em estações: o cartão do KDS da Chapa e o de papel (a Batata, na padrão).
    expect(b.cartoes.map((c: any) => c.destinoTipo).sort()).toEqual(['impressora', 'kds']);
    expect(await vias(b.comandaId)).toEqual([`producao:${estacoes.padrao}`]);
    // No código antigo a falha mostra o que ia por fora: o servidor da loja (`edge_status`…) e o módulo (`ativacao`,
    // `modulo_ativacao`), cada uma pedindo outra conexão ao pool. E o módulo da loja comum era lido TRÊS vezes (as estações, a
    // reserva do Prato e o "adiar"); agora uma, pela transação — o savepoint dela não custa mais do que as leituras de antes.
    expect({ comum: a.fora, estacoes: b.fora, leiturasDoModulo: [a.modulo, b.modulo] }).toEqual({
      comum: [],
      estacoes: [],
      leiturasDoModulo: [1, 1],
    });
  });

  it('o efeito: duas vendas que seguram as 2 conexões de um pool de 2 terminam; e 6 em paralelo também', async () => {
    const l = await lojaComum();
    const { pool: poolDe2 } = poolQueAnota(2, 10_000);
    const db2 = drizzle(poolDe2, { schema }) as any;
    const svc2: any = new ProducaoPedidoService(db2, auditoria, eventos);
    try {
      // A barreira: as duas vendas só seguem quando AS DUAS já seguram a sua conexão — o pool fica sem nenhuma livre. Uma
      // leitura fora da transação esperaria até o tempo de espera do pool (10 s) e a venda cairia.
      let dentro = 0;
      let soltar!: () => void;
      const asDuas = new Promise<void>((r) => (soltar = r));
      const presa = async () => {
        const comandaId = await novaComanda(l.t, l.u);
        return db2.transaction(async (tx: any) => {
          await tx.execute(sql`select 1`);
          if (++dentro === 2) soltar();
          await asDuas;
          return svc2.criarPedidos(tx, { tenantId: l.t, unidadeId: l.u, comandaId, origem: 'balcao' }, l.itens);
        });
      };
      const duas = await Promise.allSettled([presa(), presa()]);
      expect(duas.map((r) => (r.status === 'fulfilled' ? 'terminou' : String((r as PromiseRejectedResult).reason?.message ?? r)))).toEqual([
        'terminou',
        'terminou',
      ]);
      const seis = await Promise.allSettled(
        Array.from({ length: 6 }, async () => {
          const comandaId = await novaComanda(l.t, l.u);
          return db2.transaction((tx: any) => svc2.criarPedidos(tx, { tenantId: l.t, unidadeId: l.u, comandaId, origem: 'balcao' }, l.itens));
        }),
      );
      expect(seis.filter((r) => r.status === 'fulfilled')).toHaveLength(6);
    } finally {
      await poolDe2.end();
    }
  });

  it('a leitura do módulo KDS que falha não derruba a venda: o savepoint segura a transação e vale ligado', async () => {
    const l = await lojaEmEstacoes();
    // O módulo que falha NO BANCO que recebe (o da transação, no código de agora): sem o savepoint, a transação da venda
    // ficaria abortada (25P02) e a venda cairia na consulta seguinte.
    const modulos = {
      ativo: async (_t: string, _u: string | null, _m: string, banco?: any) => {
        await (banco ?? db).execute(sql`select * from tabela_que_nao_existe_des2c`);
        return true;
      },
    } as any;
    const comFalha: any = new ProducaoPedidoService(db, auditoria, eventos, undefined, modulos);
    const comandaId = await novaComanda(l.t, l.u);
    const cartoes = await db.transaction((tx: any) =>
      comFalha.criarPedidos(tx, { tenantId: l.t, unidadeId: l.u, comandaId, origem: 'balcao' }, l.itens),
    );
    // "Vale ligado": a loja segue em estações (o cartão do KDS da Chapa e o de papel), e a via da Batata saiu.
    expect(cartoes.map((c: any) => c.destinoTipo).sort()).toEqual(['impressora', 'kds']);
    expect(await vias(comandaId)).toEqual([`producao:${l.padrao}`]);
  });
});
