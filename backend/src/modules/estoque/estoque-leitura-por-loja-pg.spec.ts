import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as schema from '../../db/schema';
import { EstoqueService } from './estoque.service';
import { ComprasService } from '../compras/compras.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { DiretoriaService } from '../diretoria/diretoria.service';
import { sqlCustoDaLoja, sqlLojasDoItem, sqlSaldoDaLoja, sqlSaldoEGiroDaLoja } from '../../common/custo-loja';
import { sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { hojeISO, somarDias } from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LEITURA DO ESTOQUE POR INSUMO E LOJA SOMA OS MOVIMENTOS UMA VEZ (DES-R1-01 da auditoria de desempenho, 05/12/2026) —
// contra Postgres (TEST_PG_URL). A lista de produtos (`listItens`), a inteligência (`inteligencia`) e o estoque final do CMV
// sem fechamento (`cmvReal` → valor atual) somavam os movimentos numa subconsulta LATERAL por linha insumo × loja: uma volta
// em `movimento_estoque` por linha, cada uma lendo o histórico inteiro do insumo (no ensaio do auditor, 641 voltas e 922 mil
// blocos para 114 mil movimentos). Agora a soma é feita uma vez por (insumo, loja) e unida às linhas.
// (1) CONTAGEM: o plano de cada leitura (explain analyze) percorre `movimento_estoque` UMA vez — o antigo, uma por linha.
// (2) EQUIVALÊNCIA: a junção nova dá as MESMAS linhas que a lateral antiga (copiada aqui como referência), `EXCEPT ALL` nos
//     dois sentidos, com o texto do saldo (a escala que vai à tela) — e os valores do serviço conferidos à mão nos casos de
//     borda: insumo sem movimento, custo da loja × custo do cadastro, o balde SEM loja (só em "todas"), a loja desativada (fora),
//     o insumo exclusivo de uma loja com movimento noutra (fora), a compra sem custo (vale o custo da loja), a saída fora do
//     período, o saldo negativo e o insumo apagado. Os dois passam com o código antigo e com o novo; (1) reprova no antigo.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('estoque-leitura-por-loja-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('a leitura do estoque por insumo e loja soma os movimentos uma vez (DES-R1-01, Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const dialeto = new PgDialect();
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const T2 = randomUUID();
  const aud = { registrar: async () => undefined } as any;
  const HOJE = hojeISO();
  const INICIO = somarDias(HOJE, -6);
  const DENTRO = somarDias(HOJE, -1);
  const FORA = somarDias(HOJE, -30);
  let A = '';
  let B = '';
  let C = '';
  let D = '';
  const item: Record<string, string> = {};

  // Espião do `execute`: guarda as consultas que o serviço manda, para o plano de cada uma.
  const consultas: SQL[] = [];
  const dbEspiao = new Proxy(db, {
    get(alvo, p) {
      if (p === 'execute') return (s: SQL) => (consultas.push(s), alvo.execute(s));
      const v = alvo[p];
      return typeof v === 'function' ? v.bind(alvo) : v;
    },
  });
  const servico = new EstoqueService(dbEspiao, aud);
  // Os outros leitores do saldo por loja (a mesma lateral até 05/12/2026; achados laterais do DES-R1-01): a sugestão de
  // compra, a contagem "abaixo do mínimo" do Painel e o estoque por loja da Visão C&O.
  const compras = new ComprasService(dbEspiao, { emit: () => true } as any, aud);
  const painel = new DashboardService(dbEspiao);
  const diretoria = new DiretoriaService(dbEspiao);

  const novoInsumo = async (tenant: string, nome: string, loja: string | null, custo: number, minimo: number, apagado = false) =>
    (
      await q(
        `insert into item_estoque (tenant_id, unidade_id, nome, custo_medio, estoque_minimo, deleted_at)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [tenant, loja, nome, custo, minimo, apagado ? new Date() : null],
      )
    )[0].id as string;
  const mov = (
    tenant: string,
    itemId: string,
    loja: string | null,
    tipo: 'entrada' | 'saida' | 'ajuste',
    qtd: number,
    motivo: string,
    data: string,
    custo: number | null = null,
  ) =>
    q(
      `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, data)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [tenant, loja, itemId, tipo, qtd, custo, motivo, data],
    );
  const daLoja = (itemId: string, loja: string, custo: number | null, minimo: number | null) =>
    q(
      `insert into item_estoque_unidade (id, tenant_id, item_id, unidade_id, custo_medio, estoque_minimo) values ($1, $2, $3, $4, $5, $6)`,
      [randomUUID(), T, itemId, loja, custo, minimo],
    );

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste leitura por loja'), ($2, 'teste leitura por loja (outra)')`, [T, T2]);
    const loja = async (tenant: string, nome: string) =>
      (await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [tenant, nome]))[0].id as string;
    A = await loja(T, 'Loja A');
    B = await loja(T, 'Loja B');
    C = await loja(T, 'Loja C');
    D = await loja(T, 'Loja D (desativada)');
    await q(`update unidade set deleted_at = now() where id = $1`, [D]);

    // Farinha: compartilhada (custo 10, mínimo 5); a loja A tem custo 12 e mínimo 8 próprios; B e C caem no cadastro.
    item.farinha = await novoInsumo(T, 'Farinha', null, 10, 5);
    await daLoja(item.farinha, A, 12, 8);
    await mov(T, item.farinha, A, 'entrada', 10, 'compra', DENTRO, 12);
    await mov(T, item.farinha, A, 'saida', 3, 'venda', DENTRO);
    await mov(T, item.farinha, B, 'entrada', 4.5, 'compra', DENTRO, null); // compra SEM custo → o custo da loja (cadastro, 10)
    await mov(T, item.farinha, B, 'saida', 1.25, 'venda', FORA); // saída FORA do período
    await mov(T, item.farinha, null, 'ajuste', 2, 'contagem', DENTRO); // o balde SEM loja (3 lojas ativas: o gatilho deixa nulo)
    await mov(T, item.farinha, D, 'entrada', 100, 'compra', DENTRO, 1); // loja DESATIVADA: fora de tudo
    // Queijo: exclusivo da loja A; um movimento gravado em B não conta em lugar nenhum.
    item.queijo = await novoInsumo(T, 'Queijo', A, 20, 1);
    await mov(T, item.queijo, A, 'entrada', 5, 'compra', DENTRO, 20);
    await mov(T, item.queijo, B, 'entrada', 7, 'compra', DENTRO, 20);
    // Sal: sem movimento nenhum (custo 3, mínimo 2).
    item.sal = await novoInsumo(T, 'Sal', null, 3, 2);
    // Óleo: saldo NEGATIVO na loja C, que tem custo próprio 9 (cadastro 7).
    item.oleo = await novoInsumo(T, 'Óleo', null, 7, 0);
    await daLoja(item.oleo, C, 9, null);
    await mov(T, item.oleo, C, 'saida', 4, 'venda', DENTRO);
    // Apagado: fora da leitura.
    item.apagado = await novoInsumo(T, 'Apagado', null, 5, 0, true);
    await mov(T, item.apagado, A, 'entrada', 50, 'compra', DENTRO, 5);
    // Outra empresa com movimento: não aparece.
    const lojaT2 = await loja(T2, 'Loja da outra');
    const farinhaT2 = await novoInsumo(T2, 'Farinha', null, 99, 0);
    await mov(T2, farinhaT2, lojaT2, 'entrada', 999, 'compra', DENTRO, 99);
    // As estatísticas com os dados DESTA spec, como em produção (o autovacuum analisa): o banco do CI é dividido entre as specs,
    // e com a tabela analisada antes (cheia de outras empresas) a loja nova fica fora dela — o plano estima 1 insumo e repete a
    // soma por insumo (ERR-1477; reprovou o CI da PR das Movimentações). A forma antiga (lateral) continua uma volta por linha.
    await q('analyze item_estoque, unidade, item_estoque_unidade, movimento_estoque, fornecedor');
  });
  afterAll(async () => {
    await q(`delete from empresa where id = any($1::uuid[])`, [[T, T2]]).catch(() => undefined);
    await pool.end();
  });

  // ── (1) CONTAGEM ────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Quantas vezes o plano percorreu `movimento_estoque` (soma de `Actual Loops` dos nós sobre a tabela). */
  const voltasNoHistorico = async (s: SQL): Promise<number> => {
    const { sql: texto, params } = dialeto.sqlToQuery(s);
    const c = await pool.connect();
    try {
      await c.query('set max_parallel_workers_per_gather = 0'); // o trabalhador paralelo conta como volta — fora da conta
      const plano = (await c.query(`explain (analyze, format json) ${texto}`, params as any[])).rows[0]['QUERY PLAN'];
      let voltas = 0;
      const andar = (n: any) => {
        if (n['Relation Name'] === 'movimento_estoque') voltas += Number(n['Actual Loops'] ?? 0);
        for (const f of n.Plans ?? []) andar(f);
      };
      andar(plano[0].Plan);
      return voltas;
    } finally {
      await c.query('reset max_parallel_workers_per_gather').catch(() => undefined);
      c.release();
    }
  };
  /** As voltas de cada consulta da leitura POR LOJA (as que expandem o insumo pelas lojas — `sqlLojasDoItem`). */
  const voltasDaLeitura = async (ler: () => Promise<unknown>): Promise<number[]> => {
    consultas.length = 0;
    await ler();
    const porLoja = consultas.filter((s) => dialeto.sqlToQuery(s).sql.includes('as orfao'));
    const voltas: number[] = [];
    for (const s of porLoja) voltas.push(await voltasNoHistorico(s));
    return voltas;
  };

  it('cada leitura percorre os movimentos UMA vez — não uma por insumo × loja', async () => {
    const voltas: Record<string, number[]> = {};
    voltas['listItens em todas'] = await voltasDaLeitura(() => servico.listItens(T, true, null));
    voltas['listItens na loja A'] = await voltasDaLeitura(() => servico.listItens(T, true, A));
    voltas['inteligencia em todas'] = await voltasDaLeitura(() => servico.inteligencia(T, INICIO, HOJE, true, null));
    voltas['inteligencia na loja B'] = await voltasDaLeitura(() => servico.inteligencia(T, INICIO, HOJE, true, B));
    voltas['cmvReal em todas'] = await voltasDaLeitura(() => servico.cmvReal(T, INICIO, HOJE, null));
    voltas['cmvReal na loja C'] = await voltasDaLeitura(() => servico.cmvReal(T, INICIO, HOJE, C));
    // O antigo: 14 voltas em "todas" (4 insumos × lojas + o balde sem loja) e 4/3/3 numa loja — uma por linha.
    expect(voltas).toEqual({
      'listItens em todas': [1],
      'listItens na loja A': [1],
      'inteligencia em todas': [1],
      'inteligencia na loja B': [1],
      'cmvReal em todas': [1],
      'cmvReal na loja C': [1],
    });
  });

  it('a sugestão de compra, o "abaixo do mínimo" do Painel e o estoque da Visão C&O também percorrem os movimentos UMA vez', async () => {
    const voltas: Record<string, number[]> = {};
    voltas['sugerir em todas'] = await voltasDaLeitura(() => compras.sugerir(T, null));
    voltas['sugerir na loja C'] = await voltasDaLeitura(() => compras.sugerir(T, C));
    voltas['painel em todas'] = await voltasDaLeitura(() => painel.resumo(T, HOJE, true, null));
    voltas['painel na loja A'] = await voltasDaLeitura(() => painel.resumo(T, HOJE, true, A));
    voltas['visão C&O'] = await voltasDaLeitura(() => diretoria.multiunidade(T));
    // O antigo: uma volta por linha insumo × loja (14 em "todas"; 3 na loja C; 4 na loja A).
    expect(voltas).toEqual({
      'sugerir em todas': [1],
      'sugerir na loja C': [1],
      'painel em todas': [1],
      'painel na loja A': [1],
      'visão C&O': [1],
    });
  });

  // ── (2) EQUIVALÊNCIA ───────────────────────────────────────────────────────────────────────────────────────────────

  // A lateral ANTIGA (até 05/12/2026), copiada do serviço como a definição de referência.
  const antigaSaldo = sql`
    cross join lateral (
      select coalesce(sum(case m.tipo when 'entrada' then m.quantidade
                                when 'saida'   then -m.quantidade
                                else m.quantidade end), 0) as saldo
        from movimento_estoque m
       where m.item_id = i.id and m.unidade_id is not distinct from u.uid
    ) mv`;
  const antigaGiro = (inicio: string, fim: string) => sql`
    cross join lateral (
      select coalesce(sum(case m.tipo when 'entrada' then m.quantidade
                                when 'saida'   then -m.quantidade
                                else m.quantidade end), 0) as saldo,
             coalesce(sum(case when m.tipo = 'saida' and m.data between ${inicio} and ${fim}
               then m.quantidade else 0 end), 0) as saida,
             coalesce(sum(case when m.tipo = 'entrada' and m.motivo in ('recebimento', 'compra')
               and m.data between ${inicio} and ${fim}
               then m.quantidade * coalesce(m.custo_unitario, ${sqlCustoDaLoja}) else 0 end), 0) as compras
        from movimento_estoque m
       where m.item_id = i.id and m.unidade_id is not distinct from u.uid
    ) mv`;
  const linhas = (atual: string | null, juncao: SQL, colunas: SQL) => sql`
    select i.id, u.uid, u.orfao, ${colunas}
      from item_estoque i
      ${sqlLojasDoItem(atual)}
      ${juncao}
     where i.tenant_id = ${T} and i.deleted_at is null ${sqlUnidadeOuRede('i.unidade_id', atual)}`;
  const diferencas = async (novo: SQL, antigo: SQL) =>
    ((await db.execute(sql`
      with novo as (${novo}), antigo as (${antigo})
      select (select count(*) from (select * from novo except all select * from antigo) x)::int as "soNoNovo",
             (select count(*) from (select * from antigo except all select * from novo) y)::int as "soNoAntigo",
             (select count(*) from novo)::int as "linhas"`)) as any).rows[0];

  it('a junção nova dá as MESMAS linhas que a lateral antiga, em todas as lojas e em cada uma (com a desativada)', async () => {
    // Linhas esperadas: "todas" = 4 insumos × (3 lojas + sem loja), menos o queijo (só A + sem loja) = 14; A = 4; B e C = 3
    // (o queijo é só de A); a loja desativada = nenhuma.
    const esperado: Array<[string, string | null, number]> = [
      ['todas', null, 14],
      ['A', A, 4],
      ['B', B, 3],
      ['C', C, 3],
      ['D (desativada)', D, 0],
    ];
    for (const [nome, atual, n] of esperado) {
      // O saldo com o TEXTO (a escala é o que a lista manda à tela: "12.25", não "12.2500").
      const saldo = await diferencas(
        linhas(atual, sqlSaldoDaLoja(T, atual), sql`mv.saldo::text as saldo`),
        linhas(atual, antigaSaldo, sql`mv.saldo::text as saldo`),
      );
      expect({ nome, ...saldo }).toEqual({ nome, soNoNovo: 0, soNoAntigo: 0, linhas: n });
      // O giro: saldo e saída com o texto; as compras pelo VALOR (o serviço lê com `Number`; a soma separada pode mudar só a
      // escala do zero — "0.0000" × "0").
      const giro = await diferencas(
        linhas(atual, sqlSaldoEGiroDaLoja(T, atual, INICIO, HOJE), sql`mv.saldo::text as saldo, mv.saida::text as saida, mv.compras`),
        linhas(atual, antigaGiro(INICIO, HOJE), sql`mv.saldo::text as saldo, mv.saida::text as saida, mv.compras`),
      );
      expect({ nome, ...giro }).toEqual({ nome, soNoNovo: 0, soNoAntigo: 0, linhas: n });
    }
  });

  const r6 = (v: unknown) => (v == null ? v : Math.round(Number(v) * 1e6) / 1e6);
  const lista = async (atual: string | null) =>
    Object.fromEntries(
      (await servico.listItens(T, true, atual)).map((r: any) => [
        r.nome,
        {
          saldo: r.saldo,
          estoqueMinimo: Number(r.estoqueMinimo),
          custoMedio: r6(r.custoMedio),
          valorEstoque: r6(r.valorEstoque),
          abaixoMinimo: r.abaixoMinimo,
        },
      ]),
    );

  it('a lista de produtos: o balde sem loja só em "todas", a loja desativada e o movimento alheio fora, o custo de cada loja', async () => {
    // Farinha em "todas": A 7 (custo 12, mínimo 8) + B 3,25 (cadastro: 10, 5) + C 0 (10, 5) + sem loja 2 (10, mínimo 0);
    // a loja D (100) fica de fora. Valor = 7×12 + 3,25×10 + 2×10 = 136,5; custo médio = 136,5 / 12,25.
    expect(await lista(null)).toEqual({
      Farinha: { saldo: '12.25', estoqueMinimo: 18, custoMedio: r6(136.5 / 12.25), valorEstoque: 136.5, abaixoMinimo: true },
      Queijo: { saldo: '5', estoqueMinimo: 1, custoMedio: 20, valorEstoque: 100, abaixoMinimo: false },
      Sal: { saldo: '0', estoqueMinimo: 6, custoMedio: 3, valorEstoque: 0, abaixoMinimo: true },
      Óleo: { saldo: '-4', estoqueMinimo: 0, custoMedio: 9, valorEstoque: -36, abaixoMinimo: true },
    });
    expect(await lista(A)).toEqual({
      Farinha: { saldo: '7', estoqueMinimo: 8, custoMedio: 12, valorEstoque: 84, abaixoMinimo: true },
      Queijo: { saldo: '5', estoqueMinimo: 1, custoMedio: 20, valorEstoque: 100, abaixoMinimo: false },
      Sal: { saldo: '0', estoqueMinimo: 2, custoMedio: 3, valorEstoque: 0, abaixoMinimo: true },
      Óleo: { saldo: '0', estoqueMinimo: 0, custoMedio: 7, valorEstoque: 0, abaixoMinimo: false },
    });
    // B: o queijo (exclusivo de A) não aparece, e o movimento de 7 que ficou em B não conta.
    expect(await lista(B)).toEqual({
      Farinha: { saldo: '3.25', estoqueMinimo: 5, custoMedio: 10, valorEstoque: 32.5, abaixoMinimo: true },
      Sal: { saldo: '0', estoqueMinimo: 2, custoMedio: 3, valorEstoque: 0, abaixoMinimo: true },
      Óleo: { saldo: '0', estoqueMinimo: 0, custoMedio: 7, valorEstoque: 0, abaixoMinimo: false },
    });
    expect(await lista(C)).toEqual({
      Farinha: { saldo: '0', estoqueMinimo: 5, custoMedio: 10, valorEstoque: 0, abaixoMinimo: true },
      Sal: { saldo: '0', estoqueMinimo: 2, custoMedio: 3, valorEstoque: 0, abaixoMinimo: true },
      Óleo: { saldo: '-4', estoqueMinimo: 0, custoMedio: 9, valorEstoque: -36, abaixoMinimo: true },
    });
    expect(await lista(D)).toEqual({});
  });

  it('a inteligência: saída e compras do período, a compra sem custo pelo custo da loja, e o CMV pelo valor atual', async () => {
    const intel = async (atual: string | null) => {
      const r: any = await servico.inteligencia(T, INICIO, HOJE, true, atual);
      return {
        resumo: { valorEstoque: r6(r.resumo.valorEstoque), comprasPeriodo: r6(r.resumo.comprasPeriodo), valorConsumido: r6(r.resumo.valorConsumido), dias: r.resumo.dias },
        itens: Object.fromEntries(
          r.itens.map((x: any) => [
            x.nome,
            { saldo: x.saldo, consumoDiario: x.consumoDiario, valorConsumido: r6(x.valorConsumido), comprasValor: r6(x.comprasValor), custoMedio: r6(x.custoMedio), classeAbc: x.classeAbc },
          ]),
        ),
      };
    };
    // Farinha: saída 3 em A (a de B é de fora do período) → consumido 3×12; compras 10×12 (A) + 4,5×10 (B, sem custo → o
    // da loja) = 165. Óleo: saída 4 em C ×9 = 36. Queijo: compra 5×20 em A (a de B não conta).
    expect(await intel(null)).toEqual({
      resumo: { valorEstoque: 200.5, comprasPeriodo: 265, valorConsumido: 72, dias: 7 },
      itens: {
        Farinha: { saldo: 12.25, consumoDiario: 0.429, valorConsumido: 36, comprasValor: 165, custoMedio: r6(136.5 / 12.25), classeAbc: 'A' },
        Queijo: { saldo: 5, consumoDiario: 0, valorConsumido: 0, comprasValor: 100, custoMedio: 20, classeAbc: 'C' },
        Sal: { saldo: 0, consumoDiario: 0, valorConsumido: 0, comprasValor: 0, custoMedio: 3, classeAbc: 'C' },
        // Empate em R$ 36 com a farinha, que vem antes na ordem por nome: ela fica A (50%) e o óleo chega a 100% → C.
        Óleo: { saldo: -4, consumoDiario: 0.571, valorConsumido: 36, comprasValor: 0, custoMedio: 9, classeAbc: 'C' },
      },
    });
    expect(await intel(B)).toEqual({
      resumo: { valorEstoque: 32.5, comprasPeriodo: 45, valorConsumido: 0, dias: 7 },
      itens: {
        Farinha: { saldo: 3.25, consumoDiario: 0, valorConsumido: 0, comprasValor: 45, custoMedio: 10, classeAbc: 'C' },
        Sal: { saldo: 0, consumoDiario: 0, valorConsumido: 0, comprasValor: 0, custoMedio: 3, classeAbc: 'C' },
        Óleo: { saldo: 0, consumoDiario: 0, valorConsumido: 0, comprasValor: 0, custoMedio: 7, classeAbc: 'C' },
      },
    });
    // Sem fechamento (nenhum snapshot), o estoque final do CMV é o valor atual: Σ saldo × custo de cada loja.
    const ef = async (atual: string | null) => {
      const r: any = await servico.cmvReal(T, INICIO, HOJE, atual);
      return [r.efFonte, r.estoqueFinal];
    };
    expect(await ef(null)).toEqual(['atual', 200.5]);
    expect(await ef(A)).toEqual(['atual', 184]);
    expect(await ef(B)).toEqual(['atual', 32.5]);
    expect(await ef(C)).toEqual(['atual', -36]);
  });

  it('a sugestão de compra, o Painel e a Visão C&O: o mesmo saldo de cada loja (o balde sem loja nunca conta no mínimo)', async () => {
    // Sugestão = Σ, nas lojas (não no balde sem loja), de max(0, mínimo da loja − saldo da loja). Farinha: A 8−7 = 1, B 5−3,25 =
    // 1,75, C 5−0 = 5 → 7,75 (o saldo somado inclui o balde: 12,25). Sal: 2 em cada loja. Óleo: mínimo 0 e saldo −4 em C → 4.
    // Queijo: 5 ≥ 1 → fora.
    const sugestao = async (atual: string | null) =>
      Object.fromEntries((await compras.sugerir(T, atual)).map((r: any) => [r.nome, [r.saldo, r.sugerido]]));
    expect(await sugestao(null)).toEqual({ Farinha: [12.25, 7.75], Sal: [0, 6], Óleo: [-4, 4] });
    expect(await sugestao(A)).toEqual({ Farinha: [7, 1], Sal: [0, 2] });
    expect(await sugestao(B)).toEqual({ Farinha: [3.25, 1.75], Sal: [0, 2] });
    expect(await sugestao(C)).toEqual({ Farinha: [0, 5], Sal: [0, 2], Óleo: [-4, 4] });
    // Painel: cada (insumo, loja) abaixo do mínimo da loja. Todas: farinha em A, B e C; sal em A, B e C; óleo em C = 7.
    const abaixo = async (atual: string | null) => ((await painel.resumo(T, HOJE, true, atual)) as any).estoqueAbaixoMinimo;
    expect(await abaixo(null)).toBe(7);
    expect(await abaixo(A)).toBe(2);
    expect(await abaixo(B)).toBe(2);
    expect(await abaixo(C)).toBe(3);
    // Visão C&O: o mesmo por loja (a desativada não tem linha) e o total da rede.
    const co: any = await diretoria.multiunidade(T);
    expect(Object.fromEntries(co.unidades.map((u: any) => [u.nome, u.estoqueAbaixoMinimo]))).toEqual({
      'Loja A': 2,
      'Loja B': 2,
      'Loja C': 3,
    });
    expect(co.rede.estoqueCritico).toBe(7);
  });
});
