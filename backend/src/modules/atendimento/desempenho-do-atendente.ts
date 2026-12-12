/* eslint-disable @typescript-eslint/no-explicit-any */
import { sql, type SQL } from 'drizzle-orm';
import { FUSO_SQL } from '../../common/fuso-sql';
import { sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { sqlChaveTelefone } from '../../common/telefone-chave';
import { custoEstimadoUsd, MODELO_MAIS_CARO, type UsoDaChamada } from '../ia/ia.regras';
import { NIVEIS, type Nivel } from '../../common/triagem';

// O DESEMPENHO DO ATENDENTE VIRTUAL (fase D1 — protótipo `mockups/regem-desempenho-atendente.html`, versão 2 APROVADA pelo
// dono em 01/12/2026; pedido dele: "todos os dados para análise do funcionamento do atendente"). Sem migration: tudo sai do que
// já é gravado. Cada bloco é uma consulta À PARTE — uma que falha (a tabela só da nuvem num banco de loja, um erro) vira "não
// medido" (null), nunca zero (V37: a tela separa "vazio" de "não li"). De onde vem cada número (a vista "De onde vem cada
// número" do protótipo):
//  • negócio (qualquer período, POR LOJA): os pedidos do robô (`client_ref` "robo-whatsapp-…"), as mudanças do robô
//    (`pedido_alteracao` origem "robo", aplicada — pelos campos do `mudanca`), os cancelamentos pelo cliente (o motivo
//    "Cancelado pelo cliente (WhatsApp)"), o funil da conferência (`pedido_trava`, mig 517) e os casos que o atendente abriu
//    (`atendimento_chamado` com o resumo do robô — `detalhe.robo`);
//  • D2 (mig 544): as RESPOSTAS — respondidas, falhas, o tempo e os áudios recebidos — em qualquer período e POR LOJA: a parte
//    recente pela resposta (`atendente_resposta`, a loja pelo cardápio da conversa), a de antes do corte pelo contador diário
//    (`atendente_dia`, gravado pela rotina `contador-do-atendente.ts`);
//  • da EMPRESA e só dos últimos 30 dias (o que a nuvem guarda): as conversas e os clientes distintos (`whatsapp_do_robo` — os
//    dois provedores; contar cliente distinto num período longo pediria guardar quem é o cliente, e a DS-4 pede "sem texto de
//    cliente"), as respostas em áudio (`atendente_turno`), os carrinhos;
//  • da empresa, qualquer período: o custo da IA do atendente (`ia_uso_dia`, recurso "atendente"); as fotos, 3 dias.
// D3: o uso por empresa no Console da DMS (`usoDoAtendentePorEmpresa`), só números.

/** O que a nuvem guarda das conversas e das respostas do atendente (`whatsapp_do_robo`, `atendente_resposta` — 30 dias). */
export const DIAS_DAS_CONVERSAS = 30;
/** O que a nuvem guarda das fotos lidas (`robo_foto_lida` — 3 dias). */
export const DIAS_DAS_FOTOS = 3;
/** O período personalizado: até 13 meses (o histórico da fase D2). */
export const MAX_DIAS_DO_PERIODO = 400;

export type PeriodoDoAtendente = { tipo: '7' | '30' | 'mes' | 'ant' } | { tipo: 'pers'; de: string; ate: string };

const DIA_E_HORA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/**
 * O período pedido pela tela: os atalhos dos Números (7 e 30 dias, este mês, o mês passado) ou o "Personalizar" (DS-7) com o
 * dia e a HORA de início e de fim na hora da loja ("2026-11-29T19:00"). O fim depois do início, até 13 meses; o fim pode ser no
 * dia seguinte (o turno que passa da meia-noite). Sem período: os últimos 7 dias.
 */
export function lerPeriodoDoAtendente(q: { periodo?: unknown; de?: unknown; ate?: unknown }): PeriodoDoAtendente | { erro: string } {
  const p = String(q?.periodo ?? '7');
  if (p === '7' || p === '30' || p === 'mes' || p === 'ant') return { tipo: p };
  if (p !== 'pers') return { tipo: '7' };
  const de = String(q?.de ?? '');
  const ate = String(q?.ate ?? '');
  if (!DIA_E_HORA.test(de) || !DIA_E_HORA.test(ate)) return { erro: 'Escolha o dia e a hora de início e de fim.' };
  const a = Date.parse(`${de}:00Z`);
  const b = Date.parse(`${ate}:00Z`);
  // "30 de fevereiro" e "25:00" não são datas: a volta tem de dar o mesmo texto (o `Date` empurraria para o dia seguinte)
  const volta = (ms: number) => (Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 16) : '');
  if (volta(a) !== de || volta(b) !== ate) return { erro: 'Escolha o dia e a hora de início e de fim.' };
  if (b <= a) return { erro: 'O fim tem de ser depois do início.' };
  if (b - a > MAX_DIAS_DO_PERIODO * 86_400_000) return { erro: `O período vai até ${MAX_DIAS_DO_PERIODO} dias.` };
  return { tipo: 'pers', de, ate };
}

