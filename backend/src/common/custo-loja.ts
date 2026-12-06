import { sql, type SQL } from 'drizzle-orm';
import { custoMedioPonderado } from './regras-negocio';
import { travarInsumos } from './trava-do-insumo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Custo médio, estoque mínimo e dias de segurança POR LOJA (mig 257, fase B2 do estoque
// por loja — decisão do dono: separação total por loja).
//
// O cadastro do insumo (`item_estoque`) pode ser compartilhado pelas lojas; esses três
// valores são de cada uma, em `item_estoque_unidade`. Leitura: o valor da loja quando existe
// a linha, senão o do cadastro. Empresa de UMA loja não usa a tabela: continua gravando e
// lendo `item_estoque` — nada muda para ela.

const rows = (r: any) => (r.rows ?? r) as any[];

/**
 * Trava a MUDANÇA no número de lojas da empresa até o fim da transação (DP-05 da conferência da R2, 30/11/2026): duas remoções
 * ao mesmo tempo de {A, B, C} liam "3 antes" e, cada uma, "2 depois" (a da outra ainda não confirmada) — nenhuma alinhava o
 * custo e a empresa ficava com UMA loja e o custo na linha dela (o defeito do EST-R2-02 de volta). Chamar antes do `contarLojas`
 * de quem cria ou remove loja.
 */
