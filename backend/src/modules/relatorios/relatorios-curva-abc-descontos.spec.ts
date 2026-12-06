import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { sql, type SQL } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as schema from '../../db/schema';
import { descontoLojaProduto, pedidoVale } from '../../common/faturamento';
import { sqlUnidade } from '../../common/filtro-unidade';
import { noPeriodo } from '../../common/fuso-sql';
import { RelatoriosService } from './relatorios.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DES-R1-24 da auditoria de Desempenho (rodada 2, 05/12/2026): a Curva ABC (`RelatoriosService.produtos`) somava os descontos
// da loja de TODOS os pedidos de canal da empresa, de todo o histórico (a `pedido_desc`), para usar só os das comandas do
// período — um relatório de uma hora abria o JSON de descontos de dezenas de milhares de pedidos para usar seis. Agora as
// comandas do relatório (empresa, loja, fechadas no período) saem uma vez só, e a soma dos descontos e os itens partem delas.
//
// A prova é por CONTAGEM, nunca por tempo: a consulta REAL do serviço é repetida com `explain (analyze, format json)` (o
// paralelo desligado, `analyze` antes) e somamos as linhas que os nós sobre `pedido_externo` tocaram (devolvidas + tiradas
// pelo filtro, × voltas). O plano tem de buscar os pedidos pelo `idx_pedido_externo_comanda` com a coluna inicial do índice
// na condição — a descida comum da árvore, que vale no Postgres 16 (CI), 17 (loja e nuvem) e 18 (aqui), sem skip scan
// (ERR-1467). No 16 e no 17 o "Actual Rows" de um nó com várias voltas é a MÉDIA arredondada (o 18 mostra a fração): o
// limite tem folga para isso, e o antigo passa dele por duas ordens de grandeza.
//
// A EQUIVALÊNCIA confere a resposta contra a CÓPIA LITERAL da consulta antiga, linha a linha, em janela de 1 hora, de 1 dia
// e anual, com e sem loja, com a sessão do banco em três fusos (V48) — com pedido cancelado, pedido "novo", dois pedidos na
// mesma comanda, desconto do marketplace, desconto no frete, JSON que não é lista, comanda cancelada e pedido de OUTRA empresa
// apontando para uma comanda desta. Um caso pequeno, feito à mão, confere os números do rateio.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('relatorios-curva-abc-descontos.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(240_000);

// O volume: uma comanda fechada a cada 4 minutos desde 01/01/2026 (Brasília), 2 itens por comanda, um pedido de canal para
// metade das comandas e um segundo pedido para 1 em cada 17.
const COMANDAS = 12_000;
const JANELA_1H: [string, string] = ['2026-01-02 18:00:00', '2026-01-02 18:59:59'];
const JANELA_1D: [string, string] = ['2026-01-02', '2026-01-02'];
const JANELA_ANO: [string, string] = ['2026-01-01', '2026-12-31'];

/** A consulta ANTIGA da Curva ABC, copiada literalmente do `produtos` antes do DES-R1-24 (o período já completado). */
function consultaAntiga(tenantId: string, ini: string, f: string, atual: string | null): SQL {
  return sql`
      with pedido_desc as (
        select pe.comanda_id, sum(${descontoLojaProduto('pe')}) as desc_loja
          from pedido_externo pe
         where pe.tenant_id = ${tenantId} and pe.comanda_id is not null and ${pedidoVale('pe')}
         group by pe.comanda_id
      ),
      linhas as (
        select ci.descricao, ci.produto_id, ci.quantidade,
               ci.quantidade * ci.preco_unitario as bruto,
               sum(ci.quantidade * ci.preco_unitario) over (partition by c.id) as bruto_comanda,
               -- o desconto nunca pode passar do que foi vendido naquela comanda
               least(coalesce(pd.desc_loja, 0),
                     sum(ci.quantidade * ci.preco_unitario) over (partition by c.id)) as desc_comanda
          from comanda_item ci
          join comanda c on c.id = ci.comanda_id
          left join pedido_desc pd on pd.comanda_id = c.id
         where c.tenant_id = ${tenantId} ${sqlUnidade('c.unidade_id', atual)} and c.status = 'fechada'
           and ${noPeriodo('c.fechada_em', ini, f)}
      )
      select max(descricao) as descricao,
             max(produto_id::text) as produto_id,
             coalesce(sum(quantidade),0) as qtd,
             coalesce(sum(bruto),0) as bruto,
             coalesce(sum(case when bruto_comanda > 0
                               then desc_comanda * bruto / bruto_comanda else 0 end),0) as desconto,
             coalesce(sum(bruto),0)
               - coalesce(sum(case when bruto_comanda > 0
                                   then desc_comanda * bruto / bruto_comanda else 0 end),0) as faturamento
      from linhas
      group by coalesce(produto_id::text, 'sem-produto:' || descricao)
      order by faturamento desc`;
}

