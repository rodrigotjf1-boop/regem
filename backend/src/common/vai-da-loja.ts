import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { chaveDoVaiDaLoja } from './rota-kds';
import { comVaiDaLoja, type TelaDaCorrente } from './fluxo-kds';
import { idConfigDaLoja } from './id-deterministico';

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
    return limparVai((r.rows ?? r)[0]?.vai);
  } catch (e: any) {
    new Logger('KDS').warn(`vai para da loja não lido (vale o cadastro): ${e?.message ?? e}`);
    return {};
  }
}

/** O `vai:<loja>` guardado, limpo: só id de KDS → id de KDS (ou null = termina). */
function limparVai(vai: unknown): Record<string, string | null> {
  if (!vai || typeof vai !== 'object' || Array.isArray(vai)) return {};
  const limpo: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(vai)) if (UUID_RE.test(k)) limpo[k] = typeof v === 'string' && UUID_RE.test(v) ? v : null;
  return limpo;
}

/**
 * A corrente de CADA loja da empresa (auditoria do KDS, rodada 2, KDS-R2-02): o KDS da rede aberto sem loja (o aparelho da
 * rede, quem vê "todas as lojas") decidia "começo de corrente" pelo cadastro — sem o "vai para" de cada filial. Duas
 * consultas para todas as lojas (os KDS e a rota da empresa), nunca uma por loja (V48/escala). Leitura que nunca derruba
 * quem chama: sem a rota, cada loja segue o cadastro.
 */
export async function correntesDasLojas(db: any, tenantId: string, lojas: string[]): Promise<Map<string, Map<string, TelaDaCorrente>>> {
  const r: any = await db.execute(sql`
    select id, proximo_kds_id, ativo, revogado_em, escopo, unidade_id
      from equipamento
     where tenant_id = ${tenantId} and tipo = 'kds'`);
  let rota: Record<string, unknown> = {};
  try {
    const c: any = await db.execute(sql`
      select to_jsonb(k) -> 'rota' as rota from kds_cor_config k where k.tenant_id = ${tenantId} and k.unidade_id is null`);
    const v = (c.rows ?? c)[0]?.rota;
    if (v && typeof v === 'object' && !Array.isArray(v)) rota = v as Record<string, unknown>;
  } catch (e: any) {
    new Logger('KDS').warn(`rota das lojas não lida (vale o cadastro): ${e?.message ?? e}`);
  }
  const telas = ((r.rows ?? r) as any[]).map((t) => ({
    id: String(t.id),
    tela: {
      proximoKdsId: t.proximo_kds_id ?? null,
      ativo: t.ativo === true,
      revogado: !!t.revogado_em,
      escopo: t.escopo ?? null,
      unidadeId: t.unidade_id ?? null,
    } as TelaDaCorrente,
  }));
  const porLoja = new Map<string, Map<string, TelaDaCorrente>>();
  for (const loja of lojas) {
    const vai = limparVai(rota[chaveDoVaiDaLoja(loja)]);
    porLoja.set(loja, new Map(telas.map(({ id, tela }) => [id, comVaiDaLoja(id, tela, vai)])));
  }
  return porLoja;
}

/**
 * Grava o "vai para" de KDS da rede SÓ nesta loja (`vai:<loja>` na rota da linha da EMPRESA), mesclando no banco (V82): cada
 * filial e cada KDS só a sua chave; a linha da empresa nasce com os padrões se faltar (dois únicos — ERR-391). Na transação
 * de quem chama.
 */
export async function gravarVaiDaLoja(tx: any, tenantId: string, loja: string, vai: Record<string, string | null>): Promise<void> {
  const chave = chaveDoVaiDaLoja(loja);
  await tx.execute(sql`
    insert into kds_cor_config (id, tenant_id, unidade_id)
    values (${idConfigDaLoja('kds_cor_config', tenantId, null)}, ${tenantId}, null)
    on conflict do nothing`);
  await tx.execute(sql`
    update kds_cor_config
       set rota = coalesce(case when jsonb_typeof(rota) = 'object' then rota end, '{}'::jsonb)
                  || jsonb_build_object(${chave}::text,
                       coalesce(case when jsonb_typeof(rota -> ${chave}::text) = 'object' then rota -> ${chave}::text end, '{}'::jsonb)
                       || ${JSON.stringify(vai)}::jsonb),
           updated_at = now()
     where tenant_id = ${tenantId} and unidade_id is null`);
}

/**
 * A empresa com UMA loja viva (ou nenhuma): o cadastro do KDS da rede é o da loja, e um `vai:<loja>` guardado de quando havia
 * várias passaria por cima dele (auditoria do KDS, rodada 3, KDS-R2-02: a filial B desativada; A escolheu outra estação na
 * gaveta e o cadastro mudou, mas a rota e o avanço em A seguiam o destino antigo gravado por filial — "salvei e não ficou").
 */
export async function empresaDeUmaLoja(db: any, tenantId: string): Promise<boolean> {
  const r: any = await db.execute(sql`
    select count(*)::int as n from (select 1 from unidade where tenant_id = ${tenantId} and deleted_at is null limit 2) x`);
  return Number((r.rows ?? r)[0]?.n ?? 0) <= 1;
}

/** Algum `vai:<loja>` guardado manda este KDS da rede para outro lugar? (leitura que tolera a coluna ausente) */
export async function temVaiDoKdsDaRede(db: any, tenantId: string, kdsId: string): Promise<boolean> {
  try {
    const r: any = await db.execute(sql`
      select exists (
        select 1 from kds_cor_config k,
               jsonb_each(case when jsonb_typeof(to_jsonb(k) -> 'rota') = 'object' then to_jsonb(k) -> 'rota' else '{}'::jsonb end) e(chave, v)
         where k.tenant_id = ${tenantId} and k.unidade_id is null
           and e.chave like 'vai:%' and jsonb_typeof(e.v) = 'object' and e.v ? ${kdsId}::text) as tem`);
    return (r.rows ?? r)[0]?.tem === true;
  } catch (e: any) {
    new Logger('KDS').warn(`vai para por loja não lido: ${e?.message ?? e}`);
    return false;
  }
}

/**
 * Tira este KDS da rede de TODO `vai:<loja>` guardado — o cadastro dele volta a valer em todas as lojas. Para a empresa de
 * uma loja só (`empresaDeUmaLoja`), quando o cadastro muda pela gaveta ou por Equipamentos. Na transação de quem chama.
 */
export async function tirarVaiDoKdsDaRede(tx: any, tenantId: string, kdsId: string): Promise<void> {
  await tx.execute(sql`
    update kds_cor_config
       set rota = (select coalesce(jsonb_object_agg(e.chave, case when e.chave like 'vai:%' and jsonb_typeof(e.v) = 'object'
                                                                   then e.v - ${kdsId}::text else e.v end), '{}'::jsonb)
                     from jsonb_each(rota) e(chave, v)),
           updated_at = now()
     where tenant_id = ${tenantId} and unidade_id is null and jsonb_typeof(rota) = 'object'
       and exists (select 1 from jsonb_each(rota) e(chave, v)
                    where e.chave like 'vai:%' and jsonb_typeof(e.v) = 'object' and e.v ? ${kdsId}::text)`);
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
