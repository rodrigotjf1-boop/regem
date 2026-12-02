import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CANCELAMENTO PENDENTE de um pedido num canal (iFood, 99): a "blindagem do cancel" põe o pedido em
// `integracao.config.pendingCancels[orderId]` quando o canal não aceitou o cancelamento, e o poller reenvia.
//
// Cada operação grava no banco SÓ a entrada daquele pedido (V82, ERR-345, ERR-474): a cópia da config em memória apagava
// o que outro escritor gravou no meio — outra chave (o ajuste da tela, a saúde da integração) ou o pendente de OUTRO
// pedido cancelado ao mesmo tempo, que então nunca era reenviado (cancelado no Regem, não no canal). A tentativa soma no
// banco; o retorno é o `pendingCancels` como ficou, para atualizar a cópia de quem chamou.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];

/** Só os campos com valor: o que veio vazio mantém o que o pendente já tinha (o motivo do primeiro pedido, por exemplo). */
function comValor(dados: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(dados).filter(([, v]) => v !== undefined && v !== null));
}

/**
 * Marca o cancelamento pendente de UM pedido (ou soma uma tentativa ao que já existe), mesclando no banco só a entrada
 * dele. `dados` = o que acompanha o pedido (o motivo); o que vier vazio mantém o anterior. Devolve o `pendingCancels`.
 */
export async function marcarCancelPendente(db: any, integracaoId: string, orderId: string, dados: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const pedido = String(orderId);
  const [l] = linhas(
    await db.execute(sql`
      update integracao
         set config = jsonb_set(
               coalesce(config, '{}'::jsonb), '{pendingCancels}',
               coalesce(config -> 'pendingCancels', '{}'::jsonb) || jsonb_build_object(
                 ${pedido}::text,
                 coalesce(config -> 'pendingCancels' -> ${pedido}::text, '{}'::jsonb)
                   || ${JSON.stringify(comValor(dados))}::jsonb
                   || jsonb_build_object('attempts', coalesce((config -> 'pendingCancels' -> ${pedido}::text ->> 'attempts')::int, 0) + 1)))
       where id = ${integracaoId}::uuid
      returning config -> 'pendingCancels' as pend`),
  );
  return (l?.pend as Record<string, any>) ?? {};
}

// ===== O CANCELAMENTO QUE O CANAL MANDOU ANTES DO PEDIDO (INT-R2-02, auditoria de Integrações, 30/11/2026) =====
// O Open Delivery (Delivery Direto) e o iFood avisam por eventos, e o CANCELLED/CAN pode chegar antes do CREATED/PLC do
// mesmo pedido. Antes o reflexo não achava o pedido, devolvia "ignorado", o cancelamento era confirmado ao canal sem efeito
// e o pedido criado depois ficava "novo" (com o aceite automático: venda, cozinha e via de um pedido cancelado). Agora o
// cancelamento fica GUARDADO na integração, por pedido (`config.canceladosAntesDoPedido[orderId]` — o mesmo mecanismo do
// pendente acima, gravado no nível do item: V82, ERR-474; outra chave, porque o `pendingCancels` é o que a LOJA manda ao
// canal e o poller reenvia), e só então é confirmado; o ingresso do pedido confere a guarda e cancela pelo caminho de sempre.

/** A guarda vale 2 dias (o iFood guarda os eventos por 8 h): a entrada mais velha sai na próxima gravação. */
export const VALIDADE_DO_CANCELADO_ANTES_MS = 2 * 86_400_000;

export type CanceladosAntesDoPedido = {
  /** Guarda o cancelamento do pedido (a repetição renova). `false` = a integração não foi achada: nada guardado. */
  guardar(orderId: string, evento: string | null): Promise<boolean>;
  /** O canal já cancelou este pedido antes de ele chegar? */
  tem(orderId: string): Promise<boolean>;
  /** Tira a guarda (o cancelamento foi aplicado). */
  tirar(orderId: string): Promise<void>;
};

