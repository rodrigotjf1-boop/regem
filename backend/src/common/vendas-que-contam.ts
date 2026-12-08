import { sql, type SQL } from 'drizzle-orm';
import { sqlUnidade } from './filtro-unidade';
import {
  comandaEhDeCanal,
  faturamentoComanda,
  faturamentoPedido,
  gorjetaComanda,
  gorjetaPedido,
  pedidoVale,
} from './faturamento';

/**
 * AS VENDAS QUE CONTAM — a base única de toda soma e de todo agrupamento de venda. `common/faturamento.ts` dá as fórmulas
 * (quanto vale cada venda); aqui fica QUAIS vendas entram e QUANDO:
 *   • a venda da LOJA: a comanda fechada que não veio de pedido de canal nenhum, pela hora em que FECHOU;
 *   • a venda do CANAL: o pedido que vale (`pedidoVale`: aceito, não cancelado nem devolvido), pela hora em que CHEGOU — com a
 *     comanda dele, quando já tem (é por ela que os itens se detalham), ou ainda sem comanda (o pedido aceito também é venda).
 * A comanda de um pedido que o canal cancelou continua "fechada", mas não é venda em lugar nenhum: nem da loja
 * (`comandaEhDeCanal`) nem do canal (`pedidoVale`).
 *
 * É a conta do Painel, da Visão C&O, de Relatórios › Vendas e do Mister. Antes desta base cada relatório escolhia as suas
 * comandas (auditoria de Relatórios, rodada 1): a aba Delivery contava só a comanda, pela hora em que fechou — perdia o pedido
 * ainda sem comanda e a entrega e o serviço da loja (REL-R1-01); a Curva ABC, o ranking e os atendentes somavam a comanda do
 * pedido cancelado pelo canal (REL-R1-03); o "Vendas hoje" do Painel contava toda comanda fechada, e o ticket dividia por outra
 * base (REL-R1-07).
 */

/** O recorte: a empresa, a loja (a do `@UnidadeAtual()`; null = todas) e o período sobre uma coluna de instante. */
export type RecorteDasVendas = {
  tenantId: string;
  unidade: string | null;
  /**
   * O período sobre a coluna (`c.fechada_em`, `pe.criado_em`) — `noPeriodoAte` (fim exclusivo, REL-R1-06) nos relatórios, `noPeriodoDeDias` no Painel. O
   * filtro fica SOBRE a própria coluna (V48), para descer os índices de período (mig 559).
   */
  periodo: (coluna: string) => SQL;
};

/** Qual parte: as vendas da loja (balcão e mesas), as do canal, ou as duas. */
export type ParteDasVendas = 'loja' | 'canal' | 'todas';

/** A comanda da loja que é venda (apelido `c`): fechada no período e sem pedido de canal nenhum. */
export function comandaDaLojaConta(r: RecorteDasVendas): SQL {
  return sql`c.tenant_id = ${r.tenantId} ${sqlUnidade('c.unidade_id', r.unidade)} and c.status = 'fechada'
     and ${r.periodo('c.fechada_em')} and not ${comandaEhDeCanal('c')}`;
}

/** O pedido de canal que é venda (apelido `pe`): vale (`pedidoVale`) e chegou no período. */
export function pedidoDoCanalConta(r: RecorteDasVendas): SQL {
  return sql`pe.tenant_id = ${r.tenantId} ${sqlUnidade('pe.unidade_id', r.unidade)} and ${pedidoVale('pe')}
     and ${r.periodo('pe.criado_em')}`;
}

/**
 * Uma linha por VENDA que conta, com o valor da definição única. Colunas: `origem` ('loja' | 'canal'), `comanda_id` (a da
 * venda da loja, ou a do pedido — nula enquanto ele não virou comanda), `pedido_id`, `canal` ('mesa' | 'balcão' |
 * 'delivery/app'), `plataforma` e `bairro` (do pedido), `quando` (o instante que põe a venda no período), `fat` e `gorj` (em
 * reais, sem a gorjeta no `fat`). Para usar como subconsulta: `from (${vendasQueContam(r)}) v`.
 */
export function vendasQueContam(r: RecorteDasVendas, parte: ParteDasVendas = 'todas'): SQL {
  const daLoja = sql`select 'loja'::text as origem, c.id as comanda_id, null::uuid as pedido_id,
           (case when c.mesa_id is not null then 'mesa' else 'balcão' end)::text as canal,
           null::text as plataforma, null::text as bairro, c.fechada_em as quando,
           ${faturamentoComanda('c')} as fat, ${gorjetaComanda('c')} as gorj
      from comanda c
     where ${comandaDaLojaConta(r)}`;
  const doCanal = sql`select 'canal'::text as origem, pe.comanda_id as comanda_id, pe.id as pedido_id,
           'delivery/app'::text as canal, pe.canal as plataforma, pe.endereco_bairro as bairro, pe.criado_em as quando,
           ${faturamentoPedido('pe')} as fat, ${gorjetaPedido('pe')} as gorj
      from pedido_externo pe
     where ${pedidoDoCanalConta(r)}`;
  if (parte === 'loja') return daLoja;
  if (parte === 'canal') return doCanal;
  return sql`${daLoja} union all ${doCanal}`;
}

/**
 * As COMANDAS das vendas que contam — para detalhar os itens (Curva ABC, ranking, mais vendidos). `do_canal` diz se a comanda
 * é de pedido de canal. A comanda de dois pedidos que valem sai uma vez; o pedido ainda sem comanda não tem item a detalhar.
 * Sem o valor de cada venda: não abre o JSON de descontos nem o das taxas de pedido nenhum. Uso: `from (${comandasQueContam(r)}) x`.
 */
export function comandasQueContam(r: RecorteDasVendas, parte: ParteDasVendas = 'todas'): SQL {
  const daLoja = sql`select c.id as comanda_id, false as do_canal from comanda c where ${comandaDaLojaConta(r)}`;
  const doCanal = sql`select distinct pe.comanda_id as comanda_id, true as do_canal
      from pedido_externo pe
     where ${pedidoDoCanalConta(r)} and pe.comanda_id is not null`;
  if (parte === 'loja') return daLoja;
  if (parte === 'canal') return doCanal;
  // `union all`: a comanda da loja não tem pedido (`comandaEhDeCanal`) e a do canal tem — as duas partes nunca se repetem.
  return sql`${daLoja} union all ${doCanal}`;
}