/** O início e o fim do período como expressões SQL (instantes), na hora da loja. */
export function limitesSql(p: PeriodoDoAtendente): { de: SQL; ate: SQL } {
  const mes = sql`(date_trunc('month', now() at time zone ${FUSO_SQL}) at time zone ${FUSO_SQL})`;
  if (p.tipo === 'pers') return { de: sql`(${p.de}::timestamp at time zone ${FUSO_SQL})`, ate: sql`(${p.ate}::timestamp at time zone ${FUSO_SQL})` };
  if (p.tipo === '7') return { de: sql`now() - interval '7 days'`, ate: sql`now()` };
  if (p.tipo === '30') return { de: sql`now() - interval '30 days'`, ate: sql`now()` };
  if (p.tipo === 'mes') return { de: mes, ate: sql`now()` };
  return { de: sql`(date_trunc('month', (now() at time zone ${FUSO_SQL}) - interval '1 month') at time zone ${FUSO_SQL})`, ate: mes };
}

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const num = (v: unknown) => (v == null ? 0 : Number(v) || 0);
/** Tabela ou coluna que não existe neste banco (a tabela só da nuvem): "não medido". */
export const naoExiste = (e: any) => e?.code === '42P01' || e?.code === '42703';

/** Os instantes do período já calculados (o banco decide "agora" e o mês — um relógio só para todos os blocos). */
export type Janela = { de: string; ate: string };

// ───────────────────────── negócio: por loja, qualquer período ─────────────────────────

export type NegocioDoAtendente = {
  pedidos: { quantos: number; centavos: number };
  mudancas: { total: number; itens: number; troco: number; endereco: number; observacao: number; tipo: number };
  cancelamentos: number;
  funil: { enviadas: number; confirmadas: number; desistiu: number; venceu: number; liberadas: number };
};

/**
 * O que o atendente resolveu sozinho no período e na loja (V4: o pedido sem loja entra em todas): os pedidos que ele registrou
 * (não cancelados), as mudanças APLICADAS por tipo (uma alteração pode mudar mais de uma coisa — o troco junto do item; o
 * endereço que veio com a troca de tipo conta como a troca), os cancelamentos pelo cliente e o funil da conferência (as travas
 * da mudança — a do cancelamento fica de fora).
 */
// As condições de cada número, num lugar só: a CONTAGEM e a LISTA da gaveta usam a mesma (V74 — a gaveta nunca mostra outro
// conjunto do que o número diz).
const ondePedidosDoRobo = (t: string, u: string | null, j: Janela) =>
  sql`p.tenant_id = ${t}::uuid and p.client_ref like 'robo-whatsapp-%' and p.status <> 'cancelado'
      and p.criado_em >= ${j.de}::timestamptz and p.criado_em < ${j.ate}::timestamptz ${sqlUnidadeOuRede('p.unidade_id', u)}`;
const ondeCanceladosPeloCliente = (t: string, u: string | null, j: Janela) =>
  sql`p.tenant_id = ${t}::uuid and p.motivo_cancelamento like 'Cancelado pelo cliente (WhatsApp)%'
      and p.cancelado_em >= ${j.de}::timestamptz and p.cancelado_em < ${j.ate}::timestamptz ${sqlUnidadeOuRede('p.unidade_id', u)}`;
const ondeMudancasDoRobo = (t: string, u: string | null, j: Janela) =>
  sql`a.tenant_id = ${t}::uuid and a.origem = 'robo' and a.situacao = 'aplicada'
      and a.created_at >= ${j.de}::timestamptz and a.created_at < ${j.ate}::timestamptz ${sqlUnidadeOuRede('a.unidade_id', u)}`;
const ondeCasosDoAtendente = (t: string, u: string | null, j: Janela) =>
  sql`ch.tenant_id = ${t}::uuid and ch.detalhe ? 'robo'
      and ch.criado_em >= ${j.de}::timestamptz and ch.criado_em < ${j.ate}::timestamptz ${sqlUnidadeOuRede('ch.unidade_id', u)}`;

