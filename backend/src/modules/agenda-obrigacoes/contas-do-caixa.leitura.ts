import { sql } from 'drizzle-orm';
import { SALDO_DEVIDO, SALDO_DO_TITULO } from '../../common/saldo-do-titulo';
import type { DrizzleDB } from '../../db/drizzle.module';
import { linhas, listaPg } from '../contas-a-pagar/contas.comum';
import { FORA_DE_PAR_DE_ESTORNO, type FinanceiroService } from '../financeiro/financeiro.service';
import { deFora } from '../fiscal-conferencia/fiscal-conferencia.textos';
import type { Titulo } from './caixa-da-agenda';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CONTAS A PAGAR QUE ENTRAM NO CAIXA — a mesma leitura para o caixa da agenda (AO-11) e para o de 90 dias (`modules/caixa-90-dias`): uma
// segunda leitura daria dois caixas diferentes para as mesmas contas.

export type ContasDoCaixa = {
  /** Em aberto, e as próximas das que se repetem (`prevista`). */
  abertos: Titulo[];
  /** Pagas depois do dia do extrato: o saldo do banco ainda não sabia. */
  pagos: Titulo[];
  /** Os nomes, já entre aspas. Sem vencimento não há dia, e elas ficam fora da conta. */
  semVencimento: string[];
};

/**
 * Tudo do mesmo instante: a conta paga no meio da leitura contaria duas vezes. O que saiu em dinheiro vivo não saiu do banco. `desde`: o dia
 * do extrato. `comDinheiro`: o caixa de 90 dias conta a venda em dinheiro no dia dela, e por isso conta também a conta paga com ele.
 */
export function lerContasDoCaixa(
  db: DrizzleDB, financeiro: Pick<FinanceiroService, 'ocorrenciasRecorrentes'>, tenantId: string, o: { hoje: string; ate: string; desde: string; comDinheiro?: boolean },
): Promise<ContasDoCaixa> {
  const titulo = (l: any, mais: Pick<Titulo, 'dia' | 'centavos' | 'prevista'>): Titulo => ({
    id: l.id, lojaId: l.loja ?? null, nome: String(l.nome ?? ''), categoria: l.categoria ?? null, fornecedorId: l.fornecedor ?? null, ...mais,
  });
  return db.transaction(
    async (tx) => {
      const abertas = linhas(
        await tx.execute(sql`
          select t.id::text as id, t.unidade_id::text as loja, t.fornecedor_id::text as fornecedor, t.descricao as nome, t.categoria, t.vencimento::text as dia,
                 round(${SALDO_DEVIDO} * 100)::bigint as centavos
            from titulo_financeiro t
           where t.tenant_id = ${tenantId}::uuid and t.tipo = 'pagar' and t.status = 'aberto' and (t.vencimento is null or t.vencimento <= ${o.ate}::date) and ${SALDO_DO_TITULO} > 0
           order by t.vencimento, t.id`),
      );
      const proximas = (await financeiro.ocorrenciasRecorrentes(tx, tenantId, o.hoje, o.ate, null)).filter((x) => x.tipo === 'pagar');
      const series = proximas.length
        ? linhas(
            await tx.execute(sql`
              select t.id::text as id, t.unidade_id::text as loja, t.fornecedor_id::text as fornecedor, t.descricao as nome, t.categoria
                from titulo_financeiro t where t.tenant_id = ${tenantId}::uuid and t.id = any(${listaPg(proximas.map((x) => x.id))}::uuid[])`),
          )
        : [];
      const pagas = linhas(
        await tx.execute(sql`
          select t.id::text as id, t.unidade_id::text as loja, t.fornecedor_id::text as fornecedor, t.descricao as nome, t.categoria, l.data::text as dia,
                 round(l.valor * 100)::bigint as centavos
            from lancamento_caixa l join titulo_financeiro t on t.id = l.titulo_id and t.tenant_id = l.tenant_id
           where l.tenant_id = ${tenantId}::uuid and l.tipo = 'saida' and l.data > ${o.desde}::date and l.data <= ${o.ate}::date
             ${o.comDinheiro ? sql`` : sql`and l.forma is distinct from 'dinheiro'`} and ${FORA_DE_PAR_DE_ESTORNO}
           order by l.data, l.id`),
      );
      return {
        abertos: [
          ...abertas.filter((l) => l.dia).map((l) => titulo(l, { dia: l.dia, centavos: Number(l.centavos), prevista: false })),
          ...proximas.map((x) => titulo(series.find((l) => l.id === x.id) ?? { id: x.id }, { dia: x.data, centavos: x.centavos, prevista: true })),
        ],
        pagos: pagas.map((l) => titulo(l, { dia: l.dia, centavos: Number(l.centavos), prevista: false })),
        semVencimento: abertas.filter((l) => !l.dia).map((l) => `"${deFora(l.nome, 40)}"`),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
