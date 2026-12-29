// A TAXA DE SERVIÇO DO MÊS, por loja e pela forma em que entrou. Quais vendas contam e quanto da conta é taxa saem de `vendasQueContam`: é o
// mesmo número da linha "Taxa de serviço" do pacote do contador (`gorjeta-pg.spec.ts` compara os dois), menos a gorjeta das entregas.
//
// A gorjeta de um PEDIDO DE ENTREGA é de quem entregou (a da 99 chega escrita "Gorjeta do entregador"): não se divide com a equipe (ERR-2075).
//
// Por forma não existe número gravado. A taxa de CADA venda se reparte pelas formas que a pagaram, no peso do que cada uma pagou, em centavos;
// o que sobra fica dentro da própria venda, com quem chegou mais perto do próximo. Assim, a soma das formas é sempre o total, e a venda sem forma
// gravada aparece com esse nome.
import { sql, type SQL } from 'drizzle-orm';
import { vendasQueContam } from '../../../common/vendas-que-contam';
import { agrupar, inteiro, linhas, lojaDe, noMes, ordemDaLoja, type Executor, type Recorte } from '../../pacote-contador/fontes/comum';
import { BALCAO, chaveDoCanal, formaEscrita } from '../../pacote-contador/fontes/vendas';
import type { Loja } from '../../pacote-contador/pacote.fatos';

export interface FormaDaTaxa {
  forma: string;
  nome: string;
  centavos: number;
}
export interface TaxaDaLoja {
  /** A venda sem loja gravada, numa empresa de várias, vem com a `SEM_LOJA`. */
  loja: Loja;
  total: number;
  /** Da que mais trouxe à que menos trouxe. */
  formas: FormaDaTaxa[];
}

/** A gorjeta deste pedido de aplicativo (apelido `pe`) se divide com a equipe: o cliente buscou ou comeu na loja. */
export const DA_EQUIPE: SQL = sql`pe.tipo <> 'entrega'`;

/** O crédito, o débito e o cartão sem dizer qual são uma linha só: a pergunta aqui é o que passou na maquininha. */
const CARTAO: Pick<FormaDaTaxa, 'forma' | 'nome'> = { forma: 'cartao', nome: 'Cartão' };
const formaDaTaxa = (gravada: unknown, canal: string): Pick<FormaDaTaxa, 'forma' | 'nome'> => {
  const f = formaEscrita(gravada, canal);
  return ['credito', 'debito', 'cartao'].includes(f.forma) ? CARTAO : f;
};

/** Só as lojas em que houve taxa no mês, na ordem do cadastro. */
export async function lerTaxaDoMes(ex: Executor, r: Pick<Recorte, 'tenantId' | 'mes' | 'loja' | 'lojas'>): Promise<TaxaDaLoja[]> {
  const lidas = linhas(await ex.execute(sql`
    with v as materialized (
      select row_number() over () as n, x.loja, x.canal, x.comanda_id, x.pedido_id, x.unica,
             round(x.gorj * 100)::bigint as cent, round(sum(x.gorj) over (partition by x.loja) * 100)::bigint as da_loja
        from (
          select (case when v.origem = 'loja' then c.unidade_id else pe.unidade_id end)::text as loja,
                 case when v.origem = 'loja' then ${BALCAO}::text else lower(coalesce(v.plataforma, '')) end as canal,
                 v.comanda_id, v.pedido_id, v.gorj, coalesce(c.forma, pe.forma_pagamento, '—') as unica
            from (${vendasQueContam({ tenantId: r.tenantId, unidade: r.loja, periodo: (coluna) => noMes(coluna, r.mes) })}) v
            left join comanda c on c.id = v.comanda_id and c.tenant_id = ${r.tenantId}::uuid
            left join pedido_externo pe on pe.id = v.pedido_id and pe.tenant_id = ${r.tenantId}::uuid
           where v.gorj <> 0 and (v.origem = 'loja' or ${DA_EQUIPE})) x
    ), pago as (
      select v.n, p.id, p.forma, round(p.valor * 100)::bigint as peso
        from v join comanda_pagamento p on p.comanda_id = v.comanda_id and p.tenant_id = ${r.tenantId}::uuid
       where round(p.valor * 100) > 0
      union all
      select v.n, p.id, p.forma, round(p.valor * 100)::bigint
        from v join pedido_externo_pagamento p on p.pedido_externo_id = v.pedido_id and p.tenant_id = ${r.tenantId}::uuid
       where v.comanda_id is null and round(p.valor * 100) > 0
    ), partes as (
      select v.n, v.loja, v.canal, v.da_loja, v.cent, p.id, coalesce(p.forma, v.unica) as forma, coalesce(p.peso, 1) as peso,
             sum(coalesce(p.peso, 1)) over (partition by v.n)::bigint as soma
        from v left join pago p on p.n = v.n
    ), contas as (
      select n, loja, canal, da_loja, forma, cent * peso / soma as parte,
             row_number() over (partition by n order by abs(cent * peso % soma) desc, forma collate "C", id) as ordem,
             cent - sum(cent * peso / soma) over (partition by n) as sobra
        from partes
    )
    select loja, canal, forma, max(da_loja) as da_loja, sum(parte + case when ordem <= abs(sobra) then sign(sobra) else 0 end)::bigint as centavos
      from contas group by loja, canal, forma order by loja, canal, forma collate "C"`));

  // O total vem repetido em cada linha da mesma loja: conta uma vez.
  const contadas = new Set<string>();
  return agrupar(
    lidas,
    (l) => lojaDe(r, l.loja).id,
    (l): TaxaDaLoja => ({ loja: lojaDe(r, l.loja), total: 0, formas: [] }),
    (g, l) => {
      const { forma, nome } = formaDaTaxa(l.forma, chaveDoCanal(l.canal));
      const mesma = g.formas.find((f) => f.forma === forma);
      if (mesma) mesma.centavos += inteiro(l.centavos);
      else g.formas.push({ forma, nome, centavos: inteiro(l.centavos) });
      const dela = String(l.loja ?? '');
      if (!contadas.has(dela)) g.total += inteiro(l.da_loja);
      contadas.add(dela);
    },
  ).map((t) => {
    // O valor de um aplicativo pode vir com mais de duas casas: o total é o da soma, e a diferença de um centavo fica na maior forma.
    const formas = t.formas.sort((a, b) => b.centavos - a.centavos || (a.forma < b.forma ? -1 : 1));
    if (formas.length) formas[0].centavos += t.total - formas.reduce((s, f) => s + f.centavos, 0);
    return { ...t, formas: formas.filter((f) => f.centavos !== 0) };
  }).sort((a, b) => ordemDaLoja(r)(a.loja, b.loja));
}
