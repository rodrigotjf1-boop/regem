import { sql, type SQL } from 'drizzle-orm';
import { sqlSemLogisticaDoCanal } from '../modules/entregador/modo-entrega';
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
 * O fechamento só conhece o que passou pelo caixa. O pagamento online (o do aplicativo e o Pix do cardápio) e o cartão no totem não
 * passam: na noite de 28/12, 28 entregas não estavam em turno nenhum. A venda aqui é a de `common/vendas-que-contam.ts` — a mesma
 * dos Relatórios de vendas, sem a gorjeta —, e cada uma entra em UM turno só, para a soma dos turnos não contar nada em dobro:
 *   • a que foi recebida num caixa é do turno que a recebeu (o último recebimento que não foi desfeito);
 *   • a que não passou por caixa nenhum é do turno que estava aberto na hora dela — a entrega, do caixa do delivery; o balcão, a
 *     mesa, a retirada e o totem, do PDV. Com dois abertos, o que abriu primeiro; sem nenhum aberto, o mais próximo, até 12 horas.
 *     A loja que não abriu o caixa daquela frente fica com o da outra.
 *
 * O VALOR de cada parte é o do dinheiro, não o da venda inteira: a venda recebida no caixa pode ter uma parte que o aplicativo paga
 * (o cupom que o iFood banca, o sinal pago antes) — essa parte é online — ou que foi no Pix transferido, direto para o dono.
 *
 * SEM PAGAMENTO REGISTRADO (ERR-2110): o pedido que tinha valor a receber e foi concluído sem ninguém dizer como foi pago — até
 * 30/12/2026, o aplicativo dava a entrega por terminada e o Regem concluía junto, com o dinheiro ainda na mão do entregador. Aparecia
 * aqui como "pagamento online", que não foi. A entrega feita pelo entregador do iFood ou da 99 não entra: quem recebeu foi ele.
 */
const LIMITE_DO_TURNO_VIZINHO = '12 hours';

const entradaDeVenda = (l: string): SQL => {
  const t = sql.raw(l);
  return sql`${t}.tipo = 'entrada' and ${t}.estorno_de is null and coalesce(${t}.categoria, '') not in ('sangria', 'suprimento')
     and not exists (select 1 from lancamento_caixa e where e.comanda_id = ${t}.comanda_id and e.estorno_de = ${t}.id)`;
};

/**
 * Uma linha por venda dos turnos pedidos: `sessao`, `no_caixa` (recebida no caixa do turno), `a_receber` (o pedido que ainda não
 * foi pago), `sem_registro` (concluído sem ninguém registrar o pagamento), `onde`, `plataforma`, `numero`, `senha`, `quando`, `fat`, `gorj`, `forma_do_pedido`, `comanda_id` e quanto do `fat`
 * foi `online` e quanto foi `direto` (o Pix transferido). O resto da venda recebida no caixa passou por ele.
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
    select x.*,
           case when x.a_receber then 0
                when x.no_caixa or x.sem_registro then greatest(0, least(x.fat - x.direto, x.fat + x.gorj - x.na_porta))
                -- a venda da loja sem caixa é a do totem: o PDV não vende com o caixa fechado
                when x.do_canal and x.onde <> 'totem' then x.fat
                else 0 end as online
      from (select y.*, (y.concluido_sem_pagar and y.na_porta > 0) as sem_registro
      from (
    select t.sessao, t.no_caixa, t.comanda_id, t.quando, t.fat, t.gorj, t.plataforma, (t.origem = 'canal') as do_canal,
           -- o que o cliente deve na loja ou na porta: o total menos o que o canal diz que já foi pago; a venda da loja, tudo
           case when t.origem = 'canal' then coalesce(p.total, 0) - coalesce((
                  select sum((g->>'valor')::numeric) from jsonb_array_elements(case when jsonb_typeof(p.pagamentos) = 'array' then p.pagamentos else '[]'::jsonb end) g
                   where g->>'prepago' = 'true'), 0)
                else t.fat + t.gorj end as na_porta,
           case when t.no_caixa then least(t.fat, coalesce((
                  select sum(l.valor) from lancamento_caixa l
                   where l.comanda_id = t.comanda_id and l.sessao_id is not null and ${entradaDeVenda('l')}
                     and l.forma ~* '^ *pix[ _-]+transferido *$'), 0)) else 0 end as direto,
           case when t.plataforma in ('totem', 'gogem') then 'totem'
                when t.origem = 'canal' then (case when p.tipo = 'retirada' then 'retirada' else 'entrega' end)
                when k.senha_prefixo = 'T' then 'totem'
                when t.canal = 'mesa' then 'mesa'
                else 'balcao' end as onde,
           p.numero, k.senha_prefixo as prefixo, k.senha, k.mesa, p.forma_pagamento as forma_do_pedido,
           (not t.no_caixa and t.origem = 'canal' and p.pago is not true and p.status <> 'concluido') as a_receber,
           -- quem entrega sai do raw do canal: só se lê dele o que chega ao fim deste case
           case when t.no_caixa or t.origem <> 'canal' or t.plataforma in ('totem', 'gogem') or p.pago is true or p.status <> 'concluido' then false
                else ${sqlSemLogisticaDoCanal('p')} end as concluido_sem_pagar
      from (select sessao, true as no_caixa, origem, comanda_id, pedido_id, canal, plataforma, quando, fat, gorj from no_caixa
            union all
            select sessao, false, origem, comanda_id, pedido_id, canal, plataforma, quando, fat, gorj from fora) t
      left join pedido_externo p on p.id = t.pedido_id
      left join comanda k on k.id = t.comanda_id) y) x`;
}

export type OndeFoiAVenda = 'balcao' | 'mesa' | 'totem' | 'retirada' | 'entrega';
/** Quantas vendas e quanto valem, em reais. */
export type Parte = { vendas: number; valor: number };
export type ResumoDoTurno = {
  sessaoId: string;
  /** O faturamento do turno (sem a taxa de serviço do garçom, que é da equipe). As partes abaixo somam este valor. */
  total: Parte;
  /** O que entrou neste caixa: dinheiro, maquininha e QR Code. */
  noCaixa: Parte;
  /** Pago no aplicativo (iFood, 99, Anota AI) ou no Pix do cardápio, antes de a entrega sair. */
  online: Parte;
  /** Quanto do `online` é parte de uma venda recebida no caixa (o cupom que o aplicativo banca, o sinal pago antes). */
  onlineDasDoCaixa: number;
  noTotem: Parte;
  /** O Pix transferido: foi direto para a conta do dono. */
  pixTransferido: Parte;
  aReceber: Parte;
  /** Tinha valor a receber e foi concluído sem ninguém registrar o pagamento (a parte que o aplicativo paga fica no `online`). */
  semRegistro: Parte;
  gorjeta: number;
  /** Tudo o que não passou pelo caixa. Só para a tela que ficou aberta desde antes de 29/12/2026, que ainda lê este nome. */
  foraDoCaixa: Parte;
};
/** Por onde a venda foi paga. A que teve mais de um lugar fica no caixa, com a parte online ao lado. */
export type OndeFoiPaga = 'caixa' | 'online' | 'totem' | 'pix_transferido' | 'a_receber' | 'sem_registro';
export type VendaDoTurno = {
  chave: string;
  onde: OndeFoiAVenda;
  plataforma: string | null;
  /** O número do pedido, a senha ou a mesa — o que a loja usa para achar a venda. */
  numero: string | null;
  quando: string;
  valor: number;
  formas: string[];
  paga: OndeFoiPaga;
  /** Quanto do valor foi pago online. */
  online: number;
  noCaixa: boolean;
  aReceber: boolean;
};

