import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A OBRIGAÇÃO DE CONFIRMAR o pedido no Open Delivery (Delivery Direto) — INT-R1-41 (auditoria de Integrações R1 refeita,
// 03/12/2026). O poller grava o pedido CREATED, confirma ao canal (`POST /orders/{id}/confirm`) e reconhece o evento. Antes a
// confirmação engolia qualquer resposta (`.catch(() => {})`, sem olhar o HTTP): com 503 ou erro de transporte o evento era
// reconhecido, ninguém ficava sabendo e a confirmação nunca mais era tentada — o pedido ficava no Regem e o canal o via sem
// aceite. Agora a obrigação fica GUARDADA na integração, por pedido, ANTES da confirmação de leitura (V147), em
// `integracao.config.confirmacoesPendentes[<orderId>] = { desdeMs, tentativas, proximaMs, codigo }` — gravada no nível do
// item (V82, como o `pendingCancels` e o `despachosAdiados99`) — e só sai com o desfecho: o canal aceitou (202), o canal já
// mostra o pedido confirmado ou cancelado (`lastEvent` do detalhe), o canal não tem mais o pedido (404) ou o pedido foi
// cancelado no Regem. A vez de cada tentativa é RESERVADA numa gravação condicional (a espera no `where`, V84/V151): duas
// instâncias do poller não confirmam o mesmo pedido ao mesmo tempo, e a falha já deixa a próxima vez marcada.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];

/** Espera depois da tentativa N (1 = a primeira): 30 s, 1, 2, 4, 8 min e depois 10 min — a obrigação nunca é descartada. */
export function esperaDaConfirmacaoMs(tentativas: number): number {
  const n = Math.max(1, Math.floor(Number(tentativas) || 1));
  return Math.min(600_000, 30_000 * 2 ** Math.min(n - 1, 5));
}

/** Quantas obrigações uma volta do poller tenta, no máximo, por loja (as mais atrasadas primeiro). */
export const CONFIRMACOES_POR_VOLTA = 20;

/**
 * Guarda a obrigação de confirmar o pedido (devida já). A repetição (o CREATED que volta) mantém a entrada que existe — as
 * tentativas e a espera não recomeçam. `false` = a integração não foi achada: nada guardado (quem chama não confirma a leitura).
 */
export async function guardarConfirmacao(db: any, integracaoId: string, orderId: string, codigo: string | null, agora = Date.now()): Promise<boolean> {
  const id = String(orderId);
  const r = linhas(
    await db.execute(sql`
      update integracao
         set config = jsonb_set(
               coalesce(config, '{}'::jsonb), '{confirmacoesPendentes}',
               coalesce(case when jsonb_typeof(config -> 'confirmacoesPendentes') = 'object' then config -> 'confirmacoesPendentes' end, '{}'::jsonb)
               || jsonb_build_object(${id}::text,
                    case when jsonb_typeof(config -> 'confirmacoesPendentes' -> ${id}::text) = 'object'
                         then config -> 'confirmacoesPendentes' -> ${id}::text
                         else jsonb_build_object('desdeMs', ${agora}::bigint, 'tentativas', 0, 'proximaMs', ${agora}::bigint,
                                                 'codigo', ${codigo}::text) end))
       where id = ${integracaoId}::uuid
      returning id`),
  );
  return r.length > 0;
}

/**
 * RESERVA a vez de tentar: soma a tentativa e marca a próxima vez (`esperaDaConfirmacaoMs`) na MESMA gravação que confere que
 * a obrigação existe e já é devida. `null` = não é a vez (outra instância reservou, a espera não acabou) ou a obrigação já saiu.
 */
export async function reservarConfirmacao(
  db: any,
  integracaoId: string,
  orderId: string,
  agora = Date.now(),
): Promise<{ tentativas: number; codigo: string | null } | null> {
  const id = String(orderId);
  const tentativas = sql`coalesce(case when jsonb_typeof(config -> 'confirmacoesPendentes' -> ${id}::text -> 'tentativas') = 'number'
                                       then (config -> 'confirmacoesPendentes' -> ${id}::text ->> 'tentativas')::int end, 0)`;
  const [l] = linhas(
    await db.execute(sql`
      update integracao
         set config = jsonb_set(config, array['confirmacoesPendentes', ${id}::text],
               (config -> 'confirmacoesPendentes' -> ${id}::text)
               || jsonb_build_object('tentativas', ${tentativas} + 1,
                                     'proximaMs', ${agora}::bigint + least(600000, 30000 * power(2, least(${tentativas}, 5)))::bigint))
       where id = ${integracaoId}::uuid
         and jsonb_typeof(config -> 'confirmacoesPendentes' -> ${id}::text) = 'object'
         and coalesce(case when jsonb_typeof(config -> 'confirmacoesPendentes' -> ${id}::text -> 'proximaMs') = 'number'
                           then (config -> 'confirmacoesPendentes' -> ${id}::text ->> 'proximaMs')::numeric end, 0) <= ${agora}::numeric
      returning (config -> 'confirmacoesPendentes' -> ${id}::text ->> 'tentativas')::int as tentativas,
                config -> 'confirmacoesPendentes' -> ${id}::text ->> 'codigo' as codigo`),
  );
  return l ? { tentativas: Number(l.tentativas) || 1, codigo: l.codigo ?? null } : null;
}

/** Tira a obrigação (o desfecho chegou). Sem a entrada, nada é gravado. */
export async function tirarConfirmacao(db: any, integracaoId: string, orderId: string): Promise<void> {
  const id = String(orderId);
  await db.execute(sql`
    update integracao set config = config #- array['confirmacoesPendentes', ${id}::text]
     where id = ${integracaoId}::uuid and jsonb_typeof(config -> 'confirmacoesPendentes' -> ${id}::text) = 'object'`);
}

/**
 * As obrigações DEVIDAS desta integração (a espera no `where`, V84), as mais atrasadas primeiro, com o pedido do Regem ao lado
 * (a loja e o canal da integração; por igualdade — V85). Até `limite` por volta.
 */
export async function confirmacoesDevidas(
  db: any,
  integracaoId: string,
  agora = Date.now(),
  limite = CONFIRMACOES_POR_VOLTA,
): Promise<Array<{ orderId: string; codigo: string | null; pedidoId: string | null; status: string | null; displayId: string | null }>> {
  const r = linhas(
    await db.execute(sql`
      select e.k as ext, e.v ->> 'codigo' as codigo, pe.id as pedido_id, pe.status, pe.display_id,
             coalesce(case when jsonb_typeof(e.v -> 'proximaMs') = 'number' then (e.v ->> 'proximaMs')::numeric end, 0) as proxima
        from integracao i
        cross join lateral jsonb_each(case when jsonb_typeof(i.config -> 'confirmacoesPendentes') = 'object'
                                           then i.config -> 'confirmacoesPendentes' else '{}'::jsonb end) as e(k, v)
        left join pedido_externo pe on pe.tenant_id = i.tenant_id and pe.canal = i.canal and pe.external_id = e.k
       where i.id = ${integracaoId}::uuid
         and coalesce(case when jsonb_typeof(e.v -> 'proximaMs') = 'number' then (e.v ->> 'proximaMs')::numeric end, 0) <= ${agora}::numeric
       order by proxima, e.k
       limit ${Math.max(1, Math.min(Math.floor(limite) || CONFIRMACOES_POR_VOLTA, 200))}`),
  );
  return r.map((l) => ({
    orderId: String(l.ext),
    codigo: l.codigo ?? null,
    pedidoId: l.pedido_id ?? null,
    status: l.status ?? null,
    displayId: l.display_id ?? null,
  }));
}
