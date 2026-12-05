import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { RESERVA_99_MINUTOS } from './food99-catalogo.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A POSSE DE UMA LOJA DA 99 (INT-R4-05, auditoria de Integrações R4 — resíduo do INT-R2-07/ERR-1141). Quem publica numa
// loja da 99 publica SOZINHO: o `updateItem` leva o item inteiro e o upload do "Exportar catálogo" leva o cardápio inteiro,
// cada um montado de uma leitura feita antes. Dois caminhos ao mesmo tempo = o último a chegar desfaz o outro (a 99 voltava
// a R$ 25 depois de confirmar R$ 34, com a fila "aplicado"). A posse tem duas formas, decididas sob a MESMA trava de
// transação da reserva da fila (`food99_envio:reserva`, V10/V151):
//   • a FILA: as linhas "enviando" da integração dentro do prazo (`reservado_ate`) — renovadas antes de cada envio;
//   • o "EXPORTAR CATÁLOGO": `integracao.config.exportacao99 = {dono, ate}` (ate em ms do relógio do BANCO), gravado só
//     pela exportação (mescla da chave — V82; a `integracao` é só da nuvem, não volta da loja pelo sincronismo);
//   • a LOJA SEGURA por um envio da fila sem resposta: a mesma marca, com o dono "sem-resposta" (`segurarLojaSemResposta`).
// Nenhuma das duas pega a loja enquanto a outra a tem; a que morre no meio solta quando o prazo vence. A renovação só vale
// com folga (`POSSE_99_FOLGA_SEGUNDOS`): perto do vencimento ela RECUSA (a posse é dada por perdida) — assim nunca há duas
// donas, mesmo com a outra decidindo no mesmo instante.

/** A renovação exige ao menos esta folga até o vencimento; com menos, a posse é dada por perdida (não renova). */
export const POSSE_99_FOLGA_SEGUNDOS = 30;
/** A exportação sem resposta da 99 (o upload pode chegar lá depois) segura a loja por mais este tempo antes de soltar. */
export const POSSE_99_SEGURAR_INCERTO_SEGUNDOS = 30;
const CHAVE = 'exportacao99';
const PRAZO_MS = RESERVA_99_MINUTOS * 60_000;

const linhas = (r: any): any[] => (r?.rows ?? r) as any[];
const agoraMs = sql`(extract(epoch from now()) * 1000)`;

/** SQL: a integração `i` tem uma exportação com a posse válida agora (a fila não reserva as linhas dela). */
export function exportacaoComPosse(i: SQL): SQL {
  return sql`(case when jsonb_typeof(${i}.config -> ${CHAVE}::text -> 'ate') = 'number'
                   then (${i}.config -> ${CHAVE}::text ->> 'ate')::numeric > ${agoraMs}
                   else false end)`;
}

/** A espera da exportação pela loja ocupada (a fila mandando um lote, outra exportação) antes de responder 409. */
export const POSSE_99_ESPERA_EXPORTACAO_MS = 15_000;

export type PosseDaExportacao = { dono: string; desde: string };

/**
 * A exportação pega a loja, esperando até `esperarMs` se ela está ocupada (a fila mandando, outra exportação); passou disso,
 * 409 com a frase para o gestor. `desde` = o instante do banco em que pegou (o que a fila marcar depois não está no
 * cardápio que a exportação vai ler).
 */
export async function pegarPosseDaExportacao(
  db: any,
  integracaoId: string,
  o: { esperarMs?: number; intervaloMs?: number } = {},
): Promise<PosseDaExportacao> {
  const dono = randomUUID();
  const ate = Date.now() + (o.esperarMs ?? POSSE_99_ESPERA_EXPORTACAO_MS);
  for (;;) {
    const p = await tentarPosseDaExportacao(db, integracaoId, dono);
    if (p) return p;
    if (Date.now() >= ate)
      throw new ConflictException('A 99 desta loja está recebendo as mudanças do cardápio agora: tente exportar de novo em instantes.');
    await new Promise((r) => setTimeout(r, o.intervaloMs ?? 300));
  }
}

/** A exportação perdeu a vez antes de mandar (demorou além do prazo e outro processo pegou a loja). */
export const perdeuAVezNa99 = () =>
  new ConflictException('A exportação perdeu a vez na 99 desta loja (outro envio começou): exporte de novo.');

/**
 * Uma tentativa: só pega com a loja LIVRE — nenhuma linha da fila "enviando" no prazo e nenhuma outra exportação com a
 * posse. `null` = ocupada agora.
 */
