import { sql } from 'drizzle-orm';
import { linhas, type Executor } from './comum';
import type { Fim } from './contas';

/** Fecha uma autorização, uma vez só. Falso: já tinha acabado. O gatilho da mig 651 recusa a que tenta voltar. */
export async function encerrar(tx: Executor, id: string, fim: Fim, q: { por: string | null; motivo?: string | null }): Promise<boolean> {
  const r = linhas(
    await tx.execute(sql`
      update mister_autorizacao set fim = ${fim}, fim_em = clock_timestamp(), fim_por = ${q.por}::uuid, fim_motivo = ${q.motivo ?? null}, versao = versao + 1, updated_at = clock_timestamp()
       where id = ${id}::uuid and fim is null returning id`),
  );
  return r.length > 0;
}
