import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { fusoValido } from '../../common/dia-util';
import { VIRADA_DO_DIA } from '../mister/mister-analises';
import type { ContaDaLoja, PrevisaoGravada } from './conta-do-preparo';
import { DIAS_DA_PROVA, VERSAO_DA_CONTA } from './dias-parecidos';
import type { AjusteDoPreparo, DitoDoItem } from './lista-do-preparo';
import { linhas, listaPg, sqlInstante, type Executor, type Loja } from './preparo.comum';
import { folgaDoItem, horaDe } from './quanto-fazer';
import { somarDias } from '../perfil-cliente/calendario-regra';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE É SÓ DO QUANTO PREPARAR NO BANCO (mig 653): os ajustes, o que a pessoa disse de cada item, a conta do dia já feita e a previsão de
// cada dia. O que saiu, as fichas e as ordens se leem em `preparo.leitura.ts`.

export const HORAS_DA_LISTA = ['11:00', '14:00', '16:00'] as const;
export const FOLGAS_EM_TUDO = [5, 10, 15] as const;
/** Sem a linha da empresa, valem os de fábrica: os mesmos `default` da mig 653. */
export const DE_FABRICA: Readonly<AjusteDoPreparo> = { prontaAs: '14:00', chuvaEDatas: true, folga: null, freezer: true };

export type AjusteLido = AjusteDoPreparo & { versao: number };
export async function lerAjuste(ex: Executor, tenantId: string): Promise<AjusteLido> {
  const [l] = linhas(await ex.execute(sql`select pronta_as, chuva_e_datas, folga, freezer, versao from preparo_ajuste where tenant_id = ${tenantId}::uuid`));
  if (!l) return { ...DE_FABRICA, versao: 0 };
  return { prontaAs: l.pronta_as, chuvaEDatas: l.chuva_e_datas, folga: l.folga === null ? null : Number(l.folga), freezer: l.freezer, versao: Number(l.versao) };
}

const numero = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
/** O que se disse de cada item da loja: preparado ou guardado congelado. */
export async function lerDitos(ex: Executor, tenantId: string, lojaId: string): Promise<Map<string, DitoDoItem>> {
  const lidos = linhas(
    await ex.execute(sql`
      select p.item_id::text as item, p.folga, p.pronto_ate, p.pacote, p.tem_quanto, p.tem_saiu, to_char(p.tem_dia, 'YYYY-MM-DD') as tem_dia, ${sqlInstante(sql`p.tem_em`)} as tem_em, p.tem_por_nome
        from preparo_item p
       where p.unidade_id = ${lojaId}::uuid and p.tenant_id = ${tenantId}::uuid`),
  );
  return new Map(
    lidos.map((l) => [
      l.item,
      {
        folga: numero(l.folga), prontoAte: l.pronto_ate ?? null, pacote: numero(l.pacote),
        tem: l.tem_dia ? { quanto: Number(l.tem_quanto), saiu: Number(l.tem_saiu), dia: l.tem_dia, em: l.tem_em, quem: l.tem_por_nome ?? null } : null,
      },
    ]),
  );
}

// ─── O que alguém contou de um dia ───────────────────────────────────────────

export type DiaParaAnotar = { loja: string; dia: string; tipo: 'fora' | 'acabou' | 'contar'; item: string | null; motivo: string; hora: string | null; sabidoEm: string };
const SEM_ITEM = '00000000-0000-0000-0000-000000000000';
/**
 * Uma linha por loja, dia, tipo e item: a pessoa que conta de novo corrige a dela, e vence a que o estoque anotou. Desde quando se sabe não
 * muda: a previsão que já saiu não passa a saber do que só se corrigiu depois.
 */