const linhasDe = (r: any): any[] => r?.rows ?? r ?? [];
const reais = (v: unknown): number => Math.round((Number(v) || 0) * 100) / 100;

/** Por onde foi paga, da linha `v` de `vendasDosTurnos`. */
const PAGA = sql`case when v.a_receber then 'a_receber'
                      when v.sem_registro and v.fat - v.online > 0 then 'sem_registro'
                      when not v.no_caixa then (case when v.do_canal and v.onde <> 'totem' then 'online' else 'totem' end)
                      when v.fat - v.online - v.direto > 0 or v.online + v.direto = 0 then 'caixa'
                      when v.direto > 0 then 'pix_transferido'
                      else 'online' end`;

/** O resumo de vários turnos numa consulta só (a lista mostra até 300). O turno sem venda nenhuma vem zerado. */
export async function resumoDasVendasDosTurnos(db: any, tenantId: string, ids: string[]): Promise<ResumoDoTurno[]> {
  if (!ids.length) return [];
  const r = await db.execute(sql`
    select v.sessao::text as sessao, count(*)::int as n, sum(v.fat) as fat, sum(v.gorj) as gorj,
           count(*) filter (where v.paga = 'caixa')::int as n_caixa, sum(v.fat - v.online - v.direto) filter (where v.no_caixa) as fat_caixa,
           count(*) filter (where v.paga = 'online')::int as n_online, sum(v.online) as fat_online,
           sum(v.online) filter (where v.no_caixa and v.paga <> 'online') as online_do_caixa,
           count(*) filter (where v.paga = 'sem_registro')::int as n_registro, sum(v.fat - v.online) filter (where v.paga = 'sem_registro') as fat_registro,
           count(*) filter (where v.paga = 'totem')::int as n_totem, sum(v.fat) filter (where v.paga = 'totem') as fat_totem,
           count(*) filter (where v.paga = 'pix_transferido')::int as n_direto, sum(v.direto) as fat_direto,
           count(*) filter (where v.a_receber)::int as n_receber, sum(v.fat) filter (where v.a_receber) as fat_receber
      from (select v.*, ${PAGA} as paga from (${vendasDosTurnos(tenantId, ids)}) v) v
     group by v.sessao`);
  const por = new Map(linhasDe(r).map((x) => [String(x.sessao), x]));
  return ids.map((id) => {
    const x = por.get(id);
    const parte = (nome: string): Parte => ({ vendas: x?.[`n_${nome}`] ?? 0, valor: reais(x?.[`fat_${nome}`]) });
    const [online, noTotem, pixTransferido, semRegistro] = [parte('online'), parte('totem'), parte('direto'), parte('registro')];
    return {
      sessaoId: id,
      total: { vendas: x?.n ?? 0, valor: reais(x?.fat) },
      noCaixa: parte('caixa'),
      online,
      onlineDasDoCaixa: reais(x?.online_do_caixa),
      noTotem,
      pixTransferido,
      aReceber: parte('receber'),
      semRegistro,
      gorjeta: reais(x?.gorj),
      foraDoCaixa: {
        vendas: online.vendas + noTotem.vendas + pixTransferido.vendas + semRegistro.vendas,
        valor: reais(online.valor + noTotem.valor + pixTransferido.valor + semRegistro.valor),
      },
    };
  });
}

/** As vendas de um turno, da mais nova para a mais antiga, com a forma de cada uma como o caixa a conhece. */
export async function vendasDoTurno(db: any, tenantId: string, sessaoId: string): Promise<VendaDoTurno[]> {
  const r = await db.execute(sql`
    select v.*, ${PAGA} as paga, (select array_agg(distinct l.forma) from lancamento_caixa l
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
      paga: x.paga,
      online: reais(x.online),
      noCaixa: x.no_caixa === true,
      aReceber: x.a_receber === true,
    };
  });
}
