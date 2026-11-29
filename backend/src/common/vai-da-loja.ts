import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { chaveDoVaiDaLoja } from './rota-kds';
import { comVaiDaLoja, type TelaDaCorrente } from './fluxo-kds';

/* eslint-disable @typescript-eslint/no-explicit-any */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * O "vai para" POR LOJA dos KDS da rede (auditoria do KDS, rodada 2, KDS-R2-02): {kdsDaRede: próximo | null}, guardado na
 * linha da EMPRESA de `kds_cor_config.rota`, chave `vai:<loja>` (a mesma linha e o mesmo cuidado da rota da loja — V59,
 * nunca uma linha da loja criada só para isso). Vazio = a loja segue o cadastro do KDS. Leitura que nunca derruba quem
 * chama. Usada pela produção (avanço, fila, despacho) e pela revogação do KDS (o cartão da filial vai ao destino DELA).
 */
export async function lerVaiDaLoja(db: any, tenantId: string, loja: string): Promise<Record<string, string | null>> {
  try {
    const r: any = await db.execute(sql`
      select to_jsonb(k) -> 'rota' -> ${chaveDoVaiDaLoja(loja)}::text as vai from kds_cor_config k
       where k.tenant_id = ${tenantId} and k.unidade_id is null`);
    const vai = (r.rows ?? r)[0]?.vai;
    if (!vai || typeof vai !== 'object' || Array.isArray(vai)) return {};
    const limpo: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(vai)) if (UUID_RE.test(k)) limpo[k] = typeof v === 'string' && UUID_RE.test(v) ? v : null;
    return limpo;
  } catch (e: any) {
    new Logger('KDS').warn(`vai para da loja não lido (vale o cadastro): ${e?.message ?? e}`);
    return {};
  }
}

/**
 * As telas de KDS da empresa como a corrente precisa (regras em `common/fluxo-kds`). Com `loja`, o KDS da rede segue o
 * "vai para" daquela loja (`lerVaiDaLoja`).
 */
export async function correnteDosKds(db: any, tenantId: string, loja: string | null = null): Promise<Map<string, TelaDaCorrente>> {
  const r: any = await db.execute(sql`
    select id, proximo_kds_id, ativo, revogado_em, escopo, unidade_id
      from equipamento
     where tenant_id = ${tenantId} and tipo = 'kds'`);
  const vai = loja ? await lerVaiDaLoja(db, tenantId, loja) : {};
  return new Map<string, TelaDaCorrente>(
    ((r.rows ?? r) as any[]).map((t) => {
      const id = String(t.id);
      const tela: TelaDaCorrente = {
        proximoKdsId: t.proximo_kds_id ?? null,
        ativo: t.ativo === true,
        revogado: !!t.revogado_em,
        escopo: t.escopo ?? null,
        unidadeId: t.unidade_id ?? null,
      };
      return [id, comVaiDaLoja(id, tela, vai)];
    }),
  );
}
