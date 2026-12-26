import { sql, type SQL } from 'drizzle-orm';
import type { ConsumoDoMes } from './contas';
import { mesEmTexto } from './ficha';
import type { TipoDeConsumo } from './leitor.regras';
import { soDoPapelQueVe } from './o-que-a-loja-tem';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LEITOR DE DOCUMENTOS (LD2) — A CONTA DO MÊS QUE JÁ ESTÁ AQUI. O histórico tem um consumo por loja, tipo e mês. A segunda via e o
// segundo medidor trazem o mesmo mês: a tela pergunta antes de trocar, e o servidor pergunta de novo na hora de gravar.

export interface ContaDoMes {
  /** "2026-12". */
  mes: string;
  /** "Já tem a conta de luz de dezembro de 2026. Trocar?" */
  frase: string;
}

const A_CONTA: Record<TipoDeConsumo, string> = { luz: 'a conta de luz', agua: 'a conta de água', gas: 'a conta de gás' };

/**
 * O mês desta conta, quando o consumo dele já veio de OUTRO papel que a pessoa vê (ou de um que já saiu). O de um papel que ela
 * não vê não é dito.
 */
export async function contaDoMesQueJaTem(
  exec: any,
  c: { tenantId: string; unidadeId: string; consumo: ConsumoDoMes | null; papelId: string | null; quemVe: SQL },
): Promise<ContaDoMes | null> {
  if (!c.consumo) return null;
  const { tipo, mes } = c.consumo;
  const r = await exec.execute(sql`
    select 1 from vencimento_consumo c
     where c.tenant_id = ${c.tenantId}::uuid and c.unidade_id = ${c.unidadeId}::uuid and c.tipo = ${tipo} and c.mes = ${mes}::date
       and c.papel_id is distinct from ${c.papelId}::uuid ${soDoPapelQueVe(c.quemVe)}`);
  if (!(r?.rows ?? r ?? []).length) return null;
  return { mes: mes.slice(0, 7), frase: `Já tem ${A_CONTA[tipo]} de ${mesEmTexto(mes).toLowerCase()}. Trocar?` };
}