export async function negocioDoAtendente(db: any, tenantId: string, unidade: string | null, j: Janela): Promise<NegocioDoAtendente> {
  const r: any = await db.execute(sql`
    select
      (select count(*)::int from pedido_externo p where ${ondePedidosDoRobo(tenantId, unidade, j)}) as "pedidos",
      (select coalesce(sum(round(p.total * 100)), 0)::bigint from pedido_externo p where ${ondePedidosDoRobo(tenantId, unidade, j)}) as "centavos",
      (select count(*)::int from pedido_externo p where ${ondeCanceladosPeloCliente(tenantId, unidade, j)}) as "cancelamentos"`);
  const p = linhas(r)[0] ?? {};
  const m: any = await db.execute(sql`
    select count(*)::int as total,
           count(*) filter (where jsonb_array_length(case when jsonb_typeof(a.mudanca -> 'itens') = 'array' then a.mudanca -> 'itens' else '[]'::jsonb end) > 0)::int as itens,
           count(*) filter (where jsonb_typeof(a.mudanca -> 'troco') = 'object')::int as troco,
           count(*) filter (where jsonb_typeof(a.mudanca -> 'endereco') = 'object' and jsonb_typeof(a.mudanca -> 'tipo') is distinct from 'object')::int as endereco,
           count(*) filter (where jsonb_typeof(a.mudanca -> 'observacao') = 'object')::int as observacao,
           count(*) filter (where jsonb_typeof(a.mudanca -> 'tipo') = 'object')::int as tipo
      from pedido_alteracao a
     where ${ondeMudancasDoRobo(tenantId, unidade, j)}`);
  const ms = linhas(m)[0] ?? {};
  const f: any = await db.execute(sql`
    select count(*)::int as enviadas,
           count(*) filter (where t.situacao = 'confirmada')::int as confirmadas,
           count(*) filter (where t.situacao = 'desistiu')::int as desistiu,
           count(*) filter (where t.situacao = 'vencida')::int as venceu,
           count(*) filter (where t.situacao = 'liberada')::int as liberadas
      from pedido_trava t
     where t.tenant_id = ${tenantId}::uuid and t.quer <> 'Cancelar o pedido'
       and t.created_at >= ${j.de}::timestamptz and t.created_at < ${j.ate}::timestamptz ${sqlUnidadeOuRede('t.unidade_id', unidade)}`);
  const fs = linhas(f)[0] ?? {};
  return {
    pedidos: { quantos: num(p.pedidos), centavos: num(p.centavos) },
    mudancas: { total: num(ms.total), itens: num(ms.itens), troco: num(ms.troco), endereco: num(ms.endereco), observacao: num(ms.observacao), tipo: num(ms.tipo) },
    cancelamentos: num(p.cancelamentos),
    funil: { enviadas: num(fs.enviadas), confirmadas: num(fs.confirmadas), desistiu: num(fs.desistiu), venceu: num(fs.venceu), liberadas: num(fs.liberadas) },
  };
}

// ───────────────────────── a equipe: por loja, qualquer período ─────────────────────────

export type EquipeDoAtendente = {
  total: number;
  porTipo: { tipo: string; casos: number }[];
  porNivel: { nivel: Nivel | null; casos: number }[];
  pegouEmSegMediana: number | null;
  gerenteAvisado: number;
  porDia: { dia: string; casos: number }[];
};

/**
 * Os casos que o ATENDENTE abriu para a equipe no período e na loja (V4): os que levam o resumo do robô (`detalhe.robo` — o
 * "Motivo / Quer / Já fiz" que ele escreve; o porteiro do comprovante e o caminho de falha também). Por tipo, pelo nível da
 * triagem gravado (null = antes da triagem), o tempo até alguém pegar (mediana), o gerente avisado e por dia (na hora da loja).
 */
export async function equipeDoAtendente(db: any, tenantId: string, unidade: string | null, j: Janela): Promise<EquipeDoAtendente> {
  const base = sql`from atendimento_chamado ch where ${ondeCasosDoAtendente(tenantId, unidade, j)}`;
  const [t, n, d, s] = await Promise.all([
    db.execute(sql`select ch.tipo, count(*)::int as casos ${base} group by ch.tipo order by casos desc, ch.tipo`),
    db.execute(sql`select ch.nivel, count(*)::int as casos ${base} group by ch.nivel`),
    db.execute(sql`select to_char((ch.criado_em at time zone ${FUSO_SQL})::date, 'YYYY-MM-DD') as dia, count(*)::int as casos ${base} group by 1 order by 1`),
    db.execute(sql`select count(*)::int as total,
                          percentile_cont(0.5) within group (order by extract(epoch from (ch.pego_em - ch.criado_em))) filter (where ch.pego_em is not null) as mediana,
                          count(*) filter (where ch.detalhe ? 'escalado')::int as avisado
                     ${base}`),
  ]);
  const so = linhas(s)[0] ?? {};
  const niveis = new Map<number | null, number>();
  for (const l of linhas(n)) niveis.set(l.nivel == null ? null : Number(l.nivel), num(l.casos));
  return {
    total: num(so.total),
    porTipo: linhas(t).map((l) => ({ tipo: String(l.tipo ?? 'outro'), casos: num(l.casos) })),
    porNivel: [...NIVEIS.map((nv) => ({ nivel: nv as Nivel | null, casos: niveis.get(nv) ?? 0 })), ...(niveis.get(null) ? [{ nivel: null, casos: niveis.get(null)! }] : [])],
    pegouEmSegMediana: so.mediana == null ? null : Math.round(Number(so.mediana)),
    gerenteAvisado: num(so.avisado),
    porDia: linhas(d).map((l) => ({ dia: String(l.dia), casos: num(l.casos) })),
  };
}

// ───────────────────────── as conversas: da empresa, 30 dias ─────────────────────────

export type ConversasDoAtendente = {
  conversas: number;
  clientes: number;
  passaram: number;
  comAcao: number;
  porDia: { dia: string; conversas: number; passaram: number }[];
  pico: { diaDaSemana: number; hora: number; conversas: number } | null;
};

