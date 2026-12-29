import { sql, SQL } from 'drizzle-orm';

/**
 * FATURAMENTO — definição única do Regem.
 *
 * Decidida pelo dono: *"faturamento por definição é o total de venda de produtos ou
 * serviços; as taxas que são serviços devem integrar o faturamento"* — e, na sequência,
 * *"gorjeta não entra no faturamento"*.
 *
 *   ENTRA .... produto vendido
 *              taxa de entrega QUANDO é da loja (a loja configurou e é dona do valor)
 *              taxas de serviço cobradas no pedido (serviço prestado)
 *   NÃO ENTRA  gorjeta / taxa de serviço do garçom — é repasse ao funcionário,
 *              não receita da empresa (Lei 13.419/2017). O dinheiro passa pelo caixa,
 *              mas não é faturamento.
 *              taxa da plataforma — é receita dela (a taxa de serviço do iFood, pelo `dono`
 *              de cada taxa extra; ver `taxasServicoPedido`).
 *   REDUZ .... só o desconto bancado pela LOJA. O bancado pelo MARKETPLACE não reduz:
 *              o cliente pagou menos, mas a loja recebe cheio no repasse semanal.
 *
 * Este arquivo é a ÚNICA fonte dessas fórmulas. Relatórios, dashboard e Visão C&O
 * importam daqui — foi a divergência entre cópias da mesma conta que fez o mesmo dia
 * aparecer com três faturamentos diferentes.
 */

// Alias de tabela é constante do nosso código (nunca entrada de usuário), mas validar
// mantém `sql.raw` honesto: qualquer coisa fora de [a-z_] vira erro no boot, não SQL.
function alias(a: string): SQL {
  if (!/^[a-z_][a-z0-9_]*$/.test(a)) throw new Error(`alias SQL inválido: ${a}`);
  return sql.raw(a);
}

// Tipos de taxa que são GORJETA. Cobre os códigos crus dos canais: 'TIP' (iFood),
// 'total_tip_money' (99food), 'waiter_tip' (Anota Aí) e os em pt-BR.
// Ancorado em `_`/início/fim para não pegar 'meal_top_up_price' e afins por acidente.
const RE_GORJETA = String.raw`(^|_)tips?(_|$)|gorjeta`;

// `jsonb_array_elements` LANÇA ERRO se o valor não for array — e uma única linha
// malformada (payload de canal que mudou de forma, gravação manual) derrubaria o
// relatório de dinheiro inteiro com 500. Aqui a linha estranha vira lista vazia:
// o pedido perde o detalhe, mas o relatório continua de pé para todos os outros.
function comoArray(expr: SQL): SQL {
  return sql`(case when jsonb_typeof(${expr}) = 'array' then ${expr} else '[]'::jsonb end)`;
}

/**
 * A MESMA gorjeta de `gorjetaPedido`, em reais, a partir do `taxas_extras_detalhe` já lido (PROMO-R1-09: a base do cashback —
 * a previsão, o crédito e o recálculo do pedido alterado — exclui a gorjeta como o faturamento exclui). O mesmo padrão
 * (`~*` = sem diferença de maiúscula) e a mesma tolerância: o detalhe que não é lista vale zero. Soma em centavos.
 */
export function gorjetaDoDetalhe(taxasExtrasDetalhe: unknown): number {
  if (!Array.isArray(taxasExtrasDetalhe)) return 0;
  const re = new RegExp(RE_GORJETA, 'i');
  let cent = 0;
  for (const x of taxasExtrasDetalhe as Array<{ tipo?: unknown; valor?: unknown } | null>) {
    if (!x || !re.test(String(x.tipo ?? ''))) continue;
    const v = Number(x.valor);
    if (Number.isFinite(v)) cent += Math.round(v * 100);
  }
  return cent / 100;
}

/** Soma das taxas extras do pedido que são gorjeta (repasse ao funcionário). */
export function gorjetaPedido(a = 'pe'): SQL {
  const t = alias(a);
  return sql`coalesce((select sum((x->>'valor')::numeric)
                         from jsonb_array_elements(${comoArray(sql`${t}.taxas_extras_detalhe`)}) x
                        where x->>'tipo' ~* ${RE_GORJETA}), 0)`;
}

