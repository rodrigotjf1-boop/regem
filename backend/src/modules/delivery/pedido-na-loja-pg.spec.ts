import { randomUUID } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import { Pool, type PoolClient } from 'pg';
import * as schema from '../../db/schema';
import { fetchExterno } from '../../common/fetch-externo';
import { CashbackService } from '../cashback/cashback.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { SyncService } from '../sync/sync.service';
import { VendasService } from '../vendas/vendas.service';
import { CloudFallbackProcessor } from './cloud-fallback.processor';
import { DeliveryController } from './delivery.controller';
import { DeliveryService } from './delivery.service';
import { expurgarEnvios } from './pedido-envio';
import { mensagemDoPedidoNaLoja, registrarNaLoja } from './pedido-na-loja';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ERR-1921 — O MESMO PEDIDO VIRAVA DUAS VENDAS QUANDO A LOJA PERDIA O SINAL (a última, na noite de 24/12/2026). O servidor da
// loja recebia o pedido, aceitava em segundos e o sinal caía antes de o aceite subir; três minutos depois da última batida a nuvem
// dava a loja por morta e aceitava de novo — pelo resgate (aos 5 min) ou pela consulta do canal. Cinco vezes em um mês, e a venda
// que perdia o vínculo ficava solta no faturamento. Agora QUEM RECEBEU O PEDIDO É QUEM ACEITA: a nuvem marca o pedido no instante
// em que o entrega ao servidor da loja, e com a marca não o aceita sozinha.
//
// Contra o Postgres, com os serviços DE VERDADE (sync, venda, cozinha, delivery e o resgate): a marca em cada caminho por que o
// pedido vai à loja; a recusa do aceite e o "Aceitar assim mesmo" de uma pessoa; as DUAS ordens da corrida entre entregar e aceitar;
// as consultas dos canais; o aviso em nome da loja; e a noite de 24/12 do começo ao fim, com UMA venda no fim.

describe('o que a recusa do aceite diz (sem banco)', () => {
  const agora = new Date('2026-12-20T03:10:00.000Z').getTime(); // 00h10 de 20/12 no fuso da operação
  const ha = (seg: number) => new Date(agora - seg * 1000);

  it('sem sinal: lá o pedido segue, e aparece aceito aqui quando o sinal voltar', () => {
    expect(mensagemDoPedidoNaLoja(ha(7 * 60), false, agora)).toBe(
      'Este pedido já está no servidor da loja (desde 20/12 às 00:03). A loja está sem sinal com a nuvem: lá o pedido segue normal, e aparece aceito aqui quando o sinal voltar. Se você aceitar por aqui, o mesmo pedido pode virar duas vendas.',
    );
  });

  it('com sinal e há pouco: aceita sozinho em segundos; com sinal e sem aceitar há 2 min, não promete — manda conferir na loja', () => {
    expect(mensagemDoPedidoNaLoja(ha(20), true, agora)).toContain('Ele aceita sozinho em alguns segundos.');
    const parado = mensagemDoPedidoNaLoja(ha(121), true, agora);
    expect(parado).not.toContain('alguns segundos');
    expect(parado).toContain('A loja está com sinal e ainda não aceitou: confira antes o pedido em Delivery › Painel, no computador da loja.');
  });

  it('de hoje, só a hora', () => {
    const m = mensagemDoPedidoNaLoja(new Date(), true);
    expect(m).toMatch(/\(desde \d{2}:\d{2}\)\./);
  });
});

