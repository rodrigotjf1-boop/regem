import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ESTORNO DOS BENEFÍCIOS PENDENTE do pedido cancelado (PROMO-R1-02 da auditoria de Promoções, rodada 1; mig 553).
//
// O cancelamento devolve o cashback e os pontos da fidelidade depois de gravado, em segundo plano. As tentativas ficavam só na
// memória do processo, e a leitura da opção "devolver o cashback gasto" ficava FORA delas: falhando uma vez, nenhum dos dois
// estornos era chamado e o pedido ficava cancelado com o cashback ganho no cliente. Agora cada benefício do pedido cancelado é uma
// PENDÊNCIA durável (uma por pedido e benefício), guardada antes de qualquer leitura, que a rotina `EstornoBeneficioProcessor`
// tenta até o desfecho — sem janela de tempo, depois de o servidor religar. O estorno dos pontos não espera o do cashback.
//
// Nunca derrubam quem chama: o cancelamento já aconteceu, e a falha de guardar fica no log (as tentativas na hora seguem).

const log = new Logger('EstornoBeneficioPendente');

/** Os benefícios que o cancelamento estorna — cada um com a sua pendência (um não segura o outro). */
export const BENEFICIOS_DO_ESTORNO = ['cashback', 'fidelidade'] as const;
export type BeneficioDoEstorno = (typeof BENEFICIOS_DO_ESTORNO)[number];

/** O nome do benefício no log e na auditoria (o mesmo de antes: "cashback", "pontos de fidelidade"). */
export const NOME_DO_BENEFICIO: Record<BeneficioDoEstorno, string> = { cashback: 'cashback', fidelidade: 'pontos de fidelidade' };

/**
 * Guarda as pendências do pedido cancelado — uma por benefício — ANTES de qualquer leitura que possa falhar. A primeira tentativa
 * acontece na hora (quem chama); a rotina só pega a pendência depois de `esperaMin` minutos (a vez da tentativa na hora). Pendência
 * que já existe fica como está (cancelamento repetido, dois caminhos juntos). Devolve se gravou.
 */
export async function guardarEstornosPendentes(db: any, tenantId: string, pedidoId: string, esperaMin = 2): Promise<boolean> {
  try {
    const linhas = BENEFICIOS_DO_ESTORNO.map(
      (b) => sql`(${tenantId}::uuid, ${pedidoId}::uuid, ${b}, clock_timestamp() + make_interval(mins => ${esperaMin}::int))`,
    );
    await db.execute(sql`
      insert into beneficio_estorno_pendente (tenant_id, pedido_id, beneficio, proxima_tentativa_em)
      values ${sql.join(linhas, sql`, `)}
      on conflict (tenant_id, pedido_id, beneficio) do nothing`);
    return true;
  } catch (e: any) {
    log.error(`pedido ${pedidoId} cancelado: a pendência do estorno dos benefícios não foi guardada (${e?.message ?? e}) — só as tentativas na hora`);
    return false;
  }
}

/**
 * Os benefícios do pedido que AINDA faltam estornar (pendência aberta) — o cancelamento repetido retoma só estes. Sem a tabela
 * (a migration ainda não chegou) ou com a leitura falhando, devolve todos: o estorno é idempotente, repetir não estorna em dobro.
 */
export async function estornosAbertos(db: any, tenantId: string, pedidoId: string): Promise<BeneficioDoEstorno[]> {
  try {
    const r: any = await db.execute(sql`
      select beneficio from beneficio_estorno_pendente
       where tenant_id = ${tenantId}::uuid and pedido_id = ${pedidoId}::uuid and status = 'pendente'`);
    const abertos = new Set(((r?.rows ?? r ?? []) as any[]).map((x) => x.beneficio));
    return BENEFICIOS_DO_ESTORNO.filter((b) => abertos.has(b));
  } catch {
    return [...BENEFICIOS_DO_ESTORNO];
  }
}

