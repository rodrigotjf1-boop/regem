/* eslint-disable @typescript-eslint/no-explicit-any */
import { sql } from 'drizzle-orm';
import { diaFechadoDoMomento } from './dia-fechado';
import type { DiaEspecialDoHorario } from './horario-da-data';
import { LOJA_ABERTA_DE_NOVO_NA_99, PAUSA_COM_A_LOJA_FECHADA_NA_99, PAUSA_SAIU_DA_99 } from './pausa-do-canal';

// O CANAL QUE REABRIU COM A PAUSA DO REGEM AINDA VALENDO AQUI (ERR-1939, 24/12/2026).
//
// Duas coisas que a linha da pausa não diz sozinha:
//  • que a loja ABRIU na 99: o iFood mostra a lista das pausas, e a rotina confere; a 99 só avisa que a loja abriu (`shopStatus`), e o
//    aviso vira o texto da linha (`anotarAberturaNa99`);
//  • que a equipe JÁ tinha reaberto o canal naquele dia fechado: a linha é uma só por loja e canal, e a pausa seguinte (30 minutos no
//    meio da noite) apaga o que ela dizia. Quem guarda a noite inteira é a auditoria (`lerReaberturas`).

type Banco = { execute: (q: any) => Promise<any> };
const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));
const iso = (col: any) => sql`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/**
 * A abertura precisa ter acontecido este tanto DEPOIS da última mudança da linha e ANTES do fim da pausa: a hora do aviso é a do relógio
 * da 99, em segundos — a loja pode ter aberto logo antes de a pausa entrar, e a que abre no último minuto é o fim da própria pausa.
 */
export const FOLGA_DO_AVISO_DA_99_MS = 60_000;

/**
 * A 99 avisou que a loja ABRIU em `em`: a pausa do Regem que ainda vale aqui não segura mais o canal. Vale para a que a 99 tinha aceitado
 * e para a que ela recusou por a loja já estar fechada no app (56101) — nos dois casos a linha passa a dizer que a loja reabriu, e quem
 * lê é a mesma regra do iFood (`pausaReabertaPelaEquipe`): ninguém pausa de novo por cima (V25), e a equipe não é mandada fechar o que
 * acabou de abrir.
 *
 * Uma gravação condicional só: não muda nada o aviso repetido, o de antes da pausa, o do fim dela, o de outra loja da 99 (a marca e a
 * loja do clique, INT-R1-45), nem o que chegou depois de outro mais novo dizer que ela fechou (a última situação guardada na integração).
 * O `externo_id` fica: a pausa foi do Regem. Pode rejeitar — quem chama pede o reenvio à 99.
 */
export async function anotarAberturaNa99(
  db: Banco,
  a: { tenantId: string; integracaoId: string; loja99: string; em: Date },
  auditoria?: { registrar: (e: any) => Promise<unknown> },
): Promise<number> {
  const mudouAntesDe = new Date(a.em.getTime() - FOLGA_DO_AVISO_DA_99_MS);
  const acabaDepoisDe = new Date(a.em.getTime() + FOLGA_DO_AVISO_DA_99_MS);
  const anotadas = linhas(
    await db.execute(sql`
      update pausa_canal p
         set externo_erro = case when p.externo_situacao = 'aplicada' then ${PAUSA_SAIU_DA_99}::text else ${LOJA_ABERTA_DE_NOVO_NA_99}::text end
        from integracao i
       where i.id = ${a.integracaoId}::uuid and i.tenant_id = ${a.tenantId}::uuid
         and i.config #>> '{situacaoDaLoja,estado}' = 'aberta'
         and p.tenant_id = i.tenant_id and p.canal = 'food99' and (p.unidade_id is null or p.unidade_id = i.unidade_id)
         and p.ate > ${acabaDepoisDe.toISOString()}::timestamptz and p.updated_at < ${mudouAntesDe.toISOString()}::timestamptz
         and ((p.externo_situacao = 'aplicada' and split_part(coalesce(p.externo_id, ''), '@', 2) in ('', ${a.loja99})
               and p.externo_erro is distinct from ${PAUSA_SAIU_DA_99})
           or (p.externo_situacao = 'erro' and p.externo_erro = ${PAUSA_COM_A_LOJA_FECHADA_NA_99}
               and coalesce(p.loja_externa, ${a.loja99}) = ${a.loja99}))
      returning p.id::text as id, p.unidade_id::text as "unidadeId", ${iso(sql`p.ate`)} as ate, p.externo_erro as erro`),
  );
  for (const p of anotadas)
    await auditoria?.registrar({
      tenantId: a.tenantId,
      unidadeId: p.unidadeId ?? null,
      atorId: null,
      atorPerfil: 'sistema',
      tipo: 'delivery',
      acao: 'pausa_no_canal_nao_vale',
      entidadeTipo: 'pausa_canal',
      entidadeId: p.id,
      origem: '99food',
      detalhe: { canal: 'food99', ate: p.ate, causa: 'saiu_do_canal', erro: p.erro, em: a.em.toISOString() },
    });
  return anotadas.length;
}

/**
 * Esta pausa já apareceu na lista do iFood? A conferência que a viu lá deixou na auditoria, uma vez por pausa (`pausa_no_canal_conferida`,
 * em `PausaNosCanaisService`). Só a que apareceu pode ter sido tirada por alguém: a que nunca apareceu não pegou. O corte por tempo é
 * pelo relógio do banco, ou pela hora da pausa quando ela é de antes (a pausa vale no máximo 12 horas). Pode rejeitar: não ler não é "não".
 */
export async function pausaApareceuNoIfood(
  db: Banco,
  p: { tenantId: string; id: string; pausadoEm: Date | null; idNoIfood: string | null },
  agora: Date,
): Promise<boolean> {
  const desde = new Date(p.pausadoEm ?? agora).toISOString();
  return (
    linhas(
      await db.execute(sql`
        select 1 from audit_log a
         where a.tenant_id = ${p.tenantId}::uuid and a.created_at >= least(now(), ${desde}::timestamptz) - interval '13 hours'
           and a.entidade_tipo = 'pausa_canal' and a.entidade_id = ${p.id}::uuid
           and a.acao = 'pausa_no_canal_conferida' and a.detalhe ->> 'idNoIfood' = ${p.idNoIfood}
         limit 1`),
    ).length > 0
  );
}

/** O canal que a equipe reabriu, e quando: o "Reabrir agora" do Regem, ou a pausa que saiu do iFood ou da 99 antes do fim. */
export type Reabertura = { tenantId: string; unidadeId: string | null; canal: string; em: Date };

/** Quanto se olha para trás: o dia fechado com a madrugada dele, com folga. */
const HORAS_DA_MEMORIA = 36;

/**
 * As reaberturas do iFood e da 99 nas últimas 36 horas, pela auditoria. A hora é a que quem reabriu gravou no detalhe (`em`); sem ela — a
 * linha que veio de um servidor de loja sem esta versão —, a da própria linha. O corte é pelo relógio do banco, ou pelo de quem chama
 * quando ele está atrás (os testes simulam a hora; V144): a linha de hoje nunca fica de fora.
 */
export async function lerReaberturas(db: Banco, empresas: string[], agora: Date): Promise<Reabertura[]> {
  if (!empresas.length) return [];
  return linhas(
    await db.execute(sql`
      select a.tenant_id::text as "tenantId", a.unidade_id::text as "unidadeId", a.detalhe ->> 'canal' as canal,
             coalesce(a.detalhe ->> 'em', ${iso(sql`a.created_at`)}) as em
        from audit_log a
       where a.tenant_id in (${sql.join([...new Set(empresas)].map((t) => sql`${t}::uuid`), sql`, `)})
         and a.created_at >= least(now(), ${agora.toISOString()}::timestamptz) - make_interval(hours => ${HORAS_DA_MEMORIA})
         and a.entidade_tipo = 'pausa_canal' and a.detalhe ->> 'canal' in ('ifood', 'food99')
         and (a.acao = 'reabriu_canal' or (a.acao = 'pausa_no_canal_nao_vale' and a.detalhe ->> 'causa' = 'saiu_do_canal'))`),
  ).map((x) => ({ tenantId: x.tenantId, unidadeId: x.unidadeId ?? null, canal: String(x.canal), em: new Date(String(x.em)) }));
}

/**
 * Alguma dessas reaberturas foi da equipe DESTA loja, num destes canais, NAQUELE dia fechado? A mesma régua do dia fechado de quem
 * recusa e de quem avisa (`diaFechadoDoMomento`: a madrugada é do dia em que a abertura começou). A da empresa inteira vale para as
 * lojas dela.
 */
export function reabriuNaqueleDia(
  reaberturas: readonly Reabertura[],
  loja: { tenantId: string; unidadeId: string | null; canais: readonly string[] },
  dia: string,
  semana: readonly any[] | null | undefined,
  especiais: readonly DiaEspecialDoHorario[] | null | undefined,
): boolean {
  return reaberturas.some(
    (r) =>
      r.tenantId === loja.tenantId &&
      loja.canais.includes(r.canal) &&
      (r.unidadeId === null || r.unidadeId === loja.unidadeId) &&
      diaFechadoDoMomento(semana, especiais, r.em)?.dia === dia,
  );
}