export async function tentarPosseDaExportacao(db: any, integracaoId: string, dono: string): Promise<PosseDaExportacao | null> {
  const r: any = await db.transaction(async (tx: any) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('food99_envio:reserva'), 0)`);
    return tx.execute(sql`
      update integracao i
         set config = coalesce(i.config, '{}'::jsonb)
                      || jsonb_build_object(${CHAVE}::text, jsonb_build_object('dono', ${dono}::text, 'ate', floor(${agoraMs}) + ${PRAZO_MS}::numeric))
       where i.id = ${integracaoId}::uuid
         and not ${exportacaoComPosse(sql`i`)}
         and not exists (select 1 from food99_envio o
                          where o.integracao_id = i.id and o.situacao = 'enviando' and o.reservado_ate >= now())
      returning now()::text as desde`);
  });
  const l = linhas(r)[0];
  return l ? { dono, desde: String(l.desde) } : null;
}

/** Renova a posse da exportação (antes de cada chamada à 99). `false` = não é mais dela (venceu ou outra pegou). */
export async function renovarPosseDaExportacao(db: any, integracaoId: string, dono: string): Promise<boolean> {
  const r: any = await db.execute(sql`
    update integracao i
       set config = i.config || jsonb_build_object(${CHAVE}::text, jsonb_build_object('dono', ${dono}::text, 'ate', floor(${agoraMs}) + ${PRAZO_MS}::numeric))
     where i.id = ${integracaoId}::uuid
       and i.config -> ${CHAVE}::text ->> 'dono' = ${dono}::text
       and (case when jsonb_typeof(i.config -> ${CHAVE}::text -> 'ate') = 'number'
                 then (i.config -> ${CHAVE}::text ->> 'ate')::numeric >= ${agoraMs} + ${POSSE_99_FOLGA_SEGUNDOS * 1000}::numeric
                 else false end)
    returning 1 as ok`);
  return linhas(r).length > 0;
}

/**
 * Solta a posse ao terminar (só se ainda é desta exportação) e acorda a fila (o que esperou sai agora). `segurarSegundos`:
 * em vez de soltar, encurta o prazo (a resposta da 99 não veio — o upload pode chegar lá depois; a fila espera). Devolve se
 * a posse ainda era desta exportação no fim.
 */
export async function soltarPosseDaExportacao(
  db: any,
  integracaoId: string,
  tenantId: string,
  dono: string,
  o: { segurarSegundos?: number } = {},
): Promise<boolean> {
  const novo = o.segurarSegundos
    ? sql`i.config || jsonb_build_object(${CHAVE}::text, jsonb_build_object('dono', ${dono}::text, 'ate', floor(${agoraMs}) + ${o.segurarSegundos * 1000}::numeric))`
    : sql`i.config - ${CHAVE}::text`;
  const r: any = await db.execute(sql`
    update integracao i set config = ${novo}
     where i.id = ${integracaoId}::uuid and i.config -> ${CHAVE}::text ->> 'dono' = ${dono}::text
    returning 1 as ok`);
  if (!o.segurarSegundos) await db.execute(sql`select pg_notify('food99_envio', ${tenantId}::text)`);
  return linhas(r).length > 0;
}

/**
 * A loja SEGURA por um envio da fila sem resposta (INT-R4-05, 2ª parte): a mesma marca da posse da exportação, com o dono
 * "sem-resposta" e o prazo de `POSSE_99_SEGURAR_INCERTO_SEGUNDOS` — a reserva da fila (de qualquer processo) e a exportação
 * esperam enquanto o pedido sem resposta pode chegar à 99; ninguém a solta, ela vence sozinha. Quem chama tem a posse da
 * loja pela fila (as linhas dele "enviando"), então nenhuma exportação está com ela; se houver outra marca válida, fica.
 */
export async function segurarLojaSemResposta(db: any, integracaoId: string): Promise<void> {
  await db.execute(sql`
    update integracao i
       set config = coalesce(i.config, '{}'::jsonb)
                    || jsonb_build_object(${CHAVE}::text, jsonb_build_object('dono', 'sem-resposta'::text,
                         'ate', floor(${agoraMs}) + ${POSSE_99_SEGURAR_INCERTO_SEGUNDOS * 1000}::numeric))
     where i.id = ${integracaoId}::uuid and not ${exportacaoComPosse(sql`i`)}`);
}

/**
 * O que a fila marcou DEPOIS de a exportação ler o cardápio e já deu por feito (só acontece se a posse se perdeu no meio):
 * o upload pode ter chegado à 99 depois e desfeito — volta à fila para sair de novo, com o valor de agora. As linhas em envio
 * por outro processo sobem a versão (ele as devolve à fila ao terminar). No caso normal (posse mantida) não acha nada.
 */
export async function reconciliarDepoisDaExportacao(db: any, integracaoId: string, desde: string): Promise<number> {
  const r: any = await db.execute(sql`
    update food99_envio
       set versao = versao + 1,
           situacao = case when situacao = 'enviando' then 'enviando' else 'pendente' end,
           proxima_em = case when situacao = 'enviando' then proxima_em else now() end,
           tentativas = case when situacao = 'enviando' then tentativas else 0 end,
           marcado_em = case when situacao = 'enviando' then marcado_em else clock_timestamp() end
     where integracao_id = ${integracaoId}::uuid and situacao in ('feito', 'enviando') and marcado_em >= ${desde}::timestamptz
    returning id`);
  return linhas(r).length;
}
