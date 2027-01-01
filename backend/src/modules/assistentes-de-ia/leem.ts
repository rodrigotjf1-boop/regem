import { sql } from 'drizzle-orm';
import { ehServidorLocal } from '../../common/modo';
import type { DrizzleDB } from '../../db/drizzle.module';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A loja tirou este cardápio dos assistentes (mig 655)? Quem pergunta é a página pública: com `true`, ela sai dos índices de busca e perde os
 * dados para assistentes; quem tem o link continua abrindo. Sem a tabela (a migration não entrou), vale como sempre foi: eles leem.
 *
 * No SERVIDOR DA LOJA a tabela não existe (só nuvem), e ninguém de fora abre o cardápio por ele: nem pergunta ao banco. Isto roda a cada
 * cardápio aberto, e cada abertura deixaria um erro no registro do Postgres de lá (V1).
 */
export async function foraDosAssistentes(db: Pick<DrizzleDB, 'execute'>, token: string): Promise<boolean> {
  if (ehServidorLocal()) return false;
  try {
    const r: any = await db.execute(sql`
      select 1 as fora from assistente_vitrine v join cardapio_config c on c.id = v.cardapio_id where c.token = ${token} and not v.leem limit 1`);
    return ((r?.rows ?? r) as any[]).length > 0;
  } catch (e: any) {
    if (String(e?.code ?? e?.cause?.code ?? '') === '42P01') return false;
    throw e;
  }
}
