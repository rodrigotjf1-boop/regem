/* eslint-disable @typescript-eslint/no-explicit-any */
import { sql } from 'drizzle-orm';

// O PRAZO DO PEDIDO PARA O ATENDENTE (Q3 do `docs/plano-atendente-qualidade.md`, C3 do `docs/atendimento-situacoes.md` —
// 30/11/2026). "Cadê meu pedido?" com o pedido ainda na loja: o atendente só tinha a previsão pelo GPS do entregador que já
// saiu; antes disso, nada — e atraso era "pergunta antes se quer a equipe". Agora ele sabe até quando a loja prometeu, quantos
// minutos passou e quando chamar a equipe sem perguntar.
//
// A conta é a MESMA do aviso automático de atraso (mig 347, `delivery/aviso-de-atraso.processor.ts`): o prometido é o tempo de
// entrega ou de retirada da loja (`cardapio_config.tempo_entrega_min` / `tempo_retirada_min`, a config da loja → a da empresa,
// nunca a de outra filial — V59, ERR-808), contado da ENTRADA do pedido; a tolerância é a que a loja ajusta para o aviso
// (`robo_config.aviso_atraso_tolerancia_min`, padrão 10). Só o pedido do cardápio próprio sem agendamento (o do iFood e o da
// 99 têm o prazo da plataforma; o agendado tem o horário dele).

/** O padrão da mig 347 quando a empresa não tem `robo_config`. */
export const TOLERANCIA_PADRAO_MIN = 10;

export type PrazoDoPedido = {
  /** O tempo que a loja promete (minutos), contado da entrada do pedido. */
  prometidoMin: number;
  /** Quantos minutos além do prometido antes de tratar como atraso de verdade (o mesmo do aviso automático). */
  toleranciaMin: number;
  /** O aviso automático de atraso (mig 347) já saiu para este pedido. */
  lojaAvisouOAtraso: boolean;
  /**
   * O aviso automático de atraso VAI sair para este pedido se ele passar do prometido + a tolerância (a 4ª rodada da avaliação,
   * 02/12/2026 — C2: o atendente prometeu "se atrasar eu aviso por aqui" e depois desdisse). A MESMA condição do
   * `delivery/aviso-de-atraso.processor.ts` (V74): a loja ligou o aviso (`robo_config.aviso_atraso`), está na API oficial
   * (`provedor = 'cloud'`) e o pedido tem o telefone do cliente.
   */
  avisaSozinhoSeAtrasar: boolean;
};

/**
 * O prazo de cada pedido da lista — UMA consulta para a lista toda. `robo_config` e `pedido_aviso_atraso` são só da nuvem
 * (migs 342 e 347): no servidor da loja a consulta falha e o mapa volta vazio — sem prazo, o atendente não inventa. Nunca
 * rejeita (quem chama monta a lista de pedidos do cliente; o prazo é um a mais).
 */
export async function prazoParaOAcompanhar(
  db: any,
  tenantId: string,
  pedidos: readonly { id?: unknown }[],
): Promise<Map<string, PrazoDoPedido>> {
  const saida = new Map<string, PrazoDoPedido>();
  const ids = [...new Set(pedidos.map((p) => String(p.id ?? '').trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))];
  if (!ids.length || !tenantId) return saida;
  try {
    const r: any = await db.execute(sql`
      select p.id::text as id, cfg.prometido,
             coalesce(rc.aviso_atraso_tolerancia_min, ${TOLERANCIA_PADRAO_MIN}) as tolerancia,
             exists (select 1 from pedido_aviso_atraso a where a.pedido_id = p.id) as avisado,
             (coalesce(rc.aviso_atraso, false) and cfg.provedor = 'cloud' and p.cliente_telefone is not null) as avisa_sozinho
        from pedido_externo p
        join lateral (
          select c.provedor,
                 case when p.tipo = 'retirada' then c.tempo_retirada_min else c.tempo_entrega_min end as prometido
            from cardapio_config c
           where c.tenant_id = p.tenant_id
             and (c.unidade_id is not distinct from p.unidade_id or c.unidade_id is null)
           order by (c.unidade_id is not distinct from p.unidade_id) desc, (c.unidade_id is null) desc
           limit 1
        ) cfg on true
        left join robo_config rc on rc.tenant_id = p.tenant_id
       where p.tenant_id = ${tenantId}::uuid
         and p.id = any(string_to_array(${ids.join(',')}, ',')::uuid[])
         and p.canal = 'cardapio'
         and p.agendamento is null`);
    for (const x of r?.rows ?? r ?? []) {
      const prometido = Number(x.prometido);
      const tolerancia = Number(x.tolerancia);
      if (!Number.isFinite(prometido) || prometido <= 0) continue; // a loja não informou o tempo: sem prazo
      saida.set(String(x.id), {
        prometidoMin: prometido,
        toleranciaMin: Number.isFinite(tolerancia) && tolerancia >= 0 ? tolerancia : TOLERANCIA_PADRAO_MIN,
        lojaAvisouOAtraso: x.avisado === true,
        avisaSozinhoSeAtrasar: x.avisa_sozinho === true,
      });
    }
  } catch {
    /* servidor da loja (sem as tabelas só da nuvem) ou falha na leitura: sem prazo — o atendente diz só o que veio */
  }
  return saida;
}
