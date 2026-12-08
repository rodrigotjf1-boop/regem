import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { normalizarFormaPagamento } from '../../common/formas-pagamento-normaliza';
import { ProdutoService } from '../produto/produto.service';
import { sqlUnidade } from '../../common/filtro-unidade';
import { hojeISO, somarDias } from '../../common/data';
import { noFuso, noPeriodoAte } from '../../common/fuso-sql';
import { periodoDaTela } from '../../common/periodo';
import { apurarPorFormaDoCaixa, lerMovimentoDaSessao, rotuloDaFormaDoCaixa } from '../../common/apuracao-do-caixa';
import { paraCentavos } from '../../util/dinheiro';
import {
  brutoPedido,
  descontoLojaFrete,
  descontoLojaProduto,
  faturamentoComanda,
  faturamentoPedido,
  gorjetaComanda,
  gorjetaPedido,
  pedidoDetalhado,
  pedidoVale,
  taxaEntregaLoja,
  taxaEntregaTerceiro,
  taxaExtraEhDaPlataforma,
  taxasServicoPedido,
} from '../../common/faturamento';
import { comandasQueContam, vendasQueContam, type RecorteDasVendas } from '../../common/vendas-que-contam';

// Re-agrupa linhas {forma,qtd,total} pelo rótulo UNIFICADO (dinheiro/pix/crédito/…)
// — os canais gravavam N nomes p/ o mesmo método. '—' (sem forma) fica separado.
function agruparPorForma(rows: any[]): { forma: string; qtd: number; total: number }[] {
  const m = new Map<string, { qtd: number; total: number }>();
  for (const r of rows) {
    const label = !r.forma || r.forma === '—' ? '—' : normalizarFormaPagamento(r.forma).label;
    const g = m.get(label) ?? { qtd: 0, total: 0 };
    g.qtd += Number(r.qtd) || 0;
    g.total += Number(r.total) || 0;
    m.set(label, g);
  }
  return [...m.entries()]
    .map(([forma, v]) => ({ forma, qtd: v.qtd, total: v.total }))
    .sort((a, b) => b.total - a.total);
}

