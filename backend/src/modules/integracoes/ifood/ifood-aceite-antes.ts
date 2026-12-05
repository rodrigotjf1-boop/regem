import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ACEITE DO IFOOD QUE CHEGA ANTES DO PEDIDO (INT-R1-44, auditoria de Integrações R1 refeita, 03/12/2026). Na loja SEM
// servidor local e com o aceite manual, o PLC e o CFM chegam juntos e o detalhe do pedido falha na 1ª consulta: o PLC ficava
// sem confirmação de leitura (volta), mas o CFM — o iFood dizendo que o pedido JÁ foi aceito (no Gestor de Pedidos, fora do
// Regem) — não achava o pedido, era reconhecido sem efeito e se perdia. Na volta seguinte o PLC gravava o pedido como NOVO:
// zero aceites no Regem, o canal com o pedido aceito e o painel esperando alguém aceitar. Agora o aceite fica GUARDADO na
// integração, por pedido, ANTES da confirmação de leitura (`integracao.config.aceitesAntesDoPedido[orderId] = { evento,
// emMs }`, gravado no nível do item — V82), e o ingresso do pedido o aplica pelo MESMO serviço do CFM
// (`materializarSeNovoExterno`, V43). É o mesmo desenho do desfecho guardado (`cancel-pendente.ts`, INT-R2-02): quem guarda
// confere de novo depois de guardar, e quem grava o pedido confere a guarda depois de gravar — um dos dois sempre vê o outro.
// O desfecho guardado (cancelado/concluído) é aplicado ANTES do aceite: o pedido cancelado não é aceito.

/** A guarda vale 2 dias (o iFood guarda os eventos por 8 h): a entrada mais velha sai na próxima gravação. */
export const VALIDADE_DO_ACEITE_ANTES_MS = 2 * 86_400_000;

/** O que `materializarSeNovoExterno` responde. */
export type Materializar = (orderId: string) => Promise<'aceito' | 'adiado' | 'ignorado' | 'nao-encontrado' | 'falhou'>;

export type AceitesAntesDoPedido = {
  /** Guarda o aceite (a repetição renova). `false` = a integração não foi achada: nada guardado. */
  guardar(orderId: string, evento: string | null): Promise<boolean>;
  /** O iFood já aceitou este pedido antes de ele chegar? */
  tem(orderId: string): Promise<boolean>;
  /** Tira a guarda (o aceite foi aplicado, ou não há mais o que aplicar). */
  tirar(orderId: string): Promise<void>;
};

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];

export function aceitesAntesDoPedido(db: any, integracaoId: string, agora: () => number = Date.now): AceitesAntesDoPedido {
  return {
    async guardar(orderId, evento) {
      const pedido = String(orderId);
      const ms = agora();
      const entrada = evento ? { evento, emMs: ms } : { emMs: ms };
      const r = linhas(
        await db.execute(sql`
          update integracao
             set config = jsonb_set(
                   coalesce(config, '{}'::jsonb), '{aceitesAntesDoPedido}',
                   coalesce((select jsonb_object_agg(e.k, e.v)
                               from jsonb_each(case when jsonb_typeof(config -> 'aceitesAntesDoPedido') = 'object'
                                                    then config -> 'aceitesAntesDoPedido' else '{}'::jsonb end) as e(k, v)
                              where case when jsonb_typeof(e.v -> 'emMs') = 'number' then (e.v ->> 'emMs')::numeric else 0 end
                                    > ${ms - VALIDADE_DO_ACEITE_ANTES_MS}::numeric), '{}'::jsonb)
                   || jsonb_build_object(${pedido}::text, ${JSON.stringify(entrada)}::jsonb))
           where id = ${integracaoId}::uuid
          returning id`),
      );
      return r.length > 0;
    },
    async tem(orderId) {
      const [l] = linhas(
        await db.execute(sql`
          select jsonb_typeof(config -> 'aceitesAntesDoPedido' -> ${String(orderId)}::text) = 'object' as tem
            from integracao where id = ${integracaoId}::uuid`),
      );
      return !!l?.tem;
    },
    async tirar(orderId) {
      await db.execute(sql`
        update integracao set config = config #- array['aceitesAntesDoPedido', ${String(orderId)}::text]
         where id = ${integracaoId}::uuid and jsonb_typeof(config -> 'aceitesAntesDoPedido' -> ${String(orderId)}::text) = 'object'`);
    },
  };
}

