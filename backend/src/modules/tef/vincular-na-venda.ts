import { BadRequestException, ConflictException } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { pagamentoTef } from '../../db/schema';
import { CAMINHO_DO_PAINEL_TEF } from './cobranca-sem-venda';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Liga as aprovações da maquininha à venda DENTRO da transação da venda (FIN-R4-01, auditoria do Financeiro, rodada 4).
 *
 * O pedido guardado (F8) durante a espera da maquininha virava uma SEGUNDA venda com a mesma aprovação: o vínculo, feito depois
 * da venda e por cima do anterior, passava a aprovação de uma comanda para a outra — R$ 91,80 em duas vendas com um cartão de
 * R$ 45,90. Agora cada aprovação tem de estar aprovada e livre (ou já nesta venda); a que está ligada a outra venda recusa a venda
 * inteira (409) — a segunda venda não nasce. Travadas sempre na mesma ordem (V114).
 *
 * E é DESTA venda (I4 — rodada 12, FIN-R12-02): com a linha travada (`for update`), a cobrança tem de ter a chave DESTA venda
 * (`chaveDaVenda`), e a gravação confere a chave e a venda na própria instrução — a linha nunca fica com a chave de uma venda e a comanda
 * de outra. A sem venda gravada (anterior à mig 535) nunca entra (I2); sem a chave da venda, nenhuma entra.
 */
export async function vincularTefNaVenda(
  tx: any,
  tenantId: string,
  ids: string[] | null | undefined,
  comandaId: string,
  chaveDaVenda: string | null | undefined,
): Promise<number> {
  const lista = [...new Set((ids ?? []).filter(Boolean))].sort();
  if (!lista.length) return 0;
  const linhas: any[] = await tx
    .select({
      id: pagamentoTef.id,
      status: pagamentoTef.status,
      comandaId: pagamentoTef.comandaId,
      chaveVenda: pagamentoTef.chaveVenda,
      valor: pagamentoTef.valor,
      forma: pagamentoTef.forma,
    })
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
  const resumo = (l: any) => ({ id: l.id, valor: Number(l.valor), forma: l.forma, status: l.status });
  const semVenda = linhas.filter((l) => l.chaveVenda == null);
  if (semVenda.length)
    throw new ConflictException({
      message: `Este pagamento da maquininha não tem venda ligada (de antes da atualização do sistema). Um gestor confere em ${CAMINHO_DO_PAINEL_TEF}.`,
      code: 'TEF_COBRANCA_SEM_VENDA',
      details: { cobrancas: semVenda.map(resumo), painel: CAMINHO_DO_PAINEL_TEF },
    });
  const deOutra = linhas.find((l) => !chaveDaVenda || l.chaveVenda !== chaveDaVenda);
  if (deOutra)
    throw new ConflictException({
      message: 'Este pagamento da maquininha é de OUTRA venda. Receba esta venda com os pagamentos dela.',
      code: 'TEF_DE_OUTRA_VENDA',
      details: { cobranca: resumo(deOutra) },
    });
  if (linhas.some((l) => l.status !== 'aprovado'))
    throw new ConflictException({ message: 'O pagamento da maquininha não está aprovado. Confira no painel TEF.', code: 'TEF_NAO_APROVADO' });
  // A gravação confere de novo a venda e a situação (a linha está travada; a condição deixa a regra na instrução — V43).
  const ligadas: any[] = await tx
    .update(pagamentoTef)
    .set({ comandaId })
    .where(
      and(
        eq(pagamentoTef.tenantId, tenantId),
        inArray(pagamentoTef.id, lista),
        eq(pagamentoTef.chaveVenda, chaveDaVenda as string),
        eq(pagamentoTef.status, 'aprovado'),
        sql`(${pagamentoTef.comandaId} is null or ${pagamentoTef.comandaId} = ${comandaId})`,
      ),
    )
    .returning({ id: pagamentoTef.id });
  if (ligadas.length !== lista.length)
    throw new ConflictException({ message: 'O pagamento da maquininha mudou agora. Confira no painel TEF e receba de novo.', code: 'TEF_JA_VINCULADO' });
  return lista.length;
}
