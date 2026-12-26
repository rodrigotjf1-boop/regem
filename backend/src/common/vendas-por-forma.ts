import { sql, type SQL } from 'drizzle-orm';
import { faturamentoComanda } from './faturamento';
import { noFuso } from './fuso-sql';

/**
 * A VENDA POR FORMA DE PAGAMENTO — a conta única do "Por forma" de Relatórios › Vendas e da conciliação de vendas, taxas e banco:
 * os dois somam pela mesma consulta, e o total de cada forma bate ao centavo.
 *
 * A venda dividida aparece em CADA forma que pagou, com o faturamento rateado pelo valor de cada parte (`comanda_pagamento`) —
 * antes caía inteira em "Múltiplo" (G-05 da revisão de 24/11/2026). A venda de forma única segue na forma da comanda. Cada parte
 * sai em CENTAVOS, e o centavo que sobra do arredondamento fica com a maior parte (PDV-G-01): sem isso, três formas de R$ 3,34 +
 * R$ 3,34 + R$ 3,33 somavam R$ 10,01 numa venda de R$ 10,00. A quantidade de cada forma conta as vendas que a usaram.
 *
 * `base` é o `from comanda c where …` de quem chama (a empresa, a loja e o período, com o apelido `c`). Colunas: `forma` (o texto
 * gravado, ou '—'), `qtd` e `total` em reais, da maior para a menor. Com `porLojaEDia`, uma linha por loja (`loja`), dia da operação
 * (`dia`, AAAA-MM-DD) e forma.
 */
export function sqlVendasPorForma(base: SQL, porLojaEDia = false): SQL {
  const chaves = porLojaEDia ? sql`, c.unidade_id as loja, ${noFuso('c.fechada_em')}::date::text as dia` : sql``;
  const deV = porLojaEDia ? sql`, v.loja, v.dia` : sql``;
  const leva = porLojaEDia ? sql`, loja, dia` : sql``;
  return sql`
      with v as (
        select c.id, c.forma${chaves}, ${faturamentoComanda('c')} as fat,
               (select coalesce(sum(p.valor), 0) from comanda_pagamento p where p.comanda_id = c.id) as partes
        ${base}
      ), f as (
        select coalesce(v.forma, '—') as forma, v.id, v.fat as total${deV} from v where v.partes = 0
        union all
        select forma, id, arred + case when ordem = 1 then fat - sum(arred) over (partition by id) else 0 end${leva}
          from (
            select coalesce(p.forma, '—') as forma, v.id, v.fat${deV}, round(v.fat * p.valor / v.partes, 2) as arred,
                   row_number() over (partition by v.id order by p.valor desc, p.id) as ordem
              from v join comanda_pagamento p on p.comanda_id = v.id where v.partes > 0
          ) partes
      )
      select forma${leva}, count(distinct id)::int as qtd, coalesce(sum(total), 0) as total from f group by forma${leva} order by total desc`;
}
