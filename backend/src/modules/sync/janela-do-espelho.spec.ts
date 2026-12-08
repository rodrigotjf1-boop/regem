import { randomUUID } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import 'reflect-metadata';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';
import * as configDoSync from './sync-config';
import { TABELAS_JANELA_MIRROR, TABELAS_RESTORE } from './sync-config';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R1-83 (auditoria do Edge, PDF 345cb252, 07/12/2026): "A restauração traz o caixa e a comanda abertos com apenas parte do
// valor". Espelho de 15 dias; a comanda e a sessão de caixa abertas há 16 dias, cada uma com R$ 30 naquele dia e R$ 12 ontem. As
// duas formas de restauração da nuvem (o arquivo e o retorno por delta) traziam os registros abertos — a exceção da janela —,
// mas só os R$ 12 de cada um: o item e o lançamento de 16 dias atrás ficavam fora da janela, que corta pela criação. A origem
// tinha R$ 42. Agora a exceção leva o pai E os dependentes (itens, complementos, lançamentos, produção, pedido do canal e o
// pagamento dele), a MESMA regra no arquivo (`snapshot`), na restauração por delta (`restore`) e no recebimento (`pull`). E a
// comanda/sessão que FECHOU dentro da janela (criada antes dela) também desce com os dependentes — senão o fechamento feito na
// nuvem nunca chegava à loja.
//
// Postgres de verdade (TEST_PG_URL); tudo filtrado pela empresa do teste (o CI divide o banco entre as specs).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('janela-do-espelho.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(180_000);

type PorTabela = Record<string, any[]>;

/** O arquivo da restauração como o servidor da loja recebe (NDJSON gzip), separado por tabela. */
async function arquivo(svc: SyncService, tenantId: string): Promise<PorTabela> {
  const chunks: Buffer[] = [];
  const res: any = new PassThrough();
  res.setHeader = () => undefined;
  res.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
  const fim = new Promise((r) => res.on('end', r));
  await svc.snapshot(tenantId, res);
  await fim;
  const objs = gunzipSync(Buffer.concat(chunks))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  expect(objs[objs.length - 1].__fim).toBe(true);
  const saida: PorTabela = {};
  let atual = '';
  for (const o of objs) {
    if (o.__t) atual = o.__t;
    else if (!o.__fim) (saida[atual] ??= []).push(o);
  }
  return saida;
}

const ids = (linhas: any[] | undefined) => new Set((linhas ?? []).map((l) => String(l.id)));
const soma = (linhas: any[] | undefined, f: (l: any) => number) => (linhas ?? []).reduce((s, l) => s + f(l), 0);

