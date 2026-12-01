import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A BAIXA DO ESTOQUE PENDENTE do pedido concluído (EST-R2-06 da auditoria do Estoque, rodada 4; mig 531).
//
// A conclusão manual não segura a entrega por causa do estoque: a baixa roda depois e, quando cai, a rotina
// `BaixaDoConcluidoProcessor` a refaz. Só que ela olhava só os pedidos concluídos nas últimas 48 h, com o recuo de cada um na
// memória do processo — a baixa que caía por mais de 48 h, ou o servidor religado depois disso, deixava o pedido concluído
// para sempre sem a saída. Agora a falha GUARDA uma pendência durável (uma por venda), que a rotina tenta até o desfecho.
//
// Nunca derrubam quem chama: a conclusão já aconteceu, e a falha de guardar fica no log (a janela de 48 h ainda cobre).

const log = new Logger('BaixaPendente');

/** O desfecho de uma pendência (o que a rotina achou ao refazer a baixa). */
export type DesfechoDaBaixa = 'feita' | 'desfeita' | 'sem_saida';

/**
 * Guarda a pendência da baixa que falhou — ou, se ela já existe e está aberta, soma a tentativa e afasta a próxima (2, 4, 8…
 * minutos, no máximo 1 hora). Devolve se gravou.
 */
export async function guardarBaixaPendente(
  db: any,
  d: { tenantId: string; unidadeId: string | null; comandaId: string; pedidoId: string | null; erro: unknown },
): Promise<boolean> {
  const erro = String((d.erro as any)?.message ?? d.erro ?? '').slice(0, 500);
  try {
    await db.execute(sql`
      insert into estoque_baixa_pendente (tenant_id, unidade_id, comanda_id, pedido_id, tentativas, proxima_tentativa_em, ultimo_erro)
      values (${d.tenantId}::uuid, ${d.unidadeId}::uuid, ${d.comandaId}::uuid, ${d.pedidoId}::uuid, 1,
              clock_timestamp() + interval '2 minutes', ${erro})
      on conflict (tenant_id, comanda_id) do update
         set tentativas = estoque_baixa_pendente.tentativas + 1,
             ultimo_erro = excluded.ultimo_erro,
             proxima_tentativa_em = clock_timestamp()
               + least(60, power(2, estoque_baixa_pendente.tentativas + 1))::int * interval '1 minute',
             updated_at = clock_timestamp()
       where estoque_baixa_pendente.status = 'pendente'`);
    return true;
  } catch (e: any) {
    log.error(`a pendência da baixa da venda ${d.comandaId} não foi guardada (${e?.message ?? e}) — a rotina ainda a procura por 48 h`);
    return false;
  }
}

/** Fecha a pendência aberta da venda com o desfecho (sem pendência aberta, nada muda). */
export async function resolverBaixaPendente(db: any, tenantId: string, comandaId: string, desfecho: DesfechoDaBaixa): Promise<void> {
  try {
    await db.execute(sql`
      update estoque_baixa_pendente
         set status = ${desfecho}, resolvida_em = clock_timestamp(), updated_at = clock_timestamp()
       where tenant_id = ${tenantId}::uuid and comanda_id = ${comandaId}::uuid and status = 'pendente'`);
  } catch (e: any) {
    log.warn(`a pendência da baixa da venda ${comandaId} não foi fechada (${e?.message ?? e}) — a próxima volta fecha`);
  }
}
