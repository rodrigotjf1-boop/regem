import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { idConfigDaLoja } from '../../common/id-deterministico';
import { TRIAGEM_PADRAO, ajustesGravadosDaLoja, lerAjustesDaTriagem, type AjustesDaTriagem } from '../../common/triagem';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Os AJUSTES DA TRIAGEM de uma loja (mig 534: `delivery_config.triagem`). Moram SÓ na linha da EMPRESA (a sem loja): os da
// empresa no topo do objeto e os de cada loja em `lojas.<loja>` — os da loja vencem; sem nenhum, os padrões do protótipo.
// Nunca na linha da loja: o `delivery_config` tem herança por LINHA (a da loja vence inteira), e criar a linha da loja só para
// a triagem tiraria dela os ajustes de entrega da empresa (ERR-450). O Delivery, ao criar a linha da loja, copia a da empresa
// (com a `triagem` junto): o leitor ignora a coluna nas linhas de loja. A linha sincroniza (nuvem ↔ servidor da loja): a fila
// dos dois lados usa os mesmos tempos.

const logger = new Logger('Triagem');

/** Os ajustes que valem para a loja (null = a empresa toda). A leitura nunca derruba a fila: falhou, os padrões (com o log). */
export async function ajustesDaTriagemDaLoja(db: any, tenantId: string, unidadeId: string | null): Promise<AjustesDaTriagem> {
  try {
    const r: any = await db.execute(sql`
      select to_jsonb(d) -> 'triagem' as triagem
        from delivery_config d
       where d.tenant_id = ${tenantId} and d.unidade_id is null
         and jsonb_typeof(to_jsonb(d) -> 'triagem') = 'object'
       order by d.updated_at desc, d.id
       limit 1`);
    const [linha] = ((r?.rows ?? r) ?? []) as { triagem: unknown }[];
    return ajustesGravadosDaLoja(linha?.triagem ?? null, unidadeId);
  } catch (e: any) {
    logger.warn(`ajustes da triagem não lidos (valem os padrões): ${String(e?.code ?? e?.message ?? e).slice(0, 160)}`);
    return TRIAGEM_PADRAO;
  }
}

/**
 * Salva os ajustes da triagem da loja (ou os da empresa, sem loja): o que não vem fica (V16), por cima do que vale hoje para
 * ela. Grava só a coluna `triagem` da linha da EMPRESA, mesclada no banco (V82): a loja em `lojas.<loja>`; a empresa no topo,
 * guardando as lojas. A linha da empresa que ainda não existe nasce pelo id da chave — a nuvem e o servidor da loja criam a
 * MESMA — com os padrões das colunas (os mesmos do Delivery sem linha: neutra); se outro salvamento a criou ao mesmo tempo,
 * grava de novo por cima (ERR-391).
 */
export async function salvarAjustesDaTriagem(db: any, tenantId: string, unidadeId: string | null, dto: unknown): Promise<{ antes: AjustesDaTriagem; depois: AjustesDaTriagem }> {
  const antes = await ajustesDaTriagemDaLoja(db, tenantId, unidadeId);
  const depois = lerAjustesDaTriagem(dto, antes);
  const valor = JSON.stringify(depois);
  const novo = unidadeId
    ? sql`coalesce(case when jsonb_typeof(triagem) = 'object' then triagem end, '{}'::jsonb)
          || jsonb_build_object('lojas', coalesce(case when jsonb_typeof(triagem -> 'lojas') = 'object' then triagem -> 'lojas' end, '{}'::jsonb)
                                         || jsonb_build_object(${unidadeId}::text, ${valor}::jsonb))`
    : sql`${valor}::jsonb || case when jsonb_typeof(triagem -> 'lojas') = 'object'
                                  then jsonb_build_object('lojas', triagem -> 'lojas') else '{}'::jsonb end`;
  const gravar = () =>
    db.execute(sql`update delivery_config set triagem = ${novo}, updated_at = now() where tenant_id = ${tenantId} and unidade_id is null`);
  const upd: any = await gravar();
  if ((upd?.rowCount ?? 0) === 0) {
    await db.execute(sql`
      insert into delivery_config (id, tenant_id, unidade_id)
      values (${idConfigDaLoja('delivery_config', tenantId, null)}, ${tenantId}, null)
      on conflict do nothing`);
    await gravar();
  }
  return { antes, depois };
}