/** Fecha a pendência aberta do benefício (o estorno terminou). Sem pendência aberta, nada muda. */
export async function resolverEstornoPendente(db: any, tenantId: string, pedidoId: string, beneficio: BeneficioDoEstorno): Promise<void> {
  try {
    await db.execute(sql`
      update beneficio_estorno_pendente
         set status = 'feito', resolvida_em = clock_timestamp(), ultimo_erro = null, updated_at = clock_timestamp()
       where tenant_id = ${tenantId}::uuid and pedido_id = ${pedidoId}::uuid and beneficio = ${beneficio} and status = 'pendente'`);
  } catch (e: any) {
    log.warn(`pedido ${pedidoId}: a pendência do estorno de ${NOME_DO_BENEFICIO[beneficio]} não foi fechada (${e?.message ?? e}) — a rotina refaz (é idempotente) e fecha`);
  }
}

/**
 * O estorno falhou: guarda (ou soma na) pendência com o erro e afasta a próxima tentativa (2, 4, 8… minutos, no máximo 1 hora).
 * Cria a pendência se ela não existia (a gravação antes do estorno falhou). Devolve se gravou.
 */
export async function guardarFalhaDoEstorno(
  db: any,
  d: { tenantId: string; pedidoId: string; beneficio: BeneficioDoEstorno; erro: unknown },
): Promise<boolean> {
  const erro = String((d.erro as any)?.message ?? d.erro ?? '').slice(0, 500);
  try {
    await db.execute(sql`
      insert into beneficio_estorno_pendente (tenant_id, pedido_id, beneficio, tentativas, proxima_tentativa_em, ultimo_erro)
      values (${d.tenantId}::uuid, ${d.pedidoId}::uuid, ${d.beneficio}, 1, clock_timestamp() + interval '2 minutes', ${erro})
      on conflict (tenant_id, pedido_id, beneficio) do update
         set tentativas = beneficio_estorno_pendente.tentativas + 1,
             ultimo_erro = excluded.ultimo_erro,
             proxima_tentativa_em = clock_timestamp()
               + least(60, power(2, beneficio_estorno_pendente.tentativas + 1))::int * interval '1 minute',
             updated_at = clock_timestamp()
       where beneficio_estorno_pendente.status = 'pendente'`);
    return true;
  } catch (e: any) {
    log.error(`pedido ${d.pedidoId}: a falha do estorno de ${NOME_DO_BENEFICIO[d.beneficio]} não foi guardada (${e?.message ?? e})`);
    return false;
  }
}

/**
 * A VEZ da rotina (V151, V84): pega as pendências abertas cuja espera acabou e, na MESMA gravação, já soma a tentativa e afasta a
 * próxima (o recuo) — duas rotinas juntas não pegam a mesma (`skip locked`), e o processo que cair no meio deixa a pendência para a
 * próxima volta. A espera fica no `where`, com o índice da fila. `soEmpresas`: só para o teste (no CI as specs dividem o banco).
 */
export async function pegarEstornosDaVez(
  db: any,
  lote: number,
  soEmpresas?: string[],
): Promise<{ id: string; tenant_id: string; pedido_id: string; beneficio: BeneficioDoEstorno; tentativas: number }[]> {
  const soEstas =
    Array.isArray(soEmpresas) && soEmpresas.length
      ? sql`and tenant_id in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})`
      : sql``;
  const r: any = await db.execute(sql`
    update beneficio_estorno_pendente p
       set tentativas = p.tentativas + 1,
           proxima_tentativa_em = clock_timestamp() + least(60, power(2, p.tentativas + 1))::int * interval '1 minute',
           updated_at = clock_timestamp()
     where p.id in (select id from beneficio_estorno_pendente
                     where status = 'pendente' and proxima_tentativa_em <= clock_timestamp() ${soEstas}
                     order by proxima_tentativa_em
                     limit ${lote}
                     for update skip locked)
    returning p.id::text as id, p.tenant_id::text as tenant_id, p.pedido_id::text as pedido_id, p.beneficio, p.tentativas`);
  return (r?.rows ?? r ?? []) as any[];
}

/** Anota o erro da tentativa da rotina (a próxima já foi afastada quando ela pegou a vez). */
export async function anotarErroDoEstorno(db: any, id: string, erro: unknown): Promise<void> {
  try {
    await db.execute(sql`
      update beneficio_estorno_pendente set ultimo_erro = ${String((erro as any)?.message ?? erro ?? '').slice(0, 500)}, updated_at = clock_timestamp()
       where id = ${id}::uuid and status = 'pendente'`);
  } catch (e: any) {
    log.warn(`a falha do estorno pendente ${id} não foi anotada (${e?.message ?? e})`);
  }
}