/**
 * Num plano `explain (analyze, format json)`: as linhas que os nós sobre `pedido_externo` tocaram, os índices e as condições de
 * índice deles, e quantas vezes o JSON de descontos foi aberto — as voltas do `jsonb_array_elements` (a subconsulta do
 * `descontoLojaProduto`, uma por pedido com `descontos`). As voltas são inteiras e exatas em qualquer versão.
 */
function leituraDosPedidos(plano: any): { linhas: number; indices: string[]; condicoes: string[]; jsonAberto: number } {
  let linhas = 0;
  let jsonAberto = 0;
  const indices: string[] = [];
  const condicoes: string[] = [];
  const andar = (n: any, pai: any) => {
    if (!n) return;
    if (n['Function Name'] === 'jsonb_array_elements') jsonAberto += Number(n['Actual Loops'] ?? 0);
    if (n['Relation Name'] === 'pedido_externo') {
      const voltas = Number(n['Actual Loops'] ?? 1);
      linhas += (Number(n['Actual Rows'] ?? 0) + Number(n['Rows Removed by Filter'] ?? 0)
        + Number(n['Rows Removed by Index Recheck'] ?? 0)) * voltas;
      if (n['Index Name']) indices.push(String(n['Index Name']));
      if (n['Index Cond']) condicoes.push(String(n['Index Cond']));
    }
    // O "Bitmap Index Scan" não tem a `Relation Name`: o índice e a condição dele valem quando o pai lê `pedido_externo`.
    if (n['Node Type'] === 'Bitmap Index Scan' && pai?.['Relation Name'] === 'pedido_externo') {
      indices.push(String(n['Index Name']));
      if (n['Index Cond']) condicoes.push(String(n['Index Cond']));
    }
    for (const filho of n.Plans ?? []) andar(filho, n);
  };
  andar(plano[0]?.Plan ?? plano?.Plan, null);
  return { linhas, indices, condicoes, jsonAberto };
}

/** As linhas da consulta em ordem total (a ordem do `order by faturamento desc` nos empates é a do plano). */
const emOrdem = (rows: any[]) =>
  rows
    .map((r) => ({ descricao: r.descricao, produto_id: r.produto_id, qtd: String(r.qtd), bruto: String(r.bruto), desconto: String(r.desconto), faturamento: String(r.faturamento) }))
    .sort((a, b) => `${a.produto_id ?? ''}|${a.descricao}`.localeCompare(`${b.produto_id ?? ''}|${b.descricao}`));

