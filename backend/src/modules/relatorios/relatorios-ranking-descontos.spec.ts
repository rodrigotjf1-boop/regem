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

// A IRMÃ do DES-R1-24 (auditoria de Desempenho, rodada 2, 05/12/2026): o "Ranking de produtos" (`RelatoriosService.rankingProdutos`)
// tinha a MESMA soma de descontos da Curva ABC — a `pedido_desc` abria o JSON de descontos de TODOS os pedidos de canal da
// empresa, de todo o histórico, para usar só os das comandas do período. Agora as comandas do relatório saem uma vez só e a
// soma dos descontos e os itens partem delas, como no `produtos`.
//
// A prova é por CONTAGEM, nunca por tempo: a consulta REAL do serviço é repetida com `explain (analyze, format json)` (paralelo
// desligado, `analyze` antes) e contamos quantas vezes o JSON de descontos foi aberto — as voltas do `jsonb_array_elements`,
// inteiras e exatas em qualquer versão do Postgres (16 no CI, 17 na loja e na nuvem, 18 aqui). Com este volume o Postgres
// pode ler `pedido_externo` por varredura (é pequena) — a contagem não depende disso: a descida pelo índice da comanda é
// provada no spec da Curva ABC (o mesmo formato, com 12.000 comandas). A EQUIVALÊNCIA confere a resposta contra a CÓPIA
// LITERAL da consulta antiga em 1 hora, 1 dia e no ano, com e sem loja, com a sessão do banco em três fusos (V48).
//
// Auditoria de Relatórios R1 (07/12/2026): as comandas do ranking passaram a ser as das VENDAS QUE CONTAM (REL-R1-03 — a do
// pedido que o canal cancelou saiu; a do pedido que vale entra pela hora em que o pedido chegou) e a lista não corta mais em 30
// (REL-R1-13). A cópia literal leva as duas mudanças, escritas aqui por fora do serviço; a contagem mede o conjunto novo.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('relatorios-ranking-descontos.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

// Uma comanda fechada a cada 4 minutos desde 01/01/2026 (Brasília), 2 itens; pedido de canal em metade, um segundo em 1 de 17.
const COMANDAS = 3000;
const JANELA_1H: [string, string] = ['2026-01-02 18:00:00', '2026-01-02 18:59:59'];
const JANELA_1D: [string, string] = ['2026-01-02', '2026-01-02'];
const JANELA_ANO: [string, string] = ['2026-01-01', '2026-12-31'];

/**
 * A consulta ANTIGA do ranking, copiada literalmente do `rankingProdutos` antes da correção (o período já completado). A coluna
 * balcão × delivery leva o texto que o `comandaEhDeCanal('c')` tinha na época, para a cópia não mudar junto com a função. A
 * escolha das comandas é a do REL-R1-03 (a da loja: fechada no período, sem pedido de canal da empresa; ou a de um pedido que
 * vale criado no período, a loja pela do pedido) e sem o `limit 30` (REL-R1-13).
 */
function consultaAntiga(tenantId: string, ini: string, f: string, atual: string | null): SQL {
  return sql`
      with pedido_desc as (
        select pe.comanda_id, sum(${descontoLojaProduto('pe')}) as desc_loja
          from pedido_externo pe
         where pe.tenant_id = ${tenantId} and pe.comanda_id is not null and ${pedidoVale('pe')}
         group by pe.comanda_id
      ),
      linhas as (
        select ci.descricao, ci.quantidade,
               ci.quantidade * ci.preco_unitario as bruto,
               sum(ci.quantidade * ci.preco_unitario) over (partition by c.id) as bruto_comanda,
               least(coalesce(pd.desc_loja, 0),
                     sum(ci.quantidade * ci.preco_unitario) over (partition by c.id)) as desc_comanda,
               exists (select 1 from pedido_externo pex where pex.comanda_id = c.id) as is_deliv
          from comanda_item ci
          join comanda c on c.id = ci.comanda_id
          left join pedido_desc pd on pd.comanda_id = c.id
         where c.tenant_id = ${tenantId}
           and ((true ${sqlUnidade('c.unidade_id', atual)}
                 and c.status = 'fechada' and ${noPeriodo('c.fechada_em', ini, f)}
                 and not exists (select 1 from pedido_externo px where px.tenant_id = c.tenant_id and px.comanda_id = c.id))
             or exists (select 1 from pedido_externo pv
                         where pv.tenant_id = ${tenantId} and pv.comanda_id = c.id ${sqlUnidade('pv.unidade_id', atual)}
                           and ${pedidoVale('pv')} and ${noPeriodo('pv.criado_em', ini, f)}))
      )
      select descricao,
             coalesce(sum(quantidade),0) as qtd,
             coalesce(sum(bruto),0)
               - coalesce(sum(case when bruto_comanda > 0
                                   then desc_comanda * bruto / bruto_comanda else 0 end),0) as fat,
             coalesce(sum(case when is_deliv then quantidade else 0 end),0) as qtd_delivery,
             coalesce(sum(case when is_deliv then 0 else quantidade end),0) as qtd_balcao
      from linhas
      group by descricao order by qtd desc`;
}