export async function anotarDia(ex: Executor, u: AuthUser, d: DiaParaAnotar): Promise<string> {
  const [l] = linhas(
    await ex.execute(sql`
      insert into preparo_dia as p (tenant_id, unidade_id, item_id, dia, tipo, motivo, hora, origem, sabido_em, quem_id, quem_nome)
      values (${u.tenantId}::uuid, ${d.loja}::uuid, ${d.item}::uuid, ${d.dia}::date, ${d.tipo}, ${d.motivo}, ${d.hora}, 'pessoa', ${d.sabidoEm}::date, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null})
      on conflict (unidade_id, dia, tipo, coalesce(item_id, ${sql.raw(`'${SEM_ITEM}'::uuid`)})) do update
         set motivo = excluded.motivo, hora = excluded.hora, origem = excluded.origem, quem_id = excluded.quem_id, quem_nome = excluded.quem_nome
      returning id::text as id`),
  );
  return l.id;
}

export type AcabouSozinho = { item: string; hora: string; origem: 'estoque' | 'pausa' };
/**
 * O que o estoque e a pausa dizem que acabou hoje. O que a pessoa contou não muda. O item que voltou só deixa de estar anotado quando se vendeu
 * depois da hora em que acabou: o que a cozinha fez, ou religou, com a loja já fechando é para amanhã, e a noite continua tendo acabado cedo.
 */
export async function anotarOQueAcabou(ex: Executor, tenantId: string, loja: Pick<Loja, 'id' | 'fuso'>, dia: string, acabou: readonly AcabouSozinho[]): Promise<{ anotou: number; tirou: number }> {
  const lojaId = loja.id;
  // Dez minutos: a venda que zerou o item é baixada por essa hora.
  const depois = sql`((d.dia + case when d.hora < ${horaDe(VIRADA_DO_DIA * 60)}::text then 1 else 0 end + d.hora::time + interval '10 minutes') at time zone ${fusoValido(loja.fuso)}::text)`;
  const tirou = await ex.execute(sql`
    delete from preparo_dia d
     where d.unidade_id = ${lojaId}::uuid and d.tenant_id = ${tenantId}::uuid and d.dia = ${dia}::date and d.tipo = 'acabou' and d.origem <> 'pessoa'
       and not (d.item_id = any(${listaPg(acabou.map((a) => a.item))}::uuid[]))
       and (exists (select 1 from movimento_estoque m
                     where m.tenant_id = d.tenant_id and m.item_id = d.item_id and m.tipo = 'saida' and m.ref_tipo = 'venda' and m.created_at > ${depois}
                       and (m.unidade_id = d.unidade_id or m.unidade_id is null))
         or (d.origem = 'pausa'
             and exists (select 1 from comanda c
                           join comanda_item ci on ci.comanda_id = c.id and ci.tenant_id = c.tenant_id
                           join produto p on p.id = ci.produto_id and p.tenant_id = c.tenant_id
                           join item_estoque i on i.id = d.item_id and i.tenant_id = d.tenant_id
                          where c.tenant_id = d.tenant_id and c.status <> 'cancelada' and c.aberta_em > ${depois} and (p.item_id = i.id or p.ficha_id = i.ficha_id))))
    returning d.id`);
  if (!acabou.length) return { anotou: 0, tirou: linhas(tirou).length };
  const novas = await ex.execute(sql`
    insert into preparo_dia (tenant_id, unidade_id, item_id, dia, tipo, motivo, hora, origem, sabido_em)
    select ${tenantId}::uuid, ${lojaId}::uuid, a.item, ${dia}::date, 'acabou', 'Acabou', a.hora, a.origem, ${dia}::date
      from jsonb_to_recordset(${JSON.stringify(acabou)}::jsonb) as a(item uuid, hora text, origem text)
      join item_estoque i on i.id = a.item and i.tenant_id = ${tenantId}::uuid
    on conflict (unidade_id, dia, tipo, coalesce(item_id, ${sql.raw(`'${SEM_ITEM}'::uuid`)})) do nothing
    returning id`);
  return { anotou: linhas(novas).length, tirou: linhas(tirou).length };
}

// ─── A conta do dia ──────────────────────────────────────────────────────────

/** A conta mais velha que isto se refaz quando alguém abre a lista: a venda que o servidor da loja demorou a mandar entra na seguinte. */
export const MINUTOS_VALENDO = 60;

