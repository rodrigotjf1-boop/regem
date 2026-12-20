import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { AJUSTES_DO_MARKETING_PADRAO, lerAjustesDoMarketing } from './mister-marketing.leitura';
import { recebeOAvisoDoMarketing } from './mister-avisos-marketing';
import { duracaoDoAviso, ehAvisoDoMarketing } from './mister-avisos.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AG2, passo 2 (D-AG-41, aprovada em 16/12/2026): "Resolvido" não pede nada de ninguém, então não é mensagem — vira uma linha
// no próximo resumo (o do dia ou o da semana, o que sair primeiro).
//
//  • Quem decide é o fechamento do aviso (`MisterAvisosService.desfecho`): com um resumo ligado na empresa, a entrega fica
//    anotada como `ESPERA_O_RESUMO`. Continuam saindo na hora o aviso OBRIGATÓRIO e o de quem não tem resumo nenhum ligado —
//    sem resumo, a notícia se perderia calada.
//  • O resumo põe o bloco no fim do texto, montado pelo Regem (nunca pela IA: é fato do registro), e só marca como contado
//    DEPOIS de sair. O resumo que não saiu deixa tudo esperando o próximo.
//  • A marca mora na trilha do próprio aviso (`entregas`), por pessoa: o Histórico mostra as duas coisas, e não há tabela nova.

/** O motivo da entrega que espera o resumo (na trilha do aviso). */
export const ESPERA_O_RESUMO = 'vai_no_resumo';
/** O resumo da semana alcança sete dias; um a mais, pelo horário. Mais velho que isso não é novidade para ninguém. */
export const RESOLVIDOS_DIAS = 8;
/** Quantos o bloco mostra; o resto vira "e mais N". */
export const RESOLVIDOS_NA_LISTA = 5;
/** Quantos um resumo conta de uma vez (o que passar fica para o seguinte). */
const RESOLVIDOS_POR_RESUMO = 100;

export interface ResolvidoParaOResumo {
  id: string;
  tipo: string;
  titulo: string;
  minutos: number;
}

/** O bloco do fim do resumo, ou null sem nada a contar. O mesmo aviso que abriu e fechou mais de uma vez vira uma linha só. Pura. */
export function blocoDosResolvidos(itens: ReadonlyArray<Pick<ResolvidoParaOResumo, 'titulo' | 'minutos'>>): string | null {
  const porTitulo = new Map<string, { vezes: number; minutos: number }>();
  for (const i of itens) {
    const t = i.titulo.replace(/\s+/g, ' ').trim();
    if (!t) continue;
    const g = porTitulo.get(t) ?? { vezes: 0, minutos: 0 };
    porTitulo.set(t, { vezes: g.vezes + 1, minutos: g.minutos + Math.max(1, Math.round(i.minutos) || 1) });
  }
  if (!porTitulo.size) return null;
  const todos = [...porTitulo];
  const linhas = todos
    .slice(0, RESOLVIDOS_NA_LISTA)
    .map(([t, g]) => `• ${t} (${g.vezes > 1 ? `${g.vezes} vezes, ${duracaoDoAviso(g.minutos)} ao todo` : `durou ${duracaoDoAviso(g.minutos)}`})`);
  const resto = todos.length - linhas.length;
  return ['✅ *Resolvido desde o último resumo*', ...linhas, ...(resto > 0 ? [`• e mais ${resto}`] : [])].join('\n');
}

const linhasDe = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => e?.code === '42P01' || e?.code === '42703';

/** A empresa tem o resumo do dia ou o da semana ligado? (os dois nascem desligados) */
export async function temResumoLigado(db: DrizzleDB, tenantId: string): Promise<boolean> {
  try {
    const r = linhasDe(
      await db.execute(sql`
        select 1 from mister_relatorio_regra
         where tenant_id = ${tenantId}::uuid and tipo in ('resumo_dia', 'resumo_semana') and ligado limit 1`),
    );
    return r.length > 0;
  } catch (e: any) {
    if (semTabela(e)) return false;
    throw e;
  }
}