/**
 * As conversas que o atendente conduziu (DS-2: um cliente num dia em que o atendente respondeu — `whatsapp_do_robo`, os dois
 * provedores e os dois motores), os clientes, as que passaram à equipe (o mesmo cliente com um caso do atendente no mesmo dia),
 * as que tiveram ação (pedido, mudança ou cancelamento no mesmo dia), por dia e o pico (o dia da semana e a hora com mais
 * conversas). Da EMPRESA e só da parte do período dentro dos últimos 30 dias (o que a nuvem guarda).
 */
export async function conversasDoAtendente(db: any, tenantId: string, j: Janela): Promise<ConversasDoAtendente> {
  const desde = sql`greatest(${j.de}::timestamptz, now() - make_interval(days => ${DIAS_DAS_CONVERSAS}))`;
  const dia = (col: SQL) => sql`((${col}) at time zone ${FUSO_SQL})::date`;
  const r: any = await db.execute(sql`
    with c as (
      select distinct ${sqlChaveTelefone(sql`w.telefone`)} as tel, ${dia(sql`w.criado_em`)} as dia
        from whatsapp_do_robo w
       where w.tenant_id = ${tenantId}::uuid and w.telefone is not null and w.criado_em >= ${desde} and w.criado_em < ${j.ate}::timestamptz
    ), e as (
      select distinct ${sqlChaveTelefone(sql`ch.telefone`)} as tel, ${dia(sql`ch.criado_em`)} as dia
        from atendimento_chamado ch
       where ch.tenant_id = ${tenantId}::uuid and ch.detalhe ? 'robo' and ch.criado_em >= ${desde} and ch.criado_em < ${j.ate}::timestamptz
    ), a as (
      select distinct ${sqlChaveTelefone(sql`p.cliente_telefone`)} as tel, ${dia(sql`p.criado_em`)} as dia
        from pedido_externo p
       where p.tenant_id = ${tenantId}::uuid and p.client_ref like 'robo-whatsapp-%' and p.criado_em >= ${desde} and p.criado_em < ${j.ate}::timestamptz
      union
      select distinct ${sqlChaveTelefone(sql`p.cliente_telefone`)}, ${dia(sql`x.created_at`)}
        from pedido_alteracao x join pedido_externo p on p.id = x.pedido_id and p.tenant_id = x.tenant_id
       where x.tenant_id = ${tenantId}::uuid and x.origem = 'robo' and x.situacao = 'aplicada' and x.created_at >= ${desde} and x.created_at < ${j.ate}::timestamptz
      union
      select distinct ${sqlChaveTelefone(sql`p.cliente_telefone`)}, ${dia(sql`p.cancelado_em`)}
        from pedido_externo p
       where p.tenant_id = ${tenantId}::uuid and p.motivo_cancelamento like 'Cancelado pelo cliente (WhatsApp)%'
         and p.cancelado_em >= ${desde} and p.cancelado_em < ${j.ate}::timestamptz
    )
    select to_char(c.dia, 'YYYY-MM-DD') as dia, count(*)::int as conversas,
           count(*) filter (where e.tel is not null)::int as passaram,
           count(*) filter (where e.tel is null and a.tel is not null)::int as "comAcao",
           count(distinct c.tel)::int as clientes
      from c
      left join e on e.tel = c.tel and e.dia = c.dia
      left join (select distinct tel, dia from a) a on a.tel = c.tel and a.dia = c.dia
     group by c.dia
     order by c.dia`);
  const porDia = linhas(r).map((l) => ({ dia: String(l.dia), conversas: num(l.conversas), passaram: num(l.passaram), comAcao: num(l.comAcao) }));
  const cli: any = await db.execute(sql`
    select count(distinct ${sqlChaveTelefone(sql`w.telefone`)})::int as clientes
      from whatsapp_do_robo w
     where w.tenant_id = ${tenantId}::uuid and w.telefone is not null and w.criado_em >= ${desde} and w.criado_em < ${j.ate}::timestamptz`);
  const pico: any = await db.execute(sql`
    select extract(dow from (w.criado_em at time zone ${FUSO_SQL}))::int as dow, extract(hour from (w.criado_em at time zone ${FUSO_SQL}))::int as hora,
           count(distinct ${sqlChaveTelefone(sql`w.telefone`)})::int as conversas
      from whatsapp_do_robo w
     where w.tenant_id = ${tenantId}::uuid and w.telefone is not null and w.criado_em >= ${desde} and w.criado_em < ${j.ate}::timestamptz
     group by 1, 2
     order by conversas desc, dow, hora
     limit 1`);
  const pc = linhas(pico)[0];
  return {
    conversas: porDia.reduce((s, x) => s + x.conversas, 0),
    clientes: num(linhas(cli)[0]?.clientes),
    passaram: porDia.reduce((s, x) => s + x.passaram, 0),
    comAcao: porDia.reduce((s, x) => s + x.comAcao, 0),
    porDia: porDia.map(({ dia: d, conversas, passaram }) => ({ dia: d, conversas, passaram })),
    pico: pc ? { diaDaSemana: num(pc.dow), hora: num(pc.hora), conversas: num(pc.conversas) } : null,
  };
}

// ───────────────────────── as respostas: da empresa, 30 dias ─────────────────────────