/**
 * A taxa extra `x` do pedido é da PLATAFORMA — receita dela, cobrada do cliente (pedido do dono, 29/11/2026: a "Taxa de serviço"
 * do iFood, `RESTAURANT_SERVICE_FEE_…`, com `liabilities` IFOOD 100%, entrava no faturamento da loja). Vale o `dono` que o
 * adaptador gravou; sem ele (pedido anterior), a taxa adicional do iFood é do iFood — a doc diz que não vai na nota da loja, e
 * em 29/11 as 2.231 taxas do iFood na nuvem eram todas IFOOD 100%. Nos outros canais, sem `dono` segue como era (da loja).
 */
function taxaDaPlataforma(t: SQL): SQL {
  // Nunca NULL: sem `dono` e fora do iFood a taxa é da loja (o `not (NULL)` do filtro tiraria a taxa do faturamento).
  return sql`coalesce(x->>'dono', case when ${t}.canal = 'ifood' then 'plataforma' else 'loja' end) = 'plataforma'`;
}

/** Soma das taxas extras que NÃO são gorjeta e são da LOJA — serviço cobrado no pedido. */
export function taxasServicoPedido(a = 'pe'): SQL {
  const t = alias(a);
  return sql`coalesce((select sum((x->>'valor')::numeric)
                         from jsonb_array_elements(${comoArray(sql`${t}.taxas_extras_detalhe`)}) x
                        where x->>'tipo' !~* ${RE_GORJETA} and not (${taxaDaPlataforma(t)})), 0)`;
}

/** Soma das taxas extras da PLATAFORMA (não são gorjeta) — receita do marketplace, só para relatório (nunca faturamento). */
export function taxasPlataformaPedido(a = 'pe'): SQL {
  const t = alias(a);
  return sql`coalesce((select sum((x->>'valor')::numeric)
                         from jsonb_array_elements(${comoArray(sql`${t}.taxas_extras_detalhe`)}) x
                        where x->>'tipo' !~* ${RE_GORJETA} and ${taxaDaPlataforma(t)}), 0)`;
}

/** A taxa extra (linha `x` do detalhe) é da plataforma? Para a conferência das taxas por tipo. */
export function taxaExtraEhDaPlataforma(a = 'pe'): SQL {
  return taxaDaPlataforma(alias(a));
}

/**
 * Desconto bancado pela LOJA que incide sobre PRODUTO.
 *
 * Exclui o desconto com alvo DELIVERY_FEE de propósito: ele não é do produto, é da
 * taxa de entrega, e sai de lá (`taxaEntregaLoja`). Pedido sem detalhe (anterior à
 * mig 241) cai no `desconto_loja` agregado.
 */
export function descontoLojaProduto(a = 'pe'): SQL {
  const t = alias(a);
  return sql`case when ${t}.descontos is null then coalesce(${t}.desconto_loja, 0)
                  else coalesce((select sum((d->>'valor')::numeric)
                                   from jsonb_array_elements(${comoArray(sql`${t}.descontos`)}) d
                                  where coalesce(d->>'quemBanca','indefinido') <> 'marketplace'
                                    and coalesce(d->>'alvo','') <> 'DELIVERY_FEE'), 0)
             end`;
}

/** Desconto da loja que caiu no frete, para o relatório mostrar à parte: na conta, ele já saiu da taxa (`taxaEntregaLoja`). */
export function descontoLojaFrete(a = 'pe'): SQL {
  const t = alias(a);
  return sql`coalesce((select sum((d->>'valor')::numeric)
                         from jsonb_array_elements(${comoArray(sql`${t}.descontos`)}) d
                        where coalesce(d->>'quemBanca','indefinido') <> 'marketplace'
                          and coalesce(d->>'alvo','') = 'DELIVERY_FEE'), 0)`;
}

/** Venda de produto a preço cheio. Cai no `total` antigo enquanto o pedido não tem detalhe. */
export function brutoPedido(a = 'pe'): SQL {
  const t = alias(a);
  return sql`coalesce(${t}.valor_bruto, ${t}.total, 0)`;
}

