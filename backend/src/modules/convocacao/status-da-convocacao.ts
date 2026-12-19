import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ehServidorLocal } from '../../common/modo';
import { EVENTO_LIDA, eventoEntregue } from './textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O STATUS DA META NA CONVOCAÇÃO (frente 3 da contratação, fase 7; protótipo A:190–191). O webhook da API oficial manda o
// `statuses[]` de cada mensagem (`sent`, `delivered`, `read`, `failed`); o laço do `whatsapp-cloud.service.ts` chama daqui com
// o `wamid`. A convocação guarda a 1ª entrega e a 1ª leitura (gravação condicional: o status repetido ou fora de ordem não
// grava de novo nem repete o evento) e os eventos "Entregue no WhatsApp da Ana" e "Lida"; o `failed` marca o envio (a tela
// mostra o `wa.me`). Só na nuvem (a tabela é `@cloud-only`). NUNCA lança: o status é informativo, o webhook segue (V3).

const log = new Logger('ConvocacaoStatus');
const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

export async function statusDaConvocacao(db: any, wamid: unknown, status: unknown): Promise<void> {
  if (ehServidorLocal() || typeof wamid !== 'string' || !wamid.trim()) return;
  const id = wamid.trim().slice(0, 300);
  try {
    if (status === 'failed') {
      await db.execute(sql`update convocacao set envio = 'falhou' where wamid = ${id} and envio = 'enviado'`);
      return;
    }
    if (status !== 'delivered' && status !== 'read') return;
    await db.transaction(async (tx: any) => {
      // A leitura também vale como entrega (a Meta pode mandar o "read" antes do "delivered", ou só ele).
      const gravadas = linhas(
        await tx.execute(sql`
          update convocacao c
             set entregue_em = coalesce(c.entregue_em, clock_timestamp()),
                 lida_em = case when ${status} = 'read' then coalesce(c.lida_em, clock_timestamp()) else c.lida_em end
           where c.wamid = ${id}
             and (c.entregue_em is null or (${status} = 'read' and c.lida_em is null))
          returning c.id::text as id, c.tenant_id::text as tenant_id, c.colaborador_id::text as colaborador_id`),
      );
      for (const g of gravadas) {
        const [p] = linhas(
          await tx.execute(sql`
            select coalesce(nullif(btrim(dp.nome_social), ''), col.nome) as nome, dp.sexo,
                   exists (select 1 from convocacao_evento e where e.convocacao_id = ${g.id}::uuid and e.tipo = 'entregue') as ja_entregue,
                   exists (select 1 from convocacao_evento e where e.convocacao_id = ${g.id}::uuid and e.tipo = 'lida') as ja_lida
              from colaborador col
              left join colaborador_dados_pessoais dp on dp.colaborador_id = col.id and dp.tenant_id = col.tenant_id
             where col.id = ${g.colaborador_id}::uuid and col.tenant_id = ${g.tenant_id}::uuid`),
        );
        if (p && p.ja_entregue !== true)
          await tx.execute(sql`
            insert into convocacao_evento (tenant_id, convocacao_id, tipo, detalhe)
            values (${g.tenant_id}::uuid, ${g.id}::uuid, 'entregue', ${eventoEntregue(p.nome, p.sexo)})`);
        if (status === 'read' && p && p.ja_lida !== true)
          await tx.execute(sql`
            insert into convocacao_evento (tenant_id, convocacao_id, tipo, detalhe)
            values (${g.tenant_id}::uuid, ${g.id}::uuid, 'lida', ${EVENTO_LIDA})`);
      }
    });
  } catch (e: any) {
    // O banco sem a 589 (a migration ainda não entrou): não há convocação a marcar — sem barulho a cada status da Meta.
    const code = e?.code ?? e?.cause?.code;
    if (code === '42P01' || code === '42703') return;
    log.warn(`o status da Meta não foi gravado na convocação: ${String(code ?? e?.message ?? e).slice(0, 200)}`);
  }
}