export type RespostasDoAtendente = { respondidas: number; falhas: number; segMediana: number | null; seg90: number | null; audiosRecebidos: number };

/**
 * O corte entre as duas fontes das respostas (D2, mig 544): o começo do dia de 29 dias atrás, no fuso da operação. Daqui para a
 * frente, cada resposta (`atendente_resposta`, que a nuvem guarda 30 dias — o dia do corte está inteiro); antes, o contador diário
 * (`atendente_dia`, dias inteiros e já fechados: a rotina só recalcula hoje e ontem).
 */
export const corteDasRespostas = sql`(date_trunc('day', now() at time zone ${FUSO_SQL}) - make_interval(days => ${DIAS_DAS_CONVERSAS - 1})) at time zone ${FUSO_SQL}`;

/**
 * Cada resposta do motor do Regem: respondidas, falhas, o tempo até responder e os áudios recebidos — em QUALQUER período e POR LOJA
 * (D2, DS-4): a parte recente pela resposta (a hora exata; a loja pelo cardápio da conversa), a parte de antes do corte pelo contador
 * diário (dias inteiros). A loja escolhida vale "a da loja OU sem loja" (V4) nas duas fontes. A mediana e os 90% saem da lista inteira
 * dos tempos das duas — exatos.
 */
export async function respostasDoAtendente(db: any, tenantId: string, unidade: string | null, j: Janela): Promise<RespostasDoAtendente> {
  const r: any = await db.execute(sql`
    with recentes as (
      select r.situacao, r.msg ->> 'tipo' as tipo,
             case when r.situacao = 'respondida' and r.respondida_em is not null then extract(epoch from (r.respondida_em - r.criado_em)) end as seg
        from atendente_resposta r
        left join cardapio_config cc on cc.tenant_id = r.tenant_id and cc.token = r.msg ->> 'cardapioToken'
       where r.tenant_id = ${tenantId}::uuid and r.criado_em >= greatest(${j.de}::timestamptz, ${corteDasRespostas}) and r.criado_em < ${j.ate}::timestamptz
             ${sqlUnidadeOuRede('cc.unidade_id', unidade)}
    ), antigos as (
      select d.respondidas, d.falhas, d.audios_recebidos, d.segundos
        from atendente_dia d
       where d.tenant_id = ${tenantId}::uuid
         and d.dia >= ((${j.de}::timestamptz) at time zone ${FUSO_SQL})::date
         and d.dia < ((${corteDasRespostas}) at time zone ${FUSO_SQL})::date
         and d.dia < ((${j.ate}::timestamptz) at time zone ${FUSO_SQL})::date + 1
             ${sqlUnidadeOuRede('d.unidade_id', unidade)}
    ), tempos as (
      select seg from recentes where seg is not null
      union all
      select unnest(segundos)::float8 from antigos
    )
    select (select count(*) from recentes where situacao = 'respondida')::int + coalesce((select sum(respondidas) from antigos), 0)::int as respondidas,
           (select count(*) from recentes where situacao = 'falhou')::int + coalesce((select sum(falhas) from antigos), 0)::int as falhas,
           (select percentile_cont(0.5) within group (order by seg) from tempos) as mediana,
           (select percentile_cont(0.9) within group (order by seg) from tempos) as p90,
           (select count(*) from recentes where tipo = 'audio')::int + coalesce((select sum(audios_recebidos) from antigos), 0)::int as audios`);
  const l = linhas(r)[0] ?? {};
  return {
    respondidas: num(l.respondidas),
    falhas: num(l.falhas),
    segMediana: l.mediana == null ? null : Math.round(Number(l.mediana)),
    seg90: l.p90 == null ? null : Math.round(Number(l.p90)),
    audiosRecebidos: num(l.audios),
  };
}

/** As respostas que saíram em ÁUDIO (`atendente_turno.trilha.falou` — o motor do Regem, 30 dias). */
export async function respostasEmAudio(db: any, tenantId: string, j: Janela): Promise<number> {
  const desde = sql`greatest(${j.de}::timestamptz, now() - make_interval(days => ${DIAS_DAS_CONVERSAS}))`;
  const r: any = await db.execute(sql`
    select count(*)::int as n from atendente_turno t
     where t.tenant_id = ${tenantId}::uuid and t.criado_em >= ${desde} and t.criado_em < ${j.ate}::timestamptz
       and (t.trilha ->> 'falou') = 'true'`);
  return num(linhas(r)[0]?.n);
}

export type PapoForaDoAssunto = { despedidas: number; caladas: number; conversas: number };

/**
 * O PAPO FORA DO ASSUNTO (mig 575 — `atendente/fora-do-assunto.ts`): as despedidas (a 3ª mensagem seguida fora do assunto, por
 * padrão), as mensagens que ficaram sem resposta depois dela e em quantas conversas — pela marca da trilha
 * (`atendente_turno.trilha.assunto`, o motor do Regem, 30 dias; da empresa, como as respostas em áudio). Só números.
 */
