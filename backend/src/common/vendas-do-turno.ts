import { sql, type SQL } from 'drizzle-orm';
import { rotuloDaFormaDoCaixa } from './apuracao-do-caixa';
import { formaDoCaixa } from './forma-do-caixa';
import { rotuloSenha } from './senha-origem';
import { vendasQueContam } from './vendas-que-contam';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * AS VENDAS DE UM TURNO — o que o PRESIDENTE vê em Relatórios › Turnos (pedido do dono, 29/12/2026: "ele ver o turno e o
 * faturamento total, as vendas registradas naquele turno, além dos detalhes que já mostram do fechamento… porém não sair esse
 * valor total na impressão de fechamento"). Só a tela do presidente usa; o papel e a tela de fechar o caixa não mudam.
 *
 * O fechamento só conhece o que passou pela gaveta. A venda paga no aplicativo, no Pix do cardápio ou no totem não passa: na
 * noite de 28/12, 28 entregas (R$ 1.252) não estavam em turno nenhum. A venda aqui é a de `common/vendas-que-contam.ts` — a mesma
 * dos Relatórios de vendas, sem a gorjeta —, e cada uma entra em UM turno só, para a soma dos turnos não contar nada em dobro:
 *   • a que foi recebida num caixa é do turno que a recebeu (o último recebimento que não foi desfeito);
 *   • a que não passou por caixa nenhum é do turno que estava aberto na hora dela — a entrega, do caixa do delivery; o balcão, a
 *     mesa, a retirada e o totem, do PDV. Com dois abertos, o que abriu primeiro; sem nenhum aberto, o mais próximo, até 12 horas.
 *     A loja que não abriu o caixa daquela frente fica com o da outra.
 */
const LIMITE_DO_TURNO_VIZINHO = '12 hours';

const entradaDeVenda = (l: string): SQL => {
  const t = sql.raw(l);
  return sql`${t}.tipo = 'entrada' and ${t}.estorno_de is null and coalesce(${t}.categoria, '') not in ('sangria', 'suprimento')
     and not exists (select 1 from lancamento_caixa e where e.comanda_id = ${t}.comanda_id and e.estorno_de = ${t}.id)`;
};

/**
 * Uma linha por venda dos turnos pedidos: `sessao`, `no_caixa` (recebida no caixa do turno), `a_receber` (o pedido que ainda não
 * foi pago), `onde`, `plataforma`, `numero`, `senha`, `quando`, `fat`, `gorj`, `forma_do_pedido` e `comanda_id`.
 */
function vendasDosTurnos(tenantId: string, ids: string[]): SQL {
  const alvo = sql`(select id from alvo)`;
  return sql`
    with alvo as materialized (
      select s.id, s.aberta_em, s.fechada_em from caixa_sessao s
       where s.tenant_id = ${tenantId} and s.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
    ),
    janela as materialized (
      select min(aberta_em) - interval '${sql.raw(LIMITE_DO_TURNO_VIZINHO)}' as de,
             max(coalesce(fechada_em, now())) + interval '${sql.raw(LIMITE_DO_TURNO_VIZINHO)}' as ate
        from alvo
    ),
    vizinhos as materialized (
      select s.id, s.unidade_id, s.origem, s.aberta_em, coalesce(s.fechada_em, now()) as ate
        from caixa_sessao s
       where s.tenant_id = ${tenantId}
         and s.aberta_em <= (select ate from janela) and coalesce(s.fechada_em, now()) >= (select de from janela)
    ),
    recebida as materialized (
      select distinct on (l.comanda_id) l.comanda_id, l.sessao_id
        from lancamento_caixa l
       where l.tenant_id = ${tenantId} and l.sessao_id is not null and ${entradaDeVenda('l')}
         and l.comanda_id in (select x.comanda_id from lancamento_caixa x
                               where x.tenant_id = ${tenantId} and x.sessao_id in ${alvo} and x.comanda_id is not null)
       order by l.comanda_id, l.created_at desc, l.id desc
    ),
    no_caixa as (
      select v.*, r.sessao_id as sessao
        from (${vendasQueContam({
          tenantId,
          unidade: null,
          periodo: (col) => sql`${sql.raw(col.startsWith('pe.') ? 'pe.comanda_id' : 'c.id')} in (select comanda_id from recebida where sessao_id in ${alvo})`,
        })}) v
        join recebida r on r.comanda_id = v.comanda_id
    ),
    sem_caixa as materialized (
      select v.*, coalesce(p.unidade_id, k.unidade_id) as loja, (v.origem = 'canal' and p.tipo is distinct from 'retirada') as entrega
        from (${vendasQueContam({
          tenantId,
          unidade: null,
          periodo: (col) => sql`${sql.raw(col)} >= (select de from janela) and ${sql.raw(col)} <= (select ate from janela)`,
        })}) v
        left join pedido_externo p on p.id = v.pedido_id
        left join comanda k on k.id = v.comanda_id
       where not exists (select 1 from lancamento_caixa l
                          where l.comanda_id = v.comanda_id and l.sessao_id is not null and ${entradaDeVenda('l')})
    ),
    fora as (
      select v.*, dona.id as sessao
        from sem_caixa v
       cross join lateral (
          select s.id
            from vizinhos s
           cross join lateral (select case when s.aberta_em > v.quando then s.aberta_em - v.quando
                                           when s.ate < v.quando then v.quando - s.ate
                                           else interval '0' end as longe) d
           where d.longe <= interval '${sql.raw(LIMITE_DO_TURNO_VIZINHO)}'
             and (s.unidade_id is null or v.loja is null or s.unidade_id = v.loja)
           order by (s.origem = 'delivery') <> v.entrega, d.longe, s.aberta_em, s.id
           limit 1) dona
       where dona.id in ${alvo}
    )
    select t.sessao, t.no_caixa, t.comanda_id, t.quando, t.fat, t.gorj, t.plataforma,
           case when t.origem = 'canal' then (case when p.tipo = 'retirada' then 'retirada' else 'entrega' end)
                when k.senha_prefixo = 'T' then 'totem'
                when t.canal = 'mesa' then 'mesa'
                else 'balcao' end as onde,
           p.numero, k.senha_prefixo as prefixo, k.senha, k.mesa, p.forma_pagamento as forma_do_pedido,
           (not t.no_caixa and t.origem = 'canal' and p.pago is not true and p.status <> 'concluido') as a_receber
      from (select sessao, true as no_caixa, origem, comanda_id, pedido_id, canal, plataforma, quando, fat, gorj from no_caixa
            union all
            select sessao, false, origem, comanda_id, pedido_id, canal, plataforma, quando, fat, gorj from fora) t
      left join pedido_externo p on p.id = t.pedido_id
      left join comanda k on k.id = t.comanda_id`;
}

export type OndeFoiAVenda = 'balcao' | 'mesa' | 'totem' | 'retirada' | 'entrega';
/** Quantas vendas e quanto valem, em reais. */
export type Parte = { vendas: number; valor: number };
export type ResumoDoTurno = {
  sessaoId: string;
  /** O faturamento do turno (sem a taxa de serviço do garçom, que é da equipe). */
  total: Parte;
  noCaixa: Parte;
  foraDoCaixa: Parte;
  aReceber: Parte;
  gorjeta: number;
};
export type VendaDoTurno = {
  chave: string;
  onde: OndeFoiAVenda;
  plataforma: string | null;
  /** O número do pedido, a senha ou a mesa — o que a loja usa para achar a venda. */
  numero: string | null;
  quando: string;
  valor: number;
  formas: string[];
  noCaixa: boolean;
  aReceber: boolean;
};

const linhasDe = (r: any): any[] => r?.rows ?? r ?? [];
const reais = (v: unknown): number => Math.round((Number(v) || 0) * 100) / 100;

/** O resumo de vários turnos numa consulta só (a lista mostra até 300). O turno sem venda nenhuma vem zerado. */
export async function resumoDasVendasDosTurnos(db: any, tenantId: string, ids: string[]): Promise<ResumoDoTurno[]> {
  if (!ids.length) return [];
  const r = await db.execute(sql`
    select v.sessao::text as sessao, count(*)::int as n, sum(v.fat) as fat, sum(v.gorj) as gorj,
           count(*) filter (where v.no_caixa)::int as n_caixa, sum(v.fat) filter (where v.no_caixa) as fat_caixa,
           count(*) filter (where not v.no_caixa and not v.a_receber)::int as n_fora,
           sum(v.fat) filter (where not v.no_caixa and not v.a_receber) as fat_fora,
           count(*) filter (where v.a_receber)::int as n_receber, sum(v.fat) filter (where v.a_receber) as fat_receber
      from (${vendasDosTurnos(tenantId, ids)}) v
     group by v.sessao`);
  const por = new Map(linhasDe(r).map((x) => [String(x.sessao), x]));
  return ids.map((id) => {
    const x = por.get(id);
    return {
      sessaoId: id,
      total: { vendas: x?.n ?? 0, valor: reais(x?.fat) },
      noCaixa: { vendas: x?.n_caixa ?? 0, valor: reais(x?.fat_caixa) },
      foraDoCaixa: { vendas: x?.n_fora ?? 0, valor: reais(x?.fat_fora) },
      aReceber: { vendas: x?.n_receber ?? 0, valor: reais(x?.fat_receber) },
      gorjeta: reais(x?.gorj),
    };
  });
}

/** As vendas de um turno, da mais nova para a mais antiga, com a forma de cada uma como o caixa a conhece. */
export async function vendasDoTurno(db: any, tenantId: string, sessaoId: string): Promise<VendaDoTurno[]> {
  const r = await db.execute(sql`
    select v.*, (select array_agg(distinct l.forma) from lancamento_caixa l
                  where l.comanda_id = v.comanda_id and l.forma is not null and ${entradaDeVenda('l')}) as formas
      from (${vendasDosTurnos(tenantId, [sessaoId])}) v
     order by v.quando desc, v.numero desc nulls last, v.comanda_id`);
  return linhasDe(r).map((x, i) => {
    const cruas: string[] = (x.formas ?? []).length ? x.formas : x.forma_do_pedido ? [x.forma_do_pedido] : [];
    const formas = [...new Set(cruas.map((f) => formaDoCaixa(f)))].filter((f) => f !== 'a_receber').map((f) => rotuloDaFormaDoCaixa(f));
    const senha = rotuloSenha(x.senha, x.prefixo) || null;
    return {
      chave: `${x.comanda_id ?? 'pedido'}-${x.numero ?? i}`,
      onde: x.onde,
      plataforma: x.plataforma ?? null,
      numero: x.numero != null ? `#${x.numero}` : x.onde === 'mesa' && x.mesa ? String(x.mesa) : senha,
      quando: new Date(x.quando).toISOString(),
      valor: reais(x.fat),
      formas: formas.sort((a, b) => a.localeCompare(b, 'pt-BR')),
      noCaixa: x.no_caixa === true,
      aReceber: x.a_receber === true,
    };
  });
}