// O desconto da loja no frete ainda está DENTRO da taxa gravada? Cada canal grava a taxa de um jeito:
//   • Anota AI e iFood gravam a taxa CHEIA, e o cupom de frete grátis vem à parte, na lista de descontos;
//   • a 99 grava a taxa já LÍQUIDA (`price.delivery_price`, a taxa depois da promoção), e o nosso cardápio grava zero.
// Tirar da líquida contava o mesmo desconto duas vezes (a diferença de R$ 1.090,50 na conferência do 99food); não tirar da
// cheia contava como receita a entrega que ninguém pagou (280 pedidos em 60 dias, achado em 29/12/2026 — ERR-2087). Conferido
// contra o total de cada pedido, de julho a dezembro de 2026: nos dois primeiros a taxa gravada nunca é menor que o desconto;
// na 99 e no cardápio, sempre é.
const CANAL_DA_TAXA_LIQUIDA = '99food';

/** Taxa de entrega que é RECEITA da loja (a loja é dona do valor), sem o que ela mesma descontou do frete. */
export function taxaEntregaLoja(a = 'pe'): SQL {
  const t = alias(a);
  return sql`case when ${t}.taxa_entrega_dono is distinct from 'loja' then 0
                  when lower(${t}.canal) = ${sql.raw(`'${CANAL_DA_TAXA_LIQUIDA}'`)} then coalesce(${t}.taxa_entrega, 0)
                  else coalesce(${t}.taxa_entrega, 0)
                       - (select case when f.valor <= coalesce(${t}.taxa_entrega, 0) then f.valor else 0 end
                            from (select ${descontoLojaFrete(a)} as valor) f) end`;
}

/** A MESMA `taxaEntregaLoja`, em reais, a partir do pedido já lido — é a taxa que a nota fiscal declara. */
export function taxaEntregaDaLojaDoPedido(p: { canal?: unknown; taxaEntrega?: unknown; dono?: unknown; descontos?: unknown }): number {
  const taxa = Math.round((Number(p.taxaEntrega) || 0) * 100);
  if (String(p.dono ?? '') !== 'loja' || taxa <= 0) return 0;
  if (String(p.canal ?? '').toLowerCase() === CANAL_DA_TAXA_LIQUIDA) return taxa / 100;
  const doFrete = (Array.isArray(p.descontos) ? p.descontos : [])
    .filter((d: any) => d?.alvo === 'DELIVERY_FEE' && String(d?.quemBanca ?? 'indefinido') !== 'marketplace')
    .reduce((s: number, d: any) => s + Math.round((Number(d?.valor) || 0) * 100), 0);
  return (doFrete <= taxa ? taxa - doFrete : taxa) / 100;
}

/** Taxa de entrega que é do TERCEIRO (logística do marketplace) — nunca receita da loja. */
export function taxaEntregaTerceiro(a = 'pe'): SQL {
  const t = alias(a);
  return sql`case when ${t}.taxa_entrega_dono is distinct from 'loja'
                  then coalesce(${t}.taxa_entrega, 0) else 0 end`;
}

/** FATURAMENTO de um pedido de canal (delivery / marketplace / cardápio). */
export function faturamentoPedido(a = 'pe'): SQL {
  return sql`(${brutoPedido(a)} - ${descontoLojaProduto(a)} + ${taxaEntregaLoja(a)} + ${taxasServicoPedido(a)})`;
}

/**
 * O pedido já tem a decomposição da mig 241? Serve para o relatório dizer QUANTO do
 * número veio decomposto e quanto ainda é o `total` cru — em vez de misturar as duas
 * bases em silêncio.
 */
export function pedidoDetalhado(a = 'pe'): SQL {
  const t = alias(a);
  return sql`(${t}.valor_bruto is not null)`;
}

/**
 * Pedidos que contam como venda: exclui o que ainda não foi aceito, o cancelado e o DEVOLVIDO — o pedido concluído cuja venda
 * foi cancelada no PDV (devolução depois da entrega, D-03 da revisão de 24/11/2026). O pedido devolvido segue "concluído"
 * (a sincronização dá precedência ao concluído sobre o cancelado), então quem diz que ele não conta é a venda cancelada.
 */
