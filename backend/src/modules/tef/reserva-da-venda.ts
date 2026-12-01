import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A COBRANÇA DA MAQUININHA É DA VENDA E DA PARCELA (auditoria do Financeiro, rodadas 10 e 11 — FIN-R10-01, FIN-R11-01): cada caminho
// que usava a chave da TENTATIVA (o sufixo novo a cada clique) ou o id em hash dela abriu uma porta — a 2ª aba cobrava a mesma parcela,
// a recuperação da resposta perdida voltava "vazio" e a venda fechava com a aprovação solta. As regras que valem para QUALQUER tela,
// versão ou aba moram no servidor e se apoiam nesta trava e nestas situações.

/** As situações em que a cobrança está APTA (na maquininha ou aprovada): outra da mesma parcela só depois da recusa confirmada. */
export const SITUACOES_APTAS = ['pendente', 'processando', 'aprovado'];

/** A janela em que uma cobrança apta SEM venda gravada (anterior à mig 535, ou do PDV sem chave) pede conferência antes de outra. */
export const HORAS_DA_COBRANCA_SEM_VENDA = 12;

/**
 * A trava da VENDA (da transação — nunca de sessão, com o pool: V10): a criação de cobrança (`criarNaParcela`) e o fechamento da venda
 * (`planoDosPagamentosDaVenda`) a pegam pela mesma chave. Assim, a cobrança criada junto do fechamento ou espera a venda gravar (e vê a
 * venda registrada) ou grava antes (e o fechamento a vê em curso) — nunca as duas passam.
 */
export async function travarVendaDaCobranca(tx: any, tenantId: string, chaveVenda: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('pagamento-tef-venda'), hashtext(${`${tenantId}:${chaveVenda}`}))`);
}
