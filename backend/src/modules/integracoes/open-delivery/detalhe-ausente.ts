import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O DETALHE QUE O CANAL NÃO TEM (INT-R1-63, auditoria de Integrações R1 do prompt único, 04/12/2026). O CREATED do Delivery
// Direto cujo detalhe (`GET /orders/{id}`) responde 404 ficava em repetição para sempre: sem detalhe, sem ACK, o evento voltava
// a cada 30 s. O contrato do provedor diz o que o 404 é: "O ID do pedido é inválido, ou O pedido está expirado (de acordo com a
// política do Ordering Application)". Um 404 isolado logo depois do CREATED pode ser só o detalhe ainda não disponível; o
// PERSISTENTE (pelo menos `MIN_404` consultas em pelo menos `PRAZO_DO_404_MS`) encerra o evento de forma RASTREÁVEL: a contagem
// fica por pedido em `integracao.config.detalhes404[orderId] = { desdeMs, vezes, ultimoMs, evento, encerradoEmMs? }` (gravada
// no nível do item — V82), o encerramento vai ao log como erro, e a entrada encerrada fica 2 dias. Qualquer outra falha (5xx,
// sem resposta) segue em repetição sem prazo (V147): só o 404 tem desfecho definitivo.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];

/** Quantas consultas com 404 antes de encerrar. */
export const MIN_404 = 3;
/** Há quanto tempo o primeiro 404 tem de ter acontecido para encerrar (o detalhe que ainda não ficou pronto não conta). */
export const PRAZO_DO_404_MS = 5 * 60_000;
/** Quanto tempo a entrada ENCERRADA fica guardada (o rastro); a que ainda conta nunca sai por tempo. */
export const VALIDADE_DO_404_ENCERRADO_MS = 2 * 86_400_000;

export type DetalheAusente = { vezes: number; desdeMs: number; encerrado: boolean };

/**
 * Anota mais um 404 do detalhe deste pedido (soma `vezes`, mantém `desdeMs`) e devolve como ficou. A entrada já encerrada
 * volta encerrada (o CREATED que o canal reenviar depois do ACK é reconhecido de novo, sem recontar). `null` = a integração
 * não foi achada (nada anotado: quem chama não reconhece o evento).
 */
export async function anotarDetalheAusente(
  db: any,
  integracaoId: string,
  orderId: string,
  evento: string | null,
  agora = Date.now(),
): Promise<DetalheAusente | null> {
  const id = String(orderId);
  const corte = agora - VALIDADE_DO_404_ENCERRADO_MS;
  const atual = sql`config -> 'detalhes404' -> ${id}::text`;
  const [l] = linhas(
    await db.execute(sql`
      update integracao
         set config = jsonb_set(
               coalesce(config, '{}'::jsonb), '{detalhes404}',
               coalesce((select jsonb_object_agg(e.k, e.v)
                           from jsonb_each(case when jsonb_typeof(config -> 'detalhes404') = 'object'
                                                then config -> 'detalhes404' else '{}'::jsonb end) as e(k, v)
                          where not (jsonb_typeof(e.v -> 'encerradoEmMs') = 'number' and (e.v ->> 'encerradoEmMs')::numeric <= ${corte}::numeric)),
                        '{}'::jsonb)
               || jsonb_build_object(${id}::text,
                    case when jsonb_typeof(${atual} -> 'encerradoEmMs') = 'number' then ${atual}
                         else jsonb_build_object(
                                'desdeMs', coalesce(case when jsonb_typeof(${atual} -> 'desdeMs') = 'number' then ${atual} -> 'desdeMs' end,
                                                    to_jsonb(${agora}::bigint)),
                                'vezes', coalesce(case when jsonb_typeof(${atual} -> 'vezes') = 'number' then (${atual} ->> 'vezes')::int end, 0) + 1,
                                'ultimoMs', ${agora}::bigint,
                                'evento', ${evento}::text) end))
       where id = ${integracaoId}::uuid
      returning (config -> 'detalhes404' -> ${id}::text ->> 'vezes')::int as vezes,
                (config -> 'detalhes404' -> ${id}::text ->> 'desdeMs')::numeric as desde,
                jsonb_typeof(config -> 'detalhes404' -> ${id}::text -> 'encerradoEmMs') = 'number' as encerrado`),
  );
  return l ? { vezes: Number(l.vezes) || 0, desdeMs: Number(l.desde) || agora, encerrado: !!l.encerrado } : null;
}

/** O 404 já é persistente? (pelo menos `MIN_404` consultas, a primeira há pelo menos `PRAZO_DO_404_MS`) */
export function detalheAusentePersistente(a: DetalheAusente, agora = Date.now()): boolean {
  return a.encerrado || (a.vezes >= MIN_404 && agora - a.desdeMs >= PRAZO_DO_404_MS);
}

/** Encerra a contagem (o evento vai ser reconhecido): fica `encerradoEmMs`, o rastro de 2 dias. */
export async function encerrarDetalheAusente(db: any, integracaoId: string, orderId: string, agora = Date.now()): Promise<void> {
  const id = String(orderId);
  await db.execute(sql`
    update integracao
       set config = jsonb_set(config, array['detalhes404', ${id}::text],
             (config -> 'detalhes404' -> ${id}::text) || jsonb_build_object('encerradoEmMs', ${agora}::bigint))
     where id = ${integracaoId}::uuid
       and jsonb_typeof(config -> 'detalhes404' -> ${id}::text) = 'object'
       and jsonb_typeof(config -> 'detalhes404' -> ${id}::text -> 'encerradoEmMs') is distinct from 'number'`);
}

/** O detalhe veio: a contagem do 404 (não encerrada) sai. Sem a entrada, nada é gravado. */
export async function tirarDetalheAusente(db: any, integracaoId: string, orderId: string): Promise<void> {
  const id = String(orderId);
  await db.execute(sql`
    update integracao set config = config #- array['detalhes404', ${id}::text]
     where id = ${integracaoId}::uuid
       and jsonb_typeof(config -> 'detalhes404' -> ${id}::text) = 'object'
       and jsonb_typeof(config -> 'detalhes404' -> ${id}::text -> 'encerradoEmMs') is distinct from 'number'`);
}