descrever('EDGE-R1-83 — a exceção da janela leva o registro aberto COM os dependentes (arquivo, restauração e recebimento)', () => {
  let pool: Pool;
  let svc: SyncService;
  const T = randomUUID();
  const U = randomUUID();
  const id: Record<string, string> = {};
  const novo = (k: string) => (id[k] = randomUUID());

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, max: 3 });
    svc = new SyncService(drizzle(pool, { schema }) as any);
    const c = await pool.connect();
    try {
      await c.query('begin');
      // Os carimbos de data ficam como gravados (o gatilho do sync não troca a data de quem chega pelo sync).
      await c.query(`select set_config('regem.sync', 'on', true)`);
      await c.query(`insert into empresa (id, nome, mirror_dias) values ($1, 'Teste EDGE-R1-83', 15)`, [T]);
      await c.query(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja R1-83')`, [U, T]);
      const d = (dias: number) => `now() - interval '${dias} days'`;
      const sessao = async (k: string, criada: number, fechada: number | null) =>
        c.query(
          `insert into caixa_sessao (id, tenant_id, unidade_id, status, aberta_em, fechada_em, created_at, updated_at)
           values ($1, $2, $3, $4, ${d(criada)}, ${fechada == null ? 'null' : d(fechada)}, ${d(criada)}, ${d(fechada ?? criada)})`,
          [novo(k), T, U, fechada == null ? 'aberta' : 'fechada'],
        );
      const comanda = async (k: string, criada: number, fechada: number | null) =>
        c.query(
          `insert into comanda (id, tenant_id, unidade_id, status, aberta_em, fechada_em, created_at, updated_at)
           values ($1, $2, $3, $4, ${d(criada)}, ${fechada == null ? 'null' : d(fechada)}, ${d(criada)}, ${d(fechada ?? criada)})`,
          [novo(k), T, U, fechada == null ? 'aberta' : 'fechada'],
        );
      const item = async (k: string, cmd: string, preco: number, dias: number) =>
        c.query(
          `insert into comanda_item (id, tenant_id, comanda_id, descricao, quantidade, preco_unitario, created_at, updated_at)
           values ($1, $2, $3, $4, 1, $5, ${d(dias)}, ${d(dias)})`,
          [novo(k), T, id[cmd], `Item ${k}`, preco],
        );
      const lancamento = async (k: string, ses: string, valor: number, dias: number) =>
        c.query(
          `insert into lancamento_caixa (id, tenant_id, unidade_id, tipo, valor, sessao_id, created_at)
           values ($1, $2, $3, 'entrada', $4, $5, ${d(dias)})`,
          [novo(k), T, U, valor, id[ses]],
        );

      // O cenário do auditor: espelho de 15 dias; comanda e sessão abertas há 16 dias, R$ 30 naquele dia e R$ 12 ontem.
      await sessao('S', 16, null);
      await comanda('C', 16, null);
      await item('I30', 'C', 30, 16);
      await item('I12', 'C', 12, 1);
      await lancamento('L30', 'S', 30, 16);
      await lancamento('L12', 'S', 12, 1);
      // Os outros dependentes da comanda aberta, todos de 16 dias atrás.
      await c.query(
        `insert into comanda_item_complemento (id, tenant_id, comanda_item_id, tipo, nome, preco_delta, created_at)
         values ($1, $2, $3, 'remover', 'Sem cebola', 0, ${d(16)})`,
        [novo('K'), T, id.I30],
      );
      await c.query(
        `insert into lancamento_caixa (id, tenant_id, unidade_id, tipo, valor, comanda_id, created_at)
         values ($1, $2, $3, 'entrada', 5, $4, ${d(16)})`,
        [novo('LC'), T, U, id.C],
      );
      await c.query(
        `insert into producao_pedido (id, tenant_id, unidade_id, comanda_id, criado_em, created_at, updated_at)
         values ($1, $2, $3, $4, ${d(16)}, ${d(16)}, ${d(16)})`,
        [novo('P'), T, U, id.C],
      );
      await c.query(
        `insert into producao_pedido_item (id, tenant_id, pedido_id, comanda_item_id, descricao, updated_at)
         values ($1, $2, $3, $4, 'Item I30', ${d(16)})`,
        [novo('PI'), T, id.P, id.I30],
      );
      await c.query(
        `insert into pedido_externo (id, tenant_id, unidade_id, comanda_id, status, criado_em, updated_at)
         values ($1, $2, $3, $4, 'concluido', ${d(16)}, ${d(16)})`,
        [novo('PE'), T, U, id.C],
      );
      await c.query(
        `insert into pedido_externo_pagamento (id, tenant_id, pedido_externo_id, forma, valor, created_at)
         values ($1, $2, $3, 'pix', 30, ${d(16)})`,
        [novo('PP'), T, id.PE],
      );
      // Fechou ONTEM o que foi aberto há 16 dias (o fechamento feito na nuvem com a loja fora): desce com os dependentes.
      await comanda('C2', 16, 1);
      await item('I20', 'C2', 20, 16);
      await sessao('S2', 16, 1);
      await lancamento('L50', 'S2', 50, 16);
      // Controles: fechou há 17 dias (fora da janela) → não desce; criada dentro da janela → desce como sempre.
      await comanda('C3', 20, 17);
      await item('I7', 'C3', 7, 20);
      await sessao('S3', 20, 17);
      await lancamento('L9', 'S3', 9, 20);
      await comanda('C4', 2, 2);
      await item('I8', 'C4', 8, 2);
      await c.query('commit');
    } catch (e) {
      await c.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
    // Pré-condição: as datas ficaram como gravadas (16 dias atrás), não "agora".
    const r = await pool.query(`select (now() - created_at) > interval '15 days' as velho from comanda_item where id = $1`, [id.I30]);
    expect(r.rows[0].velho).toBe(true);
    const pe = await pool.query(`select (now() - updated_at) > interval '15 days' as velho from pedido_externo where id = $1`, [id.PE]);
    expect(pe.rows[0].velho).toBe(true);
  });

  afterAll(async () => {
    if (!pool) return;
    for (const t of [
      'pedido_externo_pagamento', 'pedido_externo', 'producao_pedido_item', 'producao_pedido', 'comanda_item_complemento',
      'lancamento_caixa', 'comanda_item', 'comanda', 'caixa_sessao', 'sync_marcador', 'unidade',
    ])
      await pool.query(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await pool.query('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  /** O que a loja recebe de cada forma — as mesmas conferências para as três. */
  function conferir(forma: string, tb: PorTabela) {
    const itensDaComanda = (tb.comanda_item ?? []).filter((l) => l.comanda_id === id.C);
    const lancDaSessao = (tb.lancamento_caixa ?? []).filter((l) => l.sessao_id === id.S);
    // O valor: R$ 42 na comanda e no caixa (antes: R$ 12 de cada).
    expect([forma, soma(itensDaComanda, (l) => Number(l.quantidade) * Number(l.preco_unitario))]).toEqual([forma, 42]);
    expect([forma, soma(lancDaSessao, (l) => Number(l.valor))]).toEqual([forma, 42]);
    // Os dependentes da comanda aberta, todos de antes da janela.
    expect([forma, ids(tb.comanda).has(id.C), ids(tb.caixa_sessao).has(id.S)]).toEqual([forma, true, true]);
    const presentes = {
      complemento: ids(tb.comanda_item_complemento).has(id.K),
      lancamentoDaComanda: ids(tb.lancamento_caixa).has(id.LC),
      producao: ids(tb.producao_pedido).has(id.P),
      producaoItem: ids(tb.producao_pedido_item).has(id.PI),
      pedidoDoCanal: ids(tb.pedido_externo).has(id.PE),
      pagamentoDoCanal: ids(tb.pedido_externo_pagamento).has(id.PP),
      // Fechou dentro da janela (criada antes): o fechamento e os dependentes descem.
      comandaQueFechouOntem: ids(tb.comanda).has(id.C2),
      itemDela: ids(tb.comanda_item).has(id.I20),
      sessaoQueFechouOntem: ids(tb.caixa_sessao).has(id.S2),
      lancamentoDela: ids(tb.lancamento_caixa).has(id.L50),
      // Dentro da janela, como sempre.
      comandaDaJanela: ids(tb.comanda).has(id.C4),
      itemDaJanela: ids(tb.comanda_item).has(id.I8),
    };
    expect([forma, presentes]).toEqual([forma, Object.fromEntries(Object.keys(presentes).map((k) => [k, true]))]);
    // Fechou há 17 dias: fora da janela, com os dependentes.
    const ausentes = {
      comanda: ids(tb.comanda).has(id.C3),
      item: ids(tb.comanda_item).has(id.I7),
      sessao: ids(tb.caixa_sessao).has(id.S3),
      lancamento: ids(tb.lancamento_caixa).has(id.L9),
    };
    expect([forma, ausentes]).toEqual([forma, { comanda: false, item: false, sessao: false, lancamento: false }]);
  }

  it('o arquivo da restauração (snapshot) traz os R$ 42 da comanda e do caixa abertos há 16 dias', async () => {
    conferir('arquivo', await arquivo(svc, T));
  });

  it('a restauração por delta (restore) traz o mesmo', async () => {
    const r: any = await svc.restore(T);
    conferir('restore', r.tabelas);
  });

  it('o recebimento (pull com cursores, servidor sem posição) traz o mesmo', async () => {
    const r: any = await svc.pull(T, undefined, {});
    conferir('pull', r.tabelas);
  });

  it('a mesma régua: o arquivo e os deltas trazem as MESMAS linhas em cada tabela janelada', async () => {
    const arq = await arquivo(svc, T);
    const rest: any = await svc.restore(T);
    const pull: any = await svc.pull(T, undefined, {});
    for (const t of TABELAS_RESTORE.map((x) => x.tabela).filter((x) => TABELAS_JANELA_MIRROR.has(x))) {
      const a = [...ids(arq[t])].sort();
      expect([t, 'restore', [...ids(rest.tabelas[t])].sort()]).toEqual([t, 'restore', a]);
      expect([t, 'pull', [...ids(pull.tabelas[t])].sort()]).toEqual([t, 'pull', a]);
    }
  });

  it('no recebimento do dia a dia (só linha nova, dentro da janela) a subconsulta da exceção nem é executada', async () => {
    // As consultas da API, pelo logger do drizzle, para explicar a do comanda_item.
    const consultas: { query: string; params: unknown[] }[] = [];
    const svcLog = new SyncService(drizzle(pool, { schema, logger: { logQuery: (query, params) => consultas.push({ query, params }) } }) as any);
    const planoDoItem = async (cursores: Record<string, string>) => {
      consultas.length = 0;
      await svcLog.pull(T, undefined, cursores);
      const q = consultas.find((x) => /from "comanda_item"\s/.test(x.query) && x.query.includes('__kc'));
      expect(q).toBeDefined();
      const r = await pool.query(`explain (analyze, format json) ${q!.query}`, q!.params as any[]);
      const voltas: number[] = [];
      const andar = (n: any) => {
        if (n?.['Parent Relationship'] === 'SubPlan') voltas.push(Number(n['Actual Loops']));
        for (const f of n?.Plans ?? []) andar(f);
      };
      andar(r.rows[0]['QUERY PLAN'][0].Plan);
      return voltas;
    };
    // O servidor já passou do que é de antes da janela: o que vem depois do cursor é de ontem e de anteontem.
    const posicao = (await pool.query(`select (now() - interval '10 days')::text as ts`)).rows[0].ts;
    const diaADia = await planoDoItem({ comanda_item: `${posicao}|00000000-0000-0000-0000-000000000000` });
    expect(diaADia.length).toBeGreaterThan(0); // a exceção está na consulta…
    expect(diaADia.every((v) => v === 0)).toBe(true); // …e não roda
    // Controle: desde o começo (há linha de antes da janela), a subconsulta roda — a conferência acima não é vazia.
    const doComeco = await planoDoItem({});
    expect(doComeco.some((v) => v > 0)).toBe(true);
  });

  it('toda tabela janelada tem a exceção declarada (a próxima que entrar na janela decide a dela)', () => {
    // Pelo módulo inteiro (e não pelo nome importado): a prova no código antigo, sem a regra, compila e reprova aqui.
    const excecao: Record<string, unknown> = (configDoSync as any).JANELA_EXCECAO ?? {};
    expect([...TABELAS_JANELA_MIRROR].filter((t) => !excecao[t])).toEqual([]);
  });
});
