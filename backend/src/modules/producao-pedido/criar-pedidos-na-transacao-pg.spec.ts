import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq, sql } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { ModuloService } from '../modulo/modulo.service';
import { ProducaoPedidoService } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VENDA LÊ TUDO PELA TRANSAÇÃO DELA — achado lateral da auditoria de DESEMPENHO, rodada 2 (05/12/2026); V136 / ERR-927.
//
// Dentro de `criarPedidos(tx, …)` — a transação da venda, que já segura uma conexão do pool — duas leituras iam pelo banco do
// serviço, isto é, por OUTRA conexão: `edgeAtivo(this.db, …)` (a loja tem servidor ligado?) e o módulo KDS da loja
// (`kdsLigadoNaLoja` → `ModuloService.ativo`, pelo `this.db` dele). Com o pool tomado por vendas, cada uma esperava uma conexão
// que só outra venda devolveria: travava até o tempo de espera do pool e a venda caía. Agora as duas vão pelo `tx` — o módulo
// num SAVEPOINT, para a falha da leitura desfazer só ele e a venda seguir com o "vale ligado" de sempre — e o módulo é lido UMA
// vez por venda (as estações, a reserva do item com setor e o "adiar" decidem pela mesma leitura; eram até três), numa consulta
// só (`ativoNasLojas`): o savepoint e o release não podem somar idas ao banco no caminho de toda venda.
// · sem depender de tempo: o pool que anota o que é pedido a ele (consulta solta ou conexão nova) enquanto a venda roda — nada
//   (no código antigo: a leitura do servidor da loja e as do módulo KDS, pelo pool); e as idas ao banco por causa do módulo,
//   pelo `logger` do drizzle — o savepoint, UMA leitura e o release (no código antigo: 9 leituras na loja comum e 3 em
//   estações; com o `ativo` no savepoint, 5 idas nas duas);
// · o efeito: duas vendas que seguram as 2 conexões de um pool de 2 terminam (no antigo, "timeout exceeded when trying to
//   connect"); e 6 vendas em paralelo no mesmo pool também;
// · a falha da leitura do módulo não derruba a venda: o savepoint segura a transação;
// · a decisão é a do `ativo` (plano → loja → rede → padrão) em cada cenário, e também a venda sem loja.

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
        'ativacao', 'produto_destino_producao', 'produto', 'equipamento', 'setor', 'unidade',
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
  // As idas ao banco por causa do módulo, na ordem: o savepoint, as leituras (o plano contratado na `ativacao` e as escolhas na
  // `modulo_ativacao`) e o release (ou o desfazer). A venda não tem outro savepoint.
  const idaDoModulo = (texto: string) => {
    const t = texto.replace(/\s+/g, ' ').trim();
    if (/^savepoint sp\d+$/.test(t)) return 'savepoint';
    if (/^release savepoint sp\d+$/.test(t)) return 'release';
    if (/^rollback to savepoint sp\d+$/.test(t)) return 'desfaz';
    return /\b(modulo_)?ativacao\b/.test(t) ? 'leitura' : null;
  };

  it('sem depender de tempo: nada é pedido ao pool fora da transação enquanto a venda roda, e o módulo custa 3 idas (savepoint, UMA leitura, release)', async () => {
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
      const modulo = daVenda.map(idaDoModulo).filter((ida) => ida !== null);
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
    // reserva do Prato e o "adiar"), cada uma com as 3 consultas do `ativo` (o plano, a loja, a rede): 9 idas; em estações, 3.
    // Agora uma leitura, pela transação, numa consulta só — com o savepoint e o release, as mesmas 3 idas de estações (com o
    // `ativo` no savepoint eram 5 nas duas lojas).
    const tres = ['savepoint', 'leitura', 'release'];
    expect({ comum: a.fora, estacoes: b.fora, idasDoModulo: { comum: a.modulo, estacoes: b.modulo } }).toEqual({
      comum: [],
      estacoes: [],
      idasDoModulo: { comum: tres, estacoes: tres },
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
    // ficaria abortada (25P02) e a venda cairia na consulta seguinte. A venda tem loja: a leitura é o `ativoNasLojas`.
    const modulos = {
      ativoNasLojas: async (_t: string, ids: string[], _m: string, banco?: any) => {
        await (banco ?? db).execute(sql`select * from tabela_que_nao_existe_des2c`);
        return new Map(ids.map((id) => [id, true]));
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

  it('a decisão do KDS na transação da venda é a do `ativo` (plano → loja → rede → padrão), com e sem loja, e nada vai ao pool', async () => {
    // A régua: o `ativo` de sempre (3 consultas, pelo banco do serviço), lado a lado com a leitura da venda, cenário a cenário.
    const regua = new ModuloService(db, auditoria);
    // Cada cenário: a linha da rede, a desta loja e a de OUTRA loja (ausente = sem linha), o plano contratado ("ativado") e se a
    // venda tem loja.
    type Cenario = { rede?: boolean; loja?: boolean; outra?: boolean; plano?: string[]; semLoja?: boolean; esperado: boolean };
    const cenarios: Record<string, Cenario> = {
      'ligado na rede e desligado na loja': { rede: true, loja: false, esperado: false },
      'desligado na rede e ligado na loja': { rede: false, loja: true, esperado: true },
      'sem linha nenhuma (o padrão do KDS: ligado)': { esperado: true },
      'só a rede desligada': { rede: false, esperado: false },
      'só OUTRA loja desligada (vale a desta ou a da rede — V59)': { outra: false, esperado: true },
      'plano sem o KDS: nem a loja ligada liga': { plano: ['ponto'], loja: true, esperado: false },
      'plano com o KDS e a loja desligada': { plano: ['kds'], loja: false, esperado: false },
      'plano vazio (= sem limite) e sem linha': { plano: [], esperado: true },
      'venda sem loja: vale a rede desligada, não a loja ligada': { rede: false, loja: true, semLoja: true, esperado: false },
      'venda sem loja: plano sem o KDS': { plano: ['ponto'], semLoja: true, esperado: false },
    };
    const visto: Record<string, unknown> = {};
    const esperado: Record<string, unknown> = {};
    for (const [nome, c] of Object.entries(cenarios)) {
      const t = await empresa('teste venda na transacao modulo');
      const u = await um(`insert into unidade (tenant_id, nome) values ($1,'Loja') returning id`, [t]);
      const outra = await um(`insert into unidade (tenant_id, nome) values ($1,'Outra') returning id`, [t]);
      if (c.plano)
        await q(`insert into ativacao (tenant_id, token_hash, status, modulos) values ($1, $2, 'ativado', $3::jsonb)`, [
          t,
          `teste-des2c-${randomUUID()}`,
          JSON.stringify(c.plano),
        ]);
      for (const [unidade, ativo] of [[null, c.rede], [u, c.loja], [outra, c.outra]] as const)
        if (ativo !== undefined)
          await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, $2, 'kds', $3)`, [t, unidade, ativo]);
      const loja = c.semLoja ? null : u;
      principal.estado.fora = [];
      const naVenda = await db.transaction(async (tx: any) => {
        principal.estado.naVenda = true;
        try {
          return await svc.kdsLigadoNaLoja(t, loja, tx);
        } finally {
          principal.estado.naVenda = false;
        }
      });
      visto[nome] = { naVenda, ativo: await regua.ativo(t, loja, 'kds'), fora: [...principal.estado.fora] };
      esperado[nome] = { naVenda: c.esperado, ativo: c.esperado, fora: [] };
    }
    expect(visto).toEqual(esperado);
  });
});
