import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ehServidorLocal } from '../../common/modo';
import { eventoReciboNaoSaiu } from './textos-da-conta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O STATUS DA META NO RECIBO (frente 3 da contratação, fase 8; molde `convocacao/status-da-convocacao.ts`). A Meta aceita a
// mensagem e depois pode avisar que não entregou (`failed`, ERR-1769): o recibo vira "não saiu" e a tela mostra o `wa.me`. Só o
// que estava `enviado` muda, com o evento na MESMA instrução (o status repetido não repete o evento). Só na nuvem. NUNCA lança:
// o status é informativo, o webhook segue (V3).

const log = new Logger('ReciboStatus');

export async function statusDoRecibo(db: any, wamid: unknown, status: unknown): Promise<void> {
  if (ehServidorLocal() || status !== 'failed' || typeof wamid !== 'string' || !wamid.trim()) return;
  try {
    await db.execute(sql`
      with g as (
        update conta_do_dia_lancamento set recibo_envio = 'falhou'
         where recibo_wamid = ${wamid.trim().slice(0, 300)} and recibo_envio = 'enviado'
        returning tenant_id, conta_id)
      insert into conta_do_dia_evento (tenant_id, conta_id, tipo, detalhe)
      select tenant_id, conta_id, 'recibo_nao_saiu', ${eventoReciboNaoSaiu('falhou', '')} from g`);
  } catch (e: any) {
    // O banco sem a 591 (a migration ainda não entrou): não há recibo a marcar — sem barulho a cada status da Meta.
    const code = e?.code ?? e?.cause?.code;
    if (code === '42P01' || code === '42703') return;
    log.warn(`o status da Meta não foi gravado no recibo: ${String(code ?? e?.message ?? e).slice(0, 200)}`);
  }
}
