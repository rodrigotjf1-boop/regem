import { BadRequestException, ConflictException } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { pagamentoTef } from '../../db/schema';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Liga as aprovações da maquininha à venda DENTRO da transação da venda (FIN-R4-01, auditoria do Financeiro, rodada 4).
 *
 * O pedido guardado (F8) durante a espera da maquininha virava uma SEGUNDA venda com a mesma aprovação: o vínculo, feito depois
 * da venda e por cima do anterior, passava a aprovação de uma comanda para a outra — R$ 91,80 em duas vendas com um cartão de
 * R$ 45,90. Agora cada aprovação tem de estar aprovada e livre (ou já nesta venda); a que está ligada a outra venda recusa a venda
 * inteira (409) — a segunda venda não nasce. Travadas sempre na mesma ordem (V114).
 */
export async function vincularTefNaVenda(tx: any, tenantId: string, ids: string[] | null | undefined, comandaId: string): Promise<number> {
  const lista = [...new Set((ids ?? []).filter(Boolean))].sort();
  if (!lista.length) return 0;
  const linhas: any[] = await tx
    .select({ id: pagamentoTef.id, status: pagamentoTef.status, comandaId: pagamentoTef.comandaId })
    .from(pagamentoTef)
    .where(and(eq(pagamentoTef.tenantId, tenantId), inArray(pagamentoTef.id, lista)))
    .orderBy(pagamentoTef.id)
    .for('update');
  if (linhas.length !== lista.length) throw new BadRequestException('Pagamento da maquininha não encontrado. Confira no painel TEF.');
  if (linhas.some((l) => l.comandaId && l.comandaId !== comandaId))
    throw new ConflictException({
      message: 'Este pagamento da maquininha já está ligado a outra venda. Confira no painel TEF antes de receber de novo.',
      code: 'TEF_JA_VINCULADO',
    });
  if (linhas.some((l) => l.status !== 'aprovado'))
    throw new ConflictException({ message: 'O pagamento da maquininha não está aprovado. Confira no painel TEF.', code: 'TEF_NAO_APROVADO' });
  await tx
    .update(pagamentoTef)
    .set({ comandaId })
    .where(and(eq(pagamentoTef.tenantId, tenantId), inArray(pagamentoTef.id, lista)));
  return lista.length;
}
