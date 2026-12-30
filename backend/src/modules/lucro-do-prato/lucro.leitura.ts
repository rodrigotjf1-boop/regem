import { sql, type SQL } from 'drizzle-orm';
import { pedidoVale } from '../../common/faturamento';
import { noFuso, noPeriodoDeDias } from '../../common/fuso-sql';
import { CANAIS_INTEGRADOS_DO_GRUPO, CANAIS_MARKETPLACE_DO_GRUPO } from '../../common/grupo-do-canal';
import { comandasQueContam, type RecorteDasVendas } from '../../common/vendas-que-contam';
import { sqlVendasPorForma } from '../../common/vendas-por-forma';
import { paraCentavos } from '../../util/dinheiro';
import { PAGO_NO_PIX } from '../conciliacao/conciliacao.fontes';
import type { Lugar } from './conta-do-prato';
import type { Recebido } from './custo-do-pagamento';
import { linhas, type Executor } from './lucro.comum';

// AS LEITURAS DAS VENDAS para o lucro de cada prato: quantos saíram em cada lugar, em que forma o cliente pagou no salão e no cardápio
// digital, e quando o preço mudou. Quais vendas contam é a régua dos relatórios (`vendas-que-contam.ts`), e a venda por forma é a conta de
// Relatórios › Vendas e da conciliação. Cada consulta é da empresa inteira, com as lojas no `where`.

/** O período da tela: os últimos 30 dias, com hoje. */
export const DIAS_DO_LUCRO = 30;

const recorte = (tenantId: string, de: string, ate: string): RecorteDasVendas => ({
  tenantId, unidade: null, periodo: (coluna) => noPeriodoDeDias(sql.raw(coluna), de, ate),
});

const emLista = (canais: readonly string[]): string => canais.map((c) => `'${c}'`).join(', ');
/** Os canais com lugar próprio na conta: o resto dos aplicativos fica de fora, porque o Regem não tem o preço de lá. */
const COM_LUGAR = ['ifood', '99food', 'anotaai'];
const SEM_LUGAR = [...CANAIS_MARKETPLACE_DO_GRUPO, ...CANAIS_INTEGRADOS_DO_GRUPO].filter((c) => !COM_LUGAR.includes(c));

/**
 * Em que lugar um pedido do Delivery foi vendido, pelo preço que ele cobrou: o pedido do cardápio digital e o lançado à mão para entrega
 * cobram o do cardápio (`canalDoPedidoDoDelivery`), e o Anota AI é o cardápio digital da loja em outro endereço; a retirada à mão e o totem
 * cobram o do balcão. `outro`: um aplicativo que não está na conta.
 */
export function sqlLugarDoPedido(apelido: string): SQL {
  const canal = `lower(coalesce(${apelido}.canal, ''))`;
  return sql.raw(`case when ${canal} in ('ifood', '99food') then ${canal}
    when ${canal} in ('cardapio', 'anotaai') or (${canal} = 'manual' and ${apelido}.tipo = 'entrega') then 'cardapio'
    when ${canal} in (${emLista(SEM_LUGAR)}) then 'outro' else 'balcao' end`);
}

export type VendaDoPrato = { lojaId: string | null; lugar: Lugar | 'outro'; prato: string; quantidade: number };

/** Quantos de cada prato saíram em cada lugar e loja. O combo é uma linha só, com o id dele: o que vai dentro não conta de novo. */
export async function lerVendas(ex: Executor, tenantId: string, de: string, ate: string): Promise<VendaDoPrato[]> {
  const r = await ex.execute(sql`
    with periodo as materialized (select x.comanda_id as id, x.do_canal from (${comandasQueContam(recorte(tenantId, de, ate))}) x),
    pedidos as (
      select distinct on (pe.comanda_id) pe.comanda_id, ${sqlLugarDoPedido('pe')} as lugar
        from periodo p join pedido_externo pe on pe.comanda_id = p.id and pe.tenant_id = ${tenantId}::uuid
       where p.do_canal and ${pedidoVale('pe')}
       order by pe.comanda_id, pe.criado_em, pe.id)
    select c.unidade_id::text as loja, coalesce(pd.lugar, 'balcao') as lugar, ci.produto_id::text as produto, ci.variacao_id::text as variacao,
           sum(ci.quantidade)::float8 as quantidade
      from periodo p
      join comanda c on c.id = p.id and c.tenant_id = ${tenantId}::uuid
      join comanda_item ci on ci.comanda_id = p.id and ci.tenant_id = ${tenantId}::uuid
      left join pedidos pd on pd.comanda_id = p.id
     where ci.produto_id is not null
     group by 1, 2, 3, 4`);
  return linhas(r)
    .map((v) => ({ lojaId: v.loja ?? null, lugar: v.lugar, prato: v.variacao ? `${v.produto}:${v.variacao}` : v.produto, quantidade: Number(v.quantidade) }))
    .filter((v) => v.quantidade > 0);
}

