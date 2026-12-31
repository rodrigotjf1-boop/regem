import { sql, type SQL } from 'drizzle-orm';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { REFERENCIA } from '../perfil-cliente/efeito-do-evento';
import { listaPg, linhas, type Executor, type Loja } from './compras-prontas.comum';
import { arred, ultimosParecidos, type Consumo, type Evento } from './quanto-pedir';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A LOJA USOU DE CADA INSUMO, DIA A DIA: sai dos MOVIMENTOS gravados, e nunca da ficha técnica de agora (V143) — a receita que
// mudou ontem não reescreve o que saiu na semana passada. O `data` do movimento já é o dia da loja (V46).
//
//  • a VENDA (a baixa pela ficha) e a PRODUÇÃO contam: são o que a loja precisa repor;
//  • o DESPERDÍCIO lançado fica à parte: a pessoa o vê, e ele não aumenta o pedido;
//  • a venda CANCELADA não conta. O estorno é da comanda inteira e entra como `entrada`: em vez de descontá-lo (que cairia noutro
//    dia, e não no da venda), a saída dela nem é lida;
//  • a saída lançada à mão, a contagem e as correções não são uso: ficam de fora.

/** O uso de um insumo, com o que veio de onde na janela da conta. */
export type UsoLido = Consumo & { venda: number; producao: number; perda: number };

export type OQueLer = {
  hoje: string;
  /** A janela da média, em semanas (o ajuste da empresa). */
  semanas: number;
  eventos: readonly Evento[];
  /** Só este insumo. */
  item?: string;
};

/**
 * Os dias que a conta precisa, e mais nenhum: a janela, as semanas de trás dela (dizem desde quando o insumo sai: o que vende uma vez
 * por mês não é "novo") e, de cada dia parecido com um evento, o próprio dia e os mesmos dias da semana antes dele. Um dia fora da
 * lista valeria zero na comparação, e o evento pareceria mexer mais do que mexe.
 */
export function diasParaLer(o: OQueLer): string[] {
  const dias = new Set<string>();
  for (let i = 7 * (o.semanas + REFERENCIA.semanas); i >= 0; i--) dias.add(somarDias(o.hoje, -i));
  for (const e of o.eventos) {
    for (const p of ultimosParecidos(e.parecidos, o.hoje)) for (let k = 0; k <= REFERENCIA.semanas; k++) dias.add(somarDias(p, -7 * k));
  }
  return [...dias].sort();
}

/** A loja; nula, a empresa inteira. */
type Onde = Pick<Loja, 'id' | 'sozinha'> | null;

/**
 * O dia de TRABALHO no lugar do dia do calendário, para quem compara uma noite com a outra (o quanto preparar): a venda feita antes da hora
 * da virada é da véspera. Só vale para o movimento gravado no próprio dia: a baixa refeita dias depois já traz o dia certo em `data`.
 * A resposta traz também as pontas vizinhas dos dias pedidos, em que falta um pedaço: quem lê fica só com os dias que pediu.
 */
export type DiaDeTrabalho = { itens: readonly string[]; fuso: string; virada: number };

/**
 * As saídas nos dias pedidos, somadas por insumo e dia. Pelo índice `ix_movimento_saida_da_loja` (mig 623): só as linhas desses dias
 * são tocadas. Na empresa de uma loja só, o movimento sem loja é dela. Da empresa inteira só se lê um insumo por vez.
 */
export function sqlDasSaidas(tenantId: string, loja: Onde, dias: readonly string[], item?: string, trabalho?: DiaDeTrabalho): SQL {
  const itens = trabalho ? sql`and m.item_id = any(${listaPg(trabalho.itens)}::uuid[])` : item ? sql`and m.item_id = ${item}::uuid` : sql``;
  const lidos = trabalho ? [...new Set(dias.flatMap((d) => [d, somarDias(d, 1)]))].sort() : dias;
  const relogio = trabalho && sql`(m.created_at at time zone ${trabalho.fuso}::text)`;
  const dia = trabalho ? sql`(case when ${relogio}::date = m.data and extract(hour from ${relogio}) < ${trabalho.virada}::int then m.data - 1 else m.data end) as data` : sql`m.data`;
  const naLoja = (onde: SQL) => sql`
      select m.item_id, ${dia}, m.ref_tipo, m.ref_id, m.quantidade
        from movimento_estoque m
       where m.tenant_id = ${tenantId}::uuid and ${onde} and m.tipo = 'saida' ${itens}
         and m.data = any(${listaPg(lidos)}::date[]) and m.ref_tipo in ('venda', 'producao', 'desperdicio')`;
  return sql`
    with canceladas as materialized (
      select c.id from comanda c
       where c.tenant_id = ${tenantId}::uuid and c.status = 'cancelada'
         and (c.cancelada_em is null or c.cancelada_em >= ${dias[0]}::date - 2)
    ), saidas as (
      ${naLoja(loja ? sql`m.unidade_id = ${loja.id}::uuid` : sql`true`)}
      ${loja?.sozinha ? sql`union all ${naLoja(sql`m.unidade_id is null`)}` : sql``}
    )
    select s.item_id::text as item, to_char(s.data, 'YYYY-MM-DD') as dia,
           coalesce(sum(s.quantidade) filter (where s.ref_tipo = 'venda'), 0)::float8 as venda,
           coalesce(sum(s.quantidade) filter (where s.ref_tipo = 'producao'), 0)::float8 as producao,
           coalesce(sum(s.quantidade) filter (where s.ref_tipo = 'desperdicio'), 0)::float8 as perda
      from saidas s
      left join canceladas c on c.id = s.ref_id and s.ref_tipo = 'venda'
     where c.id is null
     group by s.item_id, s.data`;
}

/** O uso de cada insumo que saiu nos dias pedidos. Quem não está no mapa não saiu nenhuma vez. */
export async function lerUso(ex: Executor, tenantId: string, loja: Onde, o: OQueLer): Promise<Map<string, UsoLido>> {
  const lidas = linhas(await ex.execute(sqlDasSaidas(tenantId, loja, diasParaLer(o), o.item)));
  const inicio = somarDias(o.hoje, -7 * o.semanas);
  const porInsumo = new Map<string, { porDia: Map<string, number>; hoje: number; venda: number; producao: number; perda: number }>();
  for (const l of lidas) {
    let u = porInsumo.get(l.item);
    if (!u) porInsumo.set(l.item, (u = { porDia: new Map(), hoje: 0, venda: 0, producao: 0, perda: 0 }));
    const [venda, producao, perda] = [Number(l.venda), Number(l.producao), Number(l.perda)];
    const saiu = arred(venda + producao);
    if (saiu > 0) u.porDia.set(l.dia, saiu);
    if (l.dia === o.hoje) u.hoje = saiu;
    else if (l.dia >= inicio) {
      u.venda = arred(u.venda + venda);
      u.producao = arred(u.producao + producao);
      u.perda = arred(u.perda + perda);
    }
  }
  return porInsumo;
}