export async function travarLojasDaEmpresa(tx: any, tenantId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`lojas-da-empresa:${tenantId}`}), 0)`);
}

export async function contarLojas(db: any, tenantId: string): Promise<number> {
  const r = await db.execute(
    sql`select count(*)::int as n from unidade where tenant_id = ${tenantId} and deleted_at is null`,
  );
  return Number(rows(r)[0]?.n ?? 0);
}

// A loja cujo custo/mínimo é o controlado: a própria, se a empresa tem mais de uma loja;
// null (o cadastro) se tem uma só ou nenhuma.
export async function lojaDeControle(
  db: any,
  tenantId: string,
  unidadeId: string | null | undefined,
): Promise<string | null> {
  if (!unidadeId) return null;
  return (await contarLojas(db, tenantId)) > 1 ? unidadeId : null;
}

// O id da linha vem do par (insumo, loja) — a mesma expressão da mig 258. Servidor local e
// nuvem geram o mesmo id para o mesmo par e o sync resolve por última escrita, em vez de
// duas linhas batendo no índice único.
const idDoPar = (itemId: string, unidadeId: string) =>
  sql`md5(${itemId}::text || ${unidadeId}::text)::uuid`;

// Custo médio do insumo NA LOJA (ou o do cadastro, sem loja / sem linha da loja).
export async function custoMedioNaLoja(
  db: any,
  tenantId: string,
  itemId: string,
  unidadeId: string | null,
): Promise<string | null> {
  const r = await db.execute(sql`
    select coalesce(iu.custo_medio, i.custo_medio) as c
      from item_estoque i
      left join item_estoque_unidade iu
        on iu.item_id = i.id and iu.unidade_id = ${unidadeId}::uuid and iu.deleted_at is null
     where i.id = ${itemId} and i.tenant_id = ${tenantId}`);
  const c = rows(r)[0]?.c;
  return c == null ? null : String(c);
}

// O mesmo custo de VÁRIOS insumos numa consulta só (o Mister mostra o antes e o depois de cada item da nota):
// a mesma regra do `custoMedioNaLoja` — o da loja quando a linha existe, senão o do cadastro.
export async function custosMediosNaLoja(
  db: any,
  tenantId: string,
  itemIds: string[],
  unidadeId: string | null,
): Promise<Map<string, number | null>> {
  const m = new Map<string, number | null>();
  if (!itemIds.length) return m;
  const r = await db.execute(sql`
    select i.id::text as id, coalesce(iu.custo_medio, i.custo_medio) as c
      from item_estoque i
      left join item_estoque_unidade iu
        on iu.item_id = i.id and iu.unidade_id = ${unidadeId}::uuid and iu.deleted_at is null
     where i.tenant_id = ${tenantId}
       and i.id in (${sql.join(itemIds.map((id) => sql`${id}::uuid`), sql`, `)})`);
  for (const x of rows(r)) m.set(String(x.id), x.c == null ? null : Number(x.c));
  return m;
}

/** O custo médio de um item numa loja (sem loja: o do cadastro). 0 = sem custo médio. */
export type CustoMedioDoItem = (itemId: string, unidadeId: string | null) => number;

// O custo médio de TODOS os itens da empresa, em duas consultas (nunca uma por item), para a conta das fichas: a tela e o Mister
// leem por aqui. A mesma herança do `custoMedioNaLoja`: a linha da loja, quando existe com valor; senão, o cadastro.
export async function lerCustosMedios(db: any, tenantId: string): Promise<CustoMedioDoItem> {
  const [cadastro, porLoja] = await Promise.all([
    db.execute(sql`select id::text as id, custo_medio as c from item_estoque where tenant_id = ${tenantId}::uuid and custo_medio > 0`),
    db.execute(sql`
      select item_id::text as item, unidade_id::text as loja, custo_medio as c
        from item_estoque_unidade
       where tenant_id = ${tenantId}::uuid and deleted_at is null and custo_medio is not null`),
  ]);
  const doCadastro = new Map<string, number>(rows(cadastro).map((i) => [String(i.id), Number(i.c)]));
  const daLoja = new Map<string, number>(rows(porLoja).map((i) => [`${i.item}|${i.loja}`, Number(i.c)]));
  return (itemId, unidadeId) => {
    const proprio = unidadeId ? daLoja.get(`${itemId}|${unidadeId}`) : undefined;
    return proprio !== undefined ? proprio : (doCadastro.get(itemId) ?? 0);
  };
}

// Custo médio para gravar numa SAÍDA (venda, desperdício, produção). A loja é a do
// movimento: a explícita, ou a que o gatilho da mig 253 vai resolver pela origem — a MESMA
// função, chamada antes do INSERT, para o custo gravado e a loja gravada nunca divergirem.
export async function custoMedioDaSaida(
  db: any,
  tenantId: string,
  itemId: string,
  unidadeId: string | null | undefined,
  refTipo: string | null = null,
  refId: string | null = null,
): Promise<string | null> {
  const r = await db.execute(sql`
    select coalesce(iu.custo_medio, i.custo_medio) as c
      from item_estoque i
      left join item_estoque_unidade iu
        on iu.item_id = i.id and iu.deleted_at is null
       and iu.unidade_id = coalesce(
             ${unidadeId ?? null}::uuid,
             regem_unidade_do_movimento(i.tenant_id, i.id, ${refTipo}::text, ${refId}::uuid))
     where i.id = ${itemId} and i.tenant_id = ${tenantId}`);
  const c = rows(r)[0]?.c;
  return c == null ? null : String(c);
}

// Custo médio ponderado de uma ENTRADA já gravada (compra, nota, produção). Tudo sai do
// próprio movimento: a loja é a que o gatilho gravou; o saldo "antes" é o da loja sem este
// movimento. Chamar DEPOIS do INSERT, na mesma transação.
//
// Empresa de duas lojas com entrada SEM loja (sem origem, insumo compartilhado): não pondera
// nada — decisão do dono, não se atribui por palpite. O custo da entrada fica gravado no
// próprio movimento.
export async function ponderarCustoDaEntrada(
  tx: any,
  tenantId: string,
  movimentoId: string,
  itemId: string,
  qtd: number,
  custo: number,
  // Os movimentos JÁ GRAVADOS que ainda não ponderaram (as linhas seguintes da mesma compra, gravadas num INSERT só — EST-R1-08):
  // ficam fora do saldo "antes", como quando cada um era gravado na sua vez.
  aindaNaoContam: string[] = [],
): Promise<void> {
  // O insumo TRAVADO antes de ler o saldo e o custo (EST-D-01 da revisão de 25/11/2026): duas entradas de documentos
  // diferentes (duas notas, uma compra e uma nota) liam o mesmo "antes" e a última gravava por cima — 10 a R$ 10, mais
  // 10 a R$ 20 e 10 a R$ 40 ficavam R$ 25,00 em vez de R$ 23,33. Com a trava, a segunda espera a primeira terminar e lê
  // o saldo e o custo que ela deixou. Quem dá entrada em vários insumos trava todos ANTES, em ordem (`travarInsumos`).
  await travarInsumos(tx, tenantId, [itemId]);
  const mv = rows(
    await tx.execute(sql`select unidade_id from movimento_estoque where id = ${movimentoId}`),
  )[0];
  const lojas = await contarLojas(tx, tenantId);
  const loja: string | null = lojas > 1 ? (mv?.unidade_id ?? null) : null;
  if (lojas > 1 && !loja) return;

  const s = rows(
    await tx.execute(sql`
      select coalesce(sum(case tipo when 'entrada' then quantidade
                                    when 'saida'   then -quantidade
                                    else quantidade end), 0) as saldo
        from movimento_estoque
       where tenant_id = ${tenantId} and item_id = ${itemId}
         and id not in (${sql.join([movimentoId, ...aindaNaoContam].map((x) => sql`${x}::uuid`), sql`, `)})
         ${
           loja
             ? sql`and unidade_id = ${loja}`
             : // Com uma loja só (o custo no cadastro), o saldo é o que a TELA dela mostra (`sqlLojasDoItem`): o das lojas ativas e o
               // sem loja — nunca o da loja desativada (DP-04 da conferência da R2, 30/11/2026: A com 20 un a R$ 20 e B, desativada,
               // com 10; a entrada de 10 a R$ 50 em A dava R$ 27,50 com o saldo de B na conta, quando o certo é R$ 30).
               sql`and (unidade_id is null or unidade_id in (select u.id from unidade u where u.tenant_id = ${tenantId} and u.deleted_at is null))`
         }`),
  )[0];
  const atual = Number((await custoMedioNaLoja(tx, tenantId, itemId, loja)) ?? 0);
  let novo = custoMedioPonderado(Number(s?.saldo ?? 0), atual, qtd, custo);
  // CUSTO 0 CONHECIDO (DP-06 da conferência da R2, 30/11/2026): com o custo médio em 0, o saldo é tratado como de custo
  // DESCONHECIDO (ERR-630 — a contagem sem custo) e a entrada leva o custo dela. Mas a unidade que entrou de GRAÇA (bonificação,
  // R$ 0 escrito na nota — EST-R2-03) tem custo conhecido: insumo sem custo, 10 un grátis e depois 10 a R$ 20 dava R$ 20, quando
  // o certo é R$ 10. Agora só a parte do saldo que veio de entrada grátis pesa como R$ 0; o resto segue desconhecido.
  // SÓ A PARTE GRÁTIS QUE AINDA ESTÁ NO SALDO (EST-R2-03, reteste da rodada 4): a soma de TODAS as entradas grátis da história
  // pesava como R$ 0 — 10 grátis que já tinham saído por completo, depois 10 contados sem preço e 10 a R$ 20 davam R$ 10 (os 10
  // contados viravam "grátis"), quando o certo é R$ 20 (o saldo é de custo desconhecido). Agora as saídas consomem as entradas na
  // ORDEM em que entraram (a mais antiga primeiro): o que resta de cada entrada é o acumulado até ela menos o total que saiu,
  // entre zero e a quantidade dela; somam-se só os restos das entradas grátis. A distinção fica: "sem custo conhecido" (contagem,
  // entrada sem preço) não é "bonificação a zero".
  if (!(atual > 0) && custo > 0 && Number(s?.saldo ?? 0) > 0) {
    const g = rows(
      await tx.execute(sql`
        with mov as (
          select id, data, created_at,
                 case tipo when 'entrada' then quantidade when 'saida' then -quantidade else quantidade end as q,
                 (tipo = 'entrada' and custo_unitario = 0 and ref_tipo in ('compra_item', 'recebimento_item', 'producao')) as gratis
            from movimento_estoque
           where tenant_id = ${tenantId} and item_id = ${itemId}
             and id not in (${sql.join([movimentoId, ...aindaNaoContam].map((x) => sql`${x}::uuid`), sql`, `)})
             ${loja ? sql`and unidade_id = ${loja}` : sql`and (unidade_id is null or unidade_id in (select u.id from unidade u where u.tenant_id = ${tenantId} and u.deleted_at is null))`}
        ), entradas as (
          select q, gratis, sum(q) over (order by data, created_at, id rows unbounded preceding) as acumulado
            from mov where q > 0
        ), saiu as (
          select coalesce(-sum(q), 0) as total from mov where q < 0
        )
        select coalesce(sum(greatest(0, least(e.q, e.acumulado - saiu.total))) filter (where e.gratis), 0) as q
          from entradas e cross join saiu`),
    )[0];
    const gratis = Math.min(Number(s?.saldo ?? 0), Number(g?.q ?? 0));
    if (gratis > 0) novo = (qtd * custo) / (gratis + qtd);
  }

  if (loja) {
    await tx.execute(sql`
      insert into item_estoque_unidade (id, tenant_id, item_id, unidade_id, custo_medio)
      values (${idDoPar(itemId, loja)}, ${tenantId}, ${itemId}, ${loja}, ${String(novo)})
      on conflict (id) do update set custo_medio = excluded.custo_medio, updated_at = now()`);
  } else {
    await tx.execute(sql`
      update item_estoque set custo_medio = ${String(novo)}, updated_at = now()
       where id = ${itemId} and tenant_id = ${tenantId}`);
  }
}

/**
 * O custo médio acompanha a MUDANÇA no número de lojas ativas (EST-R2-02, auditoria do Estoque, 29/11/2026). Com duas lojas,
 * cada uma tem o seu custo na linha por loja (`item_estoque_unidade`); com uma, o custo é o do cadastro (`item_estoque`) — e a
 * leitura prefere a linha da loja quando ela tem valor. Ao desativar B e ficar só A, a entrada nova ponderava o CADASTRO (que
 * ainda era a base antiga, R$ 10) e a tela de A continuava lendo a linha dela (R$ 20): gravava R$ 23,33 num lugar e mostrava
 * R$ 20 no outro, quando o certo era R$ 30.
 *
 * - Ficou UMA loja (`antes` > 1): o custo de cada insumo nela vira o do cadastro, e a linha dela fica sem custo (a leitura cai
 *   no cadastro) — a média de A continua a mesma e a próxima entrada pondera sobre ela.
 * - Passou de UMA para duas (`antes` = 1): a loja que já existia segue no cadastro (o custo de quando era a única); qualquer
 *   custo antigo na linha dela (de antes de ser a única) é apagado — senão a leitura voltaria a um valor velho.
 * Chamar na MESMA transação da mudança da loja, com o número de lojas ativas de ANTES (e a loja criada, quando é criação).
 */
export async function alinharCustoAoNumeroDeLojas(tx: any, tenantId: string, antes: number, lojaCriada: string | null = null): Promise<void> {
  const lojas = rows(
    await tx.execute(sql`select id from unidade where tenant_id = ${tenantId} and deleted_at is null order by created_at, id`),
  ).map((l) => String(l.id));
  if (lojas.length === 1 && antes > 1) {
    const unica = lojas[0];
    await tx.execute(sql`
      update item_estoque i set custo_medio = iu.custo_medio, updated_at = now()
        from item_estoque_unidade iu
       where iu.tenant_id = ${tenantId} and iu.unidade_id = ${unica} and iu.deleted_at is null and iu.custo_medio is not null
         and i.id = iu.item_id and i.tenant_id = ${tenantId} and i.custo_medio is distinct from iu.custo_medio`);
  }
  if ((lojas.length === 1 && antes > 1) || (lojas.length === 2 && antes === 1)) {
    // A(s) loja(s) que seguem no cadastro: a única que ficou, ou a que era a única antes da nova.
    const noCadastro = lojas.length === 1 ? lojas : lojas.filter((id) => id !== lojaCriada).slice(0, 1);
    await tx.execute(sql`
      update item_estoque_unidade set custo_medio = null, updated_at = now()
       where tenant_id = ${tenantId} and deleted_at is null and custo_medio is not null
         and unidade_id in (${sql.join(noCadastro.map((id) => sql`${id}::uuid`), sql`, `)})`);
  }
}

export async function gravarEstoqueMinimoDaLoja(
  db: any,
  tenantId: string,
  itemId: string,
  loja: string,
  valor: number,
): Promise<void> {
  await db.execute(sql`
    insert into item_estoque_unidade (id, tenant_id, item_id, unidade_id, estoque_minimo)
    values (${idDoPar(itemId, loja)}, ${tenantId}, ${itemId}, ${loja}, ${String(valor)})
    on conflict (id) do update set estoque_minimo = excluded.estoque_minimo, updated_at = now()`);
}

// ── Fragmentos SQL para leituras agregadas (alias do insumo: `i`) ─────────────────────────
//
// Expande cada insumo em uma linha por LOJA que o usa (`u.uid`), com a linha da loja (`iu`).
// Sem loja escolhida (presidente em "todas", ou empresa de uma loja) entra também o balde
// SEM loja: os movimentos que ficaram sem loja continuam no total, valorizados pelo cadastro.
// `u.orfao` marca esse balde numa empresa QUE TEM loja: ele não tem mínimo próprio (o mínimo
// é de cada loja) — em empresa sem loja nenhuma é o único balde e leva o mínimo do cadastro.
export function sqlLojasDoItem(atual: string | null) {
  return sql`
    cross join lateral (
      select un.id as uid, false as orfao
        from unidade un
       where un.tenant_id = i.tenant_id and un.deleted_at is null
         and (i.unidade_id is null or un.id = i.unidade_id)
         ${atual ? sql`and un.id = ${atual}` : sql``}
      ${
        atual
          ? sql``
          : sql`union all
      select null::uuid, exists (
        select 1 from unidade un2 where un2.tenant_id = i.tenant_id and un2.deleted_at is null
      )`
      }
    ) u
    left join item_estoque_unidade iu
      on iu.item_id = i.id and iu.unidade_id = u.uid and iu.deleted_at is null`;
}

export const sqlCustoDaLoja = sql`coalesce(iu.custo_medio, i.custo_medio)`;
export const sqlMinimoDaLoja = sql`(case when u.orfao then 0 else coalesce(iu.estoque_minimo, i.estoque_minimo) end)`;
export const sqlDiasSegurancaDaLoja = sql`coalesce(iu.dias_seguranca, i.dias_seguranca)`;

// ── Os movimentos de cada (insumo, loja) somados UMA vez (DES-R1-01 da auditoria de desempenho, 05/12/2026) ──────────
//
// A leitura do estoque somava os movimentos numa subconsulta LATERAL por linha de `sqlLojasDoItem`: uma volta em
// `movimento_estoque` por insumo × loja, e cada volta lia o histórico INTEIRO do insumo (o índice é por insumo; a loja era
// só filtro). 72 insumos em 8 lojas = 641 voltas e 922 mil blocos lidos para 114 mil movimentos. Agora o histórico da
// empresa (só o da loja escolhida, quando há) é agregado uma vez por (insumo, loja) e unido às linhas — a MESMA conta:
// - `is not distinct from` casa o balde SEM loja (movimento sem loja × `u.uid` nulo), como antes;
// - a linha sem movimento vale o `coalesce(..., 0)` de `colunas` — o antigo `coalesce(sum(...), 0)` da lateral;
// - movimento de loja desativada, ou de outra loja num insumo exclusivo, continua de fora (não há linha `u` para ele);
// - com a loja escolhida, `sqlLojasDoItem` só tem a linha dela: somar só os movimentos dela é a mesma conta, menor.
// O filtro por empresa é o dos outros leitores do saldo (`ponderarCustoDaEntrada`, o esgotado do cardápio); a lateral
// casava só pelo insumo — em 05/12/2026 a produção não tinha movimento com empresa diferente da do insumo.
// Vem DEPOIS de `sqlLojasDoItem` (usa `i`, `u` e `iu`); a consulta lê `mv.<coluna>`.
//   `somas`:   as colunas agregadas sobre `m`, cada uma `sum(...) as nome`;
//   `colunas`: o que a consulta lê em `mv`, com o valor da linha sem movimento (`coalesce(mva.nome, 0) as nome`).
export const sqlQuantidadeComSinal = sql`case m.tipo when 'entrada' then m.quantidade
                                                   when 'saida'   then -m.quantidade
                                                   else m.quantidade end`;

export function sqlMovimentosDaLoja(tenantId: string, atual: string | null, somas: SQL, colunas: SQL) {
  return sql`
    left join (
      select m.item_id, m.unidade_id, ${somas}
        from movimento_estoque m
       where m.tenant_id = ${tenantId} ${atual ? sql`and m.unidade_id = ${atual}` : sql``}
       group by m.item_id, m.unidade_id
    ) mva on mva.item_id = i.id and mva.unidade_id is not distinct from u.uid
    cross join lateral (select ${colunas}) mv`;
}

/** Só o saldo de cada (insumo, loja), em `mv.saldo` — a soma com sinal de todos os movimentos dela. */
export function sqlSaldoDaLoja(tenantId: string, atual: string | null) {
  return sqlMovimentosDaLoja(tenantId, atual, sql`sum(${sqlQuantidadeComSinal}) as saldo`, sql`coalesce(mva.saldo, 0) as saldo`);
}

/**
 * A ENTRADA DE COMPRA (a nota ou o pedido recebido) para o valor comprado e o CMV: o motivo 'compra'/'recebimento' — e as linhas
 * da correção de uma delas (o estorno e o lançamento novo levam o MOTIVO DA CORREÇÃO, então são reconhecidas pela raiz). Somando
 * a raiz, o estorno (quantidade negativa ao custo dela) e o novo, o valor comprado fica o do lançamento certo.
 */
export const sqlEntradaDeCompra = (alias = 'm') => {
  const a = sql.raw(alias);
  return sql`(${a}.tipo = 'entrada' and (${a}.motivo in ('recebimento', 'compra') or (${a}.corrige_id is not null and exists (
    select 1 from movimento_estoque rc
     where rc.id = ${a}.corrige_id and rc.tenant_id = ${a}.tenant_id and rc.motivo in ('recebimento', 'compra')))))`;
};

/**
 * Saldo, saída no período e compras no período de cada (insumo, loja) — a inteligência do estoque (`mv.saldo`, `mv.saida`,
 * `mv.compras`). A compra sem custo no movimento vale o custo DA LOJA (`sqlCustoDaLoja`), que é de cada linha `u` e não
 * existe dentro da soma única: a soma separa Σ quantidade × custo do movimento (os que têm custo) de Σ quantidade (os sem
 * custo), e a linha multiplica esta pelo custo da loja — Σ q × c = c × Σ q, exato em `numeric`. Custo da loja nulo: a parte
 * sem custo não conta (como o `null` que a soma antiga ignorava).
 */
export function sqlSaldoEGiroDaLoja(tenantId: string, atual: string | null, inicio: string, fim: string) {
  // A compra pela régua da entrada de compra: a correção de uma nota (o estorno e o lançamento novo) conta pela raiz (mig 554).
  const compra = sql`${sqlEntradaDeCompra('m')} and m.data between ${inicio} and ${fim}`;
  return sqlMovimentosDaLoja(
    tenantId,
    atual,
    sql`sum(${sqlQuantidadeComSinal}) as saldo,
        sum(case when m.tipo = 'saida' and m.data between ${inicio} and ${fim} then m.quantidade else 0 end) as saida,
        sum(case when ${compra} and m.custo_unitario is not null then m.quantidade * m.custo_unitario else 0 end) as compras_com_custo,
        sum(case when ${compra} and m.custo_unitario is null then m.quantidade else 0 end) as qtd_compra_sem_custo`,
    sql`coalesce(mva.saldo, 0) as saldo,
        coalesce(mva.saida, 0) as saida,
        coalesce(mva.compras_com_custo, 0) + coalesce(mva.qtd_compra_sem_custo * ${sqlCustoDaLoja}, 0) as compras`,
  );
}