export function canceladosAntesDoPedido(db: any, integracaoId: string, agora: () => number = Date.now): CanceladosAntesDoPedido {
  return {
    async guardar(orderId, evento) {
      const pedido = String(orderId);
      const ms = agora();
      const entrada = { ...comValor({ evento }), emMs: ms };
      const r = linhas(
        await db.execute(sql`
          update integracao
             set config = jsonb_set(
                   coalesce(config, '{}'::jsonb), '{canceladosAntesDoPedido}',
                   coalesce((select jsonb_object_agg(e.k, e.v)
                               from jsonb_each(coalesce(config -> 'canceladosAntesDoPedido', '{}'::jsonb)) as e(k, v)
                              where case when jsonb_typeof(e.v -> 'emMs') = 'number' then (e.v ->> 'emMs')::numeric else 0 end
                                    > ${ms - VALIDADE_DO_CANCELADO_ANTES_MS}::numeric), '{}'::jsonb)
                   || jsonb_build_object(${pedido}::text, ${JSON.stringify(entrada)}::jsonb))
           where id = ${integracaoId}::uuid
          returning id`),
      );
      return r.length > 0;
    },
    async tem(orderId) {
      const [l] = linhas(
        await db.execute(sql`
          select jsonb_exists(coalesce(config -> 'canceladosAntesDoPedido', '{}'::jsonb), ${String(orderId)}::text) as tem
            from integracao where id = ${integracaoId}::uuid`),
      );
      return !!l?.tem;
    },
    async tirar(orderId) {
      const pedido = String(orderId);
      await db.execute(sql`
        update integracao
           set config = jsonb_set(config, '{canceladosAntesDoPedido}', (config -> 'canceladosAntesDoPedido') - ${pedido}::text)
         where id = ${integracaoId}::uuid and jsonb_exists(coalesce(config -> 'canceladosAntesDoPedido', '{}'::jsonb), ${pedido}::text)`);
    },
  };
}

type RefletirCancelado = (orderId: string) => Promise<string>;

/**
 * O CANCELAMENTO DO CANAL (o CANCELLED do Open Delivery, o CAN do iFood) pelo caminho de sempre (`refletirStatusExterno`).
 * Pedido ainda fora do Regem: GUARDA o cancelamento antes de quem chama confirmar ao canal (não gravou → lança: sem ACK,
 * volta) e confere de novo — o pedido gravado no meio (outra volta, outra instância) é cancelado aqui; senão, o ingresso dele
 * confere a guarda DEPOIS de gravar: um dos dois sempre vê o outro. 'guardado' = espera o pedido chegar.
 */
export async function cancelamentoDoCanal(
  pendencias: () => CanceladosAntesDoPedido,
  refletirCancelado: RefletirCancelado,
  orderId: string,
  evento: string | null,
): Promise<'aplicado' | 'ignorado' | 'guardado'> {
  const r = await refletirCancelado(orderId);
  if (r !== 'nao-encontrado') return r === 'aplicado' ? 'aplicado' : 'ignorado';
  const pend = pendencias();
  if (!(await pend.guardar(orderId, evento))) throw new Error(`o cancelamento do pedido ${String(orderId).slice(0, 12)} não foi guardado (integração não achada)`);
  const deNovo = await refletirCancelado(orderId);
  if (deNovo === 'nao-encontrado') return 'guardado';
  await pend.tirar(orderId);
  return deNovo === 'aplicado' ? 'aplicado' : 'ignorado';
}

/**
 * Depois de GRAVAR o pedido novo: o canal já o tinha cancelado? Cancela pelo caminho de sempre e tira a guarda. `true` =
 * cancelado (quem chama não confirma o pedido no canal). Lança se o cancelamento não foi aplicado (o evento volta e o
 * ingresso, idempotente, tenta de novo).
 */
export async function aplicarCanceladoAntesDoPedido(pend: CanceladosAntesDoPedido, refletirCancelado: RefletirCancelado, orderId: string): Promise<boolean> {
  if (!(await pend.tem(orderId))) return false;
  if ((await refletirCancelado(orderId)) === 'nao-encontrado') throw new Error(`o pedido ${String(orderId).slice(0, 12)} cancelado antes de chegar não foi achado depois de gravado`);
  await pend.tirar(orderId);
  return true;
}

/** Tira UM pedido dos pendentes (o canal aceitou, ou desistiu-se dele). Sem a entrada, nada muda. Devolve o `pendingCancels`. */
export async function tirarCancelPendente(db: any, integracaoId: string, orderId: string): Promise<Record<string, any> | null> {
  const pedido = String(orderId);
  const [l] = linhas(
    await db.execute(sql`
      update integracao
         set config = jsonb_set(config, '{pendingCancels}', (config -> 'pendingCancels') - ${pedido}::text)
       where id = ${integracaoId}::uuid and jsonb_exists(coalesce(config -> 'pendingCancels', '{}'::jsonb), ${pedido}::text)
      returning config -> 'pendingCancels' as pend`),
  );
  return l ? ((l.pend as Record<string, any>) ?? {}) : null;
}