export async function papoForaDoAssunto(db: any, tenantId: string, j: Janela): Promise<PapoForaDoAssunto> {
  const desde = sql`greatest(${j.de}::timestamptz, now() - make_interval(days => ${DIAS_DAS_CONVERSAS}))`;
  const r: any = await db.execute(sql`
    select (count(*) filter (where t.trilha ->> 'assunto' = 'encerrou'))::int as despedidas,
           (count(*) filter (where t.trilha ->> 'assunto' = 'calado'))::int as caladas,
           (count(distinct t.conversa) filter (where t.trilha ->> 'assunto' in ('encerrou', 'calado')))::int as conversas
      from atendente_turno t
     where t.tenant_id = ${tenantId}::uuid and t.criado_em >= ${desde} and t.criado_em < ${j.ate}::timestamptz
       and t.trilha ->> 'assunto' in ('encerrou', 'calado')`);
  const l = linhas(r)[0] ?? {};
  return { despedidas: num(l.despedidas), caladas: num(l.caladas), conversas: num(l.conversas) };
}

// ───────────────────────── carrinhos, fotos e custo: da empresa ─────────────────────────

/** Os carrinhos do robô no período (da empresa — o carrinho não tem loja): começados, registrados e abandonados. */
export async function carrinhosDoAtendente(db: any, tenantId: string, j: Janela): Promise<{ comecados: number; registrados: number; abandonados: number }> {
  const r: any = await db.execute(sql`
    select count(*)::int as comecados,
           count(*) filter (where c.status = 'registrado')::int as registrados,
           count(*) filter (where c.status = 'cancelado')::int as abandonados
      from robo_carrinho c
     where c.tenant_id = ${tenantId}::uuid and c.criado_em >= ${j.de}::timestamptz and c.criado_em < ${j.ate}::timestamptz`);
  const l = linhas(r)[0] ?? {};
  return { comecados: num(l.comecados), registrados: num(l.registrados), abandonados: num(l.abandonados) };
}

/** As fotos que a IA leu (`robo_foto_lida`, por dia — a nuvem guarda 3 dias). */
export async function fotosLidas(db: any, tenantId: string, j: Janela): Promise<number> {
  const r: any = await db.execute(sql`
    select coalesce(sum(f.lidas), 0)::int as n from robo_foto_lida f
     where f.tenant_id = ${tenantId}::uuid
       and f.dia >= (${j.de}::timestamptz at time zone ${FUSO_SQL})::date and f.dia <= (${j.ate}::timestamptz at time zone ${FUSO_SQL})::date`);
  return num(linhas(r)[0]?.n);
}

/** O custo da IA do atendente no período (`ia_uso_dia`, recurso "atendente"), em US$, pela tabela de preços; e de quem é a chave. */
export async function custoDoAtendente(db: any, tenantId: string, j: Janela): Promise<{ usd: number; chamadas: number; origens: string[] }> {
  const r: any = await db.execute(sql`
    select modelo, origem, sum(chamadas)::int as chamadas,
           sum(tokens_entrada)::float8 as entrada, sum(tokens_cache_escrita)::float8 as "cacheEscrita",
           sum(tokens_cache_leitura)::float8 as "cacheLeitura", sum(tokens_saida)::float8 as saida
      from ia_uso_dia
     where tenant_id = ${tenantId}::uuid and recurso = 'atendente'
       and dia >= (${j.de}::timestamptz at time zone ${FUSO_SQL})::date and dia <= (${j.ate}::timestamptz at time zone ${FUSO_SQL})::date
     group by modelo, origem`);
  let usd = 0;
  let chamadas = 0;
  const origens = new Set<string>();
  for (const l of linhas(r)) {
    const tokens: UsoDaChamada = { entrada: num(l.entrada), cacheEscrita: num(l.cacheEscrita), cacheLeitura: num(l.cacheLeitura), saida: num(l.saida) };
    usd += custoEstimadoUsd(String(l.modelo), tokens) ?? custoEstimadoUsd(MODELO_MAIS_CARO, tokens) ?? 0;
    chamadas += num(l.chamadas);
    if (l.origem) origens.add(String(l.origem));
  }
  return { usd: Math.round(usd * 10_000) / 10_000, chamadas, origens: [...origens].sort() };
}

// ───────────────────────── o Console da DMS (D3) ─────────────────────────

export type UsoDaEmpresa = {
  tenantId: string;
  empresa: string;
  conversas: number;
  /** As conversas do dia em que o atendente abriu caso para a equipe (DS-2). */
  passaram: number;
  /** % das conversas que ele resolveu sozinho (sem caso no dia) — null sem conversa. */
  resolveuSozinhoPct: number | null;
  falhas: number;
  segMediana: number | null;
  custoUsd: number;
};

/**
 * O USO DO ATENDENTE POR EMPRESA (D3, DS-5 do `mockups/regem-desempenho-atendente.html`): os últimos `dias` dias (contando hoje, no fuso
 * da operação), só números — nunca o texto. As conversas, as falhas e o tempo pelo contador diário (D2, mig 544); as que passaram à
 * equipe pelos casos do atendente (o mesmo cliente com caso no mesmo dia); o custo pelo medidor de IA (recurso "atendente"). A
 * empresa de avaliação do atendente (Q1) é da distribuição e fica de fora. Uma consulta por fonte, de todas as empresas (set-based).
 */