/**
 * Depois de GRAVAR o pedido (o PLC): o iFood já o tinha aceitado? Aplica pelo caminho de sempre (`materializarSeNovoExterno`:
 * a venda e a cozinha; com o servidor da loja ligado, 'adiado' — quem aceita é ele, como no CFM de pedido que já existe) e
 * tira a guarda. Devolve O QUE O SERVIÇO FEZ com a guarda consumida (INT-R1-69 — antes era só `true`, e o registro dizia
 * "aceito no Regem" também quando o aceite ficava com o servidor da loja e o pedido seguia "novo"): 'aceito' = a venda nasceu
 * aqui; 'adiado' = o aceite fica com o servidor da loja; 'ignorado' = o pedido já não estava "novo" (aceito ou encerrado antes);
 * `null` = não havia guarda (ou, com `ausenteGuarda`, o pedido ainda não está no Regem). A venda que não nasceu LANÇA: a guarda
 * fica, o evento volta e o ingresso (idempotente) tenta de novo. `ausenteGuarda`: na releitura do CFM, o pedido ainda ausente
 * só deixa a guarda.
 */
export async function aplicarAceiteAntesDoPedido(
  pend: AceitesAntesDoPedido,
  materializar: Materializar,
  orderId: string,
  o: { ausenteGuarda?: boolean } = {},
): Promise<'aceito' | 'adiado' | 'ignorado' | null> {
  if (!(await pend.tem(orderId))) return null;
  const m = await materializar(orderId);
  if (m === 'nao-encontrado') {
    if (o.ausenteGuarda) return null;
    throw new Error(`o pedido ${String(orderId).slice(0, 12)} aceito antes de chegar não foi achado depois de gravado`);
  }
  if (m === 'falhou') throw new Error(`o pedido ${String(orderId).slice(0, 12)} chegou aceito pelo iFood, mas a venda não nasceu agora — volta`);
  await pend.tirar(orderId);
  return m;
}

/** A linha do registro para o aceite guardado que o PLC aplicou (INT-R1-69): diz se foi aceito aqui ou se ficou com a loja. */
export function textoDoAceiteGuardado(r: 'aceito' | 'adiado' | 'ignorado' | null): string | null {
  if (r === 'aceito') return 'o iFood já o tinha aceitado — gravado e aceito no Regem';
  if (r === 'adiado') return 'o iFood já o tinha aceitado — gravado; o aceite fica com o servidor da loja (o pedido segue "novo" até lá)';
  return null;
}

/**
 * O CFM (o iFood confirmou o pedido) pelo caminho de sempre. Pedido ainda fora do Regem: GUARDA o aceite antes de quem chama
 * confirmar a leitura (não gravou → lança: sem ACK, volta) e confere de novo — o pedido gravado no meio (outra volta, outra
 * instância) recebe o aceite aqui. 'guardado' = espera o pedido chegar; 'falhou' = a venda não nasceu (sem ACK, volta). Na
 * releitura, devolve o que o serviço de fato fez ('aceito', 'adiado', 'ignorado') — nunca 'aceito' quando o aceite ficou com
 * o servidor da loja (INT-R1-69).
 */
export async function aceiteDoCanal(
  pendencias: () => AceitesAntesDoPedido,
  materializar: Materializar,
  orderId: string,
  evento: string | null,
): Promise<'aceito' | 'adiado' | 'ignorado' | 'guardado' | 'falhou'> {
  const m = await materializar(orderId);
  if (m !== 'nao-encontrado') return m;
  const pend = pendencias();
  if (!(await pend.guardar(orderId, evento)))
    throw new Error(`o aceite do pedido ${String(orderId).slice(0, 12)} não foi guardado (integração não achada)`);
  return (await aplicarAceiteAntesDoPedido(pend, materializar, orderId, { ausenteGuarda: true })) ?? 'guardado';
}