describe('a rota do aceite (sem banco)', () => {
  const chamadas: any[] = [];
  const rota = new DeliveryController({ aceitar: (...a: any[]) => (chamadas.push(a), 'ok') } as any, {} as any, {} as any);
  const gerente = { tenantId: 't', colaboradorId: 'c', categoria: 'gerente' } as any;

  it('o aceite comum não pede nada; "Aceitar assim mesmo" vai com o perfil de quem decidiu; valor torto é recusado', () => {
    rota.aceitar(gerente, 'p', undefined);
    rota.aceitar(gerente, 'p', {});
    rota.aceitar(gerente, 'p', { mesmoNaLoja: true });
    expect(chamadas).toEqual([
      ['t', 'c', 'p', { mesmoNaLoja: false, perfil: 'gerente' }],
      ['t', 'c', 'p', { mesmoNaLoja: false, perfil: 'gerente' }],
      ['t', 'c', 'p', { mesmoNaLoja: true, perfil: 'gerente' }],
    ]);
    expect(() => rota.aceitar(gerente, 'p', { mesmoNaLoja: 'sim' })).toThrow(BadRequestException);
    expect(chamadas).toHaveLength(3);
  });
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pedido-na-loja-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

descrever('o pedido que está no servidor da loja é aceito por ele (ERR-1921, Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 12 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const dialeto = new PgDialect();
  const textoDe = (consulta: any): string => {
    try {
      return dialeto.sqlToQuery(consulta).sql;
    } catch {
      return '';
    }
  };
  /** A instrução que grava a marca (a única que trava o pedido com `for share`). */
  const ehAMarca = (texto: string) => texto.includes('for share') && texto.includes('insert into pedido_envio');

  const auditados: any[] = [];
  const auditoria = { registrar: async (x: any) => void auditados.push(x) } as any;
  const eventos = { emit: () => true } as any;
  const env0 = { EDGE_MODE: process.env.EDGE_MODE, EDGE_UNIDADE_ID: process.env.EDGE_UNIDADE_ID, CLOUD_API: process.env.CLOUD_API, SYNC_TOKEN: process.env.SYNC_TOKEN };
  const fetchOriginal = global.fetch;
  const empresas: string[] = [];

  beforeAll(async () => {
    delete process.env.CLOUD_API;
    delete process.env.SYNC_TOKEN;
    // `edge_heartbeat` é só da nuvem; o banco do CI é de loja (ERR-128: em paralelo, "já existe" chega como 23505/42P07).
    await pool
      .query(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
      .catch((e: any) => {
        if (!['23505', '42P07'].includes(e?.code)) throw e;
      });
  });
  beforeEach(() => {
    delete process.env.EDGE_MODE; // a NUVEM: é nela que a regra vale
    delete process.env.EDGE_UNIDADE_ID;
    auditados.length = 0;
  });
  afterEach(() => {
    global.fetch = fetchOriginal;
  });
  afterAll(async () => {
    for (const [k, v] of Object.entries(env0)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (empresas.length) {
      for (const t of ['pedido_envio', 'pedido_notificacao', 'impressao_job', 'producao_pedido', 'pedido_externo', 'lancamento_caixa', 'comanda', 'edge_status', 'edge_heartbeat', 'delivery_config', 'equipamento', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  }, 120_000);

  // ── a loja e o pedido ──
  interface Loja {
    t: string;
    u: string;
    servidor: string;
  }
  /** O último sinal do servidor da loja (a batida que a nuvem vê). */
  const sinal = (l: Loja, ha: string) =>
    q(
      `insert into edge_status (equipamento_id, tenant_id, unidade_id, versao, recebido_em) values ($1, $2, $3, '1.30.22', now() - $4::interval)
       on conflict (equipamento_id) do update set recebido_em = excluded.recebido_em`,
      [l.servidor, l.t, l.u, ha],
    );
  async function loja(ultimoSinal = '0 seconds'): Promise<Loja> {
    const l = { t: randomUUID(), u: randomUUID(), servidor: randomUUID() };
    await q(`insert into empresa (id, nome) values ($1, 'teste pedido na loja')`, [l.t]);
    empresas.push(l.t);
    await q(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja')`, [l.u, l.t]);
    await q(
      `insert into equipamento (id, tenant_id, unidade_id, tipo, nome, token, ativo, last_push_ts)
       values ($1, $2, $3, 'servidor_local', 'Servidor da loja', $4, true, now() - interval '1 day')`,
      [l.servidor, l.t, l.u, `tok-${l.servidor}`],
    );
    await sinal(l, ultimoSinal);
    return l;
  }
  interface OpcoesDoPedido {
    canal?: string;
    ha?: string;
    status?: string;
    comanda?: string | null;
    unidade?: string | null;
    pago?: boolean;
    forma?: string | null;
    statusPagamento?: string;
    sinalStatus?: string | null;
    codigo?: string | null;
  }
  const inserirPedido = async (com: { query: (s: string, p: any[]) => Promise<any> }, l: Loja, o: OpcoesDoPedido = {}) =>
    (
      await com.query(
        `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, cliente_nome, cliente_telefone, tipo, status, itens, total,
                                     comanda_id, pago, forma_pagamento, status_pagamento, sinal_status, codigo_entrega, criado_em)
         values ($1, $2, $3, $4, '1234', 'Cliente de teste', '21900000101', 'entrega', $5,
                 '[{"descricao":"Lanche de teste","quantidade":1,"precoUnitario":44.5}]'::jsonb, 44.5,
                 $6, $7, $8, $9, $10, $11, now() - $12::interval)
         returning *`,
        [
          l.t, o.unidade === undefined ? l.u : o.unidade, o.canal ?? 'cardapio', randomUUID(), o.status ?? 'novo',
          o.comanda ?? null, o.pago ?? false, o.forma ?? null, o.statusPagamento ?? 'na_entrega', o.sinalStatus ?? null, o.codigo ?? null, o.ha ?? '1 minute',
        ],
      )
    ).rows[0];
  const pedido = async (l: Loja, o: OpcoesDoPedido = {}) => (await inserirPedido(pool, l, o)) as { id: string; external_id: string };
  /** Como a linha viaja entre a nuvem e a loja: JSON. */
  const viaja = <T>(x: T): T => JSON.parse(JSON.stringify(x));
  /** Uma linha que só existe na loja (nada fica gravado aqui). */
  async function soNaLoja(fn: (c: PoolClient) => Promise<any>) {
    const c = await pool.connect();
    try {
      await c.query('begin');
      return viaja(await fn(c));
    } finally {
      await c.query('rollback');
      c.release();
    }
  }
  const situacao = async (id: string) => (await q(`select status, comanda_id::text as comanda from pedido_externo where id = $1`, [id]))[0];
  const vendas = async (l: Loja) => (await q(`select id::text as id from comanda where tenant_id = $1 order by id`, [l.t])).map((x: any) => x.id as string);
  const marcas = (l: Loja, acao = 'na_loja') =>
    q(`select pedido_id::text as pedido, resultado, motivo, criado_em from pedido_envio where tenant_id = $1 and destino = 'servidor_da_loja' and acao = $2 order by pedido_id`, [l.t, acao]);
  const naLoja = async (l: Loja) => (await marcas(l)).map((x: any) => x.pedido as string);
  const emOrdem = (...ids: { id: string }[]) => ids.map((x) => x.id).sort();

  // ── os serviços ──
  const sync = (banco: any = db) => new SyncService(banco);
  const receber = async (l: Loja, svc = sync()) => viaja(await svc.pull(l.t, undefined, {}, l.u, l.servidor)) as any;
  function servico(o: { ifood?: any; vendasDb?: any } = {}) {
    const producao = new ProducaoPedidoService(db, auditoria, eventos);
    const venda = new VendasService(o.vendasDb ?? db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
    const beneficio = new Proxy({}, { get: () => async () => undefined }) as any;
    const s = new (DeliveryService as any)(
      db, venda, producao, new CashbackService(db), beneficio, eventos, { flashPedidos: () => undefined }, undefined, o.ifood, undefined, undefined, undefined, auditoria,
    ) as any;
    // O aceite comum avisa em segundo plano; aqui só o aviso EM NOME DA LOJA interessa, e ele chama estes dois pela porta da loja.
    s.dispararWebhook = async () => undefined;
    s.avisarCodigoDeEntrega = async () => undefined;
    s.logger = { log: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined };
    return s;
  }
  /** O iFood de mentira: cada envio é uma chamada pela rede (simulada). */
  function ifood(status = 202) {
    const chamadas: string[] = [];
    const rede = { status };
    global.fetch = jest.fn(async (url: any) => {
      chamadas.push(String(url));
      return new Response('', { status: rede.status });
    }) as any;
    const canal = {
      integracaoDoTenant: async () => ({ id: 'ig' }),
      confirmar: async (_ig: any, id: string) => void (await fetchExterno(`https://ifood.exemplo/orders/${id}/confirm`, { method: 'POST', body: '{}' })),
    };
    return { canal, chamadas, rede };
  }
  const resgate = (s: any) => {
    const p = new CloudFallbackProcessor(db, s);
    (p as any).logger = { warn: () => undefined, log: () => undefined };
    return p;
  };
  /** O banco com um gancho antes e depois de cada consulta solta. */
  const comGancho = (o: { antes?: (texto: string) => Promise<unknown> | void; depois?: (texto: string) => Promise<unknown> | void }) =>
    new Proxy(db, {
      get(alvo, k) {
        if (k === 'execute')
          return async (consulta: any) => {
            const texto = textoDe(consulta);
            await o.antes?.(texto);
            const r = await alvo.execute(consulta);
            await o.depois?.(texto);
            return r;
          };
        const v = alvo[k];
        return typeof v === 'function' ? v.bind(alvo) : v;
      },
    });
  /** Uma transação aberta numa conexão do teste, e a espera por alguém PRESO ATRÁS dela (V72 — nunca "qualquer trava do banco"). */
  async function transacao() {
    const c = await pool.connect();
    await c.query('begin');
    const [{ pid }] = (await c.query('select pg_backend_pid() as pid')).rows;
    const presoAtras = async () => {
      for (let i = 0; i < 200; i++) {
        const [{ n }] = await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pid]);
        if (n > 0) return true;
        await espera(25);
      }
      return false;
    };
    const fim = async (comando: 'commit' | 'rollback') => {
      await c.query(comando);
      c.release();
    };
    return { c, presoAtras, fim };
  }

  describe('a marca, em cada caminho por que o pedido vai à loja', () => {
    it('o recebimento marca só o que o servidor da loja vai aceitar; tudo o que descia continua descendo; e a marca é uma só', async () => {
      const l = await loja();
      const pagaNaEntrega = await pedido(l);
      const pixPago = await pedido(l, { statusPagamento: 'aprovado', pago: true });
      const doIfood = await pedido(l, { canal: 'ifood' });
      const pixEsperando = await pedido(l, { statusPagamento: 'aguardando' });
      const sinalPendente = await pedido(l, { sinalStatus: 'pendente' });
      const semLoja = await pedido(l, { unidade: null });
      const jaAceito = await pedido(l, { status: 'confirmado', comanda: randomUUID() });
      const cancelado = await pedido(l, { status: 'cancelado' });

      const desceram = (await receber(l)).tabelas.pedido_externo.map((p: any) => p.id).sort();
      expect(desceram).toEqual(emOrdem(pagaNaEntrega, pixPago, doIfood, pixEsperando, sinalPendente, semLoja, jaAceito, cancelado));
      expect(await naLoja(l)).toEqual(emOrdem(pagaNaEntrega, pixPago, doIfood));

      // De novo (a resposta que se perdeu, a conferência rápida): a marca é a mesma, com a hora da primeira vez.
      const antes = await marcas(l);
      await receber(l);
      expect(await marcas(l)).toEqual(antes);

      // O Pix caiu: a linha desce paga, e agora a loja aceita.
      await q(`update pedido_externo set status_pagamento = 'aprovado', pago = true where id = $1`, [pixEsperando.id]);
      await receber(l);
      expect(await naLoja(l)).toEqual(emOrdem(pagaNaEntrega, pixPago, doIfood, pixEsperando));
    });

    it('a conferência rápida (pelo id, com a versão), a restauração e o arquivo dela também marcam', async () => {
      const peloId = await loja();
      const a = await pedido(peloId);
      const r: any = await sync().pedidosPorId(peloId.t, [a.id], peloId.u);
      expect(r.tabelas.pedido_externo[0].__v).toMatch(/^\d{4}-\d{2}-\d{2} /);
      expect(await naLoja(peloId)).toEqual([a.id]);

      const restaurada = await loja();
      const b = await pedido(restaurada);
      await sync().restore(restaurada.t, undefined, restaurada.u);
      expect(await naLoja(restaurada)).toEqual([b.id]);

      // O arquivo leva minutos: o pedido que já esperava é marcado antes do retrato; o que chega entre uma coisa e outra, depois.
      const doArquivo = await loja();
      const antes = await pedido(doArquivo);
      let chegou: any = null;
      const banco = new Proxy(db, {
        get(alvo, k) {
          if (k === 'transaction')
            return async (fn: any, cfg: any) => {
              expect(await naLoja(doArquivo)).toEqual([antes.id]);
              chegou ??= await pedido(doArquivo);
              return alvo.transaction(fn, cfg);
            };
          const v = alvo[k];
          return typeof v === 'function' ? v.bind(alvo) : v;
        },
      });
      const partes: Buffer[] = [];
      const res: any = new PassThrough();
      res.setHeader = () => undefined;
      res.on('data', (c: Buffer) => partes.push(Buffer.from(c)));
      const fim = new Promise((ok) => res.on('end', ok));
      await sync(banco).snapshot(doArquivo.t, res, doArquivo.u);
      await fim;
      const texto = gunzipSync(Buffer.concat(partes)).toString('utf8');
      expect(texto).toContain(antes.id);
      expect(texto).toContain(chegou.id);
      expect(await naLoja(doArquivo)).toEqual(emOrdem(antes, chegou));
    });

    it('o pedido que NASCEU na loja e sobe ainda "novo" também é dela', async () => {
      const l = await loja();
      const linha = await soNaLoja((c) => inserirPedido(c, l));
      await sync().push({ tenantId: l.t, unidadeId: l.u, equipamentoId: l.servidor, token: 'tok' } as any, [{ tabela: 'pedido_externo', linhas: [linha] }] as any);
      expect(await marcas(l)).toMatchObject([{ pedido: linha.id, resultado: 'enviado', motivo: 'o pedido foi feito no servidor da loja: quem aceita é ele' }]);
    });

    it('o totem em dinheiro: só na loja que produz antes de pagar; o pago no totem, sempre', async () => {
      const l = await loja();
      const dinheiro = await pedido(l, { canal: 'totem', forma: 'dinheiro' });
      const cartaoRetido = await pedido(l, { canal: 'totem', forma: 'credito' });
      const pago = await pedido(l, { canal: 'totem', forma: 'pix', pago: true });
      await receber(l);
      expect(await naLoja(l)).toEqual([pago.id]); // o padrão das lojas: produz só depois de pagar
      await q(`insert into delivery_config (tenant_id, totem_producao_apos_pagamento) values ($1, false)`, [l.t]);
      await receber(l);
      expect(await naLoja(l)).toEqual(emOrdem(dinheiro, pago));
      expect(await naLoja(l)).not.toContain(cartaoRetido.id);
    });

    it('o servidor de uma loja não fica com o pedido da outra; o servidor sem loja (da empresa) fica com todos; o balcão, nunca', async () => {
      const l = await loja();
      const [linha] = await q('select * from pedido_externo where id = $1', [(await pedido(l)).id]);
      const [balcao] = await q('select * from pedido_externo where id = $1', [(await pedido(l, { canal: 'balcao' })).id]);
      expect(await registrarNaLoja(db, l.t, [linha, balcao], { unidadeDoServidor: randomUUID() })).toEqual([]);
      expect(await naLoja(l)).toEqual([]);
      await registrarNaLoja(db, l.t, [linha, balcao], { unidadeDoServidor: null });
      expect(await naLoja(l)).toEqual([linha.id]);
    });

    it('no servidor da loja nada é marcado; e a marca que falha não para o recebimento', async () => {
      const l = await loja();
      const p = await pedido(l);
      const [linha] = await q('select * from pedido_externo where id = $1', [p.id]);
      process.env.EDGE_MODE = 'true';
      expect(await registrarNaLoja(db, l.t, [linha])).toEqual([]);
      delete process.env.EDGE_MODE;
      expect(await naLoja(l)).toEqual([]);

      let tentou = 0;
      const semMarca = comGancho({
        antes: (texto) => {
          if (!ehAMarca(texto)) return;
          tentou++;
          throw Object.assign(new Error('a conexão caiu'), { code: '08006' });
        },
      });
      const r = await receber(l, sync(semMarca));
      expect(tentou).toBe(1);
      expect(r.tabelas.pedido_externo.map((x: any) => x.id)).toEqual([p.id]);
      expect(await naLoja(l)).toEqual([]);
    });
  });

  describe('o aceite na nuvem do pedido que está na loja', () => {
    it('recusa com 409 PEDIDO_NA_LOJA e não deixa nada para trás; "Aceitar assim mesmo" aceita e fica na auditoria', async () => {
      const l = await loja('10 minutes');
      const p = await pedido(l);
      await receber(l);
      const s = servico();
      const erro: any = await s.aceitar(l.t, null, p.id).catch((e: any) => e);
      expect(erro).toBeInstanceOf(ConflictException);
      expect(erro.getResponse()).toMatchObject({ statusCode: 409, code: 'PEDIDO_NA_LOJA', comSinal: false, desde: new Date((await marcas(l))[0].criado_em).toISOString() });
      expect(erro.message).toContain('Se você aceitar por aqui, o mesmo pedido pode virar duas vendas.');
      expect(await situacao(p.id)).toEqual({ status: 'novo', comanda: null });
      for (const tabela of ['comanda', 'lancamento_caixa', 'producao_pedido'])
        expect(await q(`select 1 from ${tabela} where tenant_id = $1`, [l.t])).toHaveLength(0);
      expect(auditados).toEqual([]);

      await s.aceitar(l.t, null, p.id, { mesmoNaLoja: true, perfil: 'gerente' });
      const [venda] = await vendas(l);
      expect(await situacao(p.id)).toEqual({ status: 'confirmado', comanda: venda });
      expect(auditados.filter((x) => x.acao === 'aceite_com_pedido_na_loja')).toMatchObject([
        { tenantId: l.t, unidadeId: l.u, atorPerfil: 'gerente', tipo: 'delivery', entidadeId: p.id, detalhe: { canal: 'cardapio', naLojaDesde: erro.getResponse().desde } },
      ]);
    });

    it('com a loja com sinal, a recusa diz isso', async () => {
      const l = await loja();
      const p = await pedido(l);
      await receber(l);
      const erro: any = await servico().aceitar(l.t, null, p.id).catch((e: any) => e);
      expect(erro.getResponse()).toMatchObject({ code: 'PEDIDO_NA_LOJA', comSinal: true, message: expect.stringContaining('Ele aceita sozinho em alguns segundos.') });
    });

    it('sem a marca, aceita como sempre e nada vai à auditoria — nem com "Aceitar assim mesmo"', async () => {
      const l = await loja('10 minutes');
      const [a, b] = [await pedido(l), await pedido(l)];
      const s = servico();
      await s.aceitar(l.t, null, a.id);
      await s.aceitar(l.t, null, b.id, { mesmoNaLoja: true, perfil: 'gerente' });
      expect((await vendas(l)).sort()).toEqual([(await situacao(a.id)).comanda, (await situacao(b.id)).comanda].sort());
      expect(auditados.filter((x) => x.acao === 'aceite_com_pedido_na_loja')).toEqual([]);
    });

    it('o servidor desativado em Equipamentos não segura o pedido; e o servidor da loja aceita o que é dele', async () => {
      const semServidor = await loja('10 minutes');
      const a = await pedido(semServidor);
      await receber(semServidor);
      await q(`update equipamento set ativo = false where id = $1`, [semServidor.servidor]);
      await servico().aceitar(semServidor.t, null, a.id);
      expect((await situacao(a.id)).status).toBe('confirmado');

      const l = await loja();
      const b = await pedido(l);
      await receber(l);
      process.env.EDGE_MODE = 'true';
      process.env.EDGE_UNIDADE_ID = l.u;
      await servico().aceitar(l.t, null, b.id);
      expect((await situacao(b.id)).status).toBe('confirmado');
    });

    it('a conferência que não conseguiu ler não vira "a loja não tem": o aceite inteiro volta', async () => {
      const l = await loja('10 minutes');
      const p = await pedido(l);
      await receber(l);
      const semLer = new Proxy(db, {
        get(alvo, k) {
          if (k === 'transaction')
            return (fn: any, cfg: any) =>
              alvo.transaction(
                (tx: any) =>
                  fn(
                    new Proxy(tx, {
                      get(o, c) {
                        if (c === 'execute')
                          return (consulta: any) =>
                            textoDe(consulta).includes('join pedido_envio m') ? Promise.reject(new Error('a leitura caiu')) : o.execute(consulta);
                        const v = o[c];
                        return typeof v === 'function' ? v.bind(o) : v;
                      },
                    }),
                  ),
                cfg,
              );
          const v = alvo[k];
          return typeof v === 'function' ? v.bind(alvo) : v;
        },
      });
      await expect(servico({ vendasDb: semLer }).aceitar(l.t, null, p.id)).rejects.toThrow('a leitura caiu');
      expect(await situacao(p.id)).toEqual({ status: 'novo', comanda: null });
      expect(await vendas(l)).toEqual([]);
    });
  });

  describe('a nuvem entregando e aceitando no mesmo instante', () => {
    it('o aceite chegou primeiro: a entrega espera, o pedido não é marcado e a loja recebe o JÁ ACEITO', async () => {
      const l = await loja();
      const p = await pedido(l);
      const venda = randomUUID();
      const aceite = await transacao();
      await aceite.c.query(`update pedido_externo set status = 'confirmado', comanda_id = $2, confirmado_em = now() where id = $1`, [p.id, venda]);
      const entrega = receber(l); // leu "novo" e parou atrás do aceite
      expect(await aceite.presoAtras()).toBe(true);
      await aceite.fim('commit');
      expect((await entrega).tabelas.pedido_externo).toMatchObject([{ id: p.id, status: 'confirmado', comanda_id: venda }]);
      expect(await naLoja(l)).toEqual([]);
    });

    it('a entrega chegou primeiro: o aceite espera, vê a marca e recusa — uma venda só, a da loja', async () => {
      const l = await loja('10 minutes');
      const p = await pedido(l);
      const [linha] = await q('select * from pedido_externo where id = $1', [p.id]);
      const entrega = await transacao();
      expect(await registrarNaLoja(drizzle(entrega.c, { schema }) as any, l.t, [linha], { unidadeDoServidor: l.u })).toEqual([]);
      const aceite = servico().aceitar(l.t, null, p.id).catch((e: any) => e);
      expect(await entrega.presoAtras()).toBe(true);
      await entrega.fim('commit');
      expect((await aceite).getResponse?.()).toMatchObject({ code: 'PEDIDO_NA_LOJA' });
      expect(await situacao(p.id)).toEqual({ status: 'novo', comanda: null });
      expect(await vendas(l)).toEqual([]);
    });

    it('o pedido que não para de mudar fica fora desta resposta (a conferência rápida o pede em segundos)', async () => {
      const l = await loja();
      const [parado, inquieto] = [await pedido(l), await pedido(l)];
      let voltas = 0;
      const banco = comGancho({
        antes: async (texto) => {
          if (!ehAMarca(texto)) return;
          voltas++;
          await q(`update pedido_externo set status = 'cancelado' where id = $1`, [inquieto.id]);
        },
        depois: async (texto) => {
          if (ehAMarca(texto)) await q(`update pedido_externo set status = 'novo' where id = $1`, [inquieto.id]);
        },
      });
      const r = await receber(l, sync(banco));
      expect(voltas).toBe(3);
      expect(r.tabelas.pedido_externo.map((x: any) => x.id)).toEqual([parado.id]);
      expect(await naLoja(l)).toEqual([parado.id]);
    });
  });

  describe('o que a nuvem faz sozinha', () => {
    it('a consulta do canal: com a loja sem sinal e o pedido lá, nem aceita nem anda; o cancelamento passa', async () => {
      const l = await loja('10 minutes');
      const s = servico();
      const p = await pedido(l, { canal: 'anotaai' });
      await receber(l);
      expect(await s.materializarSeNovoExterno(l.t, 'anotaai', p.external_id)).toBe('adiado');
      expect(await s.refletirStatusExterno(l.t, 'anotaai', p.external_id, 'pronto')).toBe('adiado');
      expect(await situacao(p.id)).toEqual({ status: 'novo', comanda: null });
      expect(await vendas(l)).toEqual([]);
      expect(await s.refletirStatusExterno(l.t, 'anotaai', p.external_id, 'cancelado')).toBe('aplicado');
      expect((await situacao(p.id)).status).toBe('cancelado');

      // A loja o recebeu ENTRE a conferência e o aceite: também "adiado", não "falhou" (que pediria nova tentativa ao canal).
      const outro = await pedido(l, { canal: 'anotaai' });
      await receber(l);
      s.aceiteFicaComALoja = async () => false;
      expect(await s.materializarSeNovoExterno(l.t, 'anotaai', outro.external_id)).toBe('adiado');
      expect(await vendas(l)).toEqual([]);
    });

    it('o aceite automático: o pedido que já desceu segue "novo", sem o destaque de "aceite que falhou"', async () => {
      const l = await loja('10 minutes');
      await q(`insert into delivery_config (tenant_id, auto_aceitar) values ($1, true)`, [l.t]);
      const p = await pedido(l);
      await receber(l);
      const [linha] = await db.select().from(schema.pedidoExterno).where(eq(schema.pedidoExterno.id, p.id));
      expect(await servico().aceitarSeAutomatico(l.t, l.u, linha)).toMatchObject({ id: p.id, status: 'novo' });
      expect(await q(`select status, auto_aceite_falhou from pedido_externo where id = $1`, [p.id])).toEqual([{ status: 'novo', auto_aceite_falhou: false }]);
      expect(await vendas(l)).toEqual([]);
    });
  });

  // A noite de 24/12/2026, pedido nº 227: 00h03 o pedido desceu e a loja aceitou; 00h05 a luz caiu; 00h08 a nuvem aceitou de novo.
  it('A NOITE DE 24/12: a loja aceita, o sinal cai antes de o aceite subir, a nuvem passa pelo resgate e pelo canal, o sinal volta — UMA venda', async () => {
    const l = await loja();
    const s = servico();
    s.enviarAvisoStatus = jest.fn(async () => undefined);
    s.enviarCodigoDeEntrega = jest.fn(async () => ({ saiu: true }));
    const p = await pedido(l, { ha: '6 minutes', codigo: '4321' });
    const [copiaDaLoja] = (await receber(l)).tabelas.pedido_externo; // a loja recebe…
    const vendaDaLoja = await soNaLoja(async (c) =>
      (await c.query(`insert into comanda (tenant_id, unidade_id, status, total, senha, senha_prefixo, fechada_em) values ($1, $2, 'fechada', 44.5, 7, 'D', now()) returning *`, [l.t, l.u])).rows[0],
    ); // …e aceita

    await sinal(l, '4 minutes'); // o sinal cai
    const nuvem = resgate(s);
    for (let i = 0; i < 3; i++) await nuvem.processar([l.t]);
    expect(await s.materializarSeNovoExterno(l.t, 'cardapio', p.external_id)).toBe('adiado');
    expect(await vendas(l)).toEqual([]);
    expect(await situacao(p.id)).toEqual({ status: 'novo', comanda: null });
    // O cliente não fica sem resposta: o "pedido aceito" e o código vão pela nuvem, uma vez.
    expect(s.enviarAvisoStatus).toHaveBeenCalledTimes(1);
    expect(s.enviarAvisoStatus.mock.calls[0][1]).toMatchObject({ id: p.id, status: 'confirmado' });
    expect(s.enviarCodigoDeEntrega).toHaveBeenCalledTimes(1);

    await sinal(l, '0 seconds'); // o sinal volta e o aceite da loja sobe
    await sync().push({ tenantId: l.t, unidadeId: l.u, equipamentoId: l.servidor, token: 'tok' } as any, [
      { tabela: 'comanda', linhas: [vendaDaLoja] },
      { tabela: 'pedido_externo', linhas: [{ ...copiaDaLoja, status: 'confirmado', comanda_id: vendaDaLoja.id, confirmado_em: new Date().toISOString(), updated_at: new Date().toISOString() }] },
    ] as any);
    await nuvem.processar([l.t]);
    expect(await vendas(l)).toEqual([vendaDaLoja.id]);
    expect(await situacao(p.id)).toEqual({ status: 'confirmado', comanda: vendaDaLoja.id });
  });

  it('o pedido que NÃO chegou à loja continua sendo resgatado pela nuvem: uma venda, a dela', async () => {
    const l = await loja('4 minutes');
    const p = await pedido(l, { ha: '6 minutes' });
    await resgate(servico()).processar([l.t]);
    const v = await vendas(l);
    expect(v).toHaveLength(1);
    expect(await situacao(p.id)).toEqual({ status: 'confirmado', comanda: v[0] });
  });

  describe('o aviso em nome da loja sem sinal', () => {
    const registros = (id: string) =>
      q(`select destino, acao, resultado from pedido_envio where pedido_id = $1 and not (destino = 'servidor_da_loja' and acao = 'na_loja') order by criado_em, destino`, [id]).then((r: any[]) =>
        r.map((x) => `${x.destino}/${x.acao}/${x.resultado}`),
      );

    it('iFood (cancela em 8 min quem ninguém confirma): a confirmação sai uma vez; a que falhou é mandada de novo; o pedido repetido da loja é reconhecido', async () => {
      const l = await loja('4 minutes');
      const p = await pedido(l, { canal: 'ifood', ha: '6 minutes' });
      await receber(l);
      const rede = ifood(500);
      const s = servico({ ifood: rede.canal });
      const nuvem = resgate(s);
      await nuvem.processar([l.t]);
      expect(await registros(p.id)).toEqual(['ifood/confirm/falhou']);
      rede.rede.status = 202; // o iFood voltou
      await nuvem.processar([l.t]);
      await nuvem.processar([l.t]);
      expect(await registros(p.id)).toEqual(['ifood/confirm/falhou', 'ifood/confirm/enviado', 'servidor_da_loja/avisado_pela_loja/enviado']);
      expect(rede.chamadas).toHaveLength(2);
      expect(await s.statusVindoDaLoja({ tenantId: l.t, unidadeId: l.u }, { pedidoId: p.id, acao: 'confirm' })).toMatchObject({ repetido: true });
      expect(rede.chamadas).toHaveLength(2);
      expect(await situacao(p.id)).toEqual({ status: 'novo', comanda: null });
    });

    it('o que a loja já tinha mandado antes de o sinal cair não sai de novo', async () => {
      const l = await loja('4 minutes');
      const doIfood = await pedido(l, { canal: 'ifood', ha: '6 minutes' });
      const doCardapio = await pedido(l, { ha: '6 minutes' });
      await receber(l);
      const jaFoi = (id: string, destino: string, acao: string) =>
        q(`insert into pedido_envio (tenant_id, unidade_id, pedido_id, destino, acao, resultado, servidor, criado_em) values ($1, $2, $3, $4, $5, 'enviado', 'nuvem', now() - interval '5 minutes')`, [l.t, l.u, id, destino, acao]);
      await jaFoi(doIfood.id, 'ifood', 'confirm');
      await jaFoi(doCardapio.id, 'cliente_whatsapp', 'confirmado');
      const rede = ifood();
      const s = servico({ ifood: rede.canal });
      s.enviarAvisoStatus = jest.fn(async () => undefined);
      await resgate(s).processar([l.t]);
      expect(rede.chamadas).toEqual([]);
      expect(s.enviarAvisoStatus).not.toHaveBeenCalled();
      expect((await marcas(l, 'avisado_pela_loja')).map((x: any) => x.resultado)).toEqual(['nao_enviado', 'nao_enviado']);
    });

    it('cardápio: se o pedido de aviso da loja ainda chegar, é reconhecido como repetição', async () => {
      const l = await loja('4 minutes');
      const p = await pedido(l, { ha: '6 minutes', codigo: '4321' });
      const s = servico();
      s.enviarAvisoStatus = jest.fn(async () => undefined);
      s.enviarCodigoDeEntrega = jest.fn(async () => ({ saiu: true }));
      expect(await s.avisarAceitePelaLoja(l.t, p.id)).toBe('avisado');
      for (const evento of ['status', 'codigo_entrega'])
        expect(await s.avisoVindoDaLoja(l.t, { pedidoId: p.id, evento, status: 'confirmado' })).toEqual({ ok: true, repetido: true });
      expect(s.enviarAvisoStatus).toHaveBeenCalledTimes(1);
      expect(s.enviarCodigoDeEntrega).toHaveBeenCalledTimes(1);
    });

    it('o Anota AI não tem o que confirmar; e o pedido que já foi aceito (ou cancelado) não é avisado', async () => {
      const l = await loja('4 minutes');
      const s = servico();
      const semConfirmacao = await pedido(l, { canal: 'anotaai', ha: '6 minutes' });
      expect(await s.avisarAceitePelaLoja(l.t, semConfirmacao.id)).toBe('ja_avisado');
      expect(await registros(semConfirmacao.id)).toEqual(['servidor_da_loja/avisado_pela_loja/nao_enviado']);
      for (const status of ['confirmado', 'cancelado']) {
        const p = await pedido(l, { status });
        expect(await s.avisarAceitePelaLoja(l.t, p.id)).toBe('ignorado');
        expect(await registros(p.id)).toEqual([]);
      }
      expect(await s.avisarAceitePelaLoja(randomUUID(), semConfirmacao.id)).toBe('ignorado'); // de outra empresa
    });
  });

  it('a limpeza diária guarda a marca enquanto o pedido espera a loja; a do pedido resolvido sai com o prazo', async () => {
    const l = await loja('10 minutes');
    const [esperando, resolvido] = [await pedido(l), await pedido(l)];
    await receber(l);
    await q(`update pedido_envio set criado_em = now() - interval '100 days' where tenant_id = $1`, [l.t]);
    await q(`update pedido_externo set status = 'cancelado' where id = $1`, [resolvido.id]);
    await expurgarEnvios(db, 90);
    expect(await naLoja(l)).toEqual([esperando.id]);
    await expect(servico().aceitar(l.t, null, esperando.id)).rejects.toBeInstanceOf(ConflictException);
  });
});