export async function lerContaGuardada(ex: Executor, tenantId: string, lojaId: string, dia: string, marca: string, agora: Date): Promise<ContaDaLoja | null> {
  const [l] = linhas(
    await ex.execute(sql`
      select conta from preparo_loja
       where unidade_id = ${lojaId}::uuid and tenant_id = ${tenantId}::uuid and dia = ${dia}::date and versao = ${VERSAO_DA_CONTA}::int and marca = ${marca}
         and feita_em between ${agora.toISOString()}::timestamptz - make_interval(mins => ${MINUTOS_VALENDO}::int) and ${agora.toISOString()}::timestamptz`),
  );
  return l?.conta ?? null;
}
/** A mais nova fica: a conta que começou antes e terminou depois não apaga a outra. */
export async function guardarConta(ex: Executor, tenantId: string, lojaId: string, marca: string, conta: ContaDaLoja, agora: Date): Promise<void> {
  await ex.execute(sql`
    insert into preparo_loja as p (unidade_id, tenant_id, dia, versao, marca, conta, feita_em)
    values (${lojaId}::uuid, ${tenantId}::uuid, ${conta.hoje}::date, ${VERSAO_DA_CONTA}::int, ${marca}, ${JSON.stringify(conta)}::jsonb, ${agora.toISOString()}::timestamptz)
    on conflict (unidade_id) do update
       set dia = excluded.dia, versao = excluded.versao, marca = excluded.marca, conta = excluded.conta, feita_em = excluded.feita_em
     where p.feita_em <= excluded.feita_em`);
}

// ─── A previsão de cada dia ──────────────────────────────────────────────────

/** As dos últimos 60 dias, só as desta versão da conta: a de outra não prova esta. */
export async function lerGravadas(ex: Executor, tenantId: string, lojaId: string, hoje: string): Promise<PrevisaoGravada[]> {
  const lidas = linhas(
    await ex.execute(sql`
      select item_id::text as item, to_char(dia, 'YYYY-MM-DD') as dia, previsto::float8 as previsto from preparo_previsao
       where unidade_id = ${lojaId}::uuid and tenant_id = ${tenantId}::uuid and dia >= ${somarDias(hoje, -DIAS_DA_PROVA)}::date and dia < ${hoje}::date
         and versao = ${VERSAO_DA_CONTA}::int`),
  );
  return lidas.map((l) => ({ item: l.item, dia: l.dia, previsto: Number(l.previsto) }));
}

/** Grava a previsão de hoje, uma vez só: a primeira fica, e nada a refaz por cima. É ela que o teste ao vivo compara com o que saiu. */
export async function gravarPrevisoes(ex: Executor, tenantId: string, lojaId: string, conta: ContaDaLoja, ajuste: AjusteDoPreparo, ditos: ReadonlyMap<string, DitoDoItem>): Promise<number> {
  if (conta.fechada) return 0;
  const novas = conta.itens.flatMap((i) => {
    const p = i.previsao;
    if (!p) return [];
    const folga = folgaDoItem(ajuste.folga, ditos.get(i.id)?.folga ?? null, i.folgaDeFabrica);
    return [{ item_id: i.id, unidade: i.unidade, dias: p.n, media: p.media, chuva: p.chuva?.soma ?? null, data: p.data?.soma ?? null, previsto: p.valor, folga }];
  });
  if (!novas.length) return 0;
  const r = await ex.execute(sql`
    insert into preparo_previsao (unidade_id, item_id, dia, tenant_id, versao, unidade, dias, media, chuva, data, previsto, folga)
    select ${lojaId}::uuid, n.item_id, ${conta.hoje}::date, ${tenantId}::uuid, ${VERSAO_DA_CONTA}::int, n.unidade, n.dias, n.media, n.chuva, n.data, n.previsto, n.folga
      from jsonb_to_recordset(${JSON.stringify(novas)}::jsonb) as n(item_id uuid, unidade text, dias smallint, media numeric, chuva numeric, data numeric, previsto numeric, folga smallint)
      join item_estoque i on i.id = n.item_id and i.tenant_id = ${tenantId}::uuid
    on conflict (unidade_id, item_id, dia) do nothing
    returning item_id`);
  return linhas(r).length;
}