/** Num plano `explain (analyze, format json)`: quantas vezes o JSON de descontos foi aberto (voltas do `jsonb_array_elements`). */
function leituraDoPlano(plano: any): { jsonAberto: number } {
  let jsonAberto = 0;
  const andar = (no: any) => {
    if (!no) return;
    if (no['Function Name'] === 'jsonb_array_elements') jsonAberto += Number(no['Actual Loops'] ?? 0);
    for (const filho of no.Plans ?? []) andar(filho);
  };
  andar(plano[0]?.Plan ?? plano?.Plan);
  return { jsonAberto };
}

/** As linhas em ordem total (a ordem do `order by qtd desc` nos empates é a do plano). */
const emOrdem = (rows: any[]) =>
  rows
    .map((r) => ({ descricao: r.descricao, qtd: String(r.qtd), fat: String(r.fat), qtd_delivery: String(r.qtd_delivery), qtd_balcao: String(r.qtd_balcao) }))
    .sort((a, b) => a.descricao.localeCompare(b.descricao));

descrever('Irmã do DES-R1-24: o ranking de produtos soma só os descontos das comandas do período (Postgres)', () => {
  const opcoes = (fuso: string) => `-c timezone=${fuso} -c max_parallel_workers_per_gather=0`;
  const pool = new Pool({ connectionString: URL_PG, options: opcoes('UTC') });
  const dialeto = new PgDialect();
  const medidas: ReturnType<typeof leituraDoPlano>[] = [];
  // O pool que o serviço usa: a consulta do ranking é medida com o explain (mesmo texto, mesmos parâmetros).
  const medido = new Proxy(pool, {
    get(alvo, prop) {
      if (prop !== 'query') {
        const v = Reflect.get(alvo, prop, alvo);
        return typeof v === 'function' ? v.bind(alvo) : v;
      }
      return async (a: any, b?: any) => {
        const texto: string = typeof a === 'string' ? a : a?.text;
        const valores: any[] = (typeof a === 'string' ? undefined : a?.values) ?? b ?? [];
        if (texto && /comanda_item/i.test(texto) && /pedido_externo/i.test(texto)) {
          const r = await alvo.query(`explain (analyze, format json) ${texto}`, valores);
          const plano = r.rows[0]['QUERY PLAN'];
          medidas.push(leituraDoPlano(typeof plano === 'string' ? JSON.parse(plano) : plano));
        }
        return (alvo as any).query(a, b);
      };
    },
  });
  const relatorios = new RelatoriosService(drizzle(medido as any, { schema }) as any, { custoEfetivoMapa: async () => ({}) } as any);
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const t = randomUUID();
  let lojaA = '';
  let lojaB = '';
  let jsonDaEmpresa = 0;

  const completar = ([ini, fim]: [string, string]): [string, string] => [
    ini.length <= 10 ? `${ini} 00:00:00` : ini,
    fim.length <= 10 ? `${fim} 23:59:59.999999` : fim,
  ];
  const antiga = async (p: Pool, janela: [string, string], loja: string | null) => {
    const [ini, fim] = completar(janela);
    const { sql: texto, params } = dialeto.sqlToQuery(consultaAntiga(t, ini, fim, loja));
    return (await p.query(texto, params as any[])).rows;
  };
  /** As linhas que a consulta NOVA devolve (o serviço de verdade, pelo pool do fuso) e a resposta dele. */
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
    const resposta: any = await svc.rankingProdutos(t, janela[0], janela[1], true, loja);
    return { linhas, resposta };
  };
  /**
   * As comandas fechadas na janela e as que o relatório usa (as das vendas que contam: a da loja sem pedido, e a do pedido que
   * vale criado na janela), com os pedidos de canal ligados a estas.
   */
  const daJanela = async (janela: [string, string], loja: string | null) => {
    const [ini, fim] = completar(janela);
    const [r] = await q(
      `with fechadas as (
         select id from comanda
          where tenant_id = $1 and status = 'fechada' ${loja ? 'and unidade_id = $4' : ''}
            and fechada_em between ($2::timestamp at time zone 'America/Sao_Paulo') and ($3::timestamp at time zone 'America/Sao_Paulo')
       ),
       c as (
         select f.id from fechadas f
          where not exists (select 1 from pedido_externo px where px.tenant_id = $1 and px.comanda_id = f.id)
         union
         select d.comanda_id from pedido_externo d
          where d.tenant_id = $1 and d.comanda_id is not null ${loja ? 'and d.unidade_id = $4' : ''}
            and d.status not in ('novo', 'cancelado')
            and not exists (select 1 from comanda cc where cc.id = d.comanda_id and cc.status = 'cancelada')
            and d.criado_em between ($2::timestamp at time zone 'America/Sao_Paulo') and ($3::timestamp at time zone 'America/Sao_Paulo')
       )
       select (select count(*) from fechadas)::int as fechadas,
              (select count(*) from c)::int as comandas,
              (select count(*) from pedido_externo pe join c on c.id = pe.comanda_id where pe.tenant_id = $1)::int as pedidos`,
      loja ? [t, ini, fim, loja] : [t, ini, fim],
    );
    return r as { fechadas: number; comandas: number; pedidos: number };
  };

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste irmã des-r1-24 ranking')`, [t]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [t]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [t]);
    const idDaComanda = `md5('${t}-r-' || g)::uuid`;
    const quando = `(('2026-01-01 00:00:00'::timestamp at time zone 'America/Sao_Paulo') + g * interval '4 minutes')`;
    await q(
      `insert into comanda (id, tenant_id, unidade_id, status, total, forma, aberta_em, fechada_em, cancelada_em)
       select ${idDaComanda}, $1, case when g % 3 = 0 then $3::uuid else $2::uuid end,
              case when g % 29 = 0 then 'cancelada' else 'fechada' end, 50, 'dinheiro', ${quando} - interval '20 minutes',
              case when g % 29 = 0 then null else ${quando} end, case when g % 29 = 0 then ${quando} end
         from generate_series(1, ${COMANDAS}) g`,
      [t, lojaA, lojaB],
    );
    await q(
      `insert into comanda_item (tenant_id, comanda_id, descricao, quantidade, preco_unitario)
       select $1, ${idDaComanda}, 'Item ' || (1 + (g + k) % 7), 1 + g % 3, 10 + (g + k) % 8
         from generate_series(1, ${COMANDAS}) g cross join generate_series(1, 2) k`,
      [t],
    );
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, status, tipo, total, valor_bruto, desconto_loja, descontos, comanda_id, criado_em)
       select $1, case when g % 3 = 0 then $3::uuid else $2::uuid end, 'ifood',
              case when (g + s) % 13 = 0 then 'cancelado' when (g + s) % 31 = 0 then 'novo' else 'concluido' end,
              'entrega', 50, 50, case when (g + s) % 5 = 0 then 1.5 else 0 end,
              case (g + s) % 5
                when 0 then null
                when 1 then '[{"valor": 2, "quemBanca": "loja"}]'::jsonb
                when 2 then '[{"valor": 3, "quemBanca": "marketplace"}]'::jsonb
                when 3 then '[{"valor": 4, "quemBanca": "loja", "alvo": "DELIVERY_FEE"}, {"valor": 1.25, "quemBanca": "loja"}]'::jsonb
                else '{"valor": 9}'::jsonb end,
              ${idDaComanda}, ${quando} - interval '30 minutes'
         from generate_series(1, ${COMANDAS}) g cross join generate_series(1, 2) s
        where (s = 1 and g % 2 = 0) or (s = 2 and g % 17 = 0)`,
      [t, lojaA, lojaB],
    );
    await q('analyze comanda');
    await q('analyze comanda_item');
    await q('analyze pedido_externo');
    // Quantos JSON de descontos a empresa tem nos pedidos que valem (o que a consulta antiga abria em QUALQUER janela).
    [{ n: jsonDaEmpresa }] = await q(
      `select count(*)::int as n from pedido_externo where tenant_id = $1 and comanda_id is not null
          and descontos is not null and status not in ('novo', 'cancelado')`,
      [t],
    );
  });

  afterAll(async () => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`set local regem.sync = 'on'`);
      for (const tabela of ['pedido_externo', 'comanda_item', 'comanda']) await c.query(`delete from ${tabela} where tenant_id = $1`, [t]);
      await c.query('commit');
    } catch {
      await c.query('rollback').catch(() => undefined);
    } finally {
      c.release();
    }
    await q(`delete from unidade where tenant_id = $1`, [t]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [t]).catch(() => undefined);
    await pool.end();
  });

  it('CONTAGEM: em 1 hora e em 1 dia, o JSON de descontos só é aberto para os pedidos das comandas da janela', async () => {
    const janelas = [
      await daJanela(JANELA_1H, null), await daJanela(JANELA_1H, lojaA),
      await daJanela(JANELA_1D, null), await daJanela(JANELA_1D, lojaA),
    ];
    // As comandas 630 a 644 fecham das 18h00 às 18h56 de 02/01; a 638 está cancelada; 1 em 3 é da loja B.
    expect(janelas.map((j) => j.fechadas)).toEqual([14, 9, 348, 232]);
    janelas.forEach((j) => expect(j.comandas).toBeGreaterThan(0));
    medidas.length = 0;
    await relatorios.rankingProdutos(t, JANELA_1H[0], JANELA_1H[1], true, null);
    await relatorios.rankingProdutos(t, JANELA_1H[0], JANELA_1H[1], true, lojaA);
    await relatorios.rankingProdutos(t, JANELA_1D[0], JANELA_1D[1], true, null);
    await relatorios.rankingProdutos(t, JANELA_1D[0], JANELA_1D[1], true, lojaA);
    expect(medidas).toHaveLength(4);
    // Antes: as quatro chamadas abriam os ~1.100 JSON de descontos da empresa inteira. Agora: no máximo os pedidos da janela.
    expect(jsonDaEmpresa).toBeGreaterThan(1000);
    medidas.forEach((m, i) => expect(m.jsonAberto).toBeLessThanOrEqual(janelas[i].pedidos));
  });

  it.each(['UTC', 'America/Sao_Paulo', 'Asia/Tokyo'])(
    'EQUIVALÊNCIA: as mesmas linhas da consulta antiga em 1 hora, 1 dia e no ano, com e sem loja (sessão do banco em %s)',
    async (fuso) => {
      const p = new Pool({ connectionString: URL_PG, options: opcoes(fuso) });
      try {
        for (const janela of [JANELA_1H, JANELA_1D, JANELA_ANO]) {
          for (const loja of [null, lojaA, lojaB]) {
            const antes = await antiga(p, janela, loja);
            const { linhas, resposta } = await nova(p, janela, loja);
            expect(antes.length).toBeGreaterThan(0);
            expect(emOrdem(linhas)).toEqual(emOrdem(antes));
            expect(resposta.itens.map((i: any) => [i.descricao, i.qtd, i.faturamento, i.qtdDelivery, i.qtdBalcao]).sort()).toEqual(
              antes.map((r: any) => [r.descricao, Number(r.qtd), Number(r.fat), Number(r.qtd_delivery), Number(r.qtd_balcao)]).sort(),
            );
          }
        }
      } finally {
        await p.end();
      }
    },
  );
});