export async function usoDoAtendentePorEmpresa(db: any, dias: number, fora: string[] = []): Promise<UsoDaEmpresa[]> {
  const desde = sql`(date_trunc('day', now() at time zone ${FUSO_SQL}) - make_interval(days => ${Math.max(1, dias) - 1}))`;
  const semEssas = fora.length ? sql` and tenant_id <> all(${`{${fora.join(',')}}`}::uuid[])` : sql``;
  const [cont, equipe, custo] = await Promise.all([
    db.execute(sql`
      select d.tenant_id::text as t, sum(d.conversas)::int as conversas, sum(d.falhas)::int as falhas,
             (select percentile_cont(0.5) within group (order by s)
                from atendente_dia d2, unnest(d2.segundos) s
               where d2.tenant_id = d.tenant_id and d2.dia >= ${desde}::date) as mediana
        from atendente_dia d
       where d.dia >= ${desde}::date${semEssas}
       group by d.tenant_id`),
    // Os casos só nos dias que o contador tem (ERR-1211): o caso de um dia sem conversas contadas (antes do atendente do Regem, ou
    // antes de o contador existir) somava contra as conversas de outros dias e o "resolveu sozinho" ia a 0%.
    db.execute(sql`
      select c.tenant_id::text as t, count(distinct (${sqlChaveTelefone(sql`c.telefone`)}, (c.criado_em at time zone ${FUSO_SQL})::date))::int as passaram
        from atendimento_chamado c
       where c.detalhe ? 'robo' and c.telefone is not null and c.criado_em >= (${desde} at time zone ${FUSO_SQL})${semEssas}
         and exists (select 1 from atendente_dia d
                      where d.tenant_id = c.tenant_id and d.dia = (c.criado_em at time zone ${FUSO_SQL})::date and d.conversas > 0)
       group by c.tenant_id`),
    db.execute(sql`
      select tenant_id::text as t, modelo, sum(tokens_entrada)::float8 as entrada, sum(tokens_cache_escrita)::float8 as "cacheEscrita",
             sum(tokens_cache_leitura)::float8 as "cacheLeitura", sum(tokens_saida)::float8 as saida
        from ia_uso_dia
       where recurso = 'atendente' and dia >= ${desde}::date${semEssas}
       group by tenant_id, modelo`),
  ]);
  const porEmpresa = new Map<string, UsoDaEmpresa>();
  const da = (t: string) => {
    let u = porEmpresa.get(t);
    if (!u) {
      u = { tenantId: t, empresa: '', conversas: 0, passaram: 0, resolveuSozinhoPct: null, falhas: 0, segMediana: null, custoUsd: 0 };
      porEmpresa.set(t, u);
    }
    return u;
  };
  for (const l of linhas(cont)) {
    const u = da(String(l.t));
    u.conversas = num(l.conversas);
    u.falhas = num(l.falhas);
    u.segMediana = l.mediana == null ? null : Math.round(Number(l.mediana));
  }
  for (const l of linhas(equipe)) da(String(l.t)).passaram = num(l.passaram);
  for (const l of linhas(custo)) {
    const tokens: UsoDaChamada = { entrada: num(l.entrada), cacheEscrita: num(l.cacheEscrita), cacheLeitura: num(l.cacheLeitura), saida: num(l.saida) };
    da(String(l.t)).custoUsd += custoEstimadoUsd(String(l.modelo), tokens) ?? custoEstimadoUsd(MODELO_MAIS_CARO, tokens) ?? 0;
  }
  const ids = [...porEmpresa.keys()];
  if (ids.length) {
    const nomes: any = await db.execute(sql`select id::text as id, nome from empresa where id = any(${`{${ids.join(',')}}`}::uuid[])`);
    for (const l of linhas(nomes)) da(String(l.id)).empresa = String(l.nome ?? '');
  }
  return [...porEmpresa.values()]
    .map((u) => ({
      ...u,
      // DS-2: "resolveu sozinho" é a conversa do dia sem caso aberto — as que passaram nunca passam das conversas.
      resolveuSozinhoPct: u.conversas ? Math.round((Math.max(0, u.conversas - Math.min(u.passaram, u.conversas)) / u.conversas) * 100) : null,
      custoUsd: Math.round(u.custoUsd * 10_000) / 10_000,
    }))
    .sort((a, b) => b.conversas - a.conversas || a.empresa.localeCompare(b.empresa, 'pt-BR'));
}

// ───────────────────────── as listas das gavetas ─────────────────────────

/** As listas das gavetas (DS-1): os casos que passaram à equipe, o que o atendente mudou e os pedidos que ele registrou. */
export const LISTAS_DO_ATENDENTE = ['equipe', 'mudancas', 'pedidos'] as const;
export type QualLista = (typeof LISTAS_DO_ATENDENTE)[number];
/** Quantas linhas a gaveta mostra (as mais recentes); o total vem contado à parte (V39). */
export const LIMITE_DA_LISTA = 50;

