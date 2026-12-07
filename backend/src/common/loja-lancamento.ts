import { BadRequestException } from '@nestjs/common';
import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Lançar estoque exige saber DE QUAL LOJA (decisão do dono: separação total por loja).
//
// Numa empresa de duas lojas, a sessão só chega sem loja no caso do presidente com
// "todas as lojas" selecionado — e um lançamento feito assim não tem dono: ajustaria o
// saldo de qual das duas? Em vez de adivinhar, recusa e pede para escolher a loja.
//
// Numa empresa de uma loja só, a sessão também chega sem loja (o UnidadeUnicaInterceptor
// zera o filtro), e aí não há ambiguidade: devolve null e o gatilho da mig 253 grava a
// única loja.
export async function exigirLojaParaLancar(
  db: any,
  tenantId: string,
  unidadeId: string | null | undefined,
): Promise<string | null> {
  if (unidadeId) return unidadeId;
  const r: any = await db.execute(
    sql`select count(*)::int as n from unidade where tenant_id = ${tenantId} and deleted_at is null`,
  );
  if (Number((r.rows ?? r)[0]?.n ?? 0) > 1)
    throw new BadRequestException(
      'Escolha a loja para lançar estoque — cada loja tem o próprio estoque.',
    );
  return null;
}

/**
 * A LOJA FÍSICA de uma entrada de mercadoria (EST-R1-73 da auditoria do Estoque, rodada 1 de 06/12/2026): o pedido feito em "Todas as
 * lojas" e recebido na loja A gravava o movimento e o lote SEM loja (o lote sem loja serve a todas — ficava visível na B, e o pedido
 * aparecia recebido na B); a nota avulsa lançada em "Todas" sumia das listas das duas. A entrada é sempre de UMA loja, e é a MESMA no
 * documento, no movimento e no lote: a do documento, senão a escolhida no topo; numa empresa de uma loja só, ELA (V86 — nunca nulo à
 * espera do gatilho); numa de várias, sem loja, 400 com o motivo, antes de qualquer gravação. Empresa sem loja cadastrada: nulo.
 */
export async function lojaFisicaDaEntrada(
  db: any,
  tenantId: string,
  unidadeId: string | null | undefined,
  oQue = 'receber',
): Promise<string | null> {
  if (unidadeId) return unidadeId;
  const r: any = await db.execute(
    sql`select id::text as id from unidade where tenant_id = ${tenantId} and deleted_at is null order by created_at, id limit 2`,
  );
  const lojas = (r.rows ?? r) as { id: string }[];
  if (lojas.length > 1)
    throw new BadRequestException({
      statusCode: 400,
      code: 'ESCOLHA_A_LOJA',
      message: `Escolha a loja no topo da tela para ${oQue} — cada loja tem o próprio estoque, e a mercadoria entra em uma só.`,
    });
  return lojas[0]?.id ?? null;
}
