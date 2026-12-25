import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { linhas, proibido, UUID, type Executor } from './fiscal-conferencia.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PORTA DO MISTER (fase FR4). O que o presidente autoriza na conversa, ou em Mister › Para você, é uma proposta gravada, com tudo o que
// a mensagem mostrou: os produtos, a versão de cada um, os códigos, o texto ao contador. A execução chega aqui só com o ID dela, e estes
// serviços fazem o que está escrito NELA, nunca o que veio na chamada.

/** O nível da proposta: corrigir pede o PIN de aprovação pela página do link; mandar ao contador, o toque do presidente. */
export const NIVEL_DA_PROPOSTA_FISCAL = { corrigir_fiscal: 'pin', corrigir_confirmados: 'pin', mandar_ao_contador: 'botao' } as const;
export type ProcedimentoFiscal = keyof typeof NIVEL_DA_PROPOSTA_FISCAL;
export type PropostaAutorizada<P extends ProcedimentoFiscal> = { id: string; procedimento: P; parametros: Record<string, any> };

/**
 * A proposta que esta pessoa autorizou e que está sendo executada AGORA — a de outra pessoa, de outra empresa, vencida ou já feita não
 * serve. A do PIN só vale de quem já tinha o PIN de aprovação ao responder: a página do link também aceita o PIN do dia a dia, e
 * corrigir pede o de aprovação, como na tela (V169).
 */
export async function lerPropostaAutorizada<P extends ProcedimentoFiscal>(
  ex: Executor, u: AuthUser, id: string, aceitos: readonly P[],
): Promise<PropostaAutorizada<P>> {
  const negar = () => proibido('Esta autorização não vale mais. Nada foi feito: peça de novo.', 'SEM_AUTORIZACAO');
  if (!UUID.test(String(id)) || !UUID.test(String(u.colaboradorId ?? ''))) throw negar();
  let p: any = null;
  try {
    [p] = linhas(await ex.execute(sql`
      select p.id::text as id, p.procedimento, p.parametros, p.nivel,
             exists (select 1 from mister_aprovacao a
                      where a.tenant_id = p.tenant_id and a.colaborador_id = p.autorizada_por and a.criado_em <= p.respondida_em) as com_pin
        from mister_proposta p
       where p.id = ${id}::uuid and p.tenant_id = ${u.tenantId}::uuid and p.autorizada_por = ${u.colaboradorId}::uuid
         and p.situacao = 'executando' and p.executada_em > now() - interval '10 minutes'`));
  } catch (e: any) {
    if ((e?.code ?? e?.cause?.code) !== '42P01') throw e;
  }
  const procedimento = p?.procedimento as P;
  if (!p || !aceitos.includes(procedimento) || p.nivel !== NIVEL_DA_PROPOSTA_FISCAL[procedimento] || (p.nivel === 'pin' && !p.com_pin)) throw negar();
  return { id: String(p.id).toLowerCase(), procedimento, parametros: (p.parametros ?? {}) as Record<string, any> };
}