export type ItemDaLista =
  | { tipo: 'caso'; id: string; cliente: string | null; pedidoNumero: string | null; tipoDoCaso: string; nivel: number | null; criadoEm: string; pegoEm: string | null; status: string; quem: string | null }
  | { tipo: 'mudanca'; id: string; pedidoNumero: string | null; mudanca: unknown; em: string }
  | { tipo: 'cancelamento'; id: string; pedidoNumero: string | null; em: string }
  | { tipo: 'pedido'; id: string; pedidoNumero: string | null; centavos: number; entrega: string | null; pagamento: string | null; em: string; status: string };

export const lerQualLista = (v: unknown): QualLista | null => (LISTAS_DO_ATENDENTE as readonly string[]).includes(String(v)) ? (String(v) as QualLista) : null;

const iso = (v: unknown) => (v == null ? null : new Date(v as any).toISOString());
const numeroDoPedido = sql`coalesce(p.numero::text, p.display_id)`;

/**
 * A lista de uma gaveta no período e na loja: as mais recentes (até 50), pelas MESMAS condições do número que a abriu, e o
 * total contado à parte. O cliente aparece pelo nome que a loja já vê no caso (nunca o telefone).
 */
export async function listaDoAtendente(db: any, tenantId: string, unidade: string | null, j: Janela, qual: QualLista): Promise<{ total: number; itens: ItemDaLista[] }> {
  if (qual === 'equipe') {
    const onde = ondeCasosDoAtendente(tenantId, unidade, j);
    const [l, t]: any[] = await Promise.all([
      db.execute(sql`
        select ch.id, ch.cliente, ch.pedido_numero, ch.tipo, ch.nivel, ch.criado_em, ch.pego_em, ch.status,
               (select c.nome from colaborador c where c.id = coalesce(ch.responsavel_id, ch.resolvido_por_id) and c.tenant_id = ch.tenant_id) as quem
          from atendimento_chamado ch where ${onde}
         order by ch.criado_em desc limit ${LIMITE_DA_LISTA}`),
      db.execute(sql`select count(*)::int as n from atendimento_chamado ch where ${onde}`),
    ]);
    return {
      total: num(linhas(t)[0]?.n),
      itens: linhas(l).map((x) => ({
        tipo: 'caso' as const,
        id: String(x.id),
        cliente: x.cliente ?? null,
        pedidoNumero: x.pedido_numero ?? null,
        tipoDoCaso: String(x.tipo ?? 'outro'),
        nivel: x.nivel == null ? null : Number(x.nivel),
        criadoEm: iso(x.criado_em)!,
        pegoEm: iso(x.pego_em),
        status: String(x.status ?? 'aberto'),
        quem: x.quem ?? null,
      })),
    };
  }
  if (qual === 'mudancas') {
    const [l, t]: any[] = await Promise.all([
      db.execute(sql`
        select * from (
          select a.id, 'mudanca' as tipo, ${numeroDoPedido} as numero, a.mudanca, a.created_at as em
            from pedido_alteracao a join pedido_externo p on p.id = a.pedido_id and p.tenant_id = a.tenant_id
           where ${ondeMudancasDoRobo(tenantId, unidade, j)}
          union all
          select p.id, 'cancelamento', ${numeroDoPedido}, null, p.cancelado_em
            from pedido_externo p where ${ondeCanceladosPeloCliente(tenantId, unidade, j)}
        ) x order by x.em desc limit ${LIMITE_DA_LISTA}`),
      db.execute(sql`
        select (select count(*)::int from pedido_alteracao a where ${ondeMudancasDoRobo(tenantId, unidade, j)})
             + (select count(*)::int from pedido_externo p where ${ondeCanceladosPeloCliente(tenantId, unidade, j)}) as n`),
    ]);
    return {
      total: num(linhas(t)[0]?.n),
      itens: linhas(l).map((x) =>
        x.tipo === 'cancelamento'
          ? { tipo: 'cancelamento' as const, id: String(x.id), pedidoNumero: x.numero ?? null, em: iso(x.em)! }
          : { tipo: 'mudanca' as const, id: String(x.id), pedidoNumero: x.numero ?? null, mudanca: x.mudanca ?? null, em: iso(x.em)! },
      ),
    };
  }
  const onde = ondePedidosDoRobo(tenantId, unidade, j);
  const [l, t]: any[] = await Promise.all([
    db.execute(sql`
      select p.id, ${numeroDoPedido} as numero, round(p.total * 100)::bigint as centavos, p.tipo, p.forma_pagamento, p.criado_em, p.status
        from pedido_externo p where ${onde}
       order by p.criado_em desc limit ${LIMITE_DA_LISTA}`),
    db.execute(sql`select count(*)::int as n from pedido_externo p where ${onde}`),
  ]);
  return {
    total: num(linhas(t)[0]?.n),
    itens: linhas(l).map((x) => ({
      tipo: 'pedido' as const,
      id: String(x.id),
      pedidoNumero: x.numero ?? null,
      centavos: num(x.centavos),
      entrega: x.tipo ?? null,
      pagamento: x.forma_pagamento ?? null,
      em: iso(x.criado_em)!,
      status: String(x.status ?? ''),
    })),
  };
}