/* eslint-disable @typescript-eslint/no-explicit-any */
// Relatórios de venda — camada de LEITURA sobre comanda/comanda_item (vendas
// fechadas). Canal é derivado (mesa / delivery-app / balcão) sem coluna nova.
//
// LOJA (ERR-187, decisão do dono em 08/10/2026): todo relatório é da LOJA EM USO. `atual` vem do
// `@UnidadeAtual()` da rota — quem é de uma loja recebe sempre a dele; o presidente recebe a loja
// escolhida ou, se pedir o total, `null` = a soma de todas. Empresa de uma loja só: `null` também.
// DIA E HORA (ERR-120): os da operação, com o fuso escrito na consulta — ver `common/fuso-sql.ts`.
@Injectable()
export class RelatoriosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly produtoSvc: ProdutoService,
  ) {}

  /**
   * As pontas do período da tela (`common/periodo.ts` `periodoDaTela`, REL-R1-06): `ini` inclusivo e `fim` EXCLUSIVO, no relógio
   * da operação — a data pura vai até a meia-noite do dia seguinte; a faixa de horário, até o início do minuto seguinte ao da hora
   * final (o `:59` que a tela manda no fim não muda nada). Toda consulta deste arquivo corta com `noPeriodoAte(col, ini, fim)`.
   * Sem início, os últimos 30 dias; sem fim, até o fim de hoje. Antes o fim era o carimbo cru com `between`: o `23:59:59` da tela
   * deixava de fora a venda das 23:59:59,5 (G-02 tinha resolvido só a data pura, com o último microssegundo).
   */
  private periodo(inicio?: string, fim?: string) {
    const hoje = hojeISO();
    const p = periodoDaTela(inicio, fim);
    const ini = p.inicio ?? `${somarDias(hoje, -29)} 00:00:00`;
    const f = p.fimExclusivo ?? `${somarDias(hoje, 1)} 00:00:00`;
    return { ini, fim: f };
  }
  private async rows(q: any): Promise<any[]> {
    const r: any = await this.db.execute(q);
    return r.rows ?? r;
  }

  /** O recorte das vendas que contam (`common/vendas-que-contam.ts`): a empresa, a loja em uso e o período da tela. */
  private recorte(tenantId: string, atual: string | null, ini: string, f: string): RecorteDasVendas {
    return { tenantId, unidade: atual, periodo: (coluna) => noPeriodoAte(coluna, ini, f) };
  }

  // Oculta valores em R$ para quem não pode ver financeiro (gerente vê só volume).
  private oc(v: any, verFin: boolean): number | null {
    return verFin ? Number(v) : null;
  }

  // Resumo + quebras (forma, canal, dia, hora).
  async vendas(tenantId: string, inicio?: string, fim?: string, verFin = false, atual: string | null = null) {
    const { ini, fim: f } = this.periodo(inicio, fim);
    const m = (v: any) => this.oc(v, verFin);
    const base = sql`from comanda c
      where c.tenant_id = ${tenantId} ${sqlUnidade('c.unidade_id', atual)}
        and c.status = 'fechada'
        and ${noPeriodoAte('c.fechada_em', ini, f)}`;

    // FATURAMENTO = total da comanda SEM a taxa de serviço. `comanda.total` é gravado
    // como subtotal × (1 + taxa_servico_pct/100), então somá-lo cru contava a gorjeta
    // do garçom como receita da empresa. O caixa segue recebendo o valor cheio — o que
    // muda é só o que se chama de faturamento. Ver `common/faturamento.ts`.
    const fat = faturamentoComanda('c');
    const gorj = gorjetaComanda('c');
    const [resumo] = await this.rows(sql`
      select count(*)::int as vendas,
             coalesce(sum(${fat}),0) as faturado,
             coalesce(sum(${gorj}),0) as gorjeta,
             coalesce(avg(${fat}),0) as ticket_medio
      ${base}`);
    const [{ canceladas }] = await this.rows(sql`
      select count(*)::int as canceladas from comanda c
      where c.tenant_id = ${tenantId} ${sqlUnidade('c.unidade_id', atual)} and c.status='cancelada'
        and ${noPeriodoAte('c.cancelada_em', ini, f)}`);

    // Por forma (G-05 da revisão de 24/11/2026): a venda dividida aparece em CADA forma que pagou, com o faturamento
    // rateado pelo valor de cada parte (`comanda_pagamento`) — antes caía inteira em "Múltiplo". A venda de forma única
    // segue na forma da comanda. A quantidade de cada forma conta as vendas que usaram essa forma.
    const porForma = await this.rows(sql`
      with v as (
        select c.id, c.forma, ${fat} as fat,
               (select coalesce(sum(p.valor), 0) from comanda_pagamento p where p.comanda_id = c.id) as partes
        ${base}
      ), f as (
        select coalesce(v.forma, '—') as forma, v.id, v.fat as total from v where v.partes = 0
        union all
        -- Cada parte em CENTAVOS, e o centavo que sobra do arredondamento fica com a maior parte (PDV-G-01): sem isso, três
        -- formas de R$ 3,34 + R$ 3,34 + R$ 3,33 somavam R$ 10,01 numa venda de R$ 10,00.
        select forma, id, arred + case when ordem = 1 then fat - sum(arred) over (partition by id) else 0 end
          from (
            select coalesce(p.forma, '—') as forma, v.id, v.fat, round(v.fat * p.valor / v.partes, 2) as arred,
                   row_number() over (partition by v.id order by p.valor desc, p.id) as ordem
              from v join comanda_pagamento p on p.comanda_id = v.id where v.partes > 0
          ) partes
      )
      select forma, count(distinct id)::int as qtd, coalesce(sum(total), 0) as total from f group by 1 order by 3 desc`);
    const porCanal = await this.rows(sql`
      select case when c.mesa_id is not null then 'mesa'
                  when c.forma='online' then 'delivery/app'
                  else 'balcão' end as canal,
             count(*)::int as qtd, coalesce(sum(${fat}),0) as total
      ${base} group by 1 order by 3 desc`);
    const porDia = await this.rows(sql`
      select ${noFuso('c.fechada_em')}::date as dia, count(*)::int as qtd, coalesce(sum(${fat}),0) as total
      ${base} group by 1 order by 1`);
    const porHora = await this.rows(sql`
      select extract(hour from ${noFuso('c.fechada_em')})::int as hora, count(*)::int as qtd, coalesce(sum(${fat}),0) as total
      ${base} group by 1 order by 1`);

    return {
      periodo: { inicio: ini, fim: f },
      verFinanceiro: verFin,
      resumo: {
        vendas: Number(resumo.vendas),
        faturado: m(resumo.faturado),
        // Gorjeta (taxa de serviço): entra no caixa, NÃO no faturamento — é repasse ao
        // funcionário. Exposta para a soma "faturamento + gorjeta" bater com a gaveta.
        gorjeta: m(Number(resumo.gorjeta ?? 0).toFixed(2)),
        recebido: m((Number(resumo.faturado) + Number(resumo.gorjeta ?? 0)).toFixed(2)),
        ticketMedio: m(Number(resumo.ticket_medio).toFixed(2)),
        canceladas: Number(canceladas),
      },
      porForma: agruparPorForma(porForma).map((r) => ({ forma: r.forma, qtd: r.qtd, total: m(r.total) })),
      porCanal: porCanal.map((r) => ({ canal: r.canal, qtd: Number(r.qtd), total: m(r.total) })),
      porDia: porDia.map((r) => ({ dia: r.dia, qtd: Number(r.qtd), total: m(r.total) })),
      porHora: porHora.map((r) => ({ hora: Number(r.hora), qtd: Number(r.qtd), total: m(r.total) })),
    };
  }

  /**
   * As vendas pela conta OFICIAL, a mesma do Painel e da Visão C&O (`common/faturamento.ts`): as comandas da loja, sem as que
   * vieram de um canal, pela hora em que fecharam, mais os pedidos dos canais que valem, pela hora em que chegaram. A `vendas`
   * acima soma só as comandas: fica sem a taxa de entrega da loja e conta a comanda do pedido que o canal cancelou (no Mister,
   * R$ 38.677 contra R$ 40.528 do Painel nos 7 dias até 21/11). A forma de pagamento continua vindo da comanda.
   */
  async vendasOficiais(tenantId: string, inicio?: string, fim?: string, verFin = false, atual: string | null = null) {
    const r = await this.vendas(tenantId, inicio, fim, verFin, atual);
    // As pontas JÁ prontas (fim exclusivo): passá-las de novo por `periodo()` somaria mais um minuto ao fim.
    const { inicio: ini, fim: f } = r.periodo;
    const linhas = await this.linhasOficiaisNoRecorte(tenantId, ini, f, atual);
    // Em centavos: somar reais em ponto flutuante deixaria o total diferente do Painel por um centavo.
    const centavos = (v: unknown) => Math.round(Number(v) * 100);
    const juntar = <K>(chave: (l: any) => K) => {
      const grupos = new Map<K, { primeira: any; qtd: number; total: number }>();
      for (const l of linhas) {
        const k = chave(l);
        const g = grupos.get(k) ?? { primeira: l, qtd: 0, total: 0 };
        g.qtd += Number(l.qtd);
        g.total += centavos(l.fat);
        grupos.set(k, g);
      }
      return [...grupos.entries()].map(([k, g]) => ({ k, primeira: g.primeira, qtd: g.qtd, total: g.total }));
    };
    const m = (emCentavos: number) => this.oc((emCentavos / 100).toFixed(2), verFin);
    const vendas = linhas.reduce((s, l) => s + Number(l.qtd), 0);
    const faturado = linhas.reduce((s, l) => s + centavos(l.fat), 0);
    const gorjeta = linhas.reduce((s, l) => s + centavos(l.gorj), 0);
    return {
      ...r,
      resumo: {
        vendas,
        faturado: m(faturado),
        gorjeta: m(gorjeta),
        // O que passou pelo caixa, pelas comandas: não é a soma do faturado com a gorjeta, porque a entrega do canal fica fora dele.
        recebido: r.resumo.recebido,
        ticketMedio: m(vendas ? Math.round(faturado / vendas) : 0),
        canceladas: r.resumo.canceladas,
      },
      porCanal: juntar((l) => String(l.canal))
        .sort((a, b) => b.total - a.total)
        .map((g) => ({ canal: g.k, qtd: g.qtd, total: m(g.total) })),
      porDia: juntar((l) => String(l.chave))
        .sort((a, b) => a.k.localeCompare(b.k))
        .map((g) => ({ dia: g.primeira.dia, qtd: g.qtd, total: m(g.total) })),
      porHora: juntar((l) => Number(l.hora))
        .sort((a, b) => a.k - b.k)
        .map((g) => ({ hora: g.k, qtd: g.qtd, total: m(g.total) })),
    };
  }

  /**
   * As linhas da conta OFICIAL, por canal, dia e hora do relógio da loja: é daqui que `vendasOficiais` soma. Versão 7, V7e: as
   * análises do Mister (dia da semana, pico, fases do mês) agrupam ESTAS linhas, numa consulta só e sem outra soma de venda.
   * `fat` e `gorj` vêm em reais; o total de cada linha se arredonda em centavos antes de somar (como acima).
   */
  async linhasDaVendaOficial(tenantId: string, inicio?: string, fim?: string, atual: string | null = null): Promise<any[]> {
    const { ini, fim: f } = this.periodo(inicio, fim);
    return this.linhasOficiaisNoRecorte(tenantId, ini, f, atual);
  }

  /** As linhas oficiais com as pontas já prontas de `periodo()` (`ini` inclusivo, `f` exclusivo). */
  private async linhasOficiaisNoRecorte(tenantId: string, ini: string, f: string, atual: string | null): Promise<any[]> {
    // As vendas que contam (`common/vendas-que-contam.ts`): a mesma base da aba Delivery, da Curva ABC, do ranking, dos
    // atendentes e do Painel — a comanda da loja pela hora em que fechou, o pedido que vale pela hora em que chegou.
    return this.rows(sql`
      with v as (
        select b.canal, ${noFuso('b.quando')} as quando, b.fat, b.gorj
          from (${vendasQueContam(this.recorte(tenantId, atual, ini, f))}) b
      )
      select canal, to_char(quando, 'YYYY-MM-DD') as chave, quando::date as dia, extract(hour from quando)::int as hora,
             count(*)::int as qtd, coalesce(sum(fat), 0) as fat, coalesce(sum(gorj), 0) as gorj
        from v group by 1, 2, 3, 4`);
  }

  // Curva ABC dos produtos por faturamento: A = os que formam os primeiros 80%, B = os 15%
  // seguintes, C = o resto. O produto que CRUZA o limite pertence à classe de cima.
  //
  // O desconto do pedido é RATEADO nos itens (proporcional ao valor da linha). Sem isso
  // a margem mentia: o item entrava a preço cheio, o desconto bancado pela loja não
  // aparecia em lugar nenhum, e produto vendido só em promoção parecia o mais lucrativo
  // do cardápio. Só o desconto da LOJA rateia — o do marketplace volta no repasse, então
  // a loja de fato recebeu o preço cheio por aquele item.
  async produtos(tenantId: string, inicio?: string, fim?: string, verFin = false, atual: string | null = null) {
    const { ini, fim: f } = this.periodo(inicio, fim);
    const m = (v: any) => this.oc(v, verFin);
    // As comandas do relatório saem UMA vez (empresa, loja, fechada, período) e a soma dos descontos e os itens partem
    // delas: antes a soma abria o JSON de descontos de todos os pedidos de canal da empresa, do histórico inteiro, para usar
    // só os das comandas do período — um relatório de uma hora lia milhares de pedidos (DES-R1-24). O resultado é o mesmo:
    // a junção dos itens só usava as somas das comandas do período. `materialized`: a comanda não tem índice pelo
    // fechamento, então é lida uma vez só para os dois lados; `pe.comanda_id is not null` fica escrito para o índice parcial.
    //
    // As comandas são as das VENDAS QUE CONTAM (`common/vendas-que-contam.ts`, REL-R1-03): a da loja fechada no período e a do
    // pedido que vale, pela hora em que o pedido chegou — a do pedido que o canal cancelou (que segue "fechada") fica fora,
    // como fica do faturamento. Antes entravam todas as comandas fechadas do período.
    const rows = await this.rows(sql`
      with periodo as materialized (
        select x.comanda_id as id from (${comandasQueContam(this.recorte(tenantId, atual, ini, f))}) x
      ),
      pedido_desc as (
        select pe.comanda_id, sum(${descontoLojaProduto('pe')}) as desc_loja
          from periodo p
          join pedido_externo pe on pe.comanda_id = p.id
         where pe.tenant_id = ${tenantId} and pe.comanda_id is not null and ${pedidoVale('pe')}
         group by pe.comanda_id
      ),
      linhas as (
        select ci.descricao, ci.produto_id, ci.quantidade,
               ci.quantidade * ci.preco_unitario as bruto,
               sum(ci.quantidade * ci.preco_unitario) over (partition by p.id) as bruto_comanda,
               -- o desconto nunca pode passar do que foi vendido naquela comanda
               least(coalesce(pd.desc_loja, 0),
                     sum(ci.quantidade * ci.preco_unitario) over (partition by p.id)) as desc_comanda
          from periodo p
          join comanda_item ci on ci.comanda_id = p.id and ci.tenant_id = ${tenantId}
          left join pedido_desc pd on pd.comanda_id = p.id
      )
      -- Uma linha por PRODUTO (PDV-G-02 da revisão de 25/11/2026): agrupar pela descrição juntava produtos diferentes com o
      -- mesmo nome histórico e aplicava a todos o custo de um só (max do id). A linha sem produto fica pela descrição.
      -- A POSIÇÃO decide a classe (o acumulado antes do item): no empate de faturamento, o nome em ordem de bytes
      -- (collate "C") e, com o mesmo nome, a chave do agrupamento — igual em qualquer plano e em qualquer banco. Sem isso o
      -- empatado no limite de 80% ou 95% caía em A ou em B conforme a ordem que o plano deixava: a do hash, ou a da colação
      -- do banco — bytes no servidor da loja (initdb --locale=C), ICU en_US na nuvem, que ignora o acento.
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
      order by faturamento desc,
               max(descricao collate "C"),
               coalesce(produto_id::text, 'sem-produto:' || descricao) collate "C"`);
    const total = rows.reduce((s, r) => s + Number(r.faturamento), 0) || 1;
    // Custo efetivo por produto (override → ficha → item de estoque) — só p/ quem vê
    // financeiro (evita expor custo/lucro e a explosão de ficha a perfis sem permissão).
    const custoMapa = verFin ? await this.produtoSvc.custoEfetivoMapa(tenantId, atual) : {};
    let acum = 0;
    return {
      periodo: { inicio: ini, fim: f },
      verFinanceiro: verFin,
      total: m(total.toFixed(2)),
      itens: rows.map((r) => {
        const fat = Number(r.faturamento);
        // Vale o acumulado ANTES do item. Pelo acumulado depois dele, o campeão que sozinho
        // passa de 80% das vendas caía na classe C e a curva ficava sem nenhum A (ERR-193).
        const antes = (acum / total) * 100;
        acum += fat;
        const pctAcum = (acum / total) * 100;
        const classe = antes < 80 ? 'A' : antes < 95 ? 'B' : 'C';
        const pid = r.produto_id as string | null;
        // Custo zero é custo não lançado (a ficha sem custo soma zero): sem isto, o produto aparecia com margem de 100% (ERR-572).
        const custoUnit = pid && Number(custoMapa[pid]) > 0 ? custoMapa[pid] : null;
        const custoTotal = custoUnit != null ? custoUnit * Number(r.qtd) : null;
        const lucro = custoTotal != null ? fat - custoTotal : null;
        return {
          descricao: r.descricao,
          qtd: Number(r.qtd),
          faturamento: m(fat.toFixed(2)),
          // Preço cheio e quanto a loja abriu mão nele — a diferença entre os dois é
          // exatamente o que a margem escondia antes do rateio.
          bruto: m(Number(r.bruto).toFixed(2)),
          desconto: m(Number(r.desconto).toFixed(2)),
          custo: custoTotal != null ? m(custoTotal.toFixed(2)) : null,
          lucro: lucro != null ? m(lucro.toFixed(2)) : null,
          margemPct: custoTotal != null && fat > 0 ? Number(((lucro! / fat) * 100).toFixed(1)) : null,
          pct: Number(((fat / total) * 100).toFixed(1)),
          pctAcum: Number(pctAcum.toFixed(1)),
          classe,
        };
      }),
    };
  }

  // Desempenho por atendente (quem abriu a venda).
  async atendentes(tenantId: string, inicio?: string, fim?: string, verFin = false, atual: string | null = null) {
    const { ini, fim: f } = this.periodo(inicio, fim);
    const m = (v: any) => this.oc(v, verFin);
    // Faturamento sem a gorjeta (ver `vendas`): comparar atendentes por um número que
    // embute a taxa de serviço premiava quem atendeu mesa, não quem vendeu mais.
    //
    // As vendas são as que CONTAM (`common/vendas-que-contam.ts`, REL-R1-03), com o valor da conta oficial: a soma dos
    // atendentes é o faturado de Relatórios › Vendas. A comanda do pedido que o canal cancelou fica fora; o pedido que vale
    // é de quem abriu a comanda dele, e o pedido ainda sem comanda fica em "sem operador".
    // Uma linha por COLABORADOR (REL-R1-11): pelo nome, dois "Alex Silva" viravam uma pessoa só. O nome é só o rótulo; a
    // chave da linha é o `id` (nulo em "sem operador").
    const rows = await this.rows(sql`
      select col.id::text as id,
             coalesce(col.nome,'—') as nome,
             count(*)::int as vendas,
             coalesce(sum(v.fat),0) as total,
             coalesce(sum(v.gorj),0) as gorjeta,
             coalesce(avg(v.fat),0) as ticket_medio
      from (${vendasQueContam(this.recorte(tenantId, atual, ini, f))}) v
      left join comanda c on c.id = v.comanda_id and c.tenant_id = ${tenantId}
      left join colaborador col on col.id = c.aberta_por_id and col.tenant_id = ${tenantId}
      group by col.id, col.nome
      order by total desc, coalesce(col.nome, '—') collate "C", col.id::text collate "C" nulls last`);
    return {
      periodo: { inicio: ini, fim: f },
      verFinanceiro: verFin,
      atendentes: rows.map((r) => ({
        id: (r.id as string | null) ?? null,
        nome: r.nome,
        vendas: Number(r.vendas),
        total: m(r.total),
        // Gorjeta gerada pelo atendente — informação de repasse, não de venda.
        gorjeta: m(Number(r.gorjeta ?? 0).toFixed(2)),
        ticketMedio: m(Number(r.ticket_medio).toFixed(2)),
      })),
    };
  }

  // Operações de caixa no período: cancelamentos (quem cancelou + motivo) e
  // sangrias/suprimentos por operador. Base para auditoria de caixa.
  async operacoesCaixa(tenantId: string, inicio?: string, fim?: string, verFin = false, atual: string | null = null) {
    const { ini, fim: f } = this.periodo(inicio, fim);
    const m = (v: any) => this.oc(v, verFin);

    // Cancelamentos: comanda cancelada, por quem cancelou — no INSTANTE do cancelamento (`cancelada_em`), a mesma régua do
    // resumo de Vendas (REL-R1-08 da auditoria de Relatórios): antes contava pelo dia em que a comanda foi CRIADA, e a comanda
    // aberta em 1º/12 e cancelada em 2/12 saía no dia 1 aqui e no dia 2 em Vendas.
    const cancel = await this.rows(sql`
      select coalesce(col.nome,'—') as operador,
             count(*)::int as qtd,
             coalesce(sum(c.total),0) as valor
      from comanda c
      left join colaborador col on col.id = c.cancelada_por_id
      where c.tenant_id = ${tenantId} ${sqlUnidade('c.unidade_id', atual)} and c.status = 'cancelada'
        and ${noPeriodoAte('c.cancelada_em', ini, f)}
      group by col.nome order by qtd desc`);

    // Sangrias e suprimentos: lançamentos de caixa por operador, no INSTANTE do lançamento (`created_at`) pelo relógio da
    // operação (REL-R1-09): antes a consulta comparava a DATA civil (`data`) com o período, o banco lia o carimbo como data e a
    // hora se perdia — a faixa das 19h às 20h devolvia também a sangria das 08h30. Sem faixa de horário, o período é o dia
    // inteiro da operação, como em Vendas e nos cancelamentos acima.
    const mov = await this.rows(sql`
      select coalesce(col.nome,'—') as operador,
             coalesce(sum(case when l.categoria='sangria' then l.valor else 0 end),0) as sangrias,
             coalesce(sum(case when l.categoria='suprimento' then l.valor else 0 end),0) as suprimentos,
             count(*) filter (where l.categoria='sangria')::int as qtd_sangrias,
             count(*) filter (where l.categoria='suprimento')::int as qtd_suprimentos
      from lancamento_caixa l
      left join colaborador col on col.id = l.criado_por_id
      where l.tenant_id = ${tenantId} ${sqlUnidade('l.unidade_id', atual)} and l.categoria in ('sangria','suprimento')
        and ${noPeriodoAte('l.created_at', ini, f)}
      group by col.nome order by operador`);

    return {
      periodo: { inicio: ini, fim: f },
      verFinanceiro: verFin,
      cancelamentos: cancel.map((r) => ({
        operador: r.operador,
        qtd: Number(r.qtd),
        valor: m(r.valor),
      })),
      cancelamentosTotal: {
        qtd: cancel.reduce((s, r) => s + Number(r.qtd), 0),
        valor: m(cancel.reduce((s, r) => s + Number(r.valor), 0)),
      },
      movimentos: mov.map((r) => ({
        operador: r.operador,
        sangrias: m(r.sangrias),
        suprimentos: m(r.suprimentos),
        qtdSangrias: Number(r.qtd_sangrias),
        qtdSuprimentos: Number(r.qtd_suprimentos),
      })),
      movimentosTotal: {
        sangrias: m(mov.reduce((s, r) => s + Number(r.sangrias), 0)),
        suprimentos: m(mov.reduce((s, r) => s + Number(r.suprimentos), 0)),
      },
    };
  }

  // Faturamento por mês e por trimestre DENTRO do período (respeita De/Até).
  async faturamentoPeriodo(tenantId: string, inicio?: string, fim?: string, atual: string | null = null) {
    const { ini, fim: f } = this.periodo(inicio, fim);
    // Série histórica pela conta OFICIAL (G-01 da revisão de 24/11/2026): as mesmas linhas de `vendasOficiais`, do Painel e
    // da Visão C&O — balcão e mesa pela comanda, canal pelo pedido, com a taxa de entrega da loja e sem a gorjeta. Antes a
    // série somava só as comandas: o mesmo mês saía com outro faturamento que o total oficial.
    const linhas = await this.linhasOficiaisNoRecorte(tenantId, ini, f, atual);
    const meses = new Map<string, { total: number; gorjeta: number; vendas: number }>();
    for (const l of linhas) {
      const ym = String(l.chave).slice(0, 7);
      const m = meses.get(ym) ?? { total: 0, gorjeta: 0, vendas: 0 };
      m.total += Math.round(Number(l.fat) * 100);
      m.gorjeta += Math.round(Number(l.gorj) * 100);
      m.vendas += Number(l.qtd);
      meses.set(ym, m);
    }
    const porMes = [...meses.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([ym, m]) => ({ ym, total: m.total / 100, gorjeta: m.gorjeta / 100, vendas: m.vendas }));
    // Trimestres agrupados por ano-Qn (funciona mesmo cruzando anos).
    const tri = new Map<string, { trimestre: string; total: number; gorjeta: number; vendas: number }>();
    for (const m of porMes) {
      const [y, mm] = m.ym.split('-').map(Number);
      const key = `${y}·T${Math.ceil(mm / 3)}`;
      const cur = tri.get(key) ?? { trimestre: key, total: 0, gorjeta: 0, vendas: 0 };
      cur.total += m.total;
      cur.gorjeta += m.gorjeta;
      cur.vendas += m.vendas;
      tri.set(key, cur);
    }
    return {
      periodo: { inicio: ini, fim: f },
      porMes,
      trimestres: [...tri.values()].map((t) => ({
        ...t,
        total: Number(t.total.toFixed(2)),
        gorjeta: Number(t.gorjeta.toFixed(2)),
      })),
      total: Number(porMes.reduce((s, m) => s + m.total, 0).toFixed(2)),
      gorjeta: Number(porMes.reduce((s, m) => s + m.gorjeta, 0).toFixed(2)),
    };
  }

  // Detalhe por canal: 'balcao' (local: balcão/salão) ou 'delivery', pelas VENDAS QUE CONTAM (`common/vendas-que-contam.ts`):
  // balcão = a comanda da loja, sem pedido de canal nenhum, pela hora em que fechou; delivery = o pedido que vale, pela hora em
  // que CHEGOU, com o valor da conta oficial (produto, entrega e serviço da loja) — tenha ele comanda ou não (REL-R1-01: a aba
  // contava só a comanda, pela hora em que fechou, e perdia o pedido aceito sem comanda e a entrega da loja). A comanda de
  // pedido cancelado pelo canal (que continua fechada) não entra em nenhum dos dois. Os itens se detalham pela comanda.
  async detalheCanal(
    tenantId: string,
    canal: 'balcao' | 'delivery',
    inicio?: string,
    fim?: string,
    verFin = false,
    atual: string | null = null,
  ) {
    const { ini, fim: f } = this.periodo(inicio, fim);
    const m = (v: any) => this.oc(v, verFin);
    const deliv = canal === 'delivery';
    const recorte = this.recorte(tenantId, atual, ini, f);
    const parte = deliv ? 'canal' : 'loja';
    const vendas = vendasQueContam(recorte, parte); // `fat` sem gorjeta — a mesma base do relatório de Vendas
    const [resumo] = await this.rows(sql`
      select count(*)::int as vendas, coalesce(sum(v.fat),0) as faturado,
             coalesce(sum(v.gorj),0) as gorjeta,
             coalesce(avg(v.fat),0) as ticket_medio
        from (${vendas}) v`);
    const porDia = await this.rows(sql`
      select ${noFuso('v.quando')}::date as dia, count(*)::int as qtd, coalesce(sum(v.fat),0) as total
        from (${vendas}) v group by 1 order by 1`);
    const porHora = await this.rows(sql`
      select extract(hour from ${noFuso('v.quando')})::int as hora, count(*)::int as qtd, coalesce(sum(v.fat),0) as total
        from (${vendas}) v group by 1 order by 1`);
    // Uma linha por PRODUTO (REL-R1-12), como a Curva ABC: pela descrição, o produto renomeado virava duas linhas e outro
    // produto com o nome antigo se juntava a ele. A linha sem produto cadastrado fica pela descrição.
    // TODOS os produtos do recorte (REL-R1-13): o corte em 20 fazia a tela dizer "de 20" com mais vendidos; a tela mostra os
    // 10 primeiros e "Mostrar os N", como na Curva ABC. A ordem é TOTAL: no empate de quantidade, o nome em ordem de bytes
    // (`collate "C"`, igual em qualquer banco) e, com o mesmo nome, a chave do agrupamento.
    const maisVendidos = await this.rows(sql`
      select max(ci.descricao) as descricao,
             max(ci.produto_id::text) as produto_id,
             coalesce(sum(ci.quantidade),0) as qtd,
             coalesce(sum(ci.quantidade * ci.preco_unitario),0) as fat
      from (${comandasQueContam(recorte, parte)}) x
      join comanda_item ci on ci.comanda_id = x.comanda_id and ci.tenant_id = ${tenantId}
      group by coalesce(ci.produto_id::text, 'sem-produto:' || ci.descricao)
      order by qtd desc,
               max(ci.descricao collate "C"),
               coalesce(ci.produto_id::text, 'sem-produto:' || ci.descricao) collate "C"`);
    let porRegiao: any[] = [];
    let porPlataforma: any[] = [];
    if (deliv) {
      porRegiao = await this.rows(sql`
        select coalesce(nullif(v.bairro,''),'—') as regiao,
               count(*)::int as qtd, coalesce(sum(v.fat),0) as total
          from (${vendas}) v
         group by 1 order by total desc, coalesce(nullif(v.bairro,''),'—') collate "C"`);
      porPlataforma = await this.rows(sql`
        select v.plataforma, count(*)::int as qtd, coalesce(sum(v.fat),0) as total
          from (${vendas}) v
         group by 1 order by total desc, v.plataforma collate "C"`);
    }
    return {
      periodo: { inicio: ini, fim: f },
      canal,
      verFinanceiro: verFin,
      resumo: {
        vendas: Number(resumo.vendas),
        faturado: m(resumo.faturado),
        gorjeta: m(Number(resumo.gorjeta ?? 0).toFixed(2)),
        ticketMedio: m(Number(resumo.ticket_medio).toFixed(2)),
      },
      porDia: porDia.map((r) => ({ dia: r.dia, qtd: Number(r.qtd), total: m(r.total) })),
      porHora: porHora.map((r) => ({ hora: Number(r.hora), qtd: Number(r.qtd), total: m(r.total) })),
      maisVendidos: maisVendidos.map((r) => ({
        // A identidade da linha: o produto; a linha sem produto cadastrado (id nulo) se identifica pela descrição.
        produtoId: (r.produto_id as string | null) ?? null,
        descricao: r.descricao,
        qtd: Number(r.qtd),
        faturamento: m(r.fat),
      })),
      porRegiao: porRegiao.map((r) => ({ regiao: r.regiao, qtd: Number(r.qtd), total: m(r.total) })),
      porPlataforma: porPlataforma.map((r) => ({ plataforma: r.plataforma, qtd: Number(r.qtd), total: m(r.total) })),
    };
  }

  // Ranking global de produtos (balcão + delivery), com a quebra por canal.
  async rankingProdutos(tenantId: string, inicio?: string, fim?: string, verFin = false, atual: string | null = null) {
    const { ini, fim: f } = this.periodo(inicio, fim);
    const m = (v: any) => this.oc(v, verFin);
    // Faturamento por produto já LÍQUIDO do desconto rateado (mesma base da curva ABC).
    // As comandas do relatório saem UMA vez e a soma dos descontos parte delas, como na Curva ABC (DES-R1-24): antes a soma
    // abria o JSON de descontos de todos os pedidos de canal da empresa, do histórico inteiro, para usar só os do período.
    //
    // As comandas são as das VENDAS QUE CONTAM (`common/vendas-que-contam.ts`, REL-R1-03), como na Curva ABC: a comanda do
    // pedido que o canal cancelou (que segue "fechada") fica fora — antes ia para a coluna de delivery. A coluna de balcão ×
    // delivery sai da própria base: a comanda da loja não tem pedido nenhum; a do canal é a de um pedido que vale.
    // Uma linha por PRODUTO (REL-R1-12), como a Curva ABC: pela descrição, o produto renomeado virava duas linhas e outro
    // produto com o nome antigo se juntava a ele. A linha sem produto cadastrado fica pela descrição.
    // TODOS os produtos do recorte (REL-R1-13): o corte em 30 fazia a tela dizer "de 30" com 37 vendidos; a tela mostra os 10
    // primeiros e "Mostrar os N", como na Curva ABC (que já devolvia todos). A ordem é TOTAL: no empate de quantidade, o nome
    // em ordem de bytes (`collate "C"`, igual em qualquer banco) e, com o mesmo nome, a chave do agrupamento.
    const rows = await this.rows(sql`
      with periodo as materialized (
        select x.comanda_id as id, x.do_canal as is_deliv
          from (${comandasQueContam(this.recorte(tenantId, atual, ini, f))}) x
      ),
      pedido_desc as (
        select pe.comanda_id, sum(${descontoLojaProduto('pe')}) as desc_loja
          from periodo p
          join pedido_externo pe on pe.comanda_id = p.id
         where pe.tenant_id = ${tenantId} and pe.comanda_id is not null and ${pedidoVale('pe')}
         group by pe.comanda_id
      ),
      linhas as (
        select ci.descricao, ci.produto_id, ci.quantidade,
               ci.quantidade * ci.preco_unitario as bruto,
               sum(ci.quantidade * ci.preco_unitario) over (partition by c.id) as bruto_comanda,
               least(coalesce(pd.desc_loja, 0),
                     sum(ci.quantidade * ci.preco_unitario) over (partition by c.id)) as desc_comanda,
               c.is_deliv
          from periodo c
          join comanda_item ci on ci.comanda_id = c.id and ci.tenant_id = ${tenantId}
          left join pedido_desc pd on pd.comanda_id = c.id
      )
      select max(descricao) as descricao,
             max(produto_id::text) as produto_id,
             coalesce(sum(quantidade),0) as qtd,
             coalesce(sum(bruto),0)
               - coalesce(sum(case when bruto_comanda > 0
                                   then desc_comanda * bruto / bruto_comanda else 0 end),0) as fat,
             coalesce(sum(case when is_deliv then quantidade else 0 end),0) as qtd_delivery,
             coalesce(sum(case when is_deliv then 0 else quantidade end),0) as qtd_balcao
      from linhas
      group by coalesce(produto_id::text, 'sem-produto:' || descricao)
      order by qtd desc,
               max(descricao collate "C"),
               coalesce(produto_id::text, 'sem-produto:' || descricao) collate "C"`);
    return {
      periodo: { inicio: ini, fim: f },
      verFinanceiro: verFin,
      itens: rows.map((r) => ({
        // A identidade da linha: o produto; a linha sem produto cadastrado (id nulo) se identifica pela descrição.
        produtoId: (r.produto_id as string | null) ?? null,
        descricao: r.descricao,
        qtd: Number(r.qtd),
        faturamento: m(r.fat),
        qtdDelivery: Number(r.qtd_delivery),
        qtdBalcao: Number(r.qtd_balcao),
      })),
    };
  }

  // Turnos = sessões de caixa no período (lista com totais por sessão). O turno é do dia em que ABRIU (D1 da auditoria de
  // Relatórios R1: o que vira a meia-noite é do dia do caixa), como o cupom e o fechamento.
  async turnos(tenantId: string, inicio?: string, fim?: string, verFin = false, atual: string | null = null) {
    const { ini, fim: f } = this.periodo(inicio, fim);
    const m = (v: any) => this.oc(v, verFin);
    // As partes do turno pela MESMA divisão da apuração do fechamento (`common/apuracao-do-caixa.ts`, REL-R1-02): a venda
    // (entradas), o estorno (com `estorno_de`, no turno em que foi feito) e as outras saídas — antes a lista mostrava só as
    // entradas, e o Pix de R$ 100 estornado no mesmo turno seguia como R$ 100 de venda. Somadas UMA vez para os turnos do
    // período (a lista deles numa CTE), nunca uma subconsulta por turno.
    const interno = sql`coalesce(l.categoria, '') in ('sangria', 'suprimento')`;
    const comSinal = sql`case when l.tipo = 'entrada' then l.valor else -l.valor end`;
    const rows = await this.rows(sql`
      with s as materialized (
        select s.* from caixa_sessao s
         where s.tenant_id = ${tenantId} ${sqlUnidade('s.unidade_id', atual)} and ${noPeriodoAte('s.aberta_em', ini, f)}
      ), mov as (
        select l.sessao_id,
               coalesce(sum(l.valor) filter (where l.tipo = 'entrada' and l.estorno_de is null and not ${interno}), 0) as vendas,
               coalesce(sum(${comSinal}) filter (where l.estorno_de is not null and not ${interno}), 0) as estornos,
               coalesce(sum(${comSinal}) filter (where l.tipo <> 'entrada' and l.estorno_de is null and not ${interno}), 0) as outras_saidas,
               coalesce(sum(l.valor) filter (where l.categoria = 'sangria'), 0) as sangrias,
               coalesce(sum(l.valor) filter (where l.categoria = 'suprimento'), 0) as suprimentos
          from lancamento_caixa l
         where l.tenant_id = ${tenantId} and l.sessao_id in (select id from s)
         group by l.sessao_id
      )
      select s.id, s.origem, s.status, s.aberta_em as "abertaEm", s.fechada_em as "fechadaEm",
             s.valor_abertura as "abertura", s.valor_informado as "informado",
             s.valor_esperado as "esperado", s.diferenca,
             ab.nome as "abertaPor", fe.nome as "fechadaPor",
             coalesce(mov.vendas, 0) as vendas, coalesce(mov.estornos, 0) as estornos,
             coalesce(mov.outras_saidas, 0) as outras_saidas,
             coalesce(mov.sangrias, 0) as sangrias, coalesce(mov.suprimentos, 0) as suprimentos
      from s
      left join mov on mov.sessao_id = s.id
      left join colaborador ab on ab.id = s.aberta_por_id
      left join colaborador fe on fe.id = s.fechada_por_id
      order by s.aberta_em desc, s.id`);
    return {
      periodo: { inicio: ini, fim: f },
      verFinanceiro: verFin,
      turnos: rows.map((r) => ({
        id: r.id,
        origem: r.origem,
        status: r.status,
        abertaEm: r.abertaEm,
        fechadaEm: r.fechadaEm,
        abertaPor: r.abertaPor,
        fechadaPor: r.fechadaPor,
        abertura: m(r.abertura ?? 0),
        // Venda (as entradas), estorno (negativo) e o líquido (venda + estorno + outras saídas) — a parte do turno fora da
        // sangria e do suprimento, como no cupom (REL-R1-02).
        vendas: m(r.vendas ?? 0),
        estornos: m(r.estornos ?? 0),
        outrasSaidas: m(r.outras_saidas ?? 0),
        liquido: m((paraCentavos(r.vendas) + paraCentavos(r.estornos) + paraCentavos(r.outras_saidas)) / 100),
        sangrias: m(r.sangrias ?? 0),
        suprimentos: m(r.suprimentos ?? 0),
        esperado: r.esperado != null ? m(r.esperado) : null,
        informado: r.informado != null ? m(r.informado) : null,
        diferenca: r.diferenca != null ? m(r.diferenca) : null,
      })),
    };
  }

  // Cupom de fechamento de um turno: vendas por forma + sangrias/suprimentos.
  async turnoDetalhe(tenantId: string, sessaoId: string, verFin = false, atual: string | null = null) {
    const m = (v: any) => this.oc(v, verFin);
    const [s] = await this.rows(sql`
      select s.id, s.origem, s.status, s.aberta_em as "abertaEm", s.fechada_em as "fechadaEm",
             s.valor_abertura as "abertura", s.valor_informado as "informado",
             s.valor_esperado as "esperado", s.diferenca,
             ab.nome as "abertaPor", fe.nome as "fechadaPor"
      from caixa_sessao s
      left join colaborador ab on ab.id = s.aberta_por_id
      left join colaborador fe on fe.id = s.fechada_por_id
      where s.tenant_id = ${tenantId} ${sqlUnidade('s.unidade_id', atual)} and s.id = ${sessaoId}`);
    if (!s) return null;
    // Por forma, pela APURAÇÃO DO FECHAMENTO (`common/apuracao-do-caixa.ts`, REL-R1-02 da auditoria de Relatórios): a mesma
    // leitura, a mesma chave de forma (`formaDoCaixa`, V112) e a mesma divisão do movimento. Antes a conta era outra: tirava os
    // lançamentos de estorno e deixava a venda estornada — o Pix de R$ 100 estornado no mesmo turno saía R$ 100 aqui e R$ 0 no
    // fechamento. Agora cada forma traz a venda, o estorno, as outras saídas e o líquido; o líquido mais a sangria, o suprimento
    // e (no dinheiro) a abertura é o esperado do fechamento. A forma que só teve sangria ou suprimento não entra na lista.
    const apuracao = apurarPorFormaDoCaixa(await lerMovimentoDaSessao(this.db, tenantId, s.id))
      .filter((a) => a.qtdVendas + a.qtdEstornos + a.qtdOutrasSaidas > 0)
      .sort((a, b) => b.liquido - a.liquido || (a.chave < b.chave ? -1 : a.chave > b.chave ? 1 : 0));
    const reais = (centavos: number) => m((centavos / 100).toFixed(2));
    // Quanto do que entrou na gaveta é taxa de serviço (gorjeta). O caixa recebe o valor
    // CHEIO — está certo, o dinheiro entra mesmo —, mas esse pedaço é repasse ao
    // funcionário e não faturamento. Sem a linha, o fechamento parece maior que a venda.
    // Só o que é DESTA sessão (REL-R1-02): de cada comanda, o líquido dos lançamentos dela neste turno (a venda menos o estorno
    // feito aqui), dividido pela mesma conta de `common/faturamento.ts`. Antes entrava a comanda INTEIRA de qualquer venda do
    // turno — a estornada aqui e a paga em parte noutro turno também.
    const [gorj] = await this.rows(sql`
      select coalesce(sum(${gorjetaComanda('x')}), 0) as gorjeta,
             coalesce(sum(${faturamentoComanda('x')}), 0) as faturamento
        from (select c.taxa_servico_pct, nesta.liquido as total
                from (select l.comanda_id, sum(case when l.tipo = 'entrada' then l.valor else -l.valor end) as liquido
                        from lancamento_caixa l
                       where l.tenant_id = ${tenantId} and l.sessao_id = ${s.id} and l.comanda_id is not null
                         and coalesce(l.categoria, '') not in ('sangria', 'suprimento')
                       group by l.comanda_id) nesta
                join comanda c on c.id = nesta.comanda_id
               where c.tenant_id = ${tenantId} ${sqlUnidade('c.unidade_id', atual)}) x`);
    const movimentos = await this.rows(sql`
      select categoria, tipo, valor, descricao, created_at as "em"
      from lancamento_caixa
      where tenant_id = ${tenantId} and sessao_id = ${sessaoId}
        and categoria in ('sangria','suprimento')
      order by created_at`);
    return {
      sessao: {
        id: s.id,
        origem: s.origem,
        status: s.status,
        abertaEm: s.abertaEm,
        fechadaEm: s.fechadaEm,
        abertaPor: s.abertaPor,
        fechadaPor: s.fechadaPor,
        abertura: m(s.abertura ?? 0),
        esperado: s.esperado != null ? m(s.esperado) : null,
        informado: s.informado != null ? m(s.informado) : null,
        diferenca: s.diferenca != null ? m(s.diferenca) : null,
      },
      verFinanceiro: verFin,
      // Decomposição do que a gaveta recebeu: venda + gorjeta. O caixa continua fechando
      // pelo valor CHEIO (`porForma`); isto é só leitura, para o turno não parecer maior
      // que o faturamento do dia.
      composicao: {
        faturamento: m(Number(gorj?.faturamento ?? 0).toFixed(2)),
        gorjeta: m(Number(gorj?.gorjeta ?? 0).toFixed(2)),
      },
      // `total` é o LÍQUIDO da forma (venda + estorno + outras saídas); `qtd`, as vendas. Estorno e outras saídas vêm negativos.
      porForma: apuracao.map((a) => ({
        forma: rotuloDaFormaDoCaixa(a.chave),
        chave: a.chave,
        qtd: a.qtdVendas,
        vendas: reais(a.vendas),
        estornos: reais(a.estornos),
        qtdEstornos: a.qtdEstornos,
        outrasSaidas: reais(a.outrasSaidas),
        qtdOutrasSaidas: a.qtdOutrasSaidas,
        total: reais(a.liquido),
      })),
      movimentos: movimentos.map((r) => ({
        categoria: r.categoria,
        tipo: r.tipo,
        valor: m(r.valor),
        descricao: r.descricao,
        em: r.em,
      })),
    };
  }

  // CONFERÊNCIA DE VALORES (mig 241) — decompõe o pedido em quem ganhou o quê, por canal.
  // Usa as MESMAS fórmulas de `common/faturamento.ts` que o resto dos relatórios; é a
  // tela onde a definição de faturamento aparece aberta, parcela por parcela.
  //
  // Além do total por canal, devolve duas coisas que antes faltavam para conferir sem
  // adivinhar: a COBERTURA (quantos pedidos já têm o detalhe por origem) e as TAXAS POR
  // TIPO (qual código de taxa de cada canal está entrando como serviço da loja).
  //
  // Quem não tem "Ver valores em R$" (`verFin` falso) recebe só as QUANTIDADES — pedidos por canal, a cobertura e quantas
  // vezes cada taxa apareceu —, com todo campo em R$ anulado aqui no servidor, como nas outras abas (REL-R1-04). A ordem
  // das linhas também deixa de ser pelo valor: segue a quantidade, para não contar quem vendeu mais.
  async conferenciaValores(tenantId: string, inicio?: string, fim?: string, verFin = false, atual: string | null = null) {
    const { ini, fim: f } = this.periodo(inicio, fim);
    const m = (v: any) => this.oc(v, verFin);
    const janela = sql`pe.tenant_id = ${tenantId} ${sqlUnidade('pe.unidade_id', atual)}
        and ${pedidoVale('pe')}
        and ${noPeriodoAte('pe.criado_em', ini, f)}`;
    const linhas = await this.rows(sql`
      with base as (
        select pe.canal,
               ${pedidoDetalhado('pe')}                    as detalhado,
               ${brutoPedido('pe')}                        as bruto,
               ${descontoLojaProduto('pe')}                as desc_loja,
               ${descontoLojaFrete('pe')}                  as desc_loja_frete,
               coalesce(pe.desconto_marketplace, 0)        as desc_mkt,
               coalesce(pe.valor_pago_cliente, pe.total)   as pago,
               ${taxaEntregaLoja('pe')}                    as taxa_loja,
               ${taxaEntregaTerceiro('pe')}                as taxa_terceiro,
               ${gorjetaPedido('pe')}                      as gorjeta,
               ${taxasServicoPedido('pe')}                 as taxas_outras,
               ${faturamentoPedido('pe')}                  as faturamento
        from pedido_externo pe
        where ${janela} and pe.valor_bruto is not null
      )
      select canal,
             count(*)::int                                  as pedidos,
             round(sum(bruto), 2)                           as venda_bruta,
             round(sum(desc_loja), 2)                       as desconto_loja,
             round(sum(desc_loja_frete), 2)                 as desconto_loja_frete,
             round(sum(desc_mkt), 2)                        as desconto_marketplace,
             round(sum(taxa_loja), 2)                       as taxa_entrega_loja,
             round(sum(taxa_terceiro), 2)                   as taxa_entrega_terceiro,
             round(sum(taxas_outras), 2)                    as taxas_servico,
             round(sum(gorjeta), 2)                         as gorjeta,
             round(sum(faturamento), 2)                     as faturamento,
             round(sum(pago), 2)                            as cliente_pagou
      from base group by canal order by ${verFin ? sql`venda_bruta desc` : sql`pedidos desc`}, canal`);

    // COBERTURA: quantos pedidos do período já têm a decomposição da mig 241. Sem este
    // número o relatório parece completo quando na verdade está olhando só uma parte —
    // pedido antigo sem backfill simplesmente não aparece nas linhas acima.
    const [cob] = await this.rows(sql`
      select count(*)::int as pedidos,
             count(*) filter (where pe.valor_bruto is not null)::int as detalhados
        from pedido_externo pe where ${janela}`);

    // Que taxas estão sendo contadas como serviço da loja, por tipo. O nome do tipo é o
    // código CRU do canal — é o que permite dizer "esta aqui não é minha" sem adivinhar.
    const taxas = await this.rows(sql`
      select pe.canal, x->>'tipo' as tipo,
             coalesce(max(x->>'rotulo'), x->>'tipo') as rotulo,
             count(*)::int as ocorrencias,
             round(sum((x->>'valor')::numeric), 2) as valor,
             bool_or(x->>'tipo' ~* '(^|_)tips?(_|$)|gorjeta') as eh_gorjeta,
             -- a taxa da PLATAFORMA (a de serviço do iFood) não entra no faturamento (pedido do dono, 29/11/2026)
             ${taxaExtraEhDaPlataforma('pe')} as eh_da_plataforma
        -- jsonb_array_elements estoura em valor que não seja array; uma linha
        -- malformada não pode derrubar o relatório de dinheiro inteiro.
        from pedido_externo pe,
             jsonb_array_elements(case when jsonb_typeof(pe.taxas_extras_detalhe) = 'array'
                                       then pe.taxas_extras_detalhe else '[]'::jsonb end) x
       where ${janela}
       group by pe.canal, x->>'tipo', ${taxaExtraEhDaPlataforma('pe')}
       order by ${verFin ? sql`valor desc` : sql`ocorrencias desc`}`);

    const n = (v: any) => Number(v) || 0;
    const soma = (k: string) => linhas.reduce((a: number, l: any) => a + n(l[k]), 0);
    const arred = (v: number) => Number(v.toFixed(2));
    // Total em R$: arredondado para quem vê valores; anulado para quem não vê.
    const mt = (k: string) => (verFin ? arred(soma(k)) : null);
    return {
      periodo: { inicio: ini, fim: f },
      verFinanceiro: verFin,
      porCanal: linhas.map((l: any) => ({
        canal: l.canal,
        pedidos: Number(l.pedidos),
        venda_bruta: m(l.venda_bruta),
        desconto_loja: m(l.desconto_loja),
        desconto_loja_frete: m(l.desconto_loja_frete),
        desconto_marketplace: m(l.desconto_marketplace),
        taxa_entrega_loja: m(l.taxa_entrega_loja),
        taxa_entrega_terceiro: m(l.taxa_entrega_terceiro),
        taxas_servico: m(l.taxas_servico),
        gorjeta: m(l.gorjeta),
        faturamento: m(l.faturamento),
        cliente_pagou: m(l.cliente_pagou),
      })),
      // Por tipo de taxa: o que entrou como serviço e o que ficou de fora como gorjeta.
      taxasPorTipo: taxas.map((t: any) => ({
        canal: t.canal,
        tipo: t.tipo,
        rotulo: t.rotulo,
        ocorrencias: Number(t.ocorrencias),
        valor: verFin ? n(t.valor) : null,
        ehGorjeta: !!t.eh_gorjeta,
        ehDaPlataforma: !!t.eh_da_plataforma,
      })),
      cobertura: {
        pedidos: Number(cob?.pedidos ?? 0),
        detalhados: Number(cob?.detalhados ?? 0),
        pct: cob?.pedidos
          ? Number(((Number(cob.detalhados) / Number(cob.pedidos)) * 100).toFixed(1))
          : 0,
      },
      total: {
        pedidos: linhas.reduce((a: number, l: any) => a + n(l.pedidos), 0),
        vendaBruta: mt('venda_bruta'),
        descontoLoja: mt('desconto_loja'),
        // Desconto da loja que caiu no FRETE. Fica fora da conta do faturamento porque a
        // taxa de entrega já chega líquida dele — descontar de novo tirava o mesmo
        // dinheiro duas vezes (era a diferença de R$ 1.090,50 na conferência do 99food).
        descontoLojaFrete: mt('desconto_loja_frete'),
        // Quanto os marketplaces bancaram = o que deve voltar no repasse.
        descontoMarketplace: mt('desconto_marketplace'),
        taxaEntregaLoja: mt('taxa_entrega_loja'),
        taxaEntregaTerceiro: mt('taxa_entrega_terceiro'),
        taxasServico: mt('taxas_servico'),
        gorjeta: mt('gorjeta'),
        faturamento: mt('faturamento'),
        clientePagou: mt('cliente_pagou'),
      },
    };
  }

  async faturamentoDelivery(tenantId: string, inicio?: string, fim?: string, atual: string | null = null) {
    const { ini, fim: f } = this.periodo(inicio, fim);
    // Faturado = pedidos aceitos (exclui 'novo' pendente e 'cancelado').
    // Passou a usar a MESMA fórmula da Conferência de valores: somar `pe.total` misturava
    // o que o cliente pagou (já com desconto do marketplace e taxa de terceiro dentro)
    // com o que a loja faturou — dois números diferentes com o mesmo rótulo.
    const base = sql`from pedido_externo pe
      where pe.tenant_id = ${tenantId} ${sqlUnidade('pe.unidade_id', atual)}
        and ${pedidoVale('pe')}
        and ${noPeriodoAte('pe.criado_em', ini, f)}`;
    const fat = faturamentoPedido('pe');
    const porPlataforma = await this.rows(sql`
      select pe.canal as plataforma, count(*)::int as pedidos,
             coalesce(sum(${fat}),0) as total,
             coalesce(avg(${fat}),0) as ticket_medio,
             coalesce(sum(${gorjetaPedido('pe')}),0) as gorjeta,
             count(*) filter (where ${pedidoDetalhado('pe')})::int as detalhados
      ${base} group by pe.canal order by total desc`);
    const porDia = await this.rows(sql`
      select ${noFuso('pe.criado_em')}::date as dia, count(*)::int as pedidos,
             coalesce(sum(${fat}),0) as total
      ${base} group by 1 order by 1`);
    const total = porPlataforma.reduce((s, r) => s + Number(r.total), 0);
    const pedidos = porPlataforma.reduce((s, r) => s + Number(r.pedidos), 0);
    return {
      periodo: { inicio: ini, fim: f },
      total: Number(total.toFixed(2)),
      pedidos,
      ticketMedio: Number((pedidos ? total / pedidos : 0).toFixed(2)),
      // Gorjeta do canal (entregador/garçom) — fora do faturamento, mas o dinheiro passa.
      gorjeta: Number(
        porPlataforma.reduce((s, r) => s + Number(r.gorjeta ?? 0), 0).toFixed(2),
      ),
      // Quantos pedidos já têm a decomposição da mig 241 — o resto ainda soma o `total`
      // cru como bruto. Sem isso, um período antigo pareceria simplesmente menor.
      detalhados: porPlataforma.reduce((s, r) => s + Number(r.detalhados ?? 0), 0),
      porPlataforma: porPlataforma.map((r) => ({
        plataforma: r.plataforma,
        pedidos: Number(r.pedidos),
        total: Number(r.total),
        gorjeta: Number(Number(r.gorjeta ?? 0).toFixed(2)),
        detalhados: Number(r.detalhados ?? 0),
        ticketMedio: Number(Number(r.ticket_medio).toFixed(2)),
      })),
      porDia: porDia.map((r) => ({
        dia: r.dia,
        pedidos: Number(r.pedidos),
        total: Number(r.total),
      })),
    };
  }

  // Produção de fichas (§1.2 — explosão): lê os eventos auditados `produziu_ficha`
  // (fonte com fichaId + quantidade + custo). Agrupa por dia/semana/mês.
  async producao(
    tenantId: string,
    inicio?: string,
    fim?: string,
    agrupamento: 'dia' | 'semana' | 'mes' = 'dia',
    verFin = false,
    atual: string | null = null,
  ) {
    const { ini, fim: f } = this.periodo(inicio, fim);
    const m = (v: any) => this.oc(v, verFin);
    const g = agrupamento === 'semana' ? 'semana' : agrupamento === 'mes' ? 'mes' : 'dia';
    const chave =
      g === 'mes'
        ? sql`to_char(${noFuso('a.created_at')}, 'YYYY-MM')`
        : g === 'semana'
        ? sql`to_char(date_trunc('week', ${noFuso('a.created_at')}), 'YYYY-MM-DD')`
        : sql`${noFuso('a.created_at')}::date::text`;

    // Loja da produção: a que o registro guarda; nos registros de antes (sem loja), a loja das
    // movimentações de estoque que aquela produção gerou (mesmo `refId`).
    const daLoja = atual
      ? sql`and (a.unidade_id = ${atual} or (a.unidade_id is null and exists (
              select 1 from movimento_estoque me
               where me.tenant_id = a.tenant_id and me.ref_tipo = 'producao'
                 and me.ref_id = case when a.detalhe->>'refId' ~ '^[0-9a-fA-F-]{36}$' then (a.detalhe->>'refId')::uuid end
                 and me.unidade_id = ${atual})))`
      : sql``;
    const base = sql`from audit_log a
      left join ficha_tecnica ft on ft.id = a.entidade_id
      where a.tenant_id = ${tenantId}
        and a.acao = 'produziu_ficha'
        ${daLoja}
        and ${noPeriodoAte('a.created_at', ini, f)}`;
    const qtd = sql`coalesce((a.detalhe->>'quantidade')::numeric, 0)`;
    const custo = sql`coalesce((a.detalhe->>'custoTotal')::numeric, 0)`;

    const [resumo] = await this.rows(sql`
      select count(*)::int as producoes,
             coalesce(sum(${qtd}),0) as qtd,
             coalesce(sum(${custo}),0) as custo
      ${base}`);
    const porProduto = await this.rows(sql`
      select a.entidade_id as "fichaId",
             coalesce(ft.nome,'(ficha removida)') as nome,
             count(*)::int as producoes,
             coalesce(sum(${qtd}),0) as qtd,
             coalesce(sum(${custo}),0) as custo
      ${base}
      group by a.entidade_id, ft.nome
      order by qtd desc`);
    const porPeriodo = await this.rows(sql`
      select ${chave} as periodo,
             count(*)::int as producoes,
             coalesce(sum(${qtd}),0) as qtd,
             coalesce(sum(${custo}),0) as custo
      ${base}
      group by 1 order by 1`);

    return {
      periodo: { inicio: ini, fim: f },
      agrupamento: g,
      verFinanceiro: verFin,
      resumo: {
        producoes: Number(resumo.producoes),
        qtd: Number(Number(resumo.qtd).toFixed(3)),
        custo: m(Number(resumo.custo).toFixed(2)),
      },
      porProduto: porProduto.map((r) => ({
        fichaId: r.fichaId,
        nome: r.nome,
        producoes: Number(r.producoes),
        qtd: Number(Number(r.qtd).toFixed(3)),
        custo: m(Number(r.custo).toFixed(2)),
      })),
      porPeriodo: porPeriodo.map((r) => ({
        periodo: r.periodo,
        producoes: Number(r.producoes),
        qtd: Number(Number(r.qtd).toFixed(3)),
        custo: m(Number(r.custo).toFixed(2)),
      })),
    };
  }
}
