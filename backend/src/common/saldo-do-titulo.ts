import { sql } from 'drizzle-orm';

// O SALDO EM ABERTO de uma conta a pagar ou a receber — uma regra só, para o Financeiro e para o Mister (rodada 6 da auditoria do
// Financeiro, 30/11/2026: depois de baixar R$ 400 de um boleto de R$ 1.284,90, o Financeiro mostrava R$ 884,90 e a consulta do
// Mister seguia em R$ 1.284,90 até a quitação — ela somava o valor CHEIO).
//
// Saldo = valor − baixas líquidas (a baixa do tipo da conta menos o estorno dela, que tem o tipo contrário). A conta precisa vir
// com o apelido `t` na consulta. Para SOMAR, use `SALDO_DEVIDO` (nunca negativo — FIN-R4-02: o negativo de uma conta paga a
// mais abatia o devido das outras).

/** O saldo em aberto da conta `t` (pode ser negativo se ela foi paga a mais). */
export const SALDO_DO_TITULO = sql`(t.valor - coalesce((
  select sum(case when l.tipo = (case when t.tipo = 'pagar' then 'saida' else 'entrada' end) then l.valor else -l.valor end)
    from lancamento_caixa l
   where l.tenant_id = t.tenant_id and l.titulo_id = t.id), 0))`;

/** O que a conta `t` ainda deve, nunca negativo — para as somas. */
export const SALDO_DEVIDO = sql`greatest(${SALDO_DO_TITULO}, 0)`;