/** Quem vai ler o resumo, com o acesso de AGORA (o `EscopoDoMister` da hora do resumo). */
export interface QuemLeOResumo {
  tenantId: string;
  colaboradorId: string;
  nivel: string;
  lojas: ReadonlyArray<{ id: string }>;
}

const contem = (e: Record<string, string>) => sql`${JSON.stringify([e])}::jsonb`;

/**
 * O que esta pessoa ainda não leu: os avisos dela que fecharam esperando o resumo, do mais antigo ao mais novo. A régua é a de
 * agora (V130): só as lojas que ela ainda vê (e os avisos da empresa inteira), e o do marketing só a quem ainda o recebe.
 */
export async function resolvidosDaPessoa(db: DrizzleDB, quem: QuemLeOResumo): Promise<ResolvidoParaOResumo[]> {
  const lojas = quem.lojas.length
    ? sql`or a.unidade_id in (${sql.join(
        quem.lojas.map((l) => sql`${l.id}::uuid`),
        sql`, `,
      )})`
    : sql``;
  const lidos = linhasDe(
    await db.execute(sql`
      select a.id::text as id, a.tipo, a.titulo,
             greatest(1, round(extract(epoch from (a.resolvido_em - a.aberto_em)) / 60))::int as minutos
        from mister_aviso a
       where a.tenant_id = ${quem.tenantId}::uuid and a.situacao = 'resolvido'
         and a.resolvido_em > now() - make_interval(days => ${RESOLVIDOS_DIAS}::int)
         and a.entregas @> ${contem({ fase: 'resolveu', motivo: ESPERA_O_RESUMO, colaboradorId: quem.colaboradorId })}
         and not a.entregas @> ${contem({ fase: 'resolveu', via: 'resumo', colaboradorId: quem.colaboradorId })}
         and (a.unidade_id is null ${lojas})
       order by a.resolvido_em, a.id
       limit ${RESOLVIDOS_POR_RESUMO}`),
  ).map((l) => ({ id: String(l.id), tipo: String(l.tipo), titulo: String(l.titulo ?? ''), minutos: Number(l.minutos) || 1 }));
  if (quem.nivel === 'presidente' || !lidos.some((l) => ehAvisoDoMarketing(l.tipo))) return lidos;
  const { gerente } = await lerAjustesDoMarketing(db, quem.tenantId).catch(() => AJUSTES_DO_MARKETING_PADRAO);
  return lidos.filter((l) => recebeOAvisoDoMarketing(l.tipo, quem.nivel, gerente));
}

/** Depois de o resumo sair: a trilha de cada aviso ganha o passo "saiu no resumo" desta pessoa, uma vez só. */
export async function marcarContados(db: DrizzleDB, quem: Pick<QuemLeOResumo, 'tenantId' | 'colaboradorId'>, ids: ReadonlyArray<string>): Promise<number> {
  if (!ids.length) return 0;
  const espera = { fase: 'resolveu', motivo: ESPERA_O_RESUMO, colaboradorId: quem.colaboradorId };
  return linhasDe(
    await db.execute(sql`
      update mister_aviso a
         set entregas = a.entregas || jsonb_build_array((
               select (e - 'motivo') || jsonb_build_object('ok', true, 'via', 'resumo', 'em', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
                 from jsonb_array_elements(a.entregas) e
                where e @> ${JSON.stringify(espera)}::jsonb
                limit 1))
       where a.tenant_id = ${quem.tenantId}::uuid
         and a.id in (${sql.join(
           ids.map((i) => sql`${i}::uuid`),
           sql`, `,
         )})
         and a.entregas @> ${contem(espera)}
         and not a.entregas @> ${contem({ fase: 'resolveu', via: 'resumo', colaboradorId: quem.colaboradorId })}
      returning a.id`),
  ).length;
}