export function pedidoVale(a = 'pe'): SQL {
  const t = alias(a);
  return sql`(${t}.status not in ('novo','cancelado')
    and not exists (select 1 from comanda cdv where cdv.id = ${t}.comanda_id and cdv.status = 'cancelada'))`;
}

// ===================== COMANDA (balcão / salão / PDV) =====================
//
// ATENÇÃO: `comanda.total` é gravado como `subtotal * (1 + taxa_servico_pct/100)` —
// ou seja, JÁ INCLUI a taxa de serviço do garçom. Todo relatório que somava
// `comanda.total` como faturamento estava contando a gorjeta como receita da empresa.
// O caixa continua recebendo o valor cheio (o dinheiro entra mesmo na gaveta); o que
// muda é só o que se chama de faturamento.

/** Divisor da taxa de serviço, à prova de pct absurdo (nunca divide por zero). */
function divisorServico(a: string): SQL {
  const t = alias(a);
  return sql`coalesce(nullif(1 + coalesce(${t}.taxa_servico_pct, 0) / 100.0, 0), 1)`;
}

/** FATURAMENTO de uma comanda: o total SEM a taxa de serviço. */
export function faturamentoComanda(a = 'c'): SQL {
  const t = alias(a);
  return sql`round(coalesce(${t}.total, 0) / ${divisorServico(a)}, 2)`;
}

/** Gorjeta (taxa de serviço) embutida no total da comanda — repasse, não receita. */
export function gorjetaComanda(a = 'c'): SQL {
  const t = alias(a);
  return sql`round(coalesce(${t}.total, 0) - coalesce(${t}.total, 0) / ${divisorServico(a)}, 2)`;
}

/**
 * A comanda veio de um pedido de canal — QUALQUER pedido, em qualquer status? Então ela NÃO é
 * venda de balcão: o dinheiro dela é contado (ou não) pelo pedido, nunca pela comanda. Evita
 * contar o mesmo dinheiro nos dois lados.
 *
 * Antes olhava só o pedido que VALE (`pedidoVale`). Mas o cancelamento que vem do canal
 * (iFood, 99Food, Anota Aí, Cardápio Web — `refletirStatusExterno`) e o do cliente na
 * encomenda (`cancelarSistema`) mudam o pedido para `cancelado` SEM estornar a comanda, que
 * continua `fechada`: sem o vínculo "que vale", ela caía no balcão, e o pedido que o
 * marketplace cancelou virava faturamento presencial no Painel, na Visão C&O e no detalhe de
 * balcão (A18 da trilha C). O estorno de caixa/estoque desse caminho é outra decisão.
 *
 * A busca leva a EMPRESA da comanda (o apelido precisa ter `id` e `tenant_id`): no servidor da loja e no CI o índice é
 * `(tenant_id, comanda_id)` (mig 521) e, só com a comanda, a coluna inicial ficava de fora — o Postgres 16 e o 17 liam a
 * tabela de pedidos inteira ou o índice inteiro por comanda (só o 18 salta). Na nuvem o índice é `(comanda_id)` (mig 297)
 * e segue servindo. O pedido é sempre da empresa da comanda dele: a resposta não muda (lateral da auditoria de
 * Desempenho, rodada 2).
 */
export function comandaEhDeCanal(a = 'c'): SQL {
  const t = alias(a);
  return sql`exists (select 1 from pedido_externo pex where pex.tenant_id = ${t}.tenant_id and pex.comanda_id = ${t}.id)`;
}

/**
 * A comanda é de um pedido de canal que CONTA como venda (`pedidoVale`)? É o recorte
 * "delivery" dos relatórios lidos pela comanda: o pedido cancelado fica fora dele — e, pela
 * `comandaEhDeCanal`, fora do balcão também. A busca leva a empresa pelo mesmo motivo da `comandaEhDeCanal`.
 */
export function comandaDePedidoVale(a = 'c'): SQL {
  const t = alias(a);
  return sql`exists (select 1 from pedido_externo pex
                      where pex.tenant_id = ${t}.tenant_id and pex.comanda_id = ${t}.id and ${pedidoVale('pex')})`;
}