descrever('DES-R1-24: a Curva ABC soma só os descontos das comandas do período (Postgres)', () => {
  // O paralelo desligado: as linhas de um plano paralelo se dividem entre os processos e a contagem deixaria de ser exata.
  const opcoes = (fuso: string) => `-c timezone=${fuso} -c max_parallel_workers_per_gather=0`;
  const pool = new Pool({ connectionString: URL_PG, options: opcoes('UTC') });
  const dialeto = new PgDialect();
  const medidas: ReturnType<typeof leituraDosPedidos>[] = [];
  // O pool que o serviço usa: a consulta da Curva ABC é medida com o explain (mesmo texto, mesmos parâmetros).
  const medido = new Proxy(pool, {
    get(alvo, prop) {
      if (prop !== 'query') {
        const v = Reflect.get(alvo, prop, alvo);
        return typeof v === 'function' ? v.bind(alvo) : v;
      }
      return async (a: any, b?: any) => {
        // O drizzle chama `query({ text, … }, params)`; outros chamam `query(texto, params)` ou `query({ text, values })`.
        const texto: string = typeof a === 'string' ? a : a?.text;
        const valores: any[] = (typeof a === 'string' ? undefined : a?.values) ?? b ?? [];
        if (texto && /from comanda_item|join comanda_item/i.test(texto) && /pedido_externo/i.test(texto)) {
          const r = await alvo.query(`explain (analyze, format json) ${texto}`, valores);
          const plano = r.rows[0]['QUERY PLAN'];
          medidas.push(leituraDosPedidos(typeof plano === 'string' ? JSON.parse(plano) : plano));
        }
        return (alvo as any).query(a, b);
      };
    },
  });
  const relatorios = new RelatoriosService(drizzle(medido as any, { schema }) as any, { custoEfetivoMapa: async () => ({}) } as any);
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;

  const t = randomUUID();
  const outra = randomUUID();
  let lojaA = '';
  let lojaB = '';
  let pedidosDaEmpresa = 0;
  // O caso pequeno, à mão: 10/03/2026, longe do volume (que termina em fevereiro).
  const DIA_PEQUENO = '2026-03-10';

  /** O período como o serviço completa (`periodo()`): só a data vira o dia inteiro. */
  const completar = ([ini, fim]: [string, string]): [string, string] => [
    ini.length <= 10 ? `${ini} 00:00:00` : ini,
    fim.length <= 10 ? `${fim} 23:59:59.999999` : fim,
  ];
  const antiga = async (p: Pool, janela: [string, string], loja: string | null) => {
    const [ini, fim] = completar(janela);
    const { sql: texto, params } = dialeto.sqlToQuery(consultaAntiga(t, ini, fim, loja));
    return (await p.query(texto, params as any[])).rows;
  };
  /** As linhas que a consulta NOVA devolve (o serviço de verdade, pelo pool do fuso). */
  const nova = async (p: Pool, janela: [string, string], loja: string | null) => {
    let linhas: any[] = [];
    const espiao = new Proxy(p, {
      get(alvo, prop) {
        if (prop !== 'query') {
          const v = Reflect.get(alvo, prop, alvo);
          return typeof v === 'function' ? v.bind(alvo) : v;
        }
        return async (a: any, b?: any) => {
          const r = await (alvo as any).query(a, b);
          const texto: string = typeof a === 'string' ? a : a?.text;
          if (texto && /comanda_item/i.test(texto) && /pedido_externo/i.test(texto)) linhas = r.rows;
          return r;
        };
      },
    });
    const svc = new RelatoriosService(drizzle(espiao as any, { schema }) as any, { custoEfetivoMapa: async () => ({}) } as any);
    const resposta: any = await svc.produtos(t, janela[0], janela[1], true, loja);
    return { linhas, resposta };
  };

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste des-r1-24 curva abc'), ($2, 'teste des-r1-24 outra empresa')`, [t, outra]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [t]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [t]);
    const produtos = (await q(
      `insert into produto (tenant_id, nome, preco_venda) select $1, 'Produto ' || g, 10 + g from generate_series(1, 8) g returning id::text as id`,
      [t],
    )).map((p: any) => p.id);
    // O id de cada comanda sai do número dela (os itens e os pedidos apontam para a mesma comanda sem ida e volta).
    const idDaComanda = `md5('${t}-c-' || g)::uuid`;
    const quando = `(('2026-01-01 00:00:00'::timestamp at time zone 'America/Sao_Paulo') + g * interval '4 minutes')`;
    // 1 em cada 29 comandas está cancelada (fora do relatório, mesmo com pedido e desconto); 1 em 3 é da loja B.
    await q(
      `insert into comanda (id, tenant_id, unidade_id, status, total, forma, aberta_em, fechada_em, cancelada_em)
       select ${idDaComanda}, $1, case when g % 3 = 0 then $3::uuid else $2::uuid end,
              case when g % 29 = 0 then 'cancelada' else 'fechada' end, 50, 'dinheiro', ${quando} - interval '20 minutes',
              case when g % 29 = 0 then null else ${quando} end, case when g % 29 = 0 then ${quando} end
         from generate_series(1, ${COMANDAS}) g`,
      [t, lojaA, lojaB],
    );
    // 2 itens por comanda: 8 produtos e, 1 em cada 9, um item avulso (sem produto, agrupado pela descrição).
    await q(
      `insert into comanda_item (tenant_id, comanda_id, descricao, produto_id, quantidade, preco_unitario)
       select $1, ${idDaComanda},
              case when (g + k) % 9 = 0 then 'Avulso ' || (g % 3) else 'Produto ' || (1 + (g + k) % 8) end,
              case when (g + k) % 9 = 0 then null else ($2::uuid[])[1 + (g + k) % 8] end,
              1 + g % 3, 10 + (g + k) % 8
         from generate_series(1, ${COMANDAS}) g cross join generate_series(1, 2) k`,
      [t, produtos],
    );
    // Os pedidos: metade das comandas com um, 1 em 17 com um segundo. Situação e descontos variados: cancelado e "novo" não
    // valem; o desconto do marketplace e o do frete não rateiam; sem `descontos` vale o `desconto_loja`; JSON que não é lista
    // vale zero.
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, status, tipo, total, valor_bruto, desconto_loja, descontos, comanda_id, criado_em)
       select $1, case when g % 3 = 0 then $3::uuid else $2::uuid end, 'ifood',
              case when (g + s) % 13 = 0 then 'cancelado' when (g + s) % 31 = 0 then 'novo' when s = 2 then 'confirmado' else 'concluido' end,
              'entrega', 50, 50, case when (g + s) % 5 = 0 then 1.5 else 0 end,
              case (g + s) % 5
                when 0 then null
                when 1 then '[{"valor": 2, "quemBanca": "loja"}]'::jsonb
                when 2 then '[{"valor": 3, "quemBanca": "marketplace"}, {"valor": 0.5, "quemBanca": "indefinido"}]'::jsonb
                when 3 then '[{"valor": 4, "quemBanca": "loja", "alvo": "DELIVERY_FEE"}, {"valor": 1.25, "quemBanca": "loja"}]'::jsonb
                else '{"valor": 9}'::jsonb end,
              ${idDaComanda}, ${quando} - interval '30 minutes'
         from generate_series(1, ${COMANDAS}) g cross join generate_series(1, 2) s
        where (s = 1 and g % 2 = 0) or (s = 2 and g % 17 = 0)`,
      [t, lojaA, lojaB],
    );
    // Um pedido de OUTRA empresa apontando para uma comanda desta (a 640, fechada às 18h40 de 02/01, na janela de 1 hora):
    // não entra em nenhuma das duas consultas.
    await q(
      `insert into pedido_externo (tenant_id, canal, status, tipo, total, desconto_loja, comanda_id, criado_em)
       values ($1, 'ifood', 'concluido', 'entrega', 50, 30, md5('${t}-c-' || 640)::uuid, now())`,
      [outra],
    );

    // O caso pequeno (10/03/2026, Brasília), conferido à mão no teste "os números do rateio".
    const [p1, p2] = produtos;
    const comanda = async (loja: string, hora: string, status = 'fechada') =>
      (await q(
        `insert into comanda (tenant_id, unidade_id, status, total, forma, aberta_em, fechada_em)
         values ($1, $2, $3, 0, 'dinheiro', ($4::timestamp at time zone 'America/Sao_Paulo') - interval '10 minutes',
                 case when $3 = 'fechada' then ($4::timestamp at time zone 'America/Sao_Paulo') end) returning id`,
        [t, loja, status, `${DIA_PEQUENO} ${hora}`],
      ))[0].id as string;
    const item = (c: string, produto: string, descricao: string, qtd: number, preco: number) =>
      q(`insert into comanda_item (tenant_id, comanda_id, produto_id, descricao, quantidade, preco_unitario) values ($1, $2, $3, $4, $5, $6)`,
        [t, c, produto, descricao, qtd, preco]);
    const pedido = (c: string, status: string, descontoLoja: number, descontos: any) =>
      q(`insert into pedido_externo (tenant_id, canal, status, tipo, total, desconto_loja, descontos, comanda_id) values ($1, 'ifood', $2, 'entrega', 0, $3, $4::jsonb, $5)`,
        [t, status, descontoLoja, descontos == null ? null : JSON.stringify(descontos), c]);
    // C1: R$ 100 (Burger 2×30 + Batata 40) com R$ 10 de desconto da loja → 6 no Burger e 4 na Batata.
    const c1 = await comanda(lojaA, '12:00:00');
    await item(c1, p1, 'Burger', 2, 30);
    await item(c1, p2, 'Batata', 1, 40);
    await pedido(c1, 'concluido', 0, [{ valor: 10, quemBanca: 'loja' }]);
    // C2: R$ 30 com DOIS pedidos (20 pela lista + 15 pelo `desconto_loja`) → 35, limitado ao vendido: 30.
    const c2 = await comanda(lojaA, '12:30:00');
    await item(c2, p1, 'Burger', 1, 30);
    await pedido(c2, 'confirmado', 0, [{ valor: 20, quemBanca: 'loja' }]);
    await pedido(c2, 'concluido', 15, null);
    // C3: pedido cancelado e pedido "novo": nenhum desconto.
    const c3 = await comanda(lojaA, '13:00:00');
    await item(c3, p2, 'Batata', 1, 40);
    await pedido(c3, 'cancelado', 0, [{ valor: 40, quemBanca: 'loja' }]);
    await pedido(c3, 'novo', 5, null);
    // C4: comanda cancelada — fora do relatório.
    const c4 = await comanda(lojaA, '13:30:00', 'cancelada');
    await item(c4, p1, 'Burger', 1, 30);
    await pedido(c4, 'concluido', 30, null);
    // C5 (loja B): desconto do marketplace e desconto da loja no frete — nenhum rateia.
    const c5 = await comanda(lojaB, '12:15:00');
    await item(c5, p1, 'Burger', 1, 30);
    await pedido(c5, 'concluido', 0, [{ valor: 10, quemBanca: 'marketplace' }, { valor: 5, quemBanca: 'loja', alvo: 'DELIVERY_FEE' }]);

    // O planejador decide pelo que sabe das tabelas (no CI o banco é dividido entre as suítes).
    await q('analyze comanda');
    await q('analyze comanda_item');
    await q('analyze pedido_externo');
    [{ n: pedidosDaEmpresa }] = await q(`select count(*)::int as n from pedido_externo where tenant_id = $1 and comanda_id is not null`, [t]);
  });

  afterAll(async () => {
    // Numa transação com `regem.sync = 'on'`: o volume de teste não vira dezenas de milhares de exclusões em `sync_exclusao`.
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`set local regem.sync = 'on'`);
      for (const tabela of ['pedido_externo', 'comanda_item', 'comanda', 'produto'])
        await c.query(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [[t, outra]]);
      await c.query('commit');
    } catch {
      await c.query('rollback').catch(() => undefined);
    } finally {
      c.release();
    }
    // A loja e a empresa saem se nada mais apontar para elas (no banco de teste, tanto faz).
    await q(`delete from unidade where tenant_id = any($1::uuid[])`, [[t, outra]]).catch(() => undefined);
    await q(`delete from empresa where id = any($1::uuid[])`, [[t, outra]]).catch(() => undefined);
    await pool.end();
  });

  it('os números do rateio (caso feito à mão): desconto da loja rateado, limitado ao vendido; o resto não rateia', async () => {
    const r: any = await relatorios.produtos(t, DIA_PEQUENO, DIA_PEQUENO, true, null);
    const porNome = Object.fromEntries(r.itens.map((i: any) => [i.descricao, i]));
    expect(Object.keys(porNome).sort()).toEqual(['Batata', 'Burger']);
    expect(porNome.Burger).toMatchObject({ qtd: 4, bruto: 120, desconto: 36, faturamento: 84, classe: 'A' });
    expect(porNome.Batata).toMatchObject({ qtd: 2, bruto: 80, desconto: 4, faturamento: 76, classe: 'A' });
    const daLoja: any = await relatorios.produtos(t, DIA_PEQUENO, DIA_PEQUENO, true, lojaA);
    const daLojaPorNome = Object.fromEntries(daLoja.itens.map((i: any) => [i.descricao, i]));
    expect(daLojaPorNome.Burger).toMatchObject({ qtd: 3, bruto: 90, desconto: 36, faturamento: 54 });
    expect(daLojaPorNome.Batata).toMatchObject({ qtd: 2, bruto: 80, desconto: 4, faturamento: 76 });
  });

  /** As comandas que o relatório usa na janela (empresa, loja, fechadas no período) e os pedidos de canal ligados a elas. */
  const daJanela = async (janela: [string, string], loja: string | null) => {
    const [ini, fim] = completar(janela);
    const [r] = await q(
      `with c as (
         select id from comanda
          where tenant_id = $1 and status = 'fechada' ${loja ? 'and unidade_id = $4' : ''}
            and fechada_em between ($2::timestamp at time zone 'America/Sao_Paulo') and ($3::timestamp at time zone 'America/Sao_Paulo')
       )
       select (select count(*) from c)::int as comandas,
              (select count(*) from pedido_externo pe join c on c.id = pe.comanda_id where pe.tenant_id = $1)::int as pedidos`,
      loja ? [t, ini, fim, loja] : [t, ini, fim],
    );
    return r as { comandas: number; pedidos: number };
  };

  it('CONTAGEM: numa janela de 1 hora, a soma dos descontos lê só os pedidos das comandas do período', async () => {
    // As comandas 630 a 644 fecham das 18h00 às 18h56; a 638 está cancelada; 1 em 3 é da loja B.
    const janelas = [await daJanela(JANELA_1H, null), await daJanela(JANELA_1H, lojaA)];
    expect(janelas.map((j) => j.comandas)).toEqual([14, 9]);
    medidas.length = 0;
    await relatorios.produtos(t, JANELA_1H[0], JANELA_1H[1], true, null);
    await relatorios.produtos(t, JANELA_1H[0], JANELA_1H[1], true, lojaA);
    expect(medidas).toHaveLength(2);
    // Antes: as duas chamadas liam os ~6.700 pedidos da empresa (todo o histórico) e abriam o JSON de ~5.000. Agora: só os
    // pedidos das 14 (e 9) comandas da janela — no máximo 2 por comanda com o arredondamento por volta do Postgres 16/17 —, e
    // o JSON só deles.
    expect(pedidosDaEmpresa).toBeGreaterThan(6000);
    // O mesmo nome tem duas definições: (tenant_id, comanda_id) na loja e no CI (mig 521) e (comanda_id) where comanda_id is
    // not null na nuvem (mig 297, a 521 não a troca). A condição do índice tem de ter a coluna INICIAL dele — a descida comum da
    // árvore (Postgres 16, 17 e 18); só a comanda num índice que começa pela empresa seria o skip scan do 18 (ERR-1467).
    const [{ coluna: inicial }] = await q(
      `select a.attname as coluna from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
        where i.indexrelid = to_regclass(current_schema() || '.idx_pedido_externo_comanda')`,
    );
    expect(['tenant_id', 'comanda_id']).toContain(inicial);
    medidas.forEach((m, i) => {
      expect(m.linhas).toBeLessThanOrEqual(2 * janelas[i].comandas);
      expect(m.jsonAberto).toBeLessThanOrEqual(janelas[i].pedidos);
      expect(m.indices).toContain('idx_pedido_externo_comanda');
      expect(m.condicoes.join(' ')).toContain(inicial);
      expect(m.condicoes.join(' ')).toMatch(/comanda_id/);
    });
  });

  it('CONTAGEM: numa janela de 1 dia, o JSON de descontos só é aberto para os pedidos das comandas do dia', async () => {
    // Num dia o planejador pode ler os pedidos por hash (o caminho de acesso não é o assunto aqui); o que não pode é abrir o
    // JSON dos pedidos de fora do dia — a conta das voltas do `jsonb_array_elements` é exata em qualquer versão.
    const janelas = [await daJanela(JANELA_1D, null), await daJanela(JANELA_1D, lojaA)];
    expect(janelas.map((j) => j.comandas)).toEqual([348, 232]);
    medidas.length = 0;
    await relatorios.produtos(t, JANELA_1D[0], JANELA_1D[1], true, null);
    await relatorios.produtos(t, JANELA_1D[0], JANELA_1D[1], true, lojaA);
    expect(medidas).toHaveLength(2);
    // Antes: ~5.000 aberturas em cada chamada (todo pedido da empresa com `descontos`). Agora: no máximo os pedidos do dia.
    medidas.forEach((m, i) => expect(m.jsonAberto).toBeLessThanOrEqual(janelas[i].pedidos));
  });

  it.each(['UTC', 'America/Sao_Paulo', 'Asia/Tokyo'])(
    'EQUIVALÊNCIA: as mesmas linhas da consulta antiga em 1 hora, 1 dia e no ano, com e sem loja (sessão do banco em %s)',
    async (fuso) => {
      const p = new Pool({ connectionString: URL_PG, options: opcoes(fuso) });
      try {
        for (const janela of [JANELA_1H, JANELA_1D, JANELA_ANO, [DIA_PEQUENO, DIA_PEQUENO] as [string, string]]) {
          for (const loja of [null, lojaA, lojaB]) {
            const antes = await antiga(p, janela, loja);
            const { linhas, resposta } = await nova(p, janela, loja);
            expect(antes.length).toBeGreaterThan(0);
            expect(emOrdem(linhas)).toEqual(emOrdem(antes));
            // A resposta do serviço sai das mesmas linhas: os mesmos produtos, quantidades e valores.
            expect(resposta.itens.map((i: any) => [i.descricao, i.qtd, i.faturamento, i.bruto, i.desconto]).sort()).toEqual(
              antes.map((r: any) => [r.descricao, Number(r.qtd), Number(Number(r.faturamento).toFixed(2)), Number(Number(r.bruto).toFixed(2)), Number(Number(r.desconto).toFixed(2))]).sort(),
            );
          }
        }
      } finally {
        await p.end();
      }
    },
  );
});