/** O que entrou em cada forma de pagamento, no salão e no cardápio digital de cada loja. */
export type RecebidoNoLugar = Recebido & { lojaId: string | null; lugar: 'balcao' | 'cardapio' };

export async function lerRecebidos(ex: Executor, tenantId: string, de: string, ate: string): Promise<RecebidoNoLugar[]> {
  const venda = sql`from comanda c where c.tenant_id = ${tenantId}::uuid and c.id in (select x.comanda_id from (${comandasQueContam(recorte(tenantId, de, ate))}) x)`;
  const pedido = (onde: SQL) => sql`exists (select 1 from pedido_externo pe where pe.tenant_id = c.tenant_id and pe.comanda_id = c.id and ${onde})`;
  const lugar = sqlLugarDoPedido('pe');
  const [balcao, cardapio, pix] = [
    await ex.execute(sqlVendasPorForma(sql`${venda} and not ${pedido(sql`${lugar} <> 'balcao'`)}`, true)),
    await ex.execute(sqlVendasPorForma(sql`${venda} and ${pedido(sql`${lugar} = 'cardapio'`)} and not ${pedido(PAGO_NO_PIX)}`, true)),
    await ex.execute(sql`
      select pe.unidade_id::text as loja, sum(pe.total) as total from pedido_externo pe
       where pe.tenant_id = ${tenantId}::uuid and pe.deleted_at is null and ${pedidoVale('pe')} and ${PAGO_NO_PIX} and ${lugar} = 'cardapio'
         and ${noPeriodoDeDias(sql.raw('pe.criado_em'), de, ate)}
       group by 1`),
  ];
  const formas = (r: unknown, onde: 'balcao' | 'cardapio'): RecebidoNoLugar[] =>
    linhas(r).map((v) => ({ lojaId: v.loja ?? null, lugar: onde, forma: String(v.forma ?? ''), centavos: paraCentavos(v.total) }));
  return [
    ...formas(balcao, 'balcao'),
    ...formas(cardapio, 'cardapio'),
    ...linhas(pix).map((v) => ({ lojaId: v.loja ?? null, lugar: 'cardapio' as const, forma: 'Pix', centavos: paraCentavos(v.total), noPixDoCardapio: true })),
  ];
}

/**
 * Quando o preço de cada prato mudou pela última vez, e quando subiu. Sai da trilha da auditoria, que guarda cada mudança de preço com o
 * antes e o depois desde `COMECO_DA_TRILHA`: antes disso não se sabe, e quem lê conta a partir dali.
 */
export type Troca = { mudou: string; subiu: string | null };
export const COMECO_DA_TRILHA = '2026-11-11';
const NUMERO = '^[0-9]+([.][0-9]+)?$';

export async function lerTrocasDePreco(ex: Executor, tenantId: string): Promise<Map<string, Troca>> {
  const valor = (campo: 'de' | 'para') => sql`case when a.detalhe->>${campo}::text ~ ${NUMERO} then (a.detalhe->>${campo}::text)::numeric end`;
  const r = await ex.execute(sql`
    select t.prato, max(t.dia) as mudou, max(t.dia) filter (where t.para > t.de) as subiu
      from (select a.entidade_id::text || coalesce(':' || nullif(a.detalhe->>'variacaoId', ''), '') as prato,
                   ${noFuso('a.created_at')}::date::text as dia, ${valor('de')} as de, ${valor('para')} as para
              from audit_log a
             where a.tenant_id = ${tenantId}::uuid and a.tipo = 'cadastro' and a.acao = 'mudou_preco_do_canal' and a.entidade_id is not null) t
     group by t.prato`);
  return new Map(linhas(r).map((t) => [t.prato, { mudou: t.mudou, subiu: t.subiu ?? null }]));
}
